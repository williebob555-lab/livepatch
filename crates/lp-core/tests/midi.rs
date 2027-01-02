//! Whole notes through a cable: chords, and what plays them.

mod bench;

use bench::*;
use lp_core::blocks::roll::Note;
use serde_json::json;

fn hz(key: u8) -> f64 {
    440.0 * 2f64.powf((f64::from(key) - 69.0) / 12.0)
}
fn mono(out: &[Vec<f32>]) -> Vec<f32> {
    out[0].clone()
}
/// A plain sound, with nothing that moves.
fn plain(more: serde_json::Value) -> serde_json::Value {
    let mut all = json!({ "shape": 0, "blend": 0, "cutoff": 20000, "resonance": 0, "amount": 0, "sustain": 100, "release": 0.01, "attack": 0.001, "spread": 0 });
    all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    all
}
fn synth(more: serde_json::Value) -> Bench {
    Bench::new(json!({ "k": { "kind": "midi-in", "name": "Keys" }, "p": { "kind": "poly", "name": "Poly", "params": plain(more) } }), &["k.notes > p.midi", "p.out > out"])
}

#[test]
fn a_chord_stays_a_chord() {
    let mut b = synth(json!({}));
    assert_eq!(peak(&mono(&b.play(0.1))), 0.0);
    for key in [60, 64, 67, 71] {
        b.send([0x90, key, 127]);
    }
    b.play(0.1);
    let sound = mono(&b.play(0.5));
    let each: Vec<f64> = [60, 64, 67, 71].map(|key| tone(&sound, hz(key))).into();
    assert!(each.iter().all(|v| (0.15..0.3).contains(v)), "{each:?}");
    assert!(tone(&sound, hz(62)) < 0.002);
    b.send([0x80, 64, 0]);
    b.play(0.1);
    let sound = mono(&b.play(0.5));
    assert!(tone(&sound, hz(64)) < 0.001 && tone(&sound, hz(67)) > 0.15, "only that one ends");
    b.send([0xB0, 123, 0]);
    b.play(0.1);
    assert_eq!(peak(&mono(&b.play(0.1))), 0.0, "and then it is silent");
}

#[test]
fn it_is_in_tune_and_bends() {
    let mut b = synth(json!({}));
    for key in [33u8, 69, 96] {
        b.send([0x90, key, 100]);
        b.play(0.1);
        near(1200.0 * (hertz(&mono(&b.play(0.5))) / hz(key)).log2(), 0.0, 0.5);
        b.send([0x80, key, 0]);
        b.play(0.1);
    }
    b.send([0xE0, 0x7F, 0x7F]);
    b.send([0x90, 69, 100]);
    b.play(0.2);
    near(1200.0 * (hertz(&mono(&b.play(0.5))) / hz(71)).log2(), 0.0, 1.0);
}

#[test]
fn the_pedal_holds_and_the_oldest_makes_way() {
    let mut b = synth(json!({ "voices": 2 }));
    b.send([0xB0, 64, 127]);
    b.send([0x90, 60, 100]);
    b.send([0x80, 60, 0]);
    b.play(0.1);
    assert!(tone(&mono(&b.play(0.3)), hz(60)) > 0.1, "held by the pedal");
    b.send([0x90, 64, 100]);
    b.play(0.05);
    b.send([0x90, 67, 100]);
    b.play(0.1);
    let sound = mono(&b.play(0.5));
    assert!(tone(&sound, hz(60)) < 0.002 && tone(&sound, hz(64)) > 0.1 && tone(&sound, hz(67)) > 0.1);
    b.send([0xB0, 64, 0]);
    b.play(0.1);
    let sound = mono(&b.play(0.5));
    assert!(tone(&sound, hz(64)) > 0.1, "a finger is still on it");
}

#[test]
fn full_resonance_and_every_voice_stay_finite() {
    let mut b = synth(json!({ "shape": 3, "blend": 50, "second": 7, "resonance": 100, "cutoff": 3000, "amount": 100, "voices": 16, "noise": 30, "spread": 100 }));
    for key in 40..56 {
        b.send([0x90, key, 127]);
    }
    let loudest = peak(&mono(&b.play(1.0)));
    assert!((0.3..6.0).contains(&loudest), "{loudest}");
}

