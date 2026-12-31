//! The modules of the synthesizer, measured, and one voice made of them.

use lp_core::compile::{Effects, Endpoint, compile, travel};
use lp_core::document::{find_param, fit};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Midi, Renderer};
use lp_protocol::*;
use serde_json::{Value, json};

const FRAMES: usize = 64;
const RATE: u32 = 48_000;

/// A patch whose cables are `from.port > to.port`, with `~3` for a wireless module on channel 3. What goes into `out.1`, `out.2`… is recorded.
struct Bench {
    graph: Graph,
    renderer: Renderer,
    outs: usize,
}

impl Bench {
    fn new(blocks: Value, cables: &[&str]) -> Self {
        let kinds = Kinds::standard();
        let mut patch = json!({ "format": "livepatch", "version": 2, "blocks": blocks, "cables": {} });
        let mut outs = 0;
        for (i, cable) in cables.iter().enumerate() {
            let (from, to) = cable.split_once(" > ").unwrap();
            let jack = |text: &str| {
                let (block, port) = text.split_once('.').unwrap();
                json!({ "block": block, "port": port })
            };
            let loose = json!({ "loose": { "x": 0, "y": 0 } });
            if let Some((channel, from, to)) = to.strip_prefix('~').map(|c| (c, jack(from), loose.clone())).or_else(|| from.strip_prefix('~').map(|c| (c, loose.clone(), jack(to)))) {
                patch["cables"][i.to_string()] = json!({ "from": from, "to": to, "wireless": channel.parse::<u32>().unwrap() });
                continue;
            }
            let to = if to.starts_with("out") {
                outs += 1;
                let id = format!("out{outs}");
                patch["blocks"][&id] = json!({ "kind": "hardware-out", "name": id, "config": { "channels": [outs] } });
                json!({ "block": id, "port": "in" })
            } else {
                jack(to)
            };
            patch["cables"][i.to_string()] = json!({ "from": jack(from), "to": to });
        }
        let patch: Patch = serde_json::from_value(patch).unwrap();
        let (patch, lost) = fit(patch, &kinds).unwrap();
        assert!(lost.is_empty(), "{lost:?}");
        let (mut graph, renderer) = Graph::new(RATE);
        let wiring = compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        })
        .wiring;
        for (id, block) in &patch.blocks {
            for (param, value) in &block.params {
                assert_eq!(travel(block, param, find_param(&kinds, block, param).unwrap()), find_param(&kinds, block, param).unwrap().to_travel(*value) as f32, "{id}");
            }
        }
        graph.set(wiring).unwrap();
        Self { graph, renderer, outs }
    }

    fn send(&mut self, bytes: [u8; 3]) {
        self.renderer.midi_arrives(0, Midi { at: 0, bytes });
    }

    fn play(&mut self, seconds: f64) -> Vec<Vec<f32>> {
        let mut played = vec![Vec::<f32>::new(); self.outs];
        for _ in 0..(seconds * RATE as f64) as usize / FRAMES {
            self.graph.poll();
            let mut out = vec![[0.0f32; FRAMES]; self.outs];
            let to: Vec<_> = out.iter_mut().map(|c| c.as_mut_ptr()).collect();
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { self.renderer.process(FRAMES, RATE, &[], &to) };
            played.iter_mut().zip(&out).for_each(|(all, new)| all.extend(new));
        }
        assert!(played.iter().flatten().all(|s| s.is_finite()));
        played
    }
}

