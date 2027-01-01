//! Wavefolder, Vowel, Frequency Shifter and Comb, measured.

mod bench;

use bench::*;
use serde_json::{Value, json};

/// One effect behind an oscillator, or behind noise.
fn through(kind: &str, params: Value, hertz: f64, from: &str) -> Bench {
    let blocks = json!({
        "o": { "kind": "oscillator", "name": "O", "params": { "frequency": hertz } },
        "n": { "kind": "noise", "name": "N" },
        "x": { "kind": kind, "name": "X", "params": params },
    });
    let into = format!("{from} > x.in");
    let mut cables = vec![into.as_str(), "x.out > out"];
    if kind == "shifter" {
        cables.push("x.mirror > out");
    }
    Bench::new(blocks, &cables)
}
fn loud(sound: &[f32]) -> f64 {
    10.0 * (sound.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / sound.len() as f64).max(1e-20).log10()
}
fn decibels(amplitude: f64) -> f64 {
    20.0 * amplitude.max(1e-10).log10()
}

#[test]
fn a_folder_folds() {
    let play = |fold: f64, symmetry: f64, edges: f64, hertz: f64| {
        let mut b = through("wavefolder", json!({ "fold": fold, "symmetry": symmetry, "edges": edges }), hertz, "o.sine");
        b.play(0.5);
        b.play(0.5).remove(0)
    };
    // At rest with sharp edges there is nothing to fold.
    let plain = play(0.0, 0.0, 100.0, 220.0);
    near(tone(&plain, 220.0), 0.5, 0.005);
    assert!(tone(&plain, 660.0) < 0.002);
    for edges in [0.0, 100.0] {
        let much = play(70.0, 0.0, edges, 220.0);
        assert!(peak(&much) <= 0.501, "{}", peak(&much));
        let odd: f64 = (1..12).map(|n| tone(&much, 220.0 * f64::from(2 * n + 1)).powi(2)).sum::<f64>().sqrt();
        let even: f64 = (1..12).map(|n| tone(&much, 440.0 * f64::from(n)).powi(2)).sum::<f64>().sqrt();
        println!("edges {edges}: odd {odd:.3}, even {even:.5}, loud {:.1}", loud(&much));
        assert!(odd > 0.2 && even < 0.002, "off its middle it is not");
        let aside = play(70.0, 40.0, edges, 220.0);
        assert!(tone(&aside, 440.0) > 0.02);
        assert!((aside.iter().sum::<f32>() / aside.len() as f32).abs() < 0.003, "no direct current");
    }
    // Little that nobody played: what is left without all its multiples.
    for hertz in [220.0, 1567.0] {
        let high = play(50.0, 0.0, 50.0, hertz);
        let all = 10f64.powf(loud(&high) / 10.0);
        let played: f64 = (1..).map(|n| hertz * f64::from(n)).take_while(|f| *f < 23_900.0).map(|f| tone(&high, f).powi(2) / 2.0).sum();
        let wrong = 10.0 * ((all - played).max(1e-20) / all).log10();
        println!("{hertz} Hz: what nobody played is at {wrong:.1} dB");
        assert!(wrong < -30.0);
    }
    // Silence stays silent, however it leans.
    let mut b = Bench::new(json!({ "x": { "kind": "wavefolder", "name": "X", "params": { "fold": 100.0, "symmetry": 70.0 } } }), &["x.out > out"]);
    assert_eq!(peak(&b.play(0.2)[0]), 0.0);
}

#[test]
fn a_mouth_says_five_things() {
    for (vowel, first, second) in [(0.0, 700.0, 1220.0), (1.0, 440.0, 1850.0), (2.0, 280.0, 2250.0), (3.0, 450.0, 800.0), (4.0, 310.0, 620.0)] {
        let mut b = through("vowel", json!({ "vowel": vowel, "focus": 80.0 }), 50.0, "n.white");
        b.play(0.2);
        let said = b.play(4.0).remove(0);
        // Noise, looked at in many narrow bands.
        let at = |hertz: f64| -> f64 { 10.0 * (said.chunks(4800).map(|c| tone(c, hertz).powi(2)).sum::<f64>() / 40.0).log10() };
        let (a, b_, low, top) = (at(first), at(second), at(90.0), at(9000.0));
        println!("{vowel}: {a:.1} {b_:.1}, below {low:.1}, above {top:.1}");
        assert!(a > low + 15.0 && b_ > top + 15.0 && a > b_);
    }
    for focus in [0.0, 50.0, 100.0] {
        for vowel in 0..5 {
            let mut all = Vec::new();
            for hertz in [55.0, 110.0, 165.0, 220.0] {
                let mut b = through("vowel", json!({ "vowel": vowel, "focus": focus }), hertz, "o.saw");
                b.play(0.1);
                let sound = b.play(0.3).remove(0);
                assert!(peak(&sound) < 2.0);
                all.push(format!("{:.1}", loud(&sound) + 10.8));
            }
            println!("focus {focus} vowel {vowel}: louder than the saw by {all:?}");
        }
    }
}

