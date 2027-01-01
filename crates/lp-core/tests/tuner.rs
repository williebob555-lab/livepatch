//! The tuner, measured in cents.

#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;
use assert_no_alloc::assert_no_alloc;
use lp_core::compile::{Effects, Endpoint, compile, traces};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::json;
use std::f64::consts::TAU;

#[cfg(debug_assertions)]
#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const FRAMES: usize = 64;
const MIDDLE_C: f64 = 261.625_565;

struct Bench {
    rate: u32,
    graph: Graph,
    renderer: Renderer,
    node: String,
    at: usize,
}
/// What comes out: the sound, and the voltages of pitch, cents and lock.
struct Heard {
    sound: Vec<f32>,
    pitch: f64,
    cents: f64,
    lock: f64,
}

impl Bench {
    fn new(rate: u32, params: serde_json::Value) -> Self {
        let kinds = Kinds::standard();
        let out = |name: &str, channel: u32| json!({ "kind": "hardware-out", "name": name, "config": { "channels": [channel] } });
        let cable = |port: &str, to: &str| json!({ "from": { "block": "t", "port": port }, "to": { "block": to, "port": "in" } });
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1] } },
                "t": { "kind": "tuner", "name": "Tuner", "params": params },
                "a": out("A", 1), "b": out("B", 2), "c": out("C", 3), "d": out("D", 4),
            },
            "cables": {
                "0": { "from": { "block": "in", "port": "out" }, "to": { "block": "t", "port": "in" } },
                "1": cable("out", "a"), "2": cable("pitch", "b"), "3": cable("cents", "c"), "4": cable("lock", "d"),
            },
        }))
        .unwrap();
        let (mut graph, renderer) = Graph::new(rate);
        let compiled = compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        });
        assert!(compiled.shows);
        graph.set(compiled.wiring).unwrap();
        graph.set_metering(true);
        let node = traces(&patch, &kinds).into_iter().find(|(r, _)| r.block == "t").unwrap().1;
        Self { rate, graph, renderer, node, at: 0 }
    }
    fn play(&mut self, seconds: f64, wave: impl Fn(f64) -> f64) -> Heard {
        let mut all: [Vec<f32>; 4] = Default::default();
        for _ in 0..(seconds * self.rate as f64) as usize / FRAMES {
            self.graph.poll();
            let sound: Vec<f32> = (0..FRAMES).map(|i| wave((self.at + i) as f64 / self.rate as f64) as f32).collect();
            let mut out = [[0.0f32; FRAMES]; 4];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, self.rate, &[sound.as_ptr()], &to) });
            (0..4).for_each(|k| all[k].extend(out[k]));
            self.at += FRAMES;
        }
        assert!(all.iter().flatten().all(|s| s.is_finite()));
        let volts = |k: usize| 10.0 * *all[k].last().unwrap() as f64;
        let (pitch, cents, lock) = (volts(1), volts(2), volts(3));
        let [sound, ..] = all;
        Heard { sound, pitch, cents, lock }
    }
    fn hertz(&self) -> f64 {
        self.graph.trace(&self.node).next().unwrap() as f64
    }
}

fn sine(hertz: f64) -> impl Fn(f64) -> f64 + Copy {
    move |t| 0.2 * (t * hertz * TAU).sin()
}
/// Many overtones, and the second stronger than the note itself, as on a bass string plucked near its end.
fn string(hertz: f64) -> impl Fn(f64) -> f64 + Copy {
    move |t| (1..12).map(|n| (if n == 2 { 0.15 } else { 0.1 / n as f64 }) * (t * hertz * n as f64 * TAU + n as f64).sin()).sum()
}
fn cents(is: f64, should: f64) -> f64 {
    1200.0 * (is / should).log2()
}
fn near(is: f64, should: f64, by: f64, what: &str) {
    assert!((is - should).abs() <= by, "{what}: {is}, not {should}");
}