/// What a voice hears when the keyboard on the bench plays the keys, each for a while.
#[test]
fn a_keyboard_on_the_bench_plays() {
    let port = lp_core::midi::port_of("k");
    let of = |octave: f64, hold: f64| {
        let blocks = json!({
            "k": { "kind": "keyboard", "name": "K", "params": { "octave": octave, "hold": hold } },
        });
        Bench::new(blocks, &["k.pitch > out", "k.gate > out", "k.velocity > out"])
    };
    let last = |out: &[Vec<f32>]| out.iter().map(|c| (c[c.len() - 1] * 1000.0).round() / 1000.0).collect::<Vec<_>>();
    let shut = |gate: &[f32]| gate.iter().filter(|s| **s == 0.0).count();

    let mut b = of(1.0, 0.0);
    b.graph.play(port, [0x90, 57, 127]);
    assert_eq!(last(&b.play(0.1)), [0.075, 1.0, 1.0], "A is 9 semitones above the C, and the octave is added");
    b.graph.set_param("k keyboard", 0, 0.0);
    b.graph.play(port, [0x80, 57, 0]);
    assert_eq!(last(&b.play(0.1))[1], 0.0, "it ends also when the octave has changed meanwhile");
    // Both ends of a click in one cycle.
    b.graph.play(port, [0x90, 60, 64]);
    b.graph.play(port, [0x80, 60, 0]);
    let open = b.play(0.1)[1].iter().filter(|s| **s == 1.0).count();
    assert!((900..1100).contains(&open), "{open}");

    let mut b = of(0.0, 1.0);
    let click = |b: &mut Bench, key: u8| {
        b.graph.play(port, [0x90, key, 100]);
        b.play(0.05);
        b.graph.play(port, [0x80, key, 0]);
        b.play(0.05)
    };
    assert_eq!(last(&click(&mut b, 60))[..2], [0.0, 1.0], "held after the hand is gone");
    b.graph.play(port, [0x90, 72, 100]);
    let out = b.play(0.05);
    assert_eq!(last(&out)[..2], [0.1, 1.0], "the next takes its place");
    assert!((20..80).contains(&shut(&out[1])), "and begins anew: {}", shut(&out[1]));
    b.graph.play(port, [0x80, 72, 0]);
    b.play(0.05);
    assert_eq!(last(&click(&mut b, 72))[1], 0.0, "the same key ends it");
    click(&mut b, 60);
    b.graph.set_param("k keyboard", 2, 0.0);
    assert_eq!(last(&b.play(0.1))[1], 0.0, "and so does the switch");
}

#[test]
fn midi_goes_through_a_cable() {
    let port = lp_core::midi::port_of("k");
    let blocks = json!({ "k": { "kind": "keyboard", "name": "K" }, "m": { "kind": "midi-in", "name": "M" } });
    let mut b = Bench::new(blocks.clone(), &["k.midi > m.midi", "m.pitch > out", "m.gate > out"]);
    b.graph.play(port, [0x90, 72, 100]);
    b.send([0x90, 48, 100]);
    let out = b.play(0.1);
    assert_eq!([out[0].last(), out[1].last()], [Some(&0.1), Some(&1.0)], "the cable takes the place of other keyboards");
    let mut b = Bench::new(blocks, &["m.pitch > out", "m.gate > out"]);
    b.graph.play(port, [0x90, 72, 100]);
    assert_eq!(b.play(0.1)[1].last(), Some(&0.0), "without one nothing gets there");
    b.send([0x90, 48, 100]);
    assert_eq!(b.play(0.1)[0].last(), Some(&-0.1));
}

fn peak(sound: &[f32]) -> f32 {
    sound.iter().fold(0.0, |peak, s| peak.max(s.abs()))
}

/// From the first to the last time that it goes up through 0.
fn hertz(sound: &[f32]) -> f64 {
    let ups: Vec<f64> = (1..sound.len()).filter(|&i| sound[i - 1] < 0.0 && sound[i] >= 0.0).map(|i| i as f64 - (sound[i] / (sound[i] - sound[i - 1])) as f64).collect();
    (ups.len() - 1) as f64 * RATE as f64 / (ups[ups.len() - 1] - ups[0])
}

/// How loud one frequency is.
fn tone(sound: &[f32], hertz: f64) -> f64 {
    let (mut re, mut im, mut all) = (0.0, 0.0, 0.0);
    for (i, s) in sound.iter().enumerate() {
        let share = i as f64 / sound.len() as f64;
        let window = 0.42 - 0.5 * (std::f64::consts::TAU * share).cos() + 0.08 * (2.0 * std::f64::consts::TAU * share).cos();
        let a = std::f64::consts::TAU * hertz * i as f64 / RATE as f64;
        (re, im, all) = (re + *s as f64 * window * a.cos(), im + *s as f64 * window * a.sin(), all + window);
    }
    2.0 * (re * re + im * im).sqrt() / all
}

fn near(is: f64, wanted: f64, within: f64) {
    assert!((is - wanted).abs() <= within, "{is} is not {wanted}");
}