/// Every block between a keyboard and an instrument.
fn through(kind: &str, params: serde_json::Value) -> Bench {
    Bench::new(json!({ "k": { "kind": "midi-in", "name": "Keys" }, "x": { "kind": kind, "name": "X", "params": params }, "o": { "kind": "midi-out", "name": "Out" } }), &["k.notes > x.midi", "x.notes > o.midi"])
}
fn ons(all: &[(usize, [u8; 3])]) -> Vec<u8> {
    all.iter().filter(|(_, b)| b[0] & 0xF0 == 0x90).map(|(_, b)| b[1]).collect()
}
/// That each note which began has ended.
fn ended(all: &[(usize, [u8; 3])]) {
    let count = |kind: u8| (0..128u8).map(|key| all.iter().filter(|(_, b)| b[0] & 0xF0 == kind && b[1] == key).count()).collect::<Vec<_>>();
    assert_eq!(count(0x90), count(0x80));
}

#[test]
fn notes_go_out_on_their_channel() {
    let mut b = Bench::new(json!({ "k": { "kind": "midi-in", "name": "Keys" }, "o": { "kind": "midi-out", "name": "Out", "params": { "channel": 5 } } }), &["k.notes > o.midi"]);
    b.play(0.1);
    b.sent();
    for bytes in [[0x92, 60, 99], [0xE2, 1, 2], [0xF8, 0, 0], [0x82, 60, 0]] {
        b.send(bytes);
    }
    b.play(0.01);
    assert_eq!(b.sent().into_iter().map(|(_, b)| b).collect::<Vec<_>>(), [[0x94, 60, 99], [0xE4, 1, 2], [0xF8, 0, 0], [0x84, 60, 0]]);
}

#[test]
fn a_sequencer_plays_an_instrument() {
    let mut b = Bench::new(json!({ "s": { "kind": "sequencer", "name": "S" }, "c": { "kind": "cv-midi", "name": "C", "params": { "channel": 3 } }, "o": { "kind": "midi-out", "name": "Out" } }), &["s.pitch > c.pitch", "s.gate > c.gate", "c.midi > o.midi"]);
    b.play(2.05);
    let all = b.sent();
    assert_eq!(ons(&all)[..8], [60, 63, 67, 70, 72, 70, 67, 63]);
    assert!(all.iter().filter(|(_, b)| b[0] < 0xB0).all(|(_, b)| b[0] & 15 == 2));
    let starts: Vec<_> = all.iter().filter(|(_, b)| b[0] == 0x92).map(|(at, _)| *at).collect();
    assert!(starts.windows(2).all(|w| (w[1] - w[0]).abs_diff(6000) <= 2), "{starts:?}");
}

#[test]
fn an_arpeggio_climbs() {
    for (order, wanted) in [(0, [60, 64, 67, 72, 76, 79, 60]), (1, [79, 76, 72, 67, 64, 60, 79]), (2, [60, 64, 67, 72, 76, 79, 76]), (3, [64, 60, 67, 76, 72, 79, 64])] {
        let mut b = through("arp", json!({ "order": order }));
        b.play(0.1);
        b.sent();
        for key in [64, 60, 67] {
            b.send([0x90, key, 90]);
        }
        b.play(0.86);
        let all = b.sent();
        assert_eq!(ons(&all), wanted, "order {order}");
        for key in [64, 60, 67] {
            b.send([0x80, key, 0]);
        }
        b.play(0.3);
        let rest = b.sent();
        assert!(ons(&rest).is_empty());
        ended(&[all, rest].concat());
    }
}

#[test]
fn an_arpeggio_holds_until_the_next_chord() {
    let mut b = through("arp", json!({ "hold": 1, "octaves": 1 }));
    b.play(0.1);
    b.send([0x90, 60, 90]);
    b.send([0x80, 60, 0]);
    b.play(0.5);
    assert!(ons(&b.sent()).len() >= 3);
    b.send([0x90, 50, 90]);
    b.play(0.1);
    b.sent();
    b.play(0.5);
    assert!(ons(&b.sent()).iter().all(|&key| key == 50));
}

#[test]
fn one_key_is_a_chord_of_the_key() {
    let chord = |params, key| {
        let mut b = through("chord", params);
        b.play(0.1);
        b.sent();
        b.send([0x90, key, 90]);
        b.play(0.2);
        let first = b.sent();
        b.send([0x80, key, 0]);
        b.play(0.1);
        ended(&[first.clone(), b.sent()].concat());
        first
    };
    assert_eq!(ons(&chord(json!({}), 60)), [60, 64, 67]);
    assert_eq!(ons(&chord(json!({ "inversion": 1 }), 60)), [64, 67, 72]);
    for (key, wanted) in [(60, [60, 64, 67]), (62, [62, 65, 69]), (64, [64, 67, 71]), (67, [67, 71, 74]), (69, [69, 72, 76]), (71, [71, 74, 77])] {
        assert_eq!(ons(&chord(json!({ "key": 1 }), key)), wanted);
    }
    let strummed = chord(json!({ "strum": 0.02 }), 60);
    let at: Vec<_> = strummed.iter().map(|(at, _)| at - strummed[0].0).collect();
    assert_eq!(at, [0, 960, 1920]);
}

