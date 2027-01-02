//! The Sampler, measured: whole, in slices and as a cloud, and what it records.

#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;
use assert_no_alloc::assert_no_alloc;
use lp_core::compile::{Effects, Endpoint, compile};
use lp_core::document::{find_param, fit};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_core::samples::{EMPTY, Held, Tape, hits};
use lp_graph::{Graph, Renderer};
use lp_protocol::Patch;
use serde_json::{Value, json};
use std::f32::consts::TAU;
use std::sync::Arc;

#[cfg(debug_assertions)]
#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const FRAMES: usize = 64;
const RATE: u32 = 48_000;
const SECOND: usize = RATE as usize;

struct Bench {
    kinds: Kinds,
    patch: Patch,
    effects: Effects,
    graph: Graph,
    renderer: Renderer,
    /// What the jacks get.
    input: [f32; 2],
}

impl Bench {
    fn set(&mut self, param: &str, value: f64) {
        let block = &self.patch.blocks["s"];
        let spec = find_param(&self.kinds, block, param).unwrap();
        let at = self.kinds.get("sampler").unwrap().params.iter().position(|p| p.id == param).unwrap();
        self.graph.set_param("s sampler", at, spec.to_travel(value) as f32);
    }
    fn hold(&mut self, input: &[f32]) {
        self.input[..input.len()].copy_from_slice(input);
    }
    fn play(&mut self, seconds: f64) -> [Vec<f32>; 2] {
        let mut played = [Vec::new(), Vec::new()];
        for _ in 0..(seconds * RATE as f64) as usize / FRAMES {
            self.graph.poll();
            let sound = self.input.map(|s| [s; FRAMES]);
            let mut out = [[0.0f32; FRAMES]; 2];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, RATE, &sound.each_ref().map(|c| c.as_ptr()), &to) });
            (0..2).for_each(|side| played[side].extend(out[side]));
        }
        assert!(played.iter().flatten().all(|s| s.is_finite()));
        played
    }
}

/// A sampler with this on its tape. A cable goes from `in` or `in2` to each of these jacks.
fn sampler(params: Value, sound: &[[f32; 2]], jacks: &[(&str, &str)]) -> Bench {
    let kinds = Kinds::standard();
    let mut cables = json!({ "out": { "from": { "block": "s", "port": "out" }, "to": { "block": "out", "port": "in" } } });
    for (from, to) in jacks {
        cables[*to] = json!({ "from": { "block": from, "port": "out" }, "to": { "block": "s", "port": to } });
    }
    let patch: Patch = serde_json::from_value(json!({
        "format": "livepatch", "version": 2, "cables": cables,
        "blocks": {
            "s": { "kind": "sampler", "name": "S", "params": params },
            "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1] } },
            "in2": { "kind": "hardware-in", "name": "In 2", "config": { "channels": [2] } },
            "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1, 2] } },
        },
    })).unwrap();
    let (patch, lost) = fit(patch, &kinds).unwrap();
    assert!(lost.is_empty(), "{lost:?}");
    let mut effects = Effects::default();
    let (mut graph, renderer) = Graph::new(RATE);
    let wiring = compile(&patch, &kinds, &Names::default(), &mut effects, |_, endpoint| match endpoint {
        Endpoint::Hardware { channels, .. } => Some(channels[0]),
        _ => None,
    }).wiring;
    graph.set(wiring).unwrap();
    graph.set_metering(true);
    let mut bench = Bench { kinds, patch, effects, graph, renderer, input: [0.0; 2] };
    bench.play(0.05);
    if !sound.is_empty() {
        give(&bench, sound);
    }
    bench.play(0.05);
    bench
}
fn held(bench: &Bench) -> &Held {
    bench.effects.held(&bench.patch, "s", &bench.patch.blocks["s"]).unwrap()
}
fn give(bench: &Bench, sound: &[[f32; 2]]) {
    let mut main = held(bench).main();
    let tape = Tape::holding(sound, RATE, main.room());
    tape.hits.set(hits(sound, RATE).into_iter());
    main.give(Arc::new(tape));
}
fn key(bench: &mut Bench, key: u8, velocity: u8) {
    let status = if velocity > 0 { 0x90 } else { 0x80 };
    assert!(bench.graph.play(lp_core::midi::port_of("s"), [status, key, velocity]));
}
fn tone(hertz: f32, seconds: f32) -> Vec<[f32; 2]> {
    (0..(seconds * RATE as f32) as usize).map(|i| [0.5 * (TAU * hertz * i as f32 / RATE as f32).sin(); 2]).collect()
}
/// Four blips a quarter of a second apart, of 300, 600, 900 and 1200 Hz.
fn blips() -> Vec<[f32; 2]> {
    (0..SECOND).map(|i| {
        let (which, at) = (i / (SECOND / 4), (i % (SECOND / 4)) as f32 / RATE as f32);
        [0.6 * (TAU * 300.0 * (which + 1) as f32 * at).sin() * (-at * 12.0).exp(); 2]
    }).collect()
}
fn hertz(sound: &[f32]) -> f32 {
    sound.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f32 * RATE as f32 / sound.len() as f32
}
fn steepest(sound: &[f32]) -> f32 {
    sound.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
}
fn loud(sound: &[f32]) -> f32 {
    (sound.iter().map(|s| s * s).sum::<f32>() / sound.len() as f32).sqrt()
}
#[track_caller]
fn near(is: f32, should: f32, by: f32) {
    assert!((is - should).abs() <= by, "{is}, not {should}");
}