#[test]
fn a_key_plays_its_pitch() {
    let mut bench = Bench::new(json!({ "midi": { "kind": "midi-in", "name": "Keys" }, "osc": { "kind": "oscillator", "name": "Osc" } }), &["midi.pitch > osc.pitch", "osc.sine > out", "osc.triangle > out", "osc.saw > out", "osc.pulse > out"]);
    for key in [33u8, 60, 69, 96] {
        bench.send([0x90, key, 100]);
        bench.play(0.1);
        for (shape, wave) in bench.play(0.5).iter().enumerate() {
            let wanted = 440.0 * 2f64.powf((f64::from(key) - 69.0) / 12.0);
            // A tenth of a cent for the sine, whose way through 0 is where it should be.
            near(1200.0 * (hertz(wave) / wanted).log2(), 0.0, if shape == 0 { 0.1 } else { 1.0 });
            assert!((0.42..0.56).contains(&peak(wave)), "shape {shape} at key {key}: {}", peak(wave));
        }
    }
    bench.send([0xE0, 0x7F, 0x7F]);
    bench.play(0.1);
    near(1200.0 * (hertz(&bench.play(0.5)[0]) / (2093.0045 * 2f64.powf(2.0 / 12.0))).log2(), 0.0, 1.0);
}

#[test]
fn high_notes_stay_clean() {
    // 5 kHz: overtones above 24 kHz would fold back to 23, 18, 13, 8 and 3 kHz and so on.
    let mut bench = Bench::new(json!({ "osc": { "kind": "oscillator", "name": "Osc", "params": { "frequency": 4_100.0 } } }), &["osc.triangle > out", "osc.saw > out", "osc.pulse > out"]);
    bench.play(0.1);
    for (wave, most) in bench.play(0.5).iter().zip([-40.0, -25.0, -25.0]) {
        // What the overtones from 7 on fold back to, all below 20 kHz, against the note itself.
        let note = tone(wave, 4_100.0);
        for overtone in 7..12 {
            let decibels = 20.0 * (tone(wave, 48_000.0 - 4_100.0 * f64::from(overtone)) / note).log10();
            assert!(decibels < most, "overtone {overtone} at {decibels} dB");
        }
    }
}

#[test]
fn the_newest_key_sounds_and_the_gate_opens_again() {
    let mut bench = Bench::new(json!({ "midi": { "kind": "midi-in", "name": "Keys" } }), &["midi.pitch > out", "midi.gate > out", "midi.velocity > out", "midi.mod > out"]);
    let now = |bench: &mut Bench| bench.play(0.05).iter().map(|c| c[c.len() - 1]).collect::<Vec<_>>();
    assert_eq!(now(&mut bench), [0.0; 4]);
    bench.send([0x90, 72, 127]);
    assert_eq!(now(&mut bench)[..3], [0.1, 1.0, 1.0]);
    bench.send([0x90, 48, 127]);
    let gate = bench.play(0.05).remove(1);
    assert!(gate[0] == 0.0 && gate[47] == 0.0 && gate[60] == 1.0, "shut for a millisecond");
    assert_eq!(now(&mut bench)[0], -0.1);
    bench.send([0x80, 48, 0]);
    assert_eq!(now(&mut bench)[..2], [0.1, 1.0], "back to the key that is still down");
    // With the pedal it sounds on.
    bench.send([0xB0, 64, 127]);
    bench.send([0x90, 72, 0]);
    assert_eq!(now(&mut bench)[1], 1.0);
    bench.send([0xB0, 64, 0]);
    assert_eq!(now(&mut bench)[1], 0.0);
    bench.send([0xB0, 1, 127]);
    near(now(&mut bench)[3] as f64, 1.0, 1e-3);
}

