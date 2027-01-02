//! What the Scope, the Spectrum, the Stereo View and the Visualizer tell of a sound, and that they leave it as it is.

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
const COLUMNS: usize = 256;

struct Bench {
    rate: u32,
    graph: Graph,
    renderer: Renderer,
    node: String,
    at: usize,
}

impl Bench {
    /// With a stereo cable in its first input.
    fn new(rate: u32, kind: &str, params: serde_json::Value) -> Self {
        let kinds = Kinds::standard();
        let input = kinds.get(kind).unwrap().ports[0].id.clone();
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1, 2] } },
                "v": { "kind": kind, "name": "V", "params": params },
                "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1, 2] } },
            },
            "cables": {
                "0": { "from": { "block": "in", "port": "out" }, "to": { "block": "v", "port": input } },
                "1": { "from": { "block": "v", "port": "out" }, "to": { "block": "out", "port": "in" } },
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
        let node = traces(&patch, &kinds).into_iter().find(|(r, _)| r.block == "v").unwrap().1;
        Self { rate, graph, renderer, node, at: 0 }
    }
    /// Plays it, makes sure that it comes out as it went in, and gives what the block tells then.
    fn play(&mut self, seconds: f64, wave: impl Fn(f64) -> [f64; 2]) -> Vec<f32> {
        for cycle in 0..(seconds * self.rate as f64) as usize / FRAMES {
            self.graph.poll();
            let mut sound = [[0.0f32; FRAMES]; 2];
            for i in 0..FRAMES {
                let now = wave((self.at + i) as f64 / self.rate as f64);
                (0..2).for_each(|c| sound[c][i] = now[c] as f32);
            }
            let mut out = [[0.0f32; FRAMES]; 2];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            let from = sound.each_ref().map(|c| c.as_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, self.rate, &from, &to) });
            // Cables fade in at the start.
            if self.at > self.rate as usize / 10 || cycle > self.rate as usize / 10 / FRAMES {
                assert_eq!(out, sound, "it passes unchanged");
            }
            self.at += FRAMES;
        }
        self.graph.trace(&self.node).collect()
    }
}
fn both(hertz: f64, loud: f64) -> impl Fn(f64) -> [f64; 2] + Copy {
    move |t| [loud * (t * hertz * TAU).sin(); 2]
}
fn near(is: f32, should: f32, by: f32, what: &str) {
    assert!((is - should).abs() <= by, "{what}: {is}, not {should}");
}

#[test]
fn a_wave_stands_still_on_the_scope() {
    for rate in [44_100, 48_000, 96_000] {
        for (hertz, time) in [(110.0, 0.02), (441.0, 0.02), (1000.0, 0.002), (60.0, 0.08)] {
            let mut bench = Bench::new(rate, "scope", json!({ "time": time }));
            let wave = move |t: f64| [0.3 * (t * hertz * TAU).sin(), 0.2 * (t * hertz * TAU).cos()];
            for _ in 0..3 {
                let told = bench.play(0.37, wave);
                near(told[6], hertz as f32, hertz as f32 * 0.002, "the frequency");
                assert_eq!(told[7], 1.0, "a stereo cable has two sides");
                let each = (time * rate as f64 / COLUMNS as f64).max(1.0) / rate as f64;
                for (i, column) in told[8..].as_chunks::<4>().0.iter().enumerate() {
                    // In volts, from where it rises through 0. It may be a column and a sample off.
                    let t = (i as f64 + 0.5) * time / COLUMNS as f64;
                    let steep = (3.0 * hertz * TAU * (each * 1.5 + 1.0 / rate as f64)) as f32;
                    near((column[0] + column[1]) / 2.0, 3.0 * (t * hertz * TAU).sin() as f32, steep + 0.02, &format!("A at {i}, {hertz} Hz in {time} s at {rate}"));
                    near((column[2] + column[3]) / 2.0, 2.0 * (t * hertz * TAU).cos() as f32, steep + 0.02, &format!("B at {i}, {hertz} Hz in {time} s at {rate}"));
                }
            }
        }
    }
}

#[test]
fn a_slow_picture_moves_and_misses_nothing() {
    let mut bench = Bench::new(48_000, "scope", json!({ "time": 1.0 }));
    // One sample alone, half a second before the end.
    let told = bench.play(1.5, |t| [if (t * 48_000.0).round() == 48_000.0 { 0.8 } else { 0.0 }, 0.0]);
    let peaks: Vec<usize> = told[8..].as_chunks::<4>().0.iter().enumerate().filter(|(_, c)| c[1] > 7.9).map(|(i, _)| i).collect();
    assert!(!peaks.is_empty() && peaks.iter().all(|i| (126..=130).contains(i)), "{peaks:?}");
}