#[test]
fn a_key_plays_the_recording_at_its_pitch() {
    let mut s = sampler(json!({}), &tone(440.0, 1.0), &[]);
    assert_eq!(loud(&s.play(0.1)[0]), 0.0);
    for (note, wanted) in [(60, 440.0), (72, 880.0), (53, 293.7)] {
        key(&mut s, note, 127);
        key(&mut s, note, 0);
        let played = &s.play(0.3)[0];
        near(hertz(&played[2000..]), wanted, 8.0);
        near(loud(&played[2000..]), 0.5 / 2f32.sqrt(), 0.02);
        s.play(2.0);
    }
    assert_eq!(loud(&s.play(0.1)[0]), 0.0, "it ends by itself");
    key(&mut s, 60, 64);
    near(loud(&s.play(0.3)[0][2000..]), 0.5 / 2f32.sqrt() * 64.0 / 127.0, 0.02);
}

#[test]
fn nothing_clicks() {
    // The tone stands at its loudest where the part ends.
    for (params, seconds) in [(json!({ "end": 40.0 }), 0.6), (json!({ "loop": 1.0, "end": 33.3 }), 1.5), (json!({ "reverse": 1.0, "start": 21.7 }), 1.0)] {
        let mut s = sampler(params.clone(), &tone(200.0, 1.0), &[]);
        key(&mut s, 60, 127);
        let played = &s.play(seconds)[0];
        assert!(steepest(played) < 0.04, "{params}: {}", steepest(played));
        key(&mut s, 60, 127);
        s.play(0.1);
        key(&mut s, 60, 127);
        assert!(steepest(&s.play(0.1)[0]) < 0.04, "{params} begun again");
    }
}

#[test]
fn a_loop_keeps_its_time() {
    let mut s = sampler(json!({ "loop": 1.0, "release": 0.005 }), &blips(), &[]);
    key(&mut s, 60, 127);
    let played = s.play(3.0)[0].clone();
    for i in 2000..SECOND - 2000 {
        near(played[i], played[i + 2 * SECOND], 1e-3);
    }
    key(&mut s, 60, 0);
    s.play(0.1);
    assert_eq!(loud(&s.play(0.5)[0]), 0.0, "until the key is let go");
}

#[test]
fn keys_pick_slices() {
    let mut s = sampler(json!({ "mode": 1.0 }), &blips(), &[]);
    assert_eq!(s.graph.trace("s sampler").nth(2), Some(4.0));
    for (note, wanted) in [(60, 300.0), (62, 900.0), (61, 600.0), (64, 300.0), (59, 1200.0)] {
        key(&mut s, note, 127);
        near(hertz(&s.play(0.1)[0][500..4500]), wanted, 30.0);
        assert!(loud(&s.play(0.1)[0]) > 0.01);
        s.play(0.06);
        assert_eq!(loud(&s.play(0.1)[0]), 0.0, "only the slice");
    }
}