#[test]
fn an_envelope_takes_the_time_on_its_knobs() {
    let params = json!({ "attack": 0.1, "decay": 0.2, "sustain": 50.0, "release": 0.4 });
    let mut bench = Bench::new(json!({ "midi": { "kind": "midi-in", "name": "Keys" }, "env": { "kind": "envelope", "name": "Env", "params": params } }), &["midi.gate > env.gate", "env.out > out"]);
    bench.play(0.05);
    bench.send([0x90, 60, 100]);
    let up = bench.play(1.0).remove(0);
    let seconds = |i: usize| i as f64 / RATE as f64;
    let top = up.iter().position(|s| *s >= 1.0).unwrap();
    near(seconds(top), 0.1, 0.002);
    near(seconds(up.iter().skip(top).position(|s| *s <= 0.501).unwrap()), 0.2, 0.04);
    assert_eq!(up[up.len() - 1], 0.5);
    bench.send([0x80, 60, 0]);
    let down = bench.play(1.0).remove(0);
    near(seconds(down.iter().position(|s| *s <= 0.0).unwrap()), 0.4, 0.09);
}

#[test]
fn a_filter_cuts_follows_and_sings() {
    let filter = |params: Value| json!({ "osc": { "kind": "oscillator", "name": "Osc" }, "f": { "kind": "filter", "name": "F", "params": params }, "midi": { "kind": "midi-in", "name": "Keys" } });
    let cables = ["osc.sine > f.in", "midi.pitch > f.pitch", "f.out > out"];
    let loud = |cutoff: f64| {
        let mut bench = Bench::new(filter(json!({ "cutoff": cutoff })), &cables);
        bench.play(0.2);
        20.0 * tone(&bench.play(0.3)[0], 261.625_565).log10()
    };
    let open = loud(20_000.0);
    near(open, -6.5, 1.0);
    // 24 dB for an octave, once far enough.
    near(loud(65.4) - loud(32.7), 24.0, 1.0);
    // Without anything going in, it sings at its cutoff, and a key an octave up moves it there.
    let mut bench = Bench::new(filter(json!({ "cutoff": 500.0, "resonance": 100.0 })), &cables[1..]);
    bench.play(1.0);
    let song = bench.play(0.5).remove(0);
    assert!((0.1..1.0).contains(&peak(&song)), "{}", peak(&song));
    near(1200.0 * (hertz(&song) / 500.0).log2(), 0.0, 30.0);
    bench.send([0x90, 72, 100]);
    bench.play(0.5);
    near(1200.0 * (hertz(&bench.play(0.5)[0]) / 1000.0).log2(), 0.0, 30.0);
}

#[test]
fn an_lfo_turns_and_steps() {
    let mut bench = Bench::new(json!({ "lfo": { "kind": "lfo", "name": "LFO", "params": { "rate": 10.0 } } }), &["lfo.sine > out", "lfo.triangle > out", "lfo.square > out", "lfo.random > out"]);
    let waves = bench.play(1.0);
    near(hertz(&waves[0]), 10.0, 0.01);
    for wave in &waves[..3] {
        near(peak(wave) as f64, 0.5, 0.001);
    }
    // The first value is the middle, then there are nine others.
    let mut values: Vec<u32> = waves[3][1000..].iter().map(|s| s.to_bits()).collect();
    values.dedup();
    assert!((9..=11).contains(&values.len()), "{}", values.len());
}

/// Keyboard, oscillator, filter, amplifier, with an envelope on the last two.
fn voice() -> Bench {
    let blocks = json!({
        "midi": { "kind": "midi-in", "name": "Keys", "params": { "glide": 0.04 } },
        "osc": { "kind": "oscillator", "name": "Osc", "params": { "pwmAmount": 60.0 } },
        "lfo": { "kind": "lfo", "name": "LFO", "params": { "rate": 0.4 } },
        "env": { "kind": "envelope", "name": "Env", "params": { "attack": 0.003, "decay": 0.35, "sustain": 25.0, "release": 0.35 } },
        "f": { "kind": "filter", "name": "Filter", "params": { "cutoff": 220.0, "resonance": 62.0, "drive": 6.0, "amount": 45.0 } },
        "vca": { "kind": "vca", "name": "VCA" },
    });
    Bench::new(blocks, &["midi.pitch > osc.pitch", "midi.pitch > f.pitch", "midi.gate > env.gate", "lfo.triangle > osc.pwm", "osc.saw > f.in", "osc.pulse > f.in", "env.out > f.cv", "env.out > vca.cv", "f.out > vca.in", "vca.out > out"])
}

