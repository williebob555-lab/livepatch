//! Speakers in a room, a Panner that knows where they are, and the same room on headphones.

#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;
use assert_no_alloc::assert_no_alloc;
use lp_core::compile::{Compiled, Effects, Endpoint, NOWHERE, compile, follow_rooms, param_place, traces, travel};
use lp_core::document::find_param;
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::{Value, json};
use std::f64::consts::TAU;

#[cfg(debug_assertions)]
#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const FRAMES: usize = 64;
/// Channels of the sound card, each way. The headphones are the last two.
const CARD: usize = 10;
const PHONES: usize = 8;

struct Bench {
    rate: u32,
    kinds: Kinds,
    patch: Patch,
    effects: Effects,
    graph: Graph,
    renderer: Renderer,
    at: usize,
}

fn compiled(patch: &Patch, kinds: &Kinds, effects: &mut Effects) -> Compiled {
    compile(patch, kinds, &Names::default(), effects, |_, endpoint| match endpoint {
        Endpoint::Hardware { channels, .. } => channels.iter().find(|c| **c != NOWHERE).copied(),
        _ => None,
    })
}

/// Speakers at these places, each with what else it has.
fn room(speakers: &[(&str, [f64; 3], Value)], params: Value) -> Value {
    let mut params = params;
    for (id, at, more) in speakers {
        for (name, v) in ["x", "y", "z"].iter().zip(at) {
            params[format!("mix.{id}/{name}")] = json!(v);
        }
        for (name, v) in more.as_object().into_iter().flatten() {
            params[format!("mix.{id}/{name}")] = v.clone();
        }
    }
    let mixes: Vec<_> = speakers.iter().map(|(id, ..)| json!({ "id": id, "channels": 1 })).collect();
    json!({ "kind": "speakers", "name": "Speakers", "mixes": mixes, "params": params })
}

impl Bench {
    /// What comes in goes through the Panner if there is one, and else right to the speakers.
    fn new(rate: u32, inputs: usize, room: Value, panner: Option<Value>, phones: bool) -> Self {
        let kinds = Kinds::standard();
        let all = |from: usize, count: usize| (from + 1..=from + count).collect::<Vec<_>>();
        let count = room["mixes"].as_array().unwrap().len();
        let mut patch = json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": all(0, inputs) } },
                "room": room,
                "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": all(0, count) } },
                "ears": { "kind": "hardware-out", "name": "Ears", "config": { "channels": all(PHONES, 2) } },
            },
            "cables": { "o": { "from": { "block": "room", "port": "out" }, "to": { "block": "out", "port": "in" } } },
        });
        let mut first = "room";
        if let Some(params) = panner {
            first = "p";
            patch["blocks"]["p"] = json!({ "kind": "panner", "name": "P", "params": params });
            patch["cables"]["p"] = json!({ "from": { "block": "p", "port": "out" }, "to": { "block": "room", "port": "in" } });
        }
        patch["cables"]["i"] = json!({ "from": { "block": "in", "port": "out" }, "to": { "block": first, "port": "in" } });
        if phones {
            patch["cables"]["e"] = json!({ "from": { "block": "room", "port": "phones" }, "to": { "block": "ears", "port": "in" } });
        }
        let patch: Patch = serde_json::from_value(patch).unwrap();
        let (mut graph, renderer) = Graph::new(rate);
        let mut effects = Effects::default();
        graph.set(compiled(&patch, &kinds, &mut effects).wiring).unwrap();
        graph.set_metering(true);
        Self { rate, kinds, patch, effects, graph, renderer, at: 0 }
    }

    fn turn(&mut self, block: &str, param: &str, value: f64) {
        self.patch.blocks.get_mut(block).unwrap().params.insert(param.into(), value);
        let (node, index) = param_place(&self.patch, &self.kinds, block, param).unwrap();
        let block = &self.patch.blocks[block];
        self.graph.move_param(&node, index, travel(block, param, find_param(&self.kinds, block, param).unwrap()), 0.0);
        follow_rooms(&self.patch, &self.kinds, &self.effects);
    }

    fn told(&self, block: &str) -> Vec<f32> {
        let node = traces(&self.patch, &self.kinds).into_iter().find(|(t, _)| t.block == block).unwrap().1;
        self.graph.trace(&node).collect()
    }

    fn play(&mut self, seconds: f64, wave: impl Fn(usize, f64) -> f64) -> Vec<Vec<f32>> {
        let mut played = vec![Vec::<f32>::new(); CARD];
        for _ in 0..(seconds * self.rate as f64) as usize / FRAMES {
            self.graph.poll();
            let mut sound = [[0.0f32; FRAMES]; CARD];
            for (c, sound) in sound.iter_mut().enumerate() {
                sound.iter_mut().enumerate().for_each(|(i, s)| *s = wave(c, (self.at + i) as f64 / self.rate as f64) as f32);
            }
            let mut out = [[0.0f32; FRAMES]; CARD];
            let to = out.each_mut().map(|c| c.as_mut_ptr());
            let from = sound.each_ref().map(|c| c.as_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, self.rate, &from, &to) });
            self.at += FRAMES;
            played.iter_mut().zip(&out).for_each(|(all, new)| all.extend(new));
        }
        assert!(played.iter().flatten().all(|s| s.is_finite()));
        played
    }
}

