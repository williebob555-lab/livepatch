//! The pitch tracker, on sounds whose pitch is known. How it does on recordings of real strings is measured with
//! `examples/track.rs`.

#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;
use assert_no_alloc::assert_no_alloc;
use lp_core::compile::{Effects, Endpoint, compile};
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
    at: usize,
}
/// Pitch in volts, whether the gate is open, and the level in volts, for each sample. And an oscillator that follows.
struct Heard {
    rate: f64,
    all: [Vec<f32>; 4],
}

impl Bench {
    fn new(rate: u32, params: serde_json::Value) -> Self {
        let out = |channel: u32| json!({ "kind": "hardware-out", "name": "Out", "config": { "channels": [channel] } });
        let cable = |from: &str, port: &str, to: &str, into: &str| json!({ "from": { "block": from, "port": port }, "to": { "block": to, "port": into } });
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1] } },
                "t": { "kind": "tracker", "name": "Tracker", "params": params },
                "osc": { "kind": "oscillator", "name": "Osc" },
                "a": out(1), "b": out(2), "c": out(3), "d": out(4),
            },
            "cables": {
                "0": cable("in", "out", "t", "in"), "1": cable("t", "pitch", "a", "in"), "2": cable("t", "gate", "b", "in"),
                "3": cable("t", "level", "c", "in"), "4": cable("t", "pitch", "osc", "pitch"), "5": cable("osc", "sine", "d", "in"),
            },
        }))
        .unwrap();
        let (mut graph, renderer) = Graph::new(rate);
        let compiled = compile(&patch, &Kinds::standard(), &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        });
        assert!(compiled.shows);
        graph.set(compiled.wiring).unwrap();
        Self { rate, graph, renderer, at: 0 }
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
        Heard { rate: self.rate as f64, all }
    }
}

impl Heard {
    fn at(&self, seconds: f64) -> usize {
        ((seconds * self.rate) as usize).min(self.all[0].len() - 1)
    }
    fn hertz(&self, seconds: f64) -> f64 {
        MIDDLE_C * (10.0 * self.all[0][self.at(seconds)] as f64).exp2()
    }
    fn open(&self, seconds: f64) -> bool {
        self.all[1][self.at(seconds)] > 0.5
    }
    /// When the gate opens, in seconds.
    fn strokes(&self) -> Vec<f64> {
        (1..self.all[1].len()).filter(|&i| self.all[1][i] > 0.5 && self.all[1][i - 1] < 0.5).map(|i| i as f64 / self.rate).collect()
    }
}

/// A plucked string: the overtones die sooner, the second is stronger than the note, and the pick makes a noise.
fn pluck(hertz: f64, start: f64) -> impl Fn(f64) -> f64 + Copy {
    move |t| {
        let u = t - start;
        if u < 0.0 {
            return 0.0;
        }
        let pick = ((u * 91_777.7).sin() * 43_758.5).fract() * 0.1 * (-u / 0.004).exp();
        let part = |n: usize| (if n == 2 { 0.15 } else { 0.1 / n as f64 }) * (-u * (1.0 + 0.6 * n as f64)).exp() * (u * hertz * n as f64 * TAU + n as f64).sin();
        pick + (1..12).map(part).sum::<f64>() * (u / 0.002).min(1.0)
    }
}
/// A sung vowel: pulses through two formants, with vibrato and breath. Gives the pitch too.
fn sung(t: f64) -> (f64, f64) {
    let hertz = |t: f64| 196.0 * (0.25 / 12.0 * (t * 5.5 * TAU).sin()).exp2();
    let phase = 196.0 * (t - 0.25 / 12.0 * std::f64::consts::LN_2 * (t * 5.5 * TAU).cos() / (5.5 * TAU));
    let strong = |n: f64| [(700.0f64, 130.0f64), (1200.0, 180.0)].iter().map(|&(at, wide)| 1.0 / (1.0 + ((n * 196.0 - at) / wide).powi(2))).sum::<f64>() + 0.15;
    let voice: f64 = (1..20).map(|n| n as f64).map(|n| strong(n) / n.sqrt() * (phase * n * TAU + n * n).sin()).sum();
    (0.06 * voice + 0.006 * ((t * 77_777.7).sin() * 43_758.5).fract(), hertz(t))
}
fn cents(is: f64, should: f64) -> f64 {
    1200.0 * (is / should).log2()
}