#[test]
fn a_voice_is_silent_until_a_key_is_pressed() {
    let mut bench = voice();
    assert!(peak(&bench.play(0.5)[0]) < 1e-5);
    bench.send([0x90, 45, 100]);
    let note = bench.play(0.5).remove(0);
    assert!((0.1..1.0).contains(&peak(&note)), "{}", peak(&note));
    bench.send([0x80, 45, 0]);
    bench.play(0.6);
    assert!(peak(&bench.play(0.2)[0]) < 1e-5);
}

#[test]
fn gain_and_mix_add_up_what_goes_in() {
    let blocks = |params: Value, gain: f64| json!({
        "o": { "kind": "oscillator", "name": "O" }, "mix": { "kind": "mix", "name": "Mix", "params": params },
        "g": { "kind": "gain", "name": "Gain", "params": { "gain": gain } },
    });
    let sounds = |params: Value, gain: f64, cables: &[&str]| peak(&Bench::new(blocks(params, gain), cables).play(0.3)[0][4000..]);
    let near = |is: f32, should: f32| assert!((is - should).abs() < 0.01, "{is}, not {should}");
    let plain = sounds(json!({}), 0.0, &["o.sine > out"]);
    assert!(plain > 0.4);
    near(sounds(json!({}), 0.0, &["o.sine > g.in", "g.out > out"]), plain);
    near(sounds(json!({}), 6.0206, &["o.sine > g.in", "g.out > out"]), 2.0 * plain);
    near(sounds(json!({}), -60.0, &["o.sine > g.in", "g.out > out"]), 0.0);
    near(sounds(json!({}), 0.0, &["o.sine > g.in", "o.saw > g.in", "g.out > mix.in1", "o.sine > mix.in2", "o.saw > mix.in3", "mix.out > out"]), 2.0 * sounds(json!({}), 0.0, &["o.sine > g.in", "o.saw > g.in", "g.out > out"]));
    near(sounds(json!({}), 0.0, &["o.sine > mix.in1", "o.sine > mix.in3", "mix.out > out"]), 2.0 * plain);
    near(sounds(json!({ "level2": -100.0 }), 0.0, &["o.sine > mix.in1", "o.sine > mix.in2", "mix.out > out"]), 0.0);
    near(sounds(json!({ "level1": -50.0 }), 0.0, &["o.sine > mix.in1", "mix.out > out"]), 0.5 * plain);
}

/// Writes a tune to the file named in `TUNE`, as raw 32 bit floats: `TUNE=/tmp/tune.f32 cargo test -p lp-core --test synth tune`.
#[test]
fn control_goes_through_the_air_unchanged() {
    let blocks = || json!({
        "midi": { "kind": "midi-in", "name": "Keys" }, "osc": { "kind": "oscillator", "name": "Osc" },
        "env": { "kind": "envelope", "name": "Env" }, "vca": { "kind": "vca", "name": "VCA" },
    });
    let ends = ["osc.saw > out", "env.out > out", "vca.out > out"];
    let mut wired = Bench::new(blocks(), &[&["midi.pitch > osc.pitch", "midi.gate > env.gate", "env.out > vca.cv", "osc.saw > vca.in"][..], &ends].concat());
    let mut air = Bench::new(
        blocks(),
        &[&["midi.pitch > ~1", "~1 > osc.pitch", "midi.gate > ~2", "~2 > env.gate", "env.out > ~3", "~3 > vca.cv", "osc.saw > ~4", "~4 > vca.in"][..], &ends].concat(),
    );
    for key in [33u8, 96] {
        for bytes in [[0x90, key, 100], [0x80, key, 0]] {
            wired.send(bytes);
            air.send(bytes);
            let (a, b) = (wired.play(0.2), air.play(0.2));
            assert!(peak(&a[2]) > 0.05);
            for (a, b) in a.iter().zip(&b) {
                let far = a.iter().zip(b).fold(0.0f32, |far, (a, b)| far.max((a - b).abs()));
                assert!(far < 1e-6, "{far}");
            }
        }
    }
}

#[test]
fn tune() {
    let Ok(to) = std::env::var("TUNE") else { return };
    let mut bench = voice();
    let mut sound = Vec::new();
    for round in 0..4 {
        for (i, key) in [33u8, 45, 40, 48, 33, 52, 43, 45].into_iter().enumerate() {
            let key = key + [0, 0, 5, 3][round];
            bench.send([0x90, key, 100]);
            sound.extend(bench.play(if i % 3 == 0 { 0.17 } else { 0.1 }).remove(0));
            bench.send([0x80, key, 0]);
            sound.extend(bench.play(if i % 3 == 0 { 0.05 } else { 0.12 }).remove(0));
        }
    }
    sound.extend(bench.play(0.8).remove(0));
    std::fs::write(to, sound.iter().flat_map(|s| s.to_le_bytes()).collect::<Vec<_>>()).unwrap();
}