#[test]
fn a_shifter_moves_every_tone_by_the_same() {
    for (hertz, shift) in [(1000.0, 200.0), (1000.0, -300.0), (440.0, 1500.0), (60.0, 100.0), (4000.0, -2000.0)] {
        let mut b = through("shifter", json!({ "shift": shift }), hertz, "o.sine");
        b.play(0.5);
        let out = b.play(1.0);
        for (out, shift) in out.iter().zip([shift, -shift]) {
            let (right, wrong, old) = (tone(out, f64::abs(hertz + shift)), tone(out, f64::abs(hertz - shift)), tone(out, hertz));
            println!("{hertz} by {shift}: {right:.3}, the other {:.1} dB, itself {:.1} dB", decibels(wrong), decibels(old));
            near(right, 0.5, 0.01);
            assert!(decibels(wrong) < -60.0 && decibels(old) < -60.0);
        }
    }
    // Down through 0 and up again on the other side.
    let mut b = through("shifter", json!({ "shift": -1000.0 }), 300.0, "o.sine");
    b.play(0.3);
    near(hertz(&b.play(1.0)[0]), 700.0, 0.1);
    // Round and round it gets no louder than it was, and stays finite.
    for shift in [0.0, 0.5, 150.0] {
        let mut b = through("shifter", json!({ "shift": shift, "feedback": 100.0 }), 220.0, "o.saw");
        b.play(1.0);
        let out = b.play(2.0).remove(0);
        println!("round and round by {shift}: peak {:.2}, {:.1} dB", peak(&out), loud(&out));
        assert!(peak(&out) < 2.0);
    }
}

#[test]
fn a_comb_rings_in_tune() {
    // A click plucks it.
    let pluck = |tune: f64, octaves: f64, tone: f64, ring: f64| {
        let blocks = json!({
            "l": { "kind": "lfo", "name": "L", "params": { "rate": 0.2 } },
            "m": { "kind": "math", "name": "M", "params": { "offset": octaves } },
            "x": { "kind": "comb", "name": "X", "params": { "tune": tune, "ring": ring, "tone": tone } },
        });
        let mut b = Bench::new(blocks, &["l.square > x.in", "m.sum > x.pitch", "x.out > out"]);
        b.play(0.3);
        b.play(0.5).remove(0)
    };
    for (tune, octaves, tone) in [(55.0, 0.0, 20_000.0), (110.0, 0.0, 3000.0), (220.0, 0.0, 20_000.0), (220.0, 1.0, 5000.0), (440.0, -1.0, 2000.0), (880.0, 1.0, 20_000.0)] {
        let sound = pluck(tune, octaves, tone, 100.0);
        let (is, wanted) = (hertz_of(&sound, tune * octaves.exp2()), tune * octaves.exp2());
        let cents = 1200.0 * (is / wanted).log2();
        println!("{tune} and {octaves} octaves, tone {tone}: {is:.2}, off by {cents:.1} cents, peak {:.3}", peak(&sound));
        near(cents, 0.0, 6.0);
    }
    // With the ring the other way it is hollow: an octave lower, and only its odd tones.
    let hollow = pluck(220.0, 0.0, 20_000.0, -100.0);
    assert!(tone(&hollow, 110.0) > 10.0 * tone(&hollow, 220.0));
    for ring in [0.0, 50.0, 80.0, 100.0, -100.0] {
        let play = |from: &str| {
            let mut b = through("comb", json!({ "ring": ring }), 220.0, from);
            b.play(1.0);
            let sound = b.play(1.0).remove(0);
            assert!(peak(&sound) < 2.0);
            loud(&sound)
        };
        println!("ring {ring}: noise {:.1} dB, a saw in tune {:.1} dB", play("n.white"), play("o.saw"));
    }
}

/// Close to this, where it is the loudest.
fn hertz_of(sound: &[f32], about: f64) -> f64 {
    let mut best = (0.0, about);
    for (wide, steps) in [(0.02, 40), (0.001, 40)] {
        let middle = best.1;
        for i in -steps..=steps {
            let hertz = middle * (1.0 + wide * f64::from(i) / f64::from(steps));
            let t = tone(sound, hertz);
            if t > best.0 {
                best = (t, hertz);
            }
        }
    }
    best.1
}