fn clock(cables: &[&str], params: serde_json::Value) -> Bench {
    Bench::new(json!({ "c": { "kind": "clock", "name": "C", "params": params }, "s": { "kind": "sequencer", "name": "S" }, "o": { "kind": "midi-out", "name": "Out" } }), cables)
}
const CLOCK: [&str; 2] = ["c.notes > o.midi", "c.clockOut > out"];

#[test]
fn the_clock_leads() {
    let mut b = clock(&CLOCK, json!({ "tempo": 90 }));
    let out = b.play(4.0);
    let all = b.sent();
    assert_eq!(all[0].1, [0xFA, 0, 0]);
    let ticks: Vec<_> = all.iter().filter(|(_, b)| b[0] == 0xF8).map(|(at, _)| *at).collect();
    near((ticks[0] - all[0].0) as f64, 48.0, 2.0);
    near((ticks[120] - ticks[0]) as f64, 48_000.0 * 60.0 / 90.0 * 5.0, 2.0);
    let ups = (1..out[0].len()).filter(|&i| out[0][i - 1] < 0.5 && out[0][i] > 0.5).count();
    assert_eq!(ups, 24, "four in each beat");
}

#[test]
fn the_clock_follows_an_app() {
    let mut b = clock(&["c.notes > o.midi", "c.clockOut > out", "c.reset > out", "c.gate > out"], json!({}));
    b.play(0.2);
    b.app_sends([0xFC, 0, 0]);
    b.app_sends([0xFA, 0, 0]);
    b.sent();
    // 140 BPM, with ticks that come a little early or late.
    let (mut at, mut given) = (0.0, 0);
    let mut out: Vec<Vec<f32>> = vec![vec![0.0]; 3];
    for i in 0..24 * 8 {
        b.app_sends([0xF8, 0, 0]);
        at += 48_000.0 * 60.0 / 140.0 / 24.0 + if i % 2 == 0 { 30.0 } else { -30.0 };
        let steps = (at / FRAMES as f64) as usize - given;
        given += steps;
        b.play(steps as f64 * FRAMES as f64 / 48_000.0 + 1e-9).into_iter().zip(&mut out).for_each(|(new, all)| all.extend(new));
    }
    let all = b.sent();
    assert_eq!(all.iter().filter(|(_, b)| b[0] == 0xF8).count(), 24 * 8, "each tick once");
    assert_eq!(all.iter().filter(|(_, b)| b[0] == 0xFA).count(), 1);
    let ups = |sound: &[f32]| (1..sound.len()).filter(|&i| sound[i - 1] < 0.5 && sound[i] > 0.5).count();
    assert_eq!(ups(&out[0]), 4 * 8);
    assert!(peak(&out[2][20_000..]) == 1.0);
    b.app_sends([0xFC, 0, 0]);
    b.play(0.1);
    assert_eq!(b.sent().last().unwrap().1[0], 0xFC);
    // It waits for the app, and does not go on by itself.
    assert_eq!(peak(&b.play(3.0)[2]), 0.0);
    b.app_sends([0xFB, 0, 0]);
    b.app_sends([0xF8, 0, 0]);
    assert_eq!(peak(&b.play(0.1)[2]), 1.0);
}

#[test]
fn the_clock_follows_pulses() {
    // The Sequencer's clock is four pulses a beat.
    let mut b = clock(&["s.clockOut > c.clock", "c.notes > o.midi", "c.gate > out"], json!({}));
    b.play(1.0);
    b.sent();
    b.play(2.0);
    let ticks: Vec<_> = b.sent().iter().filter(|(_, b)| b[0] == 0xF8).map(|(at, _)| *at).collect();
    near(ticks.len() as f64, 96.0, 1.0);
    assert!(ticks.windows(2).all(|w| (w[1] - w[0]).abs_diff(1000) < 20), "{ticks:?}");
}

