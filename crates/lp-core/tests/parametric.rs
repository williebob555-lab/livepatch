//! The Parametric EQ, measured.

#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;
use assert_no_alloc::assert_no_alloc;
use lp_core::compile::{Effects, Endpoint, compile, param_place, travel};
use lp_core::document::{apply, find_param};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::json;

#[cfg(debug_assertions)]
#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const FRAMES: usize = 64;
const RATE: u32 = 96_000;

/// Two channels through one pedal.
struct Bench {
    kinds: Kinds,
    patch: Patch,
    graph: Graph,
    renderer: Renderer,
    effects: Effects,
    at: usize,
    node: String,
}

impl Bench {
    fn new(set: &[(&str, f64)]) -> Self {
        let kinds = Kinds::standard();
        let params: serde_json::Map<_, _> = set.iter().map(|(p, v)| (p.to_string(), json!(v))).collect();
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1, 2] } },
                "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1, 2] } },
                "fx": { "kind": "parametric-eq", "name": "Effect", "params": params },
            },
            "cables": {
                "1": { "from": { "block": "in", "port": "out" }, "to": { "block": "fx", "port": "in" } },
                "2": { "from": { "block": "fx", "port": "out" }, "to": { "block": "out", "port": "in" } },
            },
        }))
        .unwrap();
        let (graph, renderer) = Graph::new(RATE);
        let node = param_place(&patch, &kinds, "fx", "on").unwrap().0;
        let mut bench = Self { kinds, patch, graph, renderer, effects: Effects::default(), at: 0, node };
        bench.wire();
        bench.play(0.05, |_| 0.0);
        bench.at = 0;
        bench
    }
    fn wire(&mut self) {
        let compiled = compile(&self.patch, &self.kinds, &Names::default(), &mut self.effects, |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        });
        self.graph.set(compiled.wiring).unwrap();
    }
    fn turn(&mut self, param: &str, value: f64) {
        apply(&mut self.patch, &self.kinds, &[Edit::SetParam { id: "fx".into(), param: param.into(), value: Some(value) }]).unwrap();
        let block = &self.patch.blocks["fx"];
        let (node, index) = param_place(&self.patch, &self.kinds, "fx", param).unwrap();
        self.graph.set_param(&node, index, travel(block, param, find_param(&self.kinds, block, param).unwrap()));
    }
    /// Both channels get the same. What comes out of them.
    fn play(&mut self, seconds: f64, wave: impl Fn(f64) -> f32) -> [Vec<f32>; 2] {
        let mut played = [Vec::new(), Vec::new()];
        for _ in 0..(seconds * RATE as f64) as usize / FRAMES {
            self.graph.poll();
            let sound: Vec<f32> = (0..FRAMES).map(|i| wave((self.at + i) as f64 / RATE as f64)).collect();
            let mut out = [[0.0f32; FRAMES]; 2];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, RATE, &[sound.as_ptr(), sound.as_ptr()], &to) });
            (0..2).for_each(|side| played[side].extend(out[side]));
            self.at += FRAMES;
        }
        assert!(played.iter().flatten().all(|s| s.is_finite()));
        played
    }
    fn trace(&self) -> Vec<f32> {
        self.graph.trace(&self.node).collect()
    }
}

fn power(samples: &[f32]) -> f64 {
    samples.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / samples.len() as f64
}
fn near(is: f64, should: f64, by: f64) {
    assert!((is - should).abs() <= by, "{is}, not {should}");
}
fn noise(t: f64) -> f32 {
    ((t * 77_777.7).sin() * 43_758.5).fract() as f32 * 0.3
}
fn tone(hertz: f64) -> impl Fn(f64) -> f32 + Copy {
    move |t| 0.3 * (t * hertz * std::f64::consts::TAU).sin() as f32
}
fn steepest(samples: &[f32]) -> f32 {
    samples.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
}
/// How much louder this tone gets, in decibels, once everything has settled.
fn gain(bench: &mut Bench, hertz: f64) -> f64 {
    bench.play(0.25, tone(hertz));
    let played = bench.play(0.25, tone(hertz));
    10.0 * (power(&played[0]) / (0.3f64.powi(2) / 2.0)).log10()
}
const LOW_CUT: f64 = 0.0;
const LOW_SHELF: f64 = 1.0;
const BELL: f64 = 2.0;
const HIGH_SHELF: f64 = 3.0;
const HIGH_CUT: f64 = 4.0;
const NOTCH: f64 = 5.0;
const BAND_PASS: f64 = 6.0;

#[test]
fn untouched_or_off_it_changes_nothing() {
    for set in [&[][..], &[("gain3", 12.0), ("on", 0.0)], &[("gain4", 12.0)]] {
        for seen in [false, true] {
            let mut bench = Bench::new(set);
            bench.graph.set_metering(seen);
            bench.play(0.1, |_| 0.0);
            let start = bench.at;
            for (i, sample) in bench.play(0.2, noise)[1].iter().enumerate() {
                assert_eq!(*sample, noise((start + i) as f64 / RATE as f64), "{set:?}");
            }
        }
    }
}

