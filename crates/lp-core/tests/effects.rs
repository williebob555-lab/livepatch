//! EQ, Compressor and Noise Gate, measured.

mod bench;

use lp_core::names::Names;
use lp_core::compile::{Effects, Endpoint, compile, param_place, readings, travel};
use lp_core::document::{apply, fit, find_param};
use lp_core::kinds::Kinds;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::json;

const FRAMES: usize = 64;

struct Bench {
    kinds: Kinds,
    patch: Patch,
    graph: Graph,
    renderer: Renderer,
    rate: u32,
    at: usize,
}

impl Bench {
    /// The effect as a block of its own, between two channels in and out. The
    /// other two channels go through it as a module in a mixer.
    fn new(kind: &str, rate: u32) -> Self {
        let kinds = Kinds::standard();
        let end = |kind: &str, first: usize| json!({ "kind": kind, "name": kind, "config": { "channels": [first, first + 1] } });
        let cable = |from: (&str, &str), to: (&str, &str)| json!({ "from": { "block": from.0, "port": from.1 }, "to": { "block": to.0, "port": to.1 } });
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 1,
            "blocks": {
                "in": end("hardware-in", 1), "out": end("hardware-out", 1), "out2": end("hardware-out", 3),
                "fx": { "kind": kind, "name": "Effect" },
                "desk": {
                    "kind": "mixer", "name": "Mixer",
                    "strips": [{ "id": "a" }], "mixes": [{ "id": "m" }], "modules": [{ "id": "x", "kind": kind }],
                },
            },
            "cables": {
                "1": cable(("in", "out"), ("fx", "in")), "2": cable(("fx", "out"), ("out", "in")),
                "3": cable(("in", "out"), ("desk", "strip.a/in")), "4": cable(("desk", "mix.m/out"), ("out2", "in")),
            },
        }))
        .unwrap();
        assert!(fit(patch.clone(), &kinds).unwrap().1.is_empty());
        let (mut graph, renderer) = Graph::new(rate);
        let compiled = compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            Endpoint::Own { .. } | Endpoint::App { .. } => None,
        });
        graph.set(compiled.wiring).unwrap();
        graph.set_metering(true);
        let mut bench = Self { kinds, patch, graph, renderer, rate, at: 0 };
        bench.play(0.05, |_| 0.0);
        bench
    }

    /// Both forms of it.
    fn turn(&mut self, param: &str, value: f64) {
        for (id, path) in [("fx", param.to_string()), ("desk", format!("strip.a/mod.x/{param}"))] {
            let edit = Edit::SetParam { id: id.into(), param: path.clone(), value: Some(value) };
            apply(&mut self.patch, &self.kinds, &[edit]).unwrap();
            let block = &self.patch.blocks[id];
            let (node, index) = param_place(&self.patch, &self.kinds, id, &path).unwrap();
            self.graph.set_param(&node, index, travel(block, &path, find_param(&self.kinds, block, &path).unwrap()));
        }
    }

    /// What comes out of the block. The right channel plays half as loud.
    fn play(&mut self, seconds: f64, wave: impl Fn(f64) -> f32) -> Vec<f32> {
        let mut played = Vec::new();
        for _ in 0..(seconds * self.rate as f64) as usize / FRAMES {
            self.graph.poll();
            let left: Vec<f32> = (0..FRAMES).map(|i| wave((self.at + i) as f64 / self.rate as f64)).collect();
            let right: Vec<f32> = left.iter().map(|s| s / 2.0).collect();
            let mut out = [[0.0f32; FRAMES]; 4];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { self.renderer.process(FRAMES, self.rate, &[left.as_ptr(), right.as_ptr()], &to) };
            for i in 0..FRAMES {
                let near = 1e-5 * (1.0 + out[0][i].abs());
                assert!((out[0][i] - out[2][i]).abs() < near, "the module sounds like the block");
                assert!((out[0][i] / 2.0 - out[1][i]).abs() < near, "both sides alike: {} and {}", out[0][i], out[1][i]);
            }
            played.extend(out[0]);
            self.at += FRAMES;
        }
        played
    }

    /// How much louder a tone gets, in decibels, once everything has settled.
    fn gain(&mut self, hertz: f64, level: f32) -> f64 {
        let tone = move |t: f64| level * (t * hertz * std::f64::consts::TAU).sin() as f32;
        self.play(0.6, tone);
        let power = |samples: &[f32]| samples.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / samples.len() as f64;
        let played = self.play(0.5, tone);
        10.0 * (power(&played) / (level as f64).powi(2) * 2.0).log10()
    }

    fn readings(&self) -> Vec<f32> {
        readings(&self.patch, &self.kinds).iter().map(|(_, node)| self.graph.reading(node)).collect()
    }
}