fn rms(sound: &[f32]) -> f64 {
    (sound.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / sound.len() as f64).sqrt()
}
fn decibels(a: f64, b: f64) -> f64 {
    20.0 * (a / b).log10()
}
fn near(is: f64, should: f64, by: f64, what: &str) {
    assert!((is - should).abs() <= by, "{what}: {is}, not {should}");
}
fn sine(hertz: f64) -> impl Fn(usize, f64) -> f64 + Copy {
    move |_, t| 0.25 * (t * hertz * TAU).sin()
}
fn quad() -> Vec<(&'static str, [f64; 3], Value)> {
    vec![("l", [-1.5, 1.5, 1.2], json!({})), ("r", [1.5, 1.5, 1.2], json!({})), ("a", [-1.5, -1.5, 1.2], json!({})), ("b", [1.5, -1.5, 1.2], json!({}))]
}
/// The largest step from one sample to the next one, against that of the sound itself.
fn click(sound: &[f32]) -> f64 {
    let bend = |w: &[f32]| f64::from(w[0] - 2.0 * w[1] + w[2]).abs();
    sound.windows(3).map(bend).fold(0.0, f64::max)
}

#[test]
fn each_channel_goes_to_its_speaker_unchanged() {
    let mut bench = Bench::new(48_000, 4, room(&quad(), json!({})), None, false);
    let wave = |c: usize, t: f64| 0.1 * (c + 1) as f64 * (t * 300.0 * TAU).sin();
    bench.play(0.3, wave);
    let start = bench.at;
    let out = bench.play(0.1, wave);
    for (c, out) in out.iter().take(4).enumerate() {
        for (i, s) in out.iter().enumerate() {
            near(f64::from(*s), wave(c, (start + i) as f64 / 48_000.0), 1e-5, "the sound");
        }
    }
    assert!(out[PHONES].iter().all(|s| *s == 0.0));
}

#[test]
fn near_speakers_wait_for_the_far_ones() {
    let speakers = [("l", [0.0, 3.43, 1.2], json!({})), ("r", [0.0, -1.715, 1.2], json!({}))];
    let mut bench = Bench::new(48_000, 2, room(&speakers, json!({})), None, false);
    bench.play(0.5, |_, _| 0.0);
    let start = bench.at as f64 / 48_000.0;
    let out = bench.play(0.1, |_, t| if (t - start - 0.01).abs() < 1e-6 { 0.5 } else { 0.0 });
    let peak = |c: usize| out[c].iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).map(|(i, s)| (i, *s)).unwrap();
    assert_eq!(peak(1).0 - peak(0).0, 240, "five milliseconds");
    near(f64::from(peak(1).1 / peak(0).1), 0.5, 1e-3, "half as far away and half as loud");
    bench.turn("room", "match", 0.0);
    bench.play(1.0, |_, _| 0.0);
    let start = bench.at as f64 / 48_000.0;
    let out = bench.play(0.1, |_, t| if (t - start - 0.01).abs() < 1e-6 { 0.5 } else { 0.0 });
    assert!(out[0] == out[1], "both play at once");
}

