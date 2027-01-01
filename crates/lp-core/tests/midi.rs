//! Whole notes through a cable: chords, and what plays them.

mod bench;

use bench::*;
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