#[test]
fn midi_comes_apart() {
    let mut b = Bench::new(
        json!({ "k": { "kind": "midi-in", "name": "Keys" }, "x": { "kind": "midi-cv", "name": "X", "params": { "number1": 21, "channel": 2 } } }),
        &["k.notes > x.midi", "x.pitch > out", "x.gate > out", "x.velocity > out", "x.mod > out", "x.bend > out", "x.pressure > out", "x.control1 > out"],
    );
    let last = |b: &mut Bench| b.play(0.1).iter().map(|c| f64::from(*c.last().unwrap())).collect::<Vec<_>>();
    b.play(0.1);
    b.send([0x90, 50, 99]);
    assert!(last(&mut b).iter().all(|v| *v == 0.0), "another channel");
    for bytes in [[0x91, 72, 127], [0xB1, 1, 127], [0xD1, 127, 0], [0xB1, 21, 64], [0xB1, 74, 1]] {
        b.send(bytes);
    }
    for (is, wanted) in last(&mut b).into_iter().zip([0.1, 1.0, 1.0, 1.0, 0.0, 1.0, 64.0 / 127.0]) {
        near(is, wanted, 0.001);
    }
    b.send([0xE1, 0x7F, 0x7F]);
    let bent = last(&mut b);
    near(bent[4], 0.5, 0.001);
    near(bent[0], 0.1 + 0.1 / 6.0, 0.001);
}

fn roll(cables: &[&str], params: serde_json::Value, notes: &[[u32; 4]]) -> Bench {
    let b = Bench::new(
        json!({ "k": { "kind": "midi-in", "name": "Keys" }, "c": { "kind": "clock", "name": "C" }, "r": { "kind": "roll", "name": "R", "params": params }, "o": { "kind": "midi-out", "name": "Out" } }),
        cables,
    );
    let notes: Vec<_> = notes.iter().map(|n| Note::read(&json!(n)).unwrap()).collect();
    b.effects.paper(&b.patch, "r", &b.patch.blocks["r"]).unwrap().set(&notes);
    b
}

#[test]
fn a_roll_plays_what_is_drawn() {
    // Two beats at 120, in one bar.
    let mut b = roll(&["r.notes > o.midi"], json!({ "bars": 1 }), &[[60, 0, 48, 100], [64, 0, 192, 90], [67, 96, 24, 80]]);
    b.play(3.9);
    let all = b.sent();
    let first = all[0].0;
    let is: Vec<_> = all.iter().take(6).map(|(at, b)| ((at - first + 20) / 250, b[0], b[1])).collect();
    assert_eq!(is, [(0, 0x90, 60), (0, 0x90, 64), (48, 0x80, 60), (96, 0x90, 67), (120, 0x80, 67), (192, 0x80, 64)]);
    assert_eq!(all.len(), 12, "and once more in the next bar");
    near((all[6].0 - first) as f64, 96_000.0, 2.0);
}

#[test]
fn a_roll_follows_clocks() {
    for cables in [&["c.notes > r.midi", "r.notes > o.midi"][..], &["c.clockOut > r.clock", "c.reset > r.reset", "r.notes > o.midi"]] {
        let mut b = roll(cables, json!({ "bars": 1, "tempo": 60 }), &[[60, 0, 24, 100], [62, 96, 24, 100], [64, 288, 24, 100]]);
        b.play(6.7);
        let ons: Vec<_> = b.sent().into_iter().filter(|(_, b)| b[0] == 0x90).collect();
        assert_eq!(ons.iter().map(|(_, b)| b[1]).collect::<Vec<_>>(), [60, 62, 64, 60, 62, 64, 60, 62, 64, 60, 62], "{cables:?}");
        ons.windows(4).for_each(|w| near((w[3].0 - w[0].0) as f64, 96_000.0, 400.0));
    }
}

#[test]
fn a_roll_records() {
    let mut b = roll(&["k.notes > r.midi", "r.notes > o.midi"], json!({ "bars": 1, "record": 1, "grid": 3 }), &[]);
    b.play(0.52);
    b.send([0x90, 60, 77]);
    b.play(0.5);
    b.send([0x80, 60, 0]);
    b.play(0.1);
    let played = b.effects.paper(&b.patch, "r", &b.patch.blocks["r"]).unwrap().played();
    assert_eq!(played.len(), 1);
    assert_eq!((played[0].key, played[0].start, played[0].velocity), (60, 96, 77), "on the line");
    near(f64::from(played[0].length), 96.0, 2.0);
    assert_eq!(b.sent().iter().map(|(_, b)| b[0]).collect::<Vec<_>>(), [0x90, 0x80], "and it is heard");
}