/// Two periods and a bit, and no note begins with a wrong pitch.
fn is_quick(rate: u32) {
    for (hertz, most) in [(41.2, 0.062), (82.41, 0.034), (110.0, 0.028), (220.0, 0.018), (329.63, 0.015), (880.0, 0.014)] {
        for k in 0..6 {
            let start = 0.2 + k as f64 * 0.0037;
            let heard = Bench::new(rate, json!({})).play(0.8, pluck(hertz, start));
            let strokes = heard.strokes();
            assert_eq!(strokes.len(), 1, "one stroke, one gate at {hertz}");
            let late = strokes[0] - start;
            assert!(late > 0.0 && late < most, "{hertz} at {rate}: {:.1} ms", late * 1000.0);
            for after in [0.0005, 0.005, 0.02, 0.1, 0.4] {
                let off = cents(heard.hertz(strokes[0] + after), hertz);
                assert!(off.abs() < if after > 0.01 { 6.0 } else { 30.0 }, "{hertz} at {rate}, {after} s on: {off:.1} cents");
            }
        }
    }
}
// Apart, so that they run at once.
#[test]
fn a_note_is_there_after_two_periods_at_44100() {
    is_quick(44_100);
}
#[test]
fn a_note_is_there_after_two_periods_at_48000() {
    is_quick(48_000);
}
#[test]
fn a_note_is_there_after_two_periods_at_96000() {
    is_quick(96_000);
}

#[test]
fn an_oscillator_follows_in_tune() {
    let heard = Bench::new(48_000, json!({})).play(1.2, |t| 0.2 * (t * 220.0 * TAU).sin());
    let wave = &heard.all[3][heard.at(0.2)..];
    let ups: Vec<f64> = (1..wave.len()).filter(|&i| wave[i - 1] < 0.0 && wave[i] >= 0.0).map(|i| i as f64 - (wave[i] / (wave[i] - wave[i - 1])) as f64).collect();
    let hertz = (ups.len() - 1) as f64 * 48_000.0 / (ups[ups.len() - 1] - ups[0]);
    assert!(cents(hertz, 220.0).abs() < 2.0, "{hertz}");
}

/// A saw is the hardest: its jumps lie between samples.
#[test]
fn a_held_note_is_exact() {
    for hertz in [61.0, 97.3, 150.0, 211.7, 333.0, 640.0] {
        let heard = Bench::new(48_000, json!({})).play(1.0, |t| (1..30).map(|n| n as f64 * hertz).filter(|f| *f < 20_000.0).map(|f| 0.1 * hertz / f * (t * f * TAU).sin()).sum());
        for t in [0.5, 0.7, 0.9] {
            let off = cents(heard.hertz(t), hertz);
            assert!(off.abs() < 1.5, "{hertz}: {off:.2} cents");
        }
    }
}

#[test]
fn every_stroke_opens_the_gate_anew() {
    // The same note twice, and then another, while the one before still rings.
    let (a, b, c) = (pluck(110.0, 0.2), pluck(110.0, 0.7), pluck(146.83, 1.2));
    let heard = Bench::new(48_000, json!({})).play(1.7, move |t| if t < 0.7 { a(t) } else if t < 1.2 { b(t) + 0.15 * a(t) } else { c(t) + 0.15 * b(t) });
    let strokes = heard.strokes();
    assert_eq!(strokes.len(), 3, "{strokes:?}");
    assert!(cents(heard.hertz(strokes[2] + 0.001), 146.83).abs() < 40.0, "the new pitch comes with its gate");
}