#[test]
fn every_type_is_as_loud_as_it_says() {
    // The same numbers are in packages/bench/tests/parametric.js, for the curve that is drawn.
    let band = |kind: f64, gain: f64, q: f64, slope: f64| vec![("band4", 1.0), ("type4", kind), ("freq4", 1000.0), ("gain4", gain), ("q4", q), ("slope4", slope)];
    for (set, wanted) in [
        (band(BELL, 12.0, 1.0, 1.0), [(1000.0, 12.0), (500.0, 3.96), (100.0, 0.16)]),
        (band(BELL, -12.0, 4.0, 1.0), [(1000.0, -12.0), (500.0, -0.42), (100.0, -0.01)]),
        (band(LOW_SHELF, 10.0, 0.71, 1.0), [(1000.0, 5.0), (50.0, 10.0), (10000.0, 0.0)]),
        (band(HIGH_SHELF, -10.0, 0.71, 1.0), [(1000.0, -5.0), (50.0, 0.0), (10000.0, -10.0)]),
        (band(LOW_CUT, 0.0, 0.707, 0.0), [(1000.0, -3.01), (500.0, -12.31), (5000.0, -0.01)]),
        (band(LOW_CUT, 0.0, 0.707, 1.0), [(1000.0, -3.01), (500.0, -24.11), (5000.0, 0.0)]),
        (band(HIGH_CUT, 0.0, 0.707, 3.0), [(1000.0, -3.01), (2000.0, -48.24), (500.0, 0.0)]),
        (band(HIGH_CUT, 0.0, 4.0, 1.0), [(1000.0, 12.04), (100.0, 0.03), (4000.0, -48.18)]),
        (band(NOTCH, 0.0, 2.0, 1.0), [(1000.0, -90.0), (500.0, -0.46), (100.0, -0.01)]),
        (band(BAND_PASS, 0.0, 2.0, 1.0), [(1000.0, 0.0), (500.0, -10.0), (2000.0, -10.01)]),
    ] {
        let mut bench = Bench::new(&set);
        for (hertz, decibels) in wanted {
            let is = gain(&mut bench, hertz);
            println!("{set:?} {hertz}: {is:.2}");
            if decibels < -60.0 { assert!(is < -60.0) } else { near(is, decibels, 0.03) }
        }
    }
}

#[test]
fn bands_add_up_and_the_output_turns_all() {
    let mut bench = Bench::new(&[("gain2", 6.0), ("gain3", 6.0), ("freq3", 50.0), ("freq2", 1000.0), ("output", -4.0)]);
    near(gain(&mut bench, 50.0), 8.0, 0.1);
}

#[test]
fn nothing_clicks() {
    let low = tone(100.0);
    let mut bench = Bench::new(&[]);
    bench.play(0.2, low);
    // As steep as it gets when it is 18 dB louder. A click is much steeper.
    let most = 0.3 * 100.0 * std::f32::consts::TAU / RATE as f32 * 8.5;
    for (param, value) in [
        ("gain3", 12.0), ("freq3", 100.0), ("q3", 10.0), ("q3", 0.3), ("freq3", 15_000.0), ("gain3", 0.0), ("band1", 1.0), ("freq1", 200.0), ("slope1", 3.0), ("slope1", 0.0), ("type1", HIGH_CUT),
        ("type1", LOW_CUT), ("band1", 0.0), ("type3", NOTCH), ("type3", BELL), ("gain3", 18.0), ("band3", 0.0), ("band3", 1.0), ("output", 6.0), ("output", 0.0), ("on", 0.0), ("on", 1.0),
    ] {
        bench.turn(param, value);
        let step = steepest(&bench.play(0.3, low)[0]);
        assert!(step < most, "{param} to {value}: a step of {step}, over {most}");
    }
}

#[test]
fn nothing_blows_up() {
    let mut random = 1u32;
    let mut roll = move |n: u32| {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (random >> 8) % n
    };
    let mut bench = Bench::new(&[]);
    bench.graph.set_metering(true);
    let params = bench.kinds.get("parametric-eq").unwrap().params.clone();
    for _ in 0..300 {
        // Without the output, or eight bands at their loudest say nothing.
        let param = &params[roll(params.len() as u32 - 2) as usize];
        bench.turn(&param.id, param.from_travel(roll(5) as f64 / 4.0));
        let loud = [0.0, 1e-30, 0.5, 4.0][roll(4) as usize];
        bench.play(0.01, |t| loud * noise(t));
    }
}

#[test]
fn it_shows_what_comes_out() {
    let mut bench = Bench::new(&[("band4", 1.0), ("gain4", 12.0), ("freq4", 1000.0)]);
    bench.graph.set_metering(true);
    bench.play(0.5, tone(1000.0));
    let trace = bench.trace();
    assert_eq!(trace[0], 1.0);
    assert_eq!(trace[1], -1.0, "the first band is off");
    assert_eq!((trace[16], trace[18]), (2.0, 12.0));
    let columns = &trace[41..];
    assert_eq!(columns.len(), 96);
    let (at, most) = columns.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).unwrap();
    near(20.0 * 1000f64.powf((at as f64 + 0.5) / 96.0), 1000.0, 60.0);
    near(*most as f64, 20.0 * 0.3f64.log10() + 12.0, 1.5);
    assert!(columns[10] < -60.0);
    // Switched off it has nothing to show.
    bench.turn("on", 0.0);
    bench.play(0.2, tone(1000.0));
    assert!(bench.trace()[0] == 0.0 && bench.trace()[41..].iter().all(|d| *d == -120.0));
}
