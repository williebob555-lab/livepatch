//! Curves, Chance, Dice, the Quantizer and the XY Pad, measured.

mod bench;

use bench::*;
use serde_json::{Value, json};

fn block(kind: &str, params: Value) -> Value {
    json!({ "kind": kind, "name": kind, "params": params })
}
/// A clock with this many ticks in a second. A sequencer has four steps a beat.
fn clock(hertz: f64) -> Value {
    block("sequencer", json!({ "tempo": hertz * 15.0 }))
}
fn rises(gate: &[f32]) -> Vec<usize> {
    (1..gate.len()).filter(|&i| gate[i] > 0.5 && gate[i - 1] <= 0.5).collect()
}
/// A curve that goes straight from -5 to 5 volts.
fn ramp(mut params: Value) -> Value {
    for i in 0..64 {
        params[format!("point{}", i + 1)] = json!(-5.0 + 10.0 * i as f64 / 63.0);
    }
    block("curves", params)
}

#[test]
fn a_curve_goes_round() {
    let mut b = Bench::new(json!({ "c": ramp(json!({ "time": 0.5 })) }), &["c.out > out", "c.up > out", "c.end > out"]);
    let out = b.play(2.0);
    let ends = rises(&out[2]);
    assert!((3..=4).contains(&ends.len()), "{ends:?}");
    near((ends[1] - ends[0]) as f64, 24_000.0, 2.0);
    let at = |share: f64| out[0][ends[0] + (24_000.0 * share) as usize] as f64;
    near(at(0.25), -0.5 + 16.0 / 63.0, 0.002);
    near(at(0.75), -0.5 + 48.0 / 63.0, 0.002);
    assert!(out[0].iter().zip(&out[1]).skip(1000).all(|(a, b)| (a + 0.5 - b).abs() < 1e-6), "the other jack is the same from 0 to 10 volts");

    let mut b = Bench::new(json!({ "c": ramp(json!({ "time": 0.5, "steps": 4 })) }), &["c.out > out"]);
    b.play(0.1);
    let mut seen: Vec<_> = b.play(1.0)[0].iter().map(|v| (v * 1000.0).round() as i32).collect();
    seen.sort_unstable();
    seen.dedup();
    assert_eq!(seen.len(), 4, "{seen:?}");
}

#[test]
fn a_curve_runs_once() {
    let blocks = json!({ "s": clock(2.0), "c": ramp(json!({ "time": 0.25, "loop": 0 })) });
    let mut b = Bench::new(blocks, &["s.clockOut > c.trigger", "s.clockOut > out", "c.out > out", "c.end > out"]);
    let out = b.play(2.9);
    let starts = rises(&out[0]);
    for &start in &starts[1..starts.len() - 1] {
        near(out[1][start + 6_000] as f64, -0.5 + 32.0 / 63.0, 0.003);
        near(out[1][start + 20_000] as f64, 0.5, 1e-6);
    }
    assert!(rises(&out[2]).iter().all(|e| starts.iter().any(|s| e.abs_diff(s + 12_000) < 200)), "{starts:?} {:?}", rises(&out[2]));
}

#[test]
fn a_curve_follows_a_clock() {
    for (length, every) in [(8, 1.0), (1, 0.125), (3, 0.375)] {
        let blocks = json!({ "s": clock(8.0), "c": ramp(json!({ "length": length })) });
        let mut b = Bench::new(blocks, &["s.clockOut > c.clock", "s.clockOut > out", "c.out > out", "c.end > out"]);
        b.play(1.3);
        let out = b.play(4.0);
        let (ticks, ends) = (rises(&out[0]), rises(&out[2]));
        for two in ends.windows(2) {
            near((two[1] - two[0]) as f64, 48_000.0 * every, 3.0);
        }
        assert!(ends.len() >= 3);
        assert!(ends.iter().filter(|e| **e > 100).all(|e| ticks.iter().any(|t| t.abs_diff(*e) < 4)), "a round begins with a tick: {ends:?} {ticks:?}");
        // No jump but the one at its end.
        let jumps = out[1].windows(2).filter(|w| (w[1] - w[0]).abs() > 0.2).count();
        assert!(jumps <= ends.len() + 1, "{jumps} {}", ends.len());
    }
    // A reset with every tick, after it by a hair or together with it, does not shake the tempo.
    let blocks = json!({ "s": clock(8.0), "c": ramp(json!({ "length": 1 })) });
    let mut b = Bench::new(blocks, &["s.clockOut > c.clock", "s.clockOut > c.trigger", "s.clockOut > out", "c.out > out"]);
    b.play(1.0);
    let out = b.play(2.0);
    for t in rises(&out[0]).into_iter().filter(|t| t + 3000 < out[1].len()) {
        near(out[1][t + 3000] as f64, -0.5 + 32.0 / 63.0, 0.005);
    }
}

