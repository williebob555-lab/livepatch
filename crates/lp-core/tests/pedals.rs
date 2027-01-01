//! Delay, Reverb and Looper, measured.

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
const RATE: u32 = 48_000;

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
    fn new(kind: &str, set: &[(&str, f64)]) -> Self {
        let kinds = Kinds::standard();
        let params: serde_json::Map<_, _> = set.iter().map(|(p, v)| (p.to_string(), json!(v))).collect();
        let patch: Patch = serde_json::from_value(json!({
            "format": "livepatch", "version": 2,
            "blocks": {
                "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1, 2] } },
                "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1, 2] } },
                "fx": { "kind": kind, "name": "Effect", "params": params },
            },
            "cables": {
                "1": { "from": { "block": "in", "port": "out" }, "to": { "block": "fx", "port": "in" } },
                "2": { "from": { "block": "fx", "port": "out" }, "to": { "block": "out", "port": "in" } },
            },
        }))
        .unwrap();
        let (graph, renderer) = Graph::new(RATE);
        let node = param_place(&patch, &kinds, "fx", if kind == "looper" { "play" } else { "on" }).unwrap().0;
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
    fn edit(&mut self, edit: Edit) {
        apply(&mut self.patch, &self.kinds, &[edit]).unwrap();
        self.wire();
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
fn decibels(samples: &[f32]) -> f64 {
    10.0 * power(samples).max(1e-20).log10()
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
fn second(samples: &[f32], from: f64, to: f64) -> &[f32] {
    &samples[(from * RATE as f64) as usize..(to * RATE as f64) as usize]
}
/// How often it goes up through 0 in a second.
fn hertz(samples: &[f32]) -> f64 {
    samples.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f64 * RATE as f64 / samples.len() as f64
}

#[test]
fn dry_or_off_they_change_nothing() {
    for kind in ["delay", "reverb", "looper", "wavefolder", "vowel", "shifter", "comb"] {
        let mut bench = Bench::new(kind, if kind == "looper" { &[] } else { &[("mix", 0.0)] });
        let played = bench.play(0.2, noise);
        for (i, sample) in played[1].iter().enumerate() {
            assert_eq!(*sample, noise(i as f64 / RATE as f64), "{kind}");
        }
        if kind != "looper" {
            let mut bench = Bench::new(kind, &[("on", 0.0)]);
            assert_eq!(bench.play(0.1, noise)[0][999], noise(999.0 / RATE as f64), "{kind} is off");
        }
    }
}

#[test]
fn echoes_come_when_they_should_and_get_quieter() {
    let mut delay = Bench::new("delay", &[("time", 0.25), ("repeats", 50.0), ("tone", 20_000.0), ("mix", 100.0)]);
    let played = &delay.play(1.1, |t| if t < 0.02 { tone(1000.0)(t) } else { 0.0 })[0];
    near(decibels(second(played, 0.0, 0.24)), -200.0, 1.0);
    let echo = |n: f64| decibels(second(played, 0.25 * n + 0.002, 0.25 * n + 0.018));
    near(echo(1.0), decibels(&(0..960).map(|i| tone(1000.0)(i as f64 / RATE as f64)).collect::<Vec<_>>()), 0.5);
    near(echo(2.0) - echo(1.0), -6.0, 0.3);
    near(echo(4.0) - echo(3.0), -6.0, 0.3);
}

/// When something begins after silence, in seconds.
fn begins(samples: &[f32]) -> Vec<f64> {
    let loud: Vec<usize> = samples.iter().enumerate().filter(|(_, s)| s.abs() > 0.003).map(|(i, _)| i).collect();
    loud.iter().enumerate().filter(|(k, i)| *k == 0 || **i - loud[k - 1] > 960).map(|(_, i)| *i as f64 / RATE as f64).collect()
}

#[test]
fn a_clock_sets_the_time_of_a_delay() {
    let mut delay = Bench::new("delay", &[("time", 0.1), ("repeats", 60.0), ("tone", 20_000.0), ("mix", 100.0), ("note", 7.0)]);
    let click = |at: f64| move |t: f64| if t >= at && t < at + 0.01 { tone(1000.0)(t) } else { 0.0 };
    let apart = |delay: &mut Bench| {
        delay.play(6.0, |_| 0.0);
        let at = delay.at as f64 / RATE as f64;
        begins(&delay.play(1.1, click(at))[0])
    };
    near(apart(&mut delay)[0], 0.1, 0.001);
    let clock = Block { kind: "sequencer".into(), ..delay.patch.blocks["fx"].clone() };
    delay.edit(Edit::AddBlock { id: "clock".into(), block: Block { params: serde_json::from_value(json!({ "tempo": 120.0 })).unwrap(), ..clock } });
    delay.edit(Edit::AddCable { id: "3".into(), cable: serde_json::from_value(json!({ "from": { "block": "clock", "port": "clockOut" }, "to": { "block": "fx", "port": "clock" } })).unwrap() });
    // Dotted eighths, triplets, and a quarter: four pulses are a beat.
    for (note, seconds) in [(7.0, 0.375), (3.0, 0.5 / 3.0), (8.0, 0.5)] {
        delay.turn("note", note);
        let heard = apart(&mut delay);
        println!("note {note}: {heard:?}");
        near(heard[0], seconds, 0.0005);
        near(heard[1], 2.0 * seconds, 0.0005);
    }
    // A pulse is a beat now, and a beat twice as long.
    delay.turn("pulses", 1.0);
    near(apart(&mut delay)[0], 0.125, 0.0005);
    // While it runs it stays in tune.
    delay.turn("repeats", 0.0);
    delay.play(1.0, tone(1000.0));
    near(hertz(&delay.play(4.0, tone(1000.0))[0]), 1000.0, 0.3);
    delay.edit(Edit::RemoveCable { id: "3".into() });
    near(apart(&mut delay)[0], 0.1, 0.001);
}

#[test]
fn a_delay_bends_and_never_clicks() {
    let mut delay = Bench::new("delay", &[("time", 0.5), ("repeats", 0.0), ("mix", 100.0)]);
    delay.play(1.0, tone(200.0));
    let calm = steepest(&delay.play(0.2, tone(200.0))[0]);
    for (time, repeats, wobble) in [(0.05, 0.0, 0.0), (1.5, 0.0, 0.0), (0.3, 0.0, 100.0)] {
        for (param, value) in [("time", time), ("repeats", repeats), ("wobble", wobble)] {
            delay.turn(param, value);
        }
        let played = delay.play(3.0, tone(200.0));
        assert!(steepest(&played[0]) < 1.9 * calm, "{} after {calm}", steepest(&played[0]));
    }
    // Everything that goes in stays in for ever, and still it is not too loud.
    delay.turn("repeats", 100.0);
    delay.turn("time", 0.02);
    let played = delay.play(10.0, |t| 3.0 * tone(200.0)(t));
    assert!(played[0].iter().all(|s| s.abs() <= 2.6));
}

#[test]
fn a_room_takes_as_long_as_it_says() {
    for (decay, size) in [(0.6, 20.0), (2.0, 45.0), (6.0, 100.0)] {
        let mut room = Bench::new("reverb", &[("decay", decay), ("size", size), ("tone", 20_000.0), ("mix", 100.0)]);
        room.play(1.0, |t| [220.0, 331.0, 487.0, 733.0, 1010.0].iter().map(|&hertz| tone(hertz)(t)).sum());
        let played = &room.play(decay, |_| 0.0)[0];
        let fallen = decibels(second(played, 0.1 * decay, 0.2 * decay)) - decibels(second(played, 0.6 * decay, 0.7 * decay));
        println!("decay {decay}: {fallen} dB in half of it");
        near(fallen, 30.0, 3.5);
    }
}

#[test]
fn a_room_is_as_loud_as_what_is_in_it_and_wide() {
    let mut room = Bench::new("reverb", &[("mix", 100.0)]);
    room.play(3.0, noise);
    let [left, right] = room.play(2.0, noise);
    let loud = decibels(&left) - decibels(&(0..96_000).map(|i| noise(i as f64 / RATE as f64)).collect::<Vec<_>>());
    println!("reverb of noise: {loud:.1} dB, right {:.1}", decibels(&right) - decibels(&left));
    near(loud, 0.0, 3.0);
    let both: f64 = left.iter().zip(&right).map(|(l, r)| (*l * *r) as f64).sum::<f64>() / left.len() as f64;
    assert!((both / (power(&left) * power(&right)).sqrt()).abs() < 0.35, "the two sides differ");
}

#[test]
fn what_is_frozen_stays() {
    let mut room = Bench::new("reverb", &[("mix", 100.0)]);
    room.play(1.0, noise);
    room.turn("freeze", 1.0);
    room.play(0.5, |_| 0.0);
    let first = room.play(1.0, |_| 0.0);
    room.play(20.0, noise);
    let later = room.play(1.0, |_| 0.0);
    near(decibels(&later[0]), decibels(&first[0]), 0.5);
    // Also its highs.
    let highs = |x: &[f32]| decibels(&x.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>());
    near(highs(&later[0]), highs(&first[0]), 0.7);
    room.turn("freeze", 0.0);
    room.play(6.0, |_| 0.0);
    assert!(decibels(&room.play(0.2, |_| 0.0)[0]) < -90.0);
}

/// A loop of one second with this in it.
fn looped(set: &[(&str, f64)], wave: impl Fn(f64) -> f32) -> Bench {
    let mut looper = Bench::new("looper", set);
    looper.turn("record", 1.0);
    looper.play(1.0, wave);
    looper.turn("record", 0.0);
    looper.play(0.02, |_| 0.0);
    looper
}

#[test]
fn a_loop_goes_round() {
    // It fits, so nothing is to be heard of where it closes.
    let mut looper = looped(&[("mix", 100.0)], tone(220.0));
    let played = looper.play(5.0, |_| 0.0);
    let round = second(&played[0], 1.0, 5.0);
    near(decibels(round), decibels(&(0..48_000).map(|i| tone(220.0)(i as f64 / RATE as f64)).collect::<Vec<_>>()), 0.2);
    assert!(steepest(round) < 0.3 * 220.0 * 6.3 / RATE as f32 * 1.5, "{}", steepest(round));
    looper.graph.set_metering(true);
    looper.play(0.1, |_| 0.0);
    let trace = looper.trace();
    assert_eq!(trace[0], 2.0);
    near(trace[2] as f64, 1.0, 0.01);
    assert!(trace[3..].iter().all(|b| (0.27..0.31).contains(b)), "{trace:?}");
    // Every round is as long as the recording: a click comes back in time.
    let mut looper = looped(&[("mix", 100.0)], |t| if (0.5..0.501).contains(&t) { 0.8 } else { 0.0 });
    let long = { looper.graph.set_metering(true); looper.play(0.01, |_| 0.0); looper.trace()[2] as f64 };
    let played = looper.play(4.0, |_| 0.0);
    let clicks: Vec<usize> = (1..played[0].len()).filter(|&i| played[0][i - 1] < 0.4 && played[0][i] >= 0.4).collect();
    assert_eq!(clicks.len(), 4, "{clicks:?}");
    clicks.windows(2).for_each(|w| near((w[1] - w[0]) as f64, long * RATE as f64, 1.0));
}

#[test]
fn a_loop_keeps_layers_and_forgets_them() {
    let mut looper = looped(&[("mix", 100.0)], tone(200.0));
    looper.turn("record", 1.0);
    looper.play(1.0, tone(1000.0));
    looper.turn("record", 0.0);
    looper.play(0.1, |_| 0.0);
    // Two tones as loud as each other.
    let one = decibels(&(0..48_000).map(|i| tone(200.0)(i as f64 / RATE as f64)).collect::<Vec<_>>());
    near(decibels(&looper.play(1.0, |_| 0.0)[0]), one + 3.0, 0.3);
    // The cable is pulled, and it plays on.
    looper.edit(Edit::RemoveCable { id: "1".into() });
    looper.play(0.2, |_| 0.0);
    near(decibels(&looper.play(1.0, |_| 0.0)[0]), one + 3.0, 0.3);
    looper.turn("keep", 50.0);
    looper.turn("record", 1.0);
    looper.play(2.0, |_| 0.0);
    looper.turn("record", 0.0);
    looper.play(0.1, |_| 0.0);
    near(decibels(&looper.play(1.0, |_| 0.0)[0]), one + 3.0 - 12.0, 0.8);
    looper.turn("clear", 1.0);
    looper.play(0.1, |_| 0.0);
    near(decibels(&looper.play(0.5, |_| 0.0)[0]), -200.0, 1.0);
}

#[test]
fn a_loop_changes_its_speed_and_its_ends_without_clicks() {
    let mut looper = looped(&[("mix", 100.0)], tone(300.0));
    looper.play(0.5, |_| 0.0);
    looper.turn("speed", 50.0);
    looper.play(0.1, |_| 0.0);
    near(hertz(&looper.play(2.0, |_| 0.0)[0]), 150.0, 3.0);
    looper.turn("speed", -200.0);
    looper.play(0.1, |_| 0.0);
    let back = looper.play(2.0, |_| 0.0);
    near(hertz(&back[0]), 600.0, 12.0);
    looper.turn("speed", 100.0);
    let mut most = 0.0f32;
    for (start, end) in [(20.0, 60.0), (70.0, 90.0), (50.0, 51.0), (90.0, 10.0), (100.0, 100.0), (0.0, 100.0)] {
        looper.turn("start", start);
        looper.turn("end", end);
        let played = looper.play(0.7, |_| 0.0);
        most = most.max(steepest(&played[0]));
        assert!(decibels(&played[0]) > -20.0, "it plays from {start} to {end}: {}", decibels(&played[0]));
    }
    // A tone of 300 Hz that is 0.3 loud climbs by 0.012 in a sample.
    assert!(most < 0.03, "{most}");
    // Stopped and started: from the beginning.
    looper.turn("play", 0.0);
    looper.play(0.1, |_| 0.0);
    near(decibels(&looper.play(0.2, |_| 0.0)[0]), -200.0, 1.0);
    looper.turn("play", 1.0);
    looper.play(0.05, |_| 0.0);
    looper.graph.set_metering(true);
    looper.play(0.01, |_| 0.0);
    near(looper.trace()[1] as f64, 0.06, 0.02);
}

#[test]
fn layers_at_any_speed_are_as_loud_as_what_came_in() {
    for speed in [50.0, 100.0, 150.0, -100.0] {
        let mut looper = looped(&[("mix", 100.0), ("speed", speed)], |_| 0.0);
        looper.turn("record", 1.0);
        let round = 100.0 / f64::abs(speed);
        looper.play(round, tone(200.0));
        looper.turn("record", 0.0);
        looper.play(0.1, |_| 0.0);
        let played = looper.play(2.0, |_| 0.0);
        println!("speed {speed}: {}", decibels(&played[0]));
        near(decibels(&played[0]), decibels(&(0..48_000).map(|i| tone(200.0)(i as f64 / RATE as f64)).collect::<Vec<_>>()), 0.6);
        near(hertz(&played[0]), 200.0, 5.0);
    }
}

#[test]
fn a_full_loop_goes_on_and_stays_in_bounds() {
    let mut looper = Bench::new("looper", &[("mix", 100.0), ("record", 1.0)]);
    looper.graph.set_metering(true);
    looper.play(61.0, |t| 3.0 * tone(100.0)(t));
    let trace = looper.trace();
    assert_eq!(trace[0], 4.0);
    near(trace[2] as f64, 60.0, 0.01);
    looper.turn("start", 99.0);
    let played = looper.play(5.0, |t| 3.0 * tone(100.0)(t));
    assert!(played[0].iter().all(|s| s.abs() <= 2.7));
}