#[test]
fn a_bend_and_a_hammered_note_keep_the_gate() {
    // Two semitones up in 0.3 seconds, and then a fourth at once, without a stroke.
    let phase = |t: f64| if t < 0.5 { 220.0 * t } else { 110.0 + 220.0 * 0.3 * 12.0 / std::f64::consts::LN_2 / 2.0 * (((t - 0.5).min(0.3) / 0.3 * 2.0 / 12.0).exp2() - 1.0) + (t - 0.8).max(0.0) * 246.94 };
    let tone = |p: f64| 0.15 * ((p * TAU).sin() + 0.4 * (2.0 * p * TAU).sin());
    let heard = Bench::new(48_000, json!({})).play(1.6, move |t| tone(if t < 1.1 { phase(t) } else { phase(1.1) + (t - 1.1) * 329.63 }));
    assert_eq!(heard.strokes().len(), 1);
    assert!(cents(heard.hertz(0.65), 220.0 * (1.0f64 / 12.0).exp2()).abs() < 15.0, "on its way");
    assert!(cents(heard.hertz(1.0), 246.94).abs() < 4.0, "there");
    assert!(cents(heard.hertz(1.13), 329.63).abs() < 20.0, "the next");
}

#[test]
fn a_voice_is_followed_through_its_vibrato() {
    let heard = Bench::new(48_000, json!({})).play(2.0, |t| sung(t).0);
    assert_eq!(heard.strokes().len(), 1);
    for k in 0..180 {
        let t = 0.1 + k as f64 * 0.01;
        // It hears the last 10 ms, so it is a little behind.
        let off = cents(heard.hertz(t), sung(t - 0.007).1);
        assert!(off.abs() < 15.0, "{t}: {off:.1} cents");
    }
}

#[test]
fn silence_keeps_the_pitch_and_shuts_the_gate() {
    let note = pluck(110.0, 0.1);
    let heard = Bench::new(48_000, json!({})).play(1.5, move |t| if t < 0.6 { note(t) } else { 0.0 });
    assert!(heard.open(0.55) && !heard.open(0.75));
    let off = cents(heard.hertz(1.4), 110.0);
    assert!(off.abs() < 8.0, "{off:.1} cents, and {:.1} before", cents(heard.hertz(0.58), 110.0));
    assert!(heard.all[2][heard.at(0.3)] > 0.05 && heard.all[2][heard.at(1.4)] < 1e-3, "the level falls");
}

#[test]
fn what_has_no_pitch_opens_no_gate() {
    let noise = |t: f64| ((t * 77_777.7).sin() * 43_758.5).fract() * 0.3;
    assert!(Bench::new(48_000, json!({})).play(2.0, noise).strokes().is_empty(), "noise");
    let hum = |t: f64| 0.0008 * (t * 50.0 * TAU).sin();
    assert!(Bench::new(48_000, json!({})).play(1.0, hum).strokes().is_empty(), "hum below the threshold");
}

#[test]
fn snap_goes_from_note_to_note() {
    let heard = Bench::new(48_000, json!({ "snap": 1.0 })).play(1.0, |t| 0.2 * (t * 225.0 * TAU).sin());
    assert!(cents(heard.hertz(0.5), 220.0).abs() < 0.1, "39 cents off is still that A");
}

#[test]
fn glide_takes_its_time() {
    let wave = |t: f64| 0.2 * (if t < 0.5 { t * 220.0 } else { 110.0 + (t - 0.5) * 440.0 } * TAU).sin();
    let heard = Bench::new(48_000, json!({ "glide": 0.5 })).play(1.6, wave);
    let half = cents(heard.hertz(0.6), 220.0);
    assert!(half > 300.0 && half < 1100.0, "{half}");
    assert!(cents(heard.hertz(1.5), 440.0).abs() < 5.0);
}

#[test]
fn nonsense_does_not_stay() {
    let mut bench = Bench::new(48_000, json!({}));
    bench.play(0.05, |t| if t < 0.02 { f64::NAN } else { f64::INFINITY });
    let heard = bench.play(0.8, |t| 0.2 * (t * 440.0 * TAU).sin());
    assert!(cents(heard.hertz(0.7), 440.0).abs() < 2.0 && heard.open(0.7));
}