#[test]
fn slices_are_cut_as_set() {
    let count = |params: Value| sampler(params, &blips(), &[]).graph.trace("s sampler").nth(2).unwrap();
    for (cut, wanted) in [(0.0, 4.0), (1.0, 4.0), (2.0, 8.0), (3.0, 16.0), (4.0, 32.0), (5.0, 1.0)] {
        assert_eq!(count(json!({ "mode": 1.0, "cut": cut })), wanted, "{cut}");
    }
    assert_eq!(count(json!({ "mode": 1.0, "end": 50.0 })), 2.0);
    assert_eq!(count(json!({ "mode": 1.0, "start": 10.0 })), 4.0, "what is left of the first is one");
    let s = sampler(json!({ "mode": 1.0, "cut": 5.0 }), &blips(), &[]);
    held(&s).main().own.set([(0.0, 1.0), (0.3, 1.0), (0.8, 1.0)].into_iter());
    let mut s = s;
    s.play(0.05);
    let trace: Vec<f32> = s.graph.trace("s sampler").collect();
    assert_eq!(trace[2], 3.0);
    near(trace[4], 0.3, 1e-4);
}

#[test]
fn a_gate_steps_through_the_slices() {
    let mut s = sampler(json!({ "mode": 1.0 }), &blips(), &[("in", "gate")]);
    for wanted in [300.0, 600.0, 900.0, 1200.0, 300.0] {
        s.hold(&[1.0]);
        near(hertz(&s.play(0.1)[0][500..4500]), wanted, 30.0);
        s.hold(&[0.0]);
        s.play(0.3);
    }
    // With a pitch beside it, that picks.
    let mut s = sampler(json!({ "mode": 1.0 }), &blips(), &[("in", "gate"), ("in2", "pitch")]);
    for (semitone, wanted) in [(2.0, 900.0), (2.0, 900.0), (1.0, 600.0)] {
        s.hold(&[1.0, semitone / 120.0]);
        near(hertz(&s.play(0.1)[0][500..4500]), wanted, 30.0);
        s.hold(&[0.0, 0.0]);
        s.play(0.3);
    }
}

#[test]
fn play_goes_through_all_slices_in_time() {
    let mut s = sampler(json!({ "mode": 1.0, "play": 1.0 }), &blips(), &[]);
    let played = s.play(3.0)[0].clone();
    for start in 0..8 {
        let from = start * SECOND / 4 + SECOND / 8;
        assert!(loud(&played[from..from + SECOND / 4]) > 0.1);
    }
    // Only the first one of all has an attack.
    for i in 100..SECOND {
        near(played[i], played[i + 2 * SECOND], 0.02);
    }
    s.set("play", 0.0);
    s.play(0.2);
    assert_eq!(loud(&s.play(0.5)[0]), 0.0);
}

#[test]
fn a_cloud_holds_a_sound_as_long_as_the_key() {
    let mut s = sampler(json!({ "mode": 2.0, "spread": 0.0, "travel": 0.0 }), &tone(440.0, 1.0), &[]);
    key(&mut s, 67, 127);
    s.play(1.0);
    let played = s.play(4.0);
    near(hertz(&played[0]), 659.3, 30.0);
    assert!(loud(&played[0]) > 0.1 && loud(&played[0]) < 0.7, "{}", loud(&played[0]));
    assert!(steepest(&played[0]) < 0.15);
    key(&mut s, 67, 0);
    s.play(0.2);
    assert_eq!(loud(&s.play(0.5)[0]), 0.0);
    // Spread puts the grains on both sides.
    s.set("spread", 100.0);
    key(&mut s, 60, 127);
    let [left, right] = [0, 1].map(|side| s.play(1.0)[side].clone());
    assert!(left.iter().zip(&right).any(|(l, r)| (l - r).abs() > 0.05));
}

#[test]
fn a_cloud_is_about_as_loud_at_every_setting() {
    for density in [0.0, 100.0] {
        for size in [0.02, 0.5] {
            let mut s = sampler(json!({ "mode": 2.0, "density": density, "size": size, "play": 1.0, "travel": 20.0 }), &tone(330.0, 2.0), &[]);
            s.play(0.5);
            let played = s.play(2.0);
            let most = played.iter().flatten().fold(0.0f32, |m, s| m.max(s.abs()));
            assert!(loud(&played[0]) > 0.04 && most < 2.0, "{density} {size}: {} {most}", loud(&played[0]));
        }
    }
}