#[test]
fn chance_lets_some_through() {
    for (chance, low, high) in [(0.0, 0, 0), (25.0, 60, 145), (100.0, 400, 400)] {
        let blocks = json!({ "s": clock(20.0), "c": block("chance", json!({ "chance": chance })) });
        let mut b = Bench::new(blocks, &["s.clockOut > c.in", "s.clockOut > out", "c.yes > out", "c.no > out"]);
        let out = b.play(20.0);
        let [all, yes, no] = [0, 1, 2].map(|k| rises(&out[k]).len());
        assert!((low..=high.max(all * usize::from(high == 400))).contains(&yes) && (high < 400 || yes == all), "{chance}: {yes} of {all}");
        assert_eq!(yes + no, all, "each goes one way");
        assert!(out[1].iter().zip(&out[2]).all(|(a, b)| a * b == 0.0));
    }
    let blocks = json!({ "s": clock(20.0), "c": block("chance", json!({ "latch": 1 })) });
    let mut b = Bench::new(blocks, &["s.clockOut > c.in", "c.yes > out", "c.no > out"]);
    b.play(0.2);
    let out = b.play(10.0);
    assert!(out[0].iter().zip(&out[1]).all(|(a, b)| a + b == 1.0), "one of them is always high");
    assert!((30..75).contains(&rises(&out[0]).len()), "and it changes about every other time");
}

/// One value for each tick.
fn throws(params: Value, seconds: f64) -> Vec<i32> {
    let blocks = json!({ "s": clock(20.0), "d": block("dice", params) });
    let mut b = Bench::new(blocks, &["s.clockOut > d.trigger", "s.clockOut > out", "d.out > out"]);
    let out = b.play(seconds);
    rises(&out[0]).iter().filter(|t| **t + 600 < out[1].len()).map(|t| (out[1][t + 600] * 10_000.0).round() as i32).collect()
}

#[test]
fn dice_have_sides_and_a_memory() {
    let all = throws(json!({}), 60.0);
    for side in 0..6 {
        let n = all.iter().filter(|v| **v == -5000 + 2000 * side).count();
        assert!((150..250).contains(&n), "{side}: {n} of {}", all.len());
    }
    assert!(all.iter().all(|v| (v + 5000) % 2000 == 0));
    let mut any = throws(json!({ "sides": 21, "low": 0, "high": 1 }), 20.0);
    assert!(any.iter().all(|v| (0..=1000).contains(v)));
    any.sort_unstable();
    any.dedup();
    assert!(any.len() > 250, "{}", any.len());

    let same = |change: f64| {
        let all = throws(json!({ "sides": 21, "loop": 5, "change": change }), 40.0);
        all.windows(6).filter(|w| w[0] == w[5]).count() as f64 / (all.len() - 5) as f64
    };
    near(same(0.0), 1.0, 0.0);
    near(same(10.0), 0.9, 0.05);
    assert!(same(100.0) < 0.02);
}

#[test]
fn a_hand_rolls_too() {
    let mut b = Bench::new(json!({ "d": block("dice", json!({ "sides": 21 })) }), &["d.out > out"]);
    let last = |b: &mut Bench| *b.play(0.1)[0].last().unwrap();
    let (a, again) = (last(&mut b), last(&mut b));
    assert_eq!(a, again);
    b.graph.set_param("d dice", 6, 1.0);
    let c = last(&mut b);
    b.graph.set_param("d dice", 6, 0.0);
    let d = last(&mut b);
    assert!(a != c && c != d, "{a} {c} {d}");
}