fn near(is: f64, should: f64, by: f64) {
    assert!((is - should).abs() <= by, "{is}, not {should}");
}

fn steepest(samples: &[f32]) -> f32 {
    samples.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
}

#[test]
fn untouched_they_change_nothing_and_do_nothing() {
    for kind in ["eq", "compressor", "noise-gate"] {
        let mut bench = Bench::new(kind, 96_000);
        let noise = |t: f64| ((t * 77_777.7).sin() * 43_758.5).fract() as f32 * 1.5;
        let start = bench.at;
        let played = bench.play(0.1, noise);
        for (i, sample) in played.iter().enumerate() {
            assert_eq!(*sample, noise((start + i) as f64 / 96_000.0), "{kind}");
        }
        assert!(bench.readings().iter().all(|r| r.is_nan()), "{kind} rests");
        // It is switched off at settings that do change something.
        let first = bench.patch.clone();
        let (param, value) = match kind {
            "eq" => ("low", 12.0),
            "compressor" => ("makeUp", 12.0),
            _ => ("threshold", -1.0),
        };
        bench.turn(param, value);
        bench.play(0.1, noise);
        assert!(bench.readings().iter().all(|r| !r.is_nan()), "{kind} works: {:?}", bench.readings());
        bench.turn("on", 0.0);
        bench.play(0.1, noise);
        assert!(bench.readings().iter().all(|r| r.is_nan()), "{kind} rests when it is off");
        assert_ne!(bench.patch, first);
    }
}

#[test]
fn eq_curves() {
    for rate in [44_100, 48_000, 96_000, 192_000] {
        let mut eq = Bench::new("eq", rate);
        eq.turn("mid", 12.0);
        near(eq.gain(1000.0, 0.1), 12.0, 0.1);
        near(eq.gain(30.0, 0.1), 0.0, 0.2);
        near(eq.gain(15_000.0, 0.1), 0.0, 0.3);
        eq.turn("midFreq", 200.0);
        eq.turn("mid", -15.0);
        near(eq.gain(200.0, 0.1), -15.0, 0.1);
        near(eq.gain(4000.0, 0.1), 0.0, 0.2);
        eq.turn("mid", 0.0);
        eq.turn("low", 9.0);
        near(eq.gain(20.0, 0.1), 9.0, 0.3);
        near(eq.gain(80.0, 0.1), 4.5, 0.2);
        near(eq.gain(1000.0, 0.1), 0.0, 0.2);
        eq.turn("low", 0.0);
        eq.turn("high", -9.0);
        near(eq.gain(12_000.0, 0.1), -4.5, 0.2);
        near(eq.gain(1000.0, 0.1), 0.0, 0.2);
        eq.turn("high", 0.0);
        eq.turn("lowCut", 100.0);
        near(eq.gain(100.0, 0.1), -3.0, 0.1);
        near(eq.gain(50.0, 0.1), -12.3, 0.3);
        near(eq.gain(1000.0, 0.1), 0.0, 0.1);
    }
}

#[test]
fn a_compressor_turns_down_by_the_ratio() {
    let mut comp = Bench::new("compressor", 96_000);
    comp.turn("threshold", -30.0);
    comp.turn("attack", 0.0005);
    comp.turn("release", 1.0);
    // The level of a tone is that of its peaks.
    let tone = |over: f64| 10f64.powf((over - 30.0) / 20.0) as f32;
    near(comp.gain(1000.0, tone(-10.0)), 0.0, 0.01);
    near(comp.gain(1000.0, tone(20.0)), -15.0, 0.3);
    assert!(comp.readings().iter().all(|r| (r - 15.0).abs() < 0.3), "{:?}", comp.readings());
    comp.turn("ratio", 20.0);
    near(comp.gain(1000.0, tone(20.0)), -19.0, 0.3);
    comp.turn("ratio", 2.0);
    comp.turn("makeUp", 10.0);
    // It takes a while to let go of what the last ratio did.
    comp.play(6.0, |_| 0.0);
    near(comp.gain(1000.0, tone(20.0)), 0.0, 0.3);
}

#[test]
fn attack_and_release_take_their_time() {
    let mut comp = Bench::new("compressor", 96_000);
    comp.turn("threshold", -40.0);
    comp.turn("ratio", 20.0);
    comp.turn("attack", 0.02);
    comp.turn("release", 0.2);
    comp.play(1.0, |_| 0.001);
    // 40 dB over, so 38 down in the end, and two thirds of it after the attack.
    comp.play(0.02, |_| 1.0);
    near(comp.readings()[0] as f64, 38.0 * 0.632, 1.0);
    comp.play(0.5, |_| 1.0);
    near(comp.readings()[0] as f64, 38.0, 0.1);
    comp.play(0.2, |_| 0.001);
    near(comp.readings()[0] as f64, 38.0 * 0.38, 2.0);
}