#[test]
fn it_records_and_plays_that() {
    let mut s = sampler(json!({}), &[], &[("in", "in")]);
    assert_eq!(s.graph.trace("s sampler").next(), Some(0.0), "empty");
    key(&mut s, 60, 127);
    s.hold(&[0.25]);
    s.set("record", 1.0);
    assert_eq!(loud(&s.play(0.5)[0]), 0.0, "it is not heard meanwhile");
    assert_eq!(s.graph.trace("s sampler").next(), Some(2.0));
    s.set("record", 0.0);
    s.hold(&[0.0]);
    s.play(0.1);
    let trace: Vec<f32> = s.graph.trace("s sampler").collect();
    near(trace[1], 0.5, 0.01);
    near(trace[3 + 64 + 64 + 128], 0.25, 1e-3);
    assert_eq!(held(&s).main().tape.takes.load(std::sync::atomic::Ordering::Relaxed), 1);
    key(&mut s, 60, 127);
    near(s.play(0.2)[1][4000], 0.25, 1e-3);
}

#[test]
fn a_full_tape_stops_by_itself() {
    let mut s = sampler(json!({}), &[], &[("in", "in")]);
    s.hold(&[0.1]);
    s.set("record", 1.0);
    s.play(0.1);
    // Most of it at once, or this would take long.
    let tape = held(&s).main().tape.clone();
    (0..59 * SECOND).for_each(|_| tape.push([0.1; 2]));
    s.play(1.5);
    let trace: Vec<f32> = s.graph.trace("s sampler").collect();
    assert_eq!(trace[0], 1.0);
    near(trace[1], 60.0, 0.01);
}

#[test]
fn another_recording_takes_over_softly() {
    let mut s = sampler(json!({ "loop": 1.0 }), &tone(200.0, 1.0), &[]);
    key(&mut s, 60, 127);
    s.play(0.2);
    give(&s, &tone(500.0, 1.0));
    let played = &s.play(0.2)[0];
    assert!(steepest(played) < 0.04 && loud(&played[1000..]) == 0.0);
    key(&mut s, 60, 127);
    near(hertz(&s.play(0.5)[0]), 500.0, 5.0);
    let mut main = held(&s).main();
    let room = main.room();
    main.give(Arc::new(Tape::without(room, EMPTY)));
    drop(main);
    s.play(0.1);
    key(&mut s, 60, 127);
    assert_eq!(loud(&s.play(0.5)[0]), 0.0);
}

#[test]
fn more_keys_than_voices() {
    let mut s = sampler(json!({ "loop": 1.0, "mode": 0.0 }), &tone(100.0, 1.0), &[]);
    for note in 30..90 {
        key(&mut s, note, 100);
        s.play(0.002);
    }
    s.play(0.1);
    let sounding = s.graph.trace("s sampler").skip(3 + 64).step_by(2).take(32).filter(|at| *at >= 0.0).count();
    assert_eq!(sounding, 16);
    for note in 30..90 {
        key(&mut s, note, 0);
    }
    s.play(0.5);
    assert_eq!(loud(&s.play(0.1)[0]), 0.0);
}

#[test]
fn any_setting_is_finite() {
    let mut s = sampler(json!({}), &blips(), &[("in", "gate"), ("in2", "pitch")]);
    for i in 0..60u32 {
        let of = |k: u32, from: f64, to: f64| from + (to - from) * f64::from((i * 7919 + k * 104_729) % 101) / 100.0;
        let params = [
            ("mode", f64::from(i % 3)), ("start", of(1, 0.0, 100.0)), ("end", of(2, 0.0, 100.0)), ("cut", f64::from(i % 6)), ("slice", of(3, 0.0, 64.0)), ("position", of(4, 0.0, 100.0)), ("travel", of(5, -200.0, 200.0)), ("size", of(6, 0.01, 1.0)), ("density", of(7, 0.0, 100.0)), ("spread", of(8, 0.0, 100.0)), ("pitch", of(9, -24.0, 24.0)), ("loop", f64::from(i / 3 % 2)), ("shot", f64::from(i / 6 % 2)), ("reverse", f64::from(i / 12 % 2)), ("play", f64::from(i / 24 % 2)),
        ];
        params.iter().for_each(|(param, value)| s.set(param, *value));
        s.hold(&[(i % 2) as f32, 0.2]);
        key(&mut s, 20 + i as u8, 127);
        // `play` looks whether all of it is a number.
        s.play(0.3);
    }
}