fn compiled(patch: Value) -> lp_core::compile::Compiled {
    let kinds = Kinds::standard();
    let (patch, _) = fit(serde_json::from_value(patch).unwrap(), &kinds).unwrap();
    compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, _| Some(0))
}

#[test]
fn a_synth_runs_by_itself_only_where_it_is_heard() {
    let patch = |to: &str| json!({ "format": "livepatch", "version": 2, "blocks": {
        "o": { "kind": "oscillator", "name": "O" }, "v": { "kind": "vca", "name": "V" }, "out": { "kind": to, "name": "Out" },
    }, "cables": { "1": { "from": { "block": "o", "port": "saw" }, "to": { "block": "v", "port": "in" } }, "2": { "from": { "block": "v", "port": "out" }, "to": { "block": "out", "port": "in" } } } });
    assert!(compiled(patch("hardware-out")).awake);
    // An app that records brings its own reason to run.
    assert!(!compiled(patch("app-out")).awake);
}

#[test]
fn blocks_hear_the_keyboard_they_are_set_to() {
    let midi = |keyboard: &str| json!({ "kind": "midi-in", "name": "M", "config": { "keyboard": keyboard } });
    let compiled = compiled(json!({ "format": "livepatch", "version": 2, "blocks": { "a": midi("x"), "b": midi(""), "c": midi("x") }, "cables": {} }));
    assert_eq!(compiled.keyboards, ["x", ""]);
    let port = |id: &str| compiled.wiring.edges[&format!("keys of {id}")].from.0.clone();
    assert_eq!([port("a"), port("b"), port("c")], ["a keyboard 0", "b keyboard 1", "c keyboard 0"]);
}

/// Where a gate opens, in samples.
fn openings(gate: &[f32]) -> Vec<usize> {
    (0..gate.len()).filter(|&i| gate[i] > 0.5 && (i == 0 || gate[i - 1] <= 0.5)).collect()
}
fn volts(cv: f32) -> f32 {
    (cv * 10_000.0).round() / 1000.0
}

#[test]
fn a_sequencer_plays_its_steps_in_time() {
    // At 150 beats a minute a step is a tenth of a second.
    let of = |more: Value| {
        let mut params = json!({ "tempo": 150, "steps": 4, "gate": 25, "note1": 0, "note2": 12, "note3": -12, "note4": 24 });
        params.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        let mut b = Bench::new(json!({ "s": { "kind": "sequencer", "name": "S", "params": params } }), &["s.pitch > out", "s.gate > out", "s.clockOut > out"]);
        b.play(1.0)
    };
    let out = of(json!({}));
    let at = openings(&out[1]);
    assert_eq!(at.len(), 10);
    // What is new in a patch fades in, which delays the first a little.
    at.iter().enumerate().skip(1).for_each(|(i, a)| assert!(a.abs_diff(i * 4800) <= 1, "{at:?}"));
    assert_eq!(at.iter().map(|a| volts(out[0][a + 10])).collect::<Vec<_>>()[..5], [0.0, 1.0, -1.0, 2.0, 0.0]);
    let open = out[1].iter().filter(|g| **g > 0.5).count();
    assert!(open.abs_diff(12_000) < 200, "a quarter of the time: {open}");
    assert_eq!(openings(&out[2])[1..], at[1..], "the clock goes along");

    let out = of(json!({ "on2": 0 }));
    let at = openings(&out[1]);
    assert_eq!(at.len(), 7, "a rest has no gate: {at:?}");
    assert_eq!(volts(out[0][4800 + 100]), 0.0, "and the pitch stays");
    assert_eq!(openings(&of(json!({ "gate": 100 }))[1]).len(), 1, "one step goes into the next");
    assert_eq!(openings(&of(json!({ "gate": 100, "on1": 0 }))[1]).len(), 3, "until a rest");
    let out = of(json!({ "glide": 0.05 }));
    assert!((0.4..0.6).contains(&volts(out[0][4800 + 1200])), "{}", volts(out[0][4800 + 1200]));
    assert_eq!(volts(out[0][4800 + 2450]), 1.0);
    assert_eq!(peak(&of(json!({ "run": 0 }))[1]), 0.0);
}