#[test]
fn a_gate_opens_fast_holds_and_closes_gently() {
    let mut gate = Bench::new("noise-gate", 96_000);
    gate.turn("threshold", -40.0);
    gate.turn("hold", 0.1);
    gate.turn("release", 0.2);
    let hum = |_: f64| 0.005f32; // -46 dB
    let word = |_: f64| 0.1f32;
    gate.play(1.0, hum);
    let closed = gate.play(0.1, hum);
    near(closed[100] as f64, 0.005 * 0.001, 1e-7);
    assert_eq!(gate.readings(), [0.0; 2]);
    let opening = gate.play(0.05, word);
    let open_at = opening.iter().position(|s| *s >= 0.0999).unwrap();
    assert!((50..=100).contains(&open_at), "open after {open_at} samples");
    // Between the points where it opens and closes, it stays as it is.
    let between = gate.play(0.5, |_| 0.008);
    assert!(between.iter().skip(100).all(|s| *s == 0.008));
    let after = gate.play(0.4, hum);
    assert!(after[..9_000].iter().all(|s| *s == 0.005), "held");
    near(20.0 * (after[9_600 + 9_600] as f64 / 0.005).log10(), -30.0, 0.5);
    near(20.0 * (after[9_600 + 19_300] as f64 / 0.005).log10(), -60.0, 0.5);
    // Closed, it does not open for something in between.
    let between = gate.play(0.1, |_| 0.008);
    assert!(between.iter().all(|s| *s < 0.001));
}

/// A noise gate that hears a beat of 0.1 s in each second, and what its gate out says.
fn beaten(params: serde_json::Value) -> bench::Bench {
    let clock = json!({ "kind": "pamela", "name": "Clock", "params": { "bpm": 60, "rate1": 14, "width1": 10 } });
    bench::Bench::new(json!({ "c": clock, "x": { "kind": "noise-gate", "name": "X", "params": params } }), &["c.out1 > x.in", "x.out > out", "x.gate > out", "c.out1 > out"])
}

#[test]
fn a_gate_says_when_it_is_open() {
    let high = |gate: &[f32]| gate.iter().filter(|s| **s == 1.0).count();
    // As long as the sound and the hold, from the first sample on. At a depth of 0 the sound is left alone.
    for depth in [0.0, 60.0] {
        let out = beaten(json!({ "threshold": -40, "hold": 0.05, "depth": depth })).play(3.0);
        let begins = |s: &[f32]| (1000..s.len()).filter(|&i| s[i - 1] < 0.01 && s[i] >= 0.01).collect::<Vec<_>>();
        let (gate, clock) = (begins(&out[1]), begins(&out[2]));
        assert!(gate.len() >= 2 && gate == clock, "{gate:?} and {clock:?}");
        assert!(out[1].iter().skip(1000).all(|s| *s == 0.0 || *s == 1.0));
        let one = high(&out[1][gate[0] - 10..gate[1] - 10]) as f64 / bench::RATE as f64;
        near(one, 0.15, 0.001);
        if depth == 0.0 {
            assert!(out[0] == out[2], "the sound is unchanged");
        }
    }
    // Nothing to say without a threshold, and while it is switched off.
    for params in [json!({}), json!({ "threshold": -40, "on": 0 })] {
        assert_eq!(high(&beaten(params).play(2.0)[1]), 0);
    }
    // Opening a patch plays no note, though the sound is let through at first.
    let quiet = json!({ "q": { "kind": "math", "name": "Q" }, "x": { "kind": "noise-gate", "name": "X", "params": { "threshold": -40, "hold": 1 } } });
    assert_eq!(high(&bench::Bench::new(quiet, &["q.sum > x.in", "x.gate > out"]).play(0.5)[0]), 0);
}

#[test]
fn switching_a_gate_off_shuts_its_gate_out() {
    let blocks = json!({ "v": { "kind": "math", "name": "V", "params": { "offset": 5 } }, "x": { "kind": "noise-gate", "name": "X", "params": { "threshold": -40 } } });
    let mut b = bench::Bench::new(blocks, &["v.sum > x.in", "x.gate > out"]);
    assert_eq!(b.play(0.5)[0].last(), Some(&1.0));
    b.graph.set_param("x noise-gate", 4, 0.0);
    assert_eq!(b.play(0.5)[0].last(), Some(&0.0));
}