#[test]
fn a_still_voltage_is_shown_too_and_hold_keeps_it() {
    let mut bench = Bench::new(48_000, "scope", json!({}));
    let told = bench.play(0.3, |_| [0.25, 0.25]);
    assert!(told[8..].iter().all(|v| (v - 2.5).abs() < 1e-4), "no crossing, and it begins all the same");
    assert_eq!(told[6], 0.0);
    let mut bench = Bench::new(48_000, "scope", json!({ "hold": 1.0 }));
    assert!(bench.play(0.3, both(100.0, 0.5))[8..].iter().all(|v| *v == 0.0));
}

#[test]
fn the_trigger_is_where_it_is_set() {
    let mut bench = Bench::new(48_000, "scope", json!({ "trigger": 2.0 }));
    let told = bench.play(0.4, both(200.0, 0.4));
    near(told[8], 2.0, 0.2, "it begins at two volts");
    assert!(told[8 + 4 * 5] > told[8], "and rises");
}

#[test]
fn the_spectrum_finds_a_tone() {
    for rate in [44_100, 96_000] {
        for hertz in [55.0, 440.0, 5000.0] {
            let told = Bench::new(rate, "spectrum", json!({})).play(0.6, both(hertz, 0.5));
            near(told[5], hertz as f32, 1.0, "the strongest part");
            let columns = &told[6..];
            let best = (0..columns.len()).max_by(|a, b| columns[*a].total_cmp(&columns[*b])).unwrap();
            let should = (hertz / 20.0).log(1000.0) * columns.len() as f64;
            assert!((best as f64 + 0.5 - should).abs() < 2.5, "{hertz} at {best}, not {should}");
            near(columns[best], -6.0, 1.6, "its level");
        }
    }
    let silent = Bench::new(48_000, "spectrum", json!({})).play(0.4, |_| [0.0; 2]);
    assert!(silent[5] == 0.0 && silent[6..].iter().all(|d| *d == -120.0));
}

#[test]
fn the_stereo_view_knows_both_sides() {
    let sine = |t: f64| 0.4 * (t * 300.0 * TAU).sin();
    let play = |wave: &dyn Fn(f64) -> [f64; 2]| Bench::new(48_000, "stereo-view", json!({})).play(1.5, wave);
    near(play(&|t| [sine(t); 2])[3], 1.0, 0.001, "mono");
    near(play(&|t| [sine(t), -sine(t)])[3], -1.0, 0.001, "against each other");
    near(play(&|t| [sine(t), 0.4 * (t * 300.0 * TAU).cos()])[3], 0.0, 0.03, "apart");
    let told = play(&|t| [sine(t), 0.0]);
    near(told[3], 0.0, 0.001, "one side alone");
    near(told[4], 0.283, 0.01, "its level");
    assert!(told[5] < 1e-4 && told[6..].as_chunks::<2>().0.iter().all(|d| d[1] == 0.0) && told[6..].iter().any(|v| *v > 0.35));
}

#[test]
fn the_visualizer_counts_beats_and_hears_quiet_music() {
    for loud in [0.8, 0.02] {
        // Two kicks in a second, over a tone that goes on.
        let drum = move |t: f64| {
            let since = t % 0.5;
            [loud * ((since * 60.0 * TAU).sin() * (-since * 14.0).exp() + 0.1 * (t * 900.0 * TAU).sin()); 2]
        };
        let mut bench = Bench::new(48_000, "visualizer", json!({}));
        let first = bench.play(2.25, drum)[7];
        assert_eq!(bench.play(4.0, drum)[7] - first, 8.0, "eight beats in four seconds, at {loud}");
        let told = bench.play(0.08, drum);
        // The tone is a tenth of the kick, whose start is heard in the middle too.
        assert!(told[4] > 0.05 && told[4] <= 1.0 && told[5] > 0.2, "{:?}", &told[4..7]);
    }
    let mut bench = Bench::new(48_000, "visualizer", json!({}));
    bench.play(1.0, both(80.0, 0.5));
    let rests = bench.play(3.0, |_| [0.0; 2]);
    assert!(rests[4..7].iter().all(|v| *v == 0.0) && rests[8..].iter().all(|d| *d == -120.0), "{:?}", &rests[..12]);
}