#[test]
fn a_quantizer_plays_the_scale() {
    // A slow wave through all of it.
    let blocks = |params| json!({ "l": block("lfo", json!({ "rate": 0.25 })), "q": block("quantizer", params) });
    let mut b = Bench::new(blocks(json!({ "amount": 20 })), &["l.triangle > q.in", "l.triangle > out", "q.out > out", "q.changed > out"]);
    let out = b.play(4.0);
    let notes: Vec<i32> = out[1].iter().map(|v| (v * 120.0).round() as i32).collect();
    assert!(out[1].iter().all(|v| (v * 120.0 - (v * 120.0).round()).abs() < 1e-3), "only whole semitones");
    assert!(notes.iter().all(|n| [0, 3, 5, 7, 10].contains(&n.rem_euclid(12))));
    assert_eq!((notes.iter().min(), notes.iter().max()), (Some(&-12), Some(&12)), "two octaves of the ten");
    assert!(out[0].iter().zip(&out[1]).all(|(v, q)| (v * 0.2 - q).abs() * 120.0 < 1.7), "the nearest one");
    let changes = notes.windows(2).filter(|w| w[0] != w[1]).count();
    assert!(rises(&out[2]).len().abs_diff(changes) <= 1, "a pulse for each note: {} and {changes}", rises(&out[2]).len());

    // Another root moves the scale, and an octave all of it.
    let mut b = Bench::new(blocks(json!({ "amount": 20, "root": 2, "octave": 1 })), &["l.triangle > q.in", "q.out > out"]);
    b.play(0.1);
    assert!(b.play(4.0)[0].iter().all(|v| [2, 5, 7, 9, 0].contains(&((v * 120.0).round() as i32).rem_euclid(12)) && *v >= -0.01));
}

#[test]
fn a_quantizer_waits_for_its_trigger() {
    let blocks = json!({ "l": block("lfo", json!({ "rate": 3 })), "s": clock(4.0), "q": block("quantizer", json!({ "amount": 30 })) });
    let mut b = Bench::new(blocks, &["l.triangle > q.in", "s.clockOut > q.trigger", "s.clockOut > out", "q.out > out"]);
    b.play(0.3);
    let out = b.play(4.0);
    let ticks = rises(&out[0]);
    let moves: Vec<usize> = (1..out[1].len()).filter(|&i| out[1][i] != out[1][i - 1]).collect();
    assert!(moves.len() > 4);
    assert!(moves.iter().all(|m| ticks.iter().any(|t| m.abs_diff(*t) <= 2)), "{moves:?} {ticks:?}");
}

/// What comes out for eight steady voltages of 1 to 8 tenths, of which only those named are plugged in.
fn blend(at: (f64, f64), even: f64, plugged: &str) -> f64 {
    let mut blocks = json!({ "p": block("xy", json!({ "x": at.0, "y": at.1, "even": even })) });
    let mut cables = vec!["p.out > out".to_string()];
    for (i, c) in "abcdefgh".chars().enumerate().filter(|(_, c)| plugged.contains(*c)) {
        blocks[format!("v{c}")] = block("math", json!({ "offset": (i + 1) as f64 / 2.0 }));
        cables.push(format!("v{c}.sum > p.{c}"));
    }
    let mut b = Bench::new(blocks, &cables.iter().map(String::as_str).collect::<Vec<_>>());
    *b.play(0.3)[0].last().unwrap() as f64 * 20.0
}

#[test]
fn a_pad_blends() {
    let all = "abcdefgh";
    for (i, at) in [(-5.0, 5.0), (5.0, 5.0), (-5.0, -5.0), (5.0, -5.0), (0.0, 5.0), (5.0, 0.0), (0.0, -5.0), (-5.0, 0.0)].into_iter().enumerate() {
        near(blend(at, 0.0, all), (i + 1) as f64, 0.01);
        near(blend(at, 1.0, all), (i + 1) as f64, 0.01);
    }
    near(blend((0.0, 0.0), 0.0, all), 4.5, 0.01);
    near(blend((0.0, 0.0), 0.0, "ab"), 1.5, 0.01);
    near(blend((3.0, -2.0), 0.0, "d"), 4.0, 0.01);
    near(blend((0.0, 0.0), 1.0, "abcd"), 10.0 / 2.0, 0.01);
    near(blend((0.0, 0.0), 1.0, ""), 0.0, 0.0);
}

#[test]
fn a_pad_says_where_it_is_and_never_clicks() {
    let blocks = json!({ "o": block("oscillator", json!({ "frequency": 100 })), "p": block("xy", json!({ "x": -5, "glide": 0.5 })) });
    let mut b = Bench::new(blocks, &["o.sine > p.a", "o.triangle > p.b", "p.out > out", "p.x > out", "p.y > out"]);
    b.play(0.2);
    b.graph.set_param("p xy", 0, 1.0);
    let out = b.play(1.0);
    near(out[1][0] as f64, -0.5, 0.01);
    near(out[1][24_000] as f64, 0.5, 0.02);
    near(*out[1].last().unwrap() as f64, 0.5, 0.001);
    near(peak(&out[2]) as f64, 0.0, 0.0);
    let jump = out[0].windows(2).fold(0.0f32, |most, w| most.max((w[1] - w[0]).abs()));
    assert!(jump < 0.02, "{jump}");
}