#[test]
fn turning_does_not_click() {
    let tone = |t: f64| 0.5 * (t * 100.0 * std::f64::consts::TAU).sin() as f32;
    // As steep as the tone gets when it is 18 dB louder. A click is much steeper.
    let most = 0.5 * 100.0 * std::f32::consts::TAU / 96_000.0 * 8.0;
    for (kind, turns) in [
        ("eq", vec![("low", 10.0), ("lowCut", 40.0), ("lowCut", 20.0), ("low", 0.0), ("mid", 12.0), ("midFreq", 100.0), ("midFreq", 8000.0), ("on", 0.0), ("on", 1.0), ("mid", 0.0)]),
        ("compressor", vec![("threshold", -40.0), ("ratio", 20.0), ("makeUp", 24.0), ("makeUp", 0.0), ("on", 0.0), ("on", 1.0), ("ratio", 1.0), ("threshold", 0.0)]),
        ("noise-gate", vec![("threshold", 0.0), ("depth", 0.0), ("depth", 80.0), ("on", 0.0), ("on", 1.0), ("threshold", -80.0)]),
    ] {
        let mut bench = Bench::new(kind, 96_000);
        bench.play(0.2, tone);
        for (param, value) in turns {
            bench.turn(param, value);
            let step = steepest(&bench.play(0.4, tone));
            assert!(step < most, "{kind}, {param} to {value}: a step of {step}, over {most}");
        }
    }
}

#[test]
fn nothing_blows_up() {
    let mut random = 1u32;
    let mut roll = move |n: u32| {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (random >> 8) % n
    };
    for kind in ["eq", "compressor", "noise-gate"] {
        let mut bench = Bench::new(kind, 44_100);
        let params = bench.kinds.get(kind).unwrap().params.clone();
        for _ in 0..400 {
            let param = &params[roll(params.len() as u32) as usize];
            bench.turn(&param.id, param.from_travel(roll(5) as f64 / 4.0));
            let loud = [0.0, 1e-30, 0.5, 100.0][roll(4) as usize];
            let played = bench.play(0.02, |t| loud * ((t * 12_345.6).sin() * 43_758.5).fract() as f32);
            assert!(played.iter().all(|s| s.is_finite() && s.abs() < 1e5), "{kind}");
        }
        // Something broken plays into it for a moment, and then it recovers.
        for bad in [f32::NAN, f32::INFINITY, f32::MAX] {
            for param in &params {
                bench.turn(&param.id, param.default);
            }
            bench.turn(if kind == "eq" { "low" } else { "threshold" }, if kind == "eq" { 6.0 } else { -30.0 });
            broken(&mut bench, bad);
            bench.play(3.0, |_| 0.2);
            let after = bench.play(0.1, |t| 0.2 * (t * 6283.0).sin() as f32);
            assert!(after.iter().any(|s| s.abs() > 0.01), "{kind} is silent after {bad}");
        }
    }
}

fn broken(bench: &mut Bench, bad: f32) {
    let (left, right) = ([bad; FRAMES], [bad / 2.0; FRAMES]);
    let mut out = [[0.0f32; FRAMES]; 4];
    let to = out.each_mut().map(|c| c.as_mut_ptr());
    // SAFETY: all of them are `FRAMES` long, and apart from each other.
    unsafe { bench.renderer.process(FRAMES, bench.rate, &[left.as_ptr(), right.as_ptr()], &to) };
}

#[test]
fn a_patch_from_another_version_is_made_to_fit() {
    let mut bench = Bench::new("eq", 48_000);
    let mut change = |id: &str, change: &dyn Fn(&mut Block)| change(bench.patch.blocks.get_mut(id).unwrap());
    change("fx", &|b| b.params.extend([("low".into(), 99.0), ("gone".into(), 1.0)]));
    change("desk", &|b| b.modules[0].kind = "phaser".into());
    change("desk", &|b| b.params.extend([("strip.a/mod.x/low".into(), 3.0)]));
    change("out2", &|b| b.kind = "tape".into());
    let (fitting, told) = fit(bench.patch.clone(), &bench.kinds).unwrap();
    assert_eq!(told.len(), 6, "{told:#?}");
    assert_eq!(fitting.blocks["fx"].params, [("low".to_string(), 15.0)].into());
    assert!(fitting.blocks["desk"].modules.is_empty() && !fitting.blocks.contains_key("out2"));
    assert_eq!(fitting.cables.len(), 3);
    assert_eq!(fit(fitting.clone(), &bench.kinds).unwrap(), (fitting, vec![]));
}

#[test]
fn another_patch_does_not_keep_the_effects_of_the_last() {
    let mut effects = Effects::default();
    let mut names = Vec::new();
    for kind in ["eq", "compressor"] {
        let bench = Bench::new(kind, 48_000);
        let compiled = compile(&bench.patch, &bench.kinds, &Names::default(), &mut effects, |_, _| Some(0));
        for (_, node) in readings(&bench.patch, &bench.kinds) {
            let lp_graph::What::Effect(effect) = &compiled.wiring.nodes[&node].what else { panic!() };
            assert_eq!(effect.params()[0].id, bench.kinds.get(kind).unwrap().params[0].id);
            names.push(node);
        }
    }
    names.dedup();
    assert_eq!(names.len(), 4);
}