#[test]
fn the_bass_goes_to_the_subwoofer() {
    let speakers = [("l", [-1.5, 1.5, 1.2], json!({})), ("r", [1.5, 1.5, 1.2], json!({})), ("s", [0.0, 1.5, 1.2], json!({ "sub": 1.0 }))];
    let level = |hertz: f64, cross: f64| {
        let mut bench = Bench::new(48_000, 1, room(&speakers, json!({ "cross": cross, "match": 0.0 })), None, false);
        bench.play(0.4, sine(hertz));
        let out = bench.play(0.5, sine(hertz));
        let sum: Vec<f32> = (0..out[0].len()).map(|i| out[0][i] + out[1][i] + out[2][i]).collect();
        [rms(&out[0]), rms(&out[2]), rms(&sum)].map(|v| decibels(v, 0.25 / 2f64.sqrt()))
    };
    let [side, sub, _] = level(20.0, 80.0);
    assert!(side < -40.0, "{side}");
    near(sub, 6.0, 0.3, "the bass of both");
    let [side, sub, _] = level(1000.0, 80.0);
    near(side, 0.0, 0.1, "the rest stays");
    assert!(sub < -60.0, "{sub}");
    for hertz in [50.0, 80.0, 130.0] {
        near(level(hertz, 80.0)[2], 6.0, 0.2, "all together are whole");
    }
    let [side, sub, _] = level(40.0, 30.0);
    near(side, 0.0, 0.01, "switched off");
    assert!(sub < -100.0, "{sub}");
}

#[test]
fn a_panned_sound_comes_from_where_it_is() {
    let at = |x: f64, y: f64| {
        let mut bench = Bench::new(48_000, 1, room(&quad(), json!({ "width": 3.0, "depth": 3.0 })), Some(json!({ "x": x, "y": y })), false);
        bench.play(0.2, sine(500.0));
        let out = bench.play(0.2, sine(500.0));
        let each: Vec<f64> = (0..4).map(|c| rms(&out[c]) * 2f64.sqrt() / 0.25).collect();
        near(each.iter().map(|v| v * v).sum(), 1.0, 1e-2, "always as loud");
        each
    };
    let corner = at(100.0, 100.0);
    assert!(corner[1] > 0.999 && corner[0] < 0.01, "{corner:?}");
    let front = at(0.0, 100.0);
    near(front[0], front[1], 1e-3, "in the middle");
    assert!(front[0] > 0.69 && front[2] < 0.1, "{front:?}");
    at(0.0, 0.0).iter().for_each(|v| near(*v, 0.5, 1e-3, "all around"));
    let behind = at(-100.0, -100.0);
    assert!(behind[2] > 0.999, "{behind:?}");
}

#[test]
fn moving_speakers_and_sounds_does_not_click() {
    let mut bench = Bench::new(48_000, 2, room(&quad(), json!({})), Some(json!({ "x": -100.0 })), true);
    bench.play(0.3, sine(200.0));
    let still = click(&bench.play(0.1, sine(200.0)).concat());
    let mut worst = 0.0f64;
    let changes: [(&str, &str, f64); 9] = [("p", "x", 100.0), ("p", "y", -100.0), ("room", "mix.l/x", -1.0), ("room", "mix.a/mute", 1.0), ("room", "mix.b/solo", 1.0), ("room", "match", 0.0), ("room", "mix.r/sub", 1.0), ("room", "seatY", 1.0), ("room", "echo", 90.0)];
    for (block, param, value) in changes {
        bench.turn(block, param, value);
        for out in bench.play(0.08, sine(200.0)) {
            let now = click(&out);
            assert!(now < still * 8.0 + 2e-3, "{param}: {now} after {still}");
            worst = worst.max(now);
        }
    }
    println!("still {still}, worst {worst}");
}

#[test]
fn subwoofers_are_left_out_by_the_panner() {
    let mut speakers = quad();
    speakers.insert(1, ("s", [0.0, 1.5, 0.3], json!({ "sub": 1.0 })));
    let mut bench = Bench::new(48_000, 1, room(&speakers, json!({ "cross": 30.0 })), Some(json!({ "x": 0.0, "y": 60.0 })), false);
    bench.play(0.2, sine(500.0));
    let out = bench.play(0.2, sine(500.0));
    assert!(rms(&out[1]) < 1e-6 && rms(&out[2]) > 0.05);
}