#[test]
fn a_sequencer_follows_another_clock() {
    // The LFO's square is up for the first half of each round. The second sequencer resets the first after three steps.
    let blocks = json!({
        "l": { "kind": "lfo", "name": "L", "params": { "rate": 10 } },
        "s": { "kind": "sequencer", "name": "S", "params": { "gate": 50, "note1": 0, "note2": 12, "note3": -12, "note4": 24 } },
        "r": { "kind": "sequencer", "name": "R", "params": { "steps": 3, "on2": 0, "on3": 0 } },
    });
    let cables = ["l.square > s.clock", "s.pitch > out", "s.gate > out", "l.square > r.clock"];
    let mut b = Bench::new(blocks.clone(), &cables);
    let out = b.play(1.05);
    let at = openings(&out[1]);
    assert_eq!(at.len(), 11, "{at:?}");
    at[1..].windows(2).for_each(|w| assert!((w[1] - w[0]).abs_diff(4800) < 4, "{at:?}"));
    let long = out[1][at[3]..at[4]].iter().filter(|g| **g > 0.5).count();
    assert!(long.abs_diff(2400) < 5, "half as long as the clock's rounds: {long}");
    let mut b = Bench::new(blocks, &[&cables[..], &["r.gate > s.reset"]].concat());
    let out = b.play(1.05);
    let at = openings(&out[1]);
    let notes: Vec<_> = at.iter().map(|a| volts(out[0][a + 200])).collect();
    assert_eq!(notes[..7], [0.0, 1.0, -1.0, 0.0, 1.0, -1.0, 0.0], "{at:?}");
}