fn hears_every_string(rate: u32) {
    for hertz in [30.87, 41.2, 82.41, 110.0, 196.0, 329.63, 440.0, 1318.5] {
        for (name, by) in [("sine", 1.0), ("string", 1.5)] {
            let mut bench = Bench::new(rate, json!({}));
            let heard = if name == "sine" { bench.play(0.6, sine(hertz)) } else { bench.play(0.6, string(hertz)) };
            near(cents(bench.hertz(), hertz), 0.0, by, &format!("{name} of {hertz} at {rate}"));
            near(heard.pitch, (hertz / MIDDLE_C).log2(), 0.002, "one volt for each octave");
        }
    }
}
// Apart, so that they run at once.
#[test]
fn it_hears_every_string_to_the_cent_at_44100() {
    hears_every_string(44_100);
}
#[test]
fn it_hears_every_string_to_the_cent_at_48000() {
    hears_every_string(48_000);
}
#[test]
fn it_hears_every_string_to_the_cent_at_96000() {
    hears_every_string(96_000);
}

#[test]
fn it_says_how_far_off_and_when_it_is_in_tune() {
    let off = |by: f64| 440.0 * 2f64.powf(by / 1200.0);
    for (by, tolerance, lock) in [(0.0, 5.0, 10.0), (4.0, 5.0, 10.0), (-7.0, 5.0, 0.0), (-7.0, 10.0, 10.0), (30.0, 25.0, 0.0)] {
        let heard = Bench::new(48_000, json!({ "tolerance": tolerance })).play(0.8, sine(off(by)));
        near(heard.cents, by / 10.0, 0.1, "five volts for 50 cents");
        near(heard.lock, lock, 1e-6, &format!("{by} cents within {tolerance}"));
    }
    // Another A4 changes what is in tune, and not the pitch.
    let mut bench = Bench::new(48_000, json!({ "a4": 415.0 }));
    let heard = bench.play(0.8, sine(415.0));
    near(heard.cents, 0.0, 0.1, "old music");
    near(heard.lock, 10.0, 1e-6, "old music");
    near(bench.hertz(), 415.0, 0.2, "old music");
}

#[test]
fn the_sound_passes_and_mute_stops_it_without_a_click() {
    let mut bench = Bench::new(48_000, json!({}));
    let heard = bench.play(0.3, string(110.0));
    let from = 9_000;
    assert!((from..heard.sound.len()).all(|i| heard.sound[i] == string(110.0)(i as f64 / 48_000.0) as f32), "unchanged");
    let mut bench = Bench::new(48_000, json!({ "mute": 1.0 }));
    let heard = bench.play(0.8, sine(110.0));
    assert!(heard.sound[2_000..].iter().all(|s| *s == 0.0));
    assert!(heard.sound.windows(2).all(|w| (w[1] - w[0]).abs() < 0.01));
    near(cents(bench.hertz(), 110.0), 0.0, 1.0, "it still hears");
}

#[test]
fn a_new_note_comes_soon_and_the_last_one_goes() {
    let mut bench = Bench::new(96_000, json!({}));
    bench.play(0.6, string(82.41));
    bench.play(0.3, string(87.31));
    near(cents(bench.hertz(), 87.31), 0.0, 3.0, "a semitone up");
    let heard = bench.play(3.0, |_| 0.0);
    assert_eq!(bench.hertz(), 0.0, "silence");
    near(heard.lock, 0.0, 1e-6, "silence is not in tune");
    near(heard.cents, 0.0, 1e-3, "nor off");
    near(heard.pitch, (87.31f64 / MIDDLE_C).log2(), 0.005, "the pitch stays for what follows");
}

#[test]
fn noise_is_no_note_in_tune() {
    let mut bench = Bench::new(48_000, json!({ "tolerance": 25.0 }));
    let heard = bench.play(1.0, |t| ((t * 77_777.7).sin() * 43_758.5).fract() * 0.3);
    near(heard.lock, 0.0, 1e-6, "noise");
}

#[test]
fn nonsense_does_not_stay() {
    let mut bench = Bench::new(48_000, json!({}));
    for _ in 0..4 {
        let bad = [f32::NAN; FRAMES];
        let mut out = [[0.0f32; FRAMES]; 4];
        let to = out.each_mut().map(|c| c.as_mut_ptr());
        // SAFETY: as in `play`.
        unsafe { bench.renderer.process(FRAMES, 48_000, &[bad.as_ptr()], &to) };
    }
    bench.play(0.8, sine(440.0));
    near(cents(bench.hertz(), 440.0), 0.0, 1.0, "after it");
}