#[test]
fn headphones_hear_where_a_speaker_is() {
    for rate in [44_100, 96_000] {
        let ears = |x: f64, y: f64, hertz: f64| {
            let speakers = [("l", [x, y, 1.2], json!({}))];
            let mut bench = Bench::new(rate, 1, room(&speakers, json!({ "echo": 0.0, "width": 6.0, "depth": 6.0 })), None, true);
            bench.play(0.3, sine(hertz));
            let out = bench.play(0.2, sine(hertz));
            [rms(&out[PHONES]), rms(&out[PHONES + 1])].map(|v| decibels(v, 0.25 / 2f64.sqrt()))
        };
        for hertz in [300.0, 3000.0] {
            let [left, right] = ears(0.0, 2.0, hertz);
            near(left, right, 0.05, "in front it is the same");
            assert!((-9.0..6.0).contains(&left), "{left} at {hertz}");
        }
        let [left, right] = ears(2.0, 0.0, 4000.0);
        assert!(right > left + 10.0, "on the right: {left} {right}");
        let [left, right] = ears(-2.0, 0.0, 4000.0);
        assert!(left > right + 10.0, "on the left: {left} {right}");
        // The ear that is turned away hears it later.
        let speakers = [("l", [2.0, 0.0, 1.2], json!({}))];
        let mut bench = Bench::new(rate, 1, room(&speakers, json!({ "echo": 0.0 })), None, true);
        bench.play(0.3, |_, _| 0.0);
        let start = bench.at as f64 / rate as f64;
        let out = bench.play(0.05, |_, t| if t >= start + 0.005 { 0.25 * ((t - start - 0.005) * 500.0 * TAU).sin() } else { 0.0 });
        let first = |c: usize| out[c].iter().position(|s| s.abs() > 0.004).unwrap() as f64 / rate as f64 * 1e3;
        let apart = first(PHONES) - first(PHONES + 1);
        assert!((0.5..1.0).contains(&apart), "{apart} ms");
        assert!(first(PHONES + 1) < 5.0 + 1.0, "no delay worth speaking of: {}", first(PHONES + 1));
    }
}

#[test]
fn a_test_sound_plays_once_from_one_speaker() {
    let mut bench = Bench::new(48_000, 1, room(&quad(), json!({ "test": 2.0 })), None, false);
    assert!(rms(&bench.play(0.3, |_, _| 0.0).concat()) == 0.0, "not by itself");
    for (value, speaker) in [(3.0, 2), (35.0, 2), (1.0, 0)] {
        bench.turn("room", "test", value);
        let out = bench.play(1.0, |_, _| 0.0);
        for (c, out) in out.iter().enumerate() {
            let loud = rms(out);
            assert!(if c == speaker { (0.01..0.2).contains(&loud) } else { loud == 0.0 }, "{value}: {loud} in {c}");
        }
        assert_eq!(bench.told("room")[0], speaker as f32 + 1.0);
        assert!(rms(&bench.play(1.0, |_, _| 0.0)[speaker][40_000..]) == 0.0, "it ends");
    }
}

#[test]
fn a_speaker_without_an_output_leads_nowhere() {
    let kinds = Kinds::standard();
    let patch = |channels: Value| -> Patch {
        serde_json::from_value(json!({ "format": "livepatch", "version": 2, "cables": {}, "blocks": { "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": channels } } } })).unwrap()
    };
    let found = |channels: Value| compiled(&patch(channels), &kinds, &mut Effects::default()).endpoints.into_values().next().map(|(_, e)| e);
    let Some(Endpoint::Hardware { channels, .. }) = found(json!([3, 0, 4])) else { panic!() };
    assert_eq!(channels, [2, NOWHERE, 3]);
    assert!(found(json!([0, 0])).is_none());
}

/// Not a test of right or wrong: `cargo test --release --test surround cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn cost() {
    let speakers: Vec<_> = (0..12).map(|i| (["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"][i], [(i as f64).cos() * 2.0, (i as f64).sin() * 2.0, 1.2], json!({}))).collect();
    for phones in [false, true] {
        let mut room = room(&speakers, json!({}));
        room["mixes"].as_array_mut().unwrap().truncate(8);
        let mut bench = Bench::new(96_000, 1, room, Some(json!({})), phones);
        bench.play(0.5, sine(200.0));
        let start = std::time::Instant::now();
        bench.play(3.0, sine(200.0));
        println!("phones {phones}: {:.1}% of one core", start.elapsed().as_secs_f64() / 3.0 * 100.0);
    }
}