#[test]
fn noise_has_three_colours_of_one_loudness() {
    let mut b = Bench::new(json!({ "n": { "kind": "noise", "name": "N" }, "m": { "kind": "noise", "name": "M" } }), &["n.white > out", "n.pink > out", "n.red > out", "m.white > out"]);
    b.play(1.0);
    let out = b.play(12.0);
    let rms = |s: &[f32]| (s.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
    for (sound, within) in out.iter().zip([0.01, 0.05, 0.05]) {
        near(rms(sound), 0.2887, within);
        assert!(peak(sound) < 1.6, "{}", peak(sound));
    }
    // Decibels from one band of an octave to the next, over many places in each.
    let band = |s: &[f32], hertz: f64| (0..60).map(|i| s[i * 9000..][..9000].to_vec()).map(|s| (0..6).map(|k| tone(&s, hertz * (1.0 + k as f64 * 0.05)).powi(2)).sum::<f64>()).sum::<f64>();
    let falls = |s: &[f32]| 10.0 * (band(s, 200.0) / band(s, 3200.0)).log10() / 4.0;
    assert!(falls(&out[0]).abs() < 0.4, "{}", falls(&out[0]));
    assert!((falls(&out[1]) - 3.0).abs() < 0.4, "{}", falls(&out[1]));
    assert!((falls(&out[2]) - 6.0).abs() < 0.4, "{}", falls(&out[2]));
    let same: f32 = out[0].iter().zip(&out[3]).map(|(a, b)| a * b).sum::<f32>() / out[0].len() as f32;
    assert!(same.abs() < 0.002, "two of them are not the same noise: {same}");
}

#[test]
fn sample_and_hold_keeps_a_value() {
    let blocks = |glide: f64| json!({
        "c": { "kind": "lfo", "name": "C", "params": { "rate": 10 } },
        "v": { "kind": "lfo", "name": "V", "params": { "rate": 0.7 } },
        "h": { "kind": "sample-hold", "name": "H", "params": { "glide": glide } },
    });
    let mut b = Bench::new(blocks(0.0), &["c.square > h.trigger", "v.sine > h.in", "h.out > out", "v.sine > out"]);
    let out = b.play(1.0);
    for step in 1..9 {
        let at = step * 4800;
        assert!((out[0][at + 100] - out[1][at]).abs() < 0.003, "{step}");
        assert_eq!(out[0][at + 100], out[0][at + 4600]);
    }
    let mut b = Bench::new(blocks(0.0), &["c.square > h.trigger", "h.out > out"]);
    let out = b.play(1.0);
    let mut kept: Vec<_> = (1..9).map(|s| (out[0][s * 4800 + 100] * 1e5) as i32).collect();
    kept.sort_unstable();
    kept.dedup();
    assert_eq!(kept.len(), 8, "on its own it takes random ones");
    let mut b = Bench::new(blocks(0.05), &["c.square > h.trigger", "h.out > out"]);
    let out = b.play(1.0);
    let half = (out[0][4800 + 1200] - out[0][4700]) / (out[0][4800 + 4000] - out[0][4700]);
    assert!((half - 0.5).abs() < 0.02, "{half}");
}

#[test]
fn math_adds_inverts_moves_and_multiplies() {
    let blocks = |a: f64, b: f64, offset: f64| json!({
        "l": { "kind": "lfo", "name": "L", "params": { "rate": 3 } },
        "m": { "kind": "math", "name": "M", "params": { "amountA": a, "amountB": b, "offset": offset } },
    });
    let mut b = Bench::new(blocks(50.0, -100.0, 2.0), &["l.sine > m.a", "l.triangle > m.b", "m.sum > out", "m.inverted > out", "m.product > out", "l.sine > out", "l.triangle > out"]);
    b.play(0.2);
    let out = b.play(0.5);
    for i in (0..out[0].len()).step_by(97) {
        let [sum, inverted, product, x, y] = std::array::from_fn(|k| out[k][i]);
        assert!((sum - (0.5 * x - y + 0.2)).abs() < 1e-5);
        assert_eq!(inverted, -sum);
        assert!((product + 0.5 * x * y).abs() < 1e-5);
    }
    let mut b = Bench::new(blocks(100.0, 100.0, -5.0), &["m.sum > out"]);
    assert_eq!(b.play(0.2)[0].last(), Some(&-0.5), "alone it is a steady voltage");
}

/// Nobody plays: the clock runs the melody and picks a chance voltage for the filter at each step.
#[test]
fn a_patch_plays_itself() {
    let blocks = json!({
        "s": { "kind": "sequencer", "name": "S", "params": { "tempo": 112, "gate": 55, "note1": -12, "note2": 0, "note3": 3, "note4": -5, "note5": 7, "note6": -12, "note7": 10, "note8": 5, "on6": 0 } },
        "o": { "kind": "oscillator", "name": "O", "params": { "frequency": 130.8 } },
        "f": { "kind": "filter", "name": "F", "params": { "cutoff": 500, "resonance": 62, "drive": 6, "amount": 35 } },
        "e": { "kind": "envelope", "name": "E", "params": { "attack": 0.003, "decay": 0.3, "sustain": 20, "release": 0.3 } },
        "v": { "kind": "vca", "name": "V" },
        "h": { "kind": "sample-hold", "name": "H" },
        "m": { "kind": "math", "name": "M", "params": { "amountA": 35, "offset": 0.5 } },
    });
    let mut b = Bench::new(blocks, &[
        "s.pitch > o.pitch", "s.gate > e.gate", "s.clockOut > h.trigger", "h.out > m.a", "m.sum > f.pitch", "o.saw > f.in", "e.out > f.cv", "e.out > v.cv", "f.out > v.in",
        "v.out > out",
    ]);
    let sound = b.play(if std::env::var("TUNE").is_ok() { 17.2 } else { 1.1 }).remove(0);
    // The third step, from its attack on.
    let step = (RATE as f64 * 60.0 / 112.0 / 4.0) as usize;
    near(hertz(&sound[2 * step + 600..][..3000]), 130.8 * 2f64.powf(3.0 / 12.0), 1.0);
    let loud = |i: usize| peak(&sound[i * step + 100..][..2000]);
    assert!(loud(4) > 3.0 * loud(5), "the sixth is a rest: {} {}", loud(4), loud(5));
    if let Ok(to) = std::env::var("TUNE") {
        std::fs::write(format!("{to}.itself"), sound.iter().flat_map(|s| s.to_le_bytes()).collect::<Vec<_>>()).unwrap();
    }
}
