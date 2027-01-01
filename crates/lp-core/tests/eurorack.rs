//! The modules after real ones, measured.

mod bench;

use bench::*;
use serde_json::{Value, json};

/// How often it goes up through a height, in samples.
fn ups(sound: &[f32], at: f32) -> Vec<usize> {
    (1..sound.len()).filter(|&i| sound[i - 1] < at && sound[i] >= at).collect()
}

fn cents(is: f64, wanted: f64) -> f64 {
    1200.0 * (is / wanted).log2()
}

fn loud(sound: &[f32]) -> f32 {
    (sound.iter().map(|s| s * s).sum::<f32>() / sound.len() as f32).sqrt()
}

/// A block whose jacks get steady voltages from Math blocks, and a trigger from a clock.
fn with(kind: &str, params: Value, more: Value, cables: &[&str]) -> Bench {
    let mut blocks = json!({ "x": { "kind": kind, "name": "X", "params": params } });
    blocks.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    Bench::new(blocks, cables)
}

fn volts(v: f64) -> Value {
    json!({ "kind": "math", "name": "V", "params": { "offset": v } })
}

/// A pulse for each beat.
fn clock(bpm: f64) -> Value {
    json!({ "kind": "pamela", "name": "Clock", "params": { "bpm": bpm, "rate1": 14, "width1": 10 } })
}

#[test]
fn maths_takes_the_time_on_its_knobs() {
    for curve in [-100.0, -40.0, 0.0, 60.0, 100.0] {
        let mut b = with("maths", json!({ "rise1": 0.1, "fall1": 0.2, "curve1": curve }), json!({ "c": clock(60.0) }), &["c.out1 > x.trigger1", "x.unity1 > out", "x.eor > out"]);
        let out = b.play(0.6);
        near(f64::from(peak(&out[0])), 1.0, 0.001);
        let top = out[0].iter().position(|s| *s >= 0.999).unwrap() as f64 / f64::from(RATE);
        near(top, 0.1, 0.004);
        let down = out[0].iter().rposition(|s| *s > 0.001).unwrap() as f64 / f64::from(RATE);
        near(down, 0.3, 0.008);
        near(out[1].iter().filter(|s| **s > 0.5).count() as f64 / f64::from(RATE), 0.2, 0.004);
        // Halfway up in time: more than half of the way for a curve to the left.
        let middle = out[0][(0.05 * f64::from(RATE)) as usize];
        assert!(if curve < 0.0 { middle > 0.55 } else if curve > 0.0 { middle < 0.45 } else { (middle - 0.5).abs() < 0.02 }, "{curve}: {middle}");
    }
}

#[test]
fn maths_cycles_follows_and_adds() {
    let mut b = with("maths", json!({ "rise1": 0.004, "fall1": 0.006, "cycle1": 1.0 }), json!({}), &["x.unity1 > out"]);
    let out = b.play(1.0);
    near(ups(&out[0], 0.4).len() as f64, 100.0, 1.0);
    near(f64::from(peak(&out[0])), 0.8, 0.005);
    // A volt on Both makes it twice as fast.
    let mut b = with("maths", json!({ "rise4": 0.004, "fall4": 0.006, "cycle4": 1.0 }), json!({ "v": volts(1.0) }), &["v.sum > x.bothCv4", "x.unity4 > out", "x.eoc > out"]);
    let out = b.play(1.0);
    near(ups(&out[0], 0.4).len() as f64, 200.0, 2.0);
    near(out[1].iter().filter(|s| **s < 0.5).count() as f64 / out[1].len() as f64, 0.6, 0.02);

    // 10 volts at half, minus 5 at a fifth, and 3 volts that come in.
    let on = json!({ "amount2": 50.0, "amount3": -20.0, "amount4": 100.0, "rise4": 0.001 });
    let all = ["v.sum > x.in4", "x.sum > out", "x.inv > out", "x.or > out"];
    let last = |cables: &[&str]| with("maths", on.clone(), json!({ "v": volts(3.0) }), cables).play(0.2).iter().map(|c| (c[c.len() - 1] * 1000.0).round() / 1000.0).collect::<Vec<_>>();
    assert_eq!(last(&all), [0.7, -0.7, 0.5]);
    let more: Vec<_> = all.into_iter().chain(["x.out2 > out"]).collect();
    assert_eq!(last(&more), [0.2, -0.2, 0.3, 0.5], "what has a plug is left out of the sum");
}

#[test]
fn sto_is_in_tune() {
    for (volt, wanted) in [(0.0, 130.8), (1.0, 261.6), (-2.0, 32.7), (3.0, 1046.4)] {
        let mut b = with("sto", json!({ "shape": 50.0 }), json!({ "v": volts(volt) }), &["v.sum > x.pitch", "x.sine > out", "x.sub > out", "x.shaped > out"]);
        b.play(0.3);
        let out = b.play(0.7);
        near(cents(hertz(&out[0]), wanted), 0.0, 0.3);
        near(cents(hertz(&out[1]), wanted / 2.0), 0.0, 2.0);
        near(f64::from(peak(&out[0])), 0.5, 0.01);
        assert!((0.35..0.62).contains(&peak(&out[2])), "{}", peak(&out[2]));
        assert!(out[2].iter().sum::<f32>().abs() / (out[2].len() as f32) < 0.01);
        assert!(tone(&out[2], 2.0 * wanted) > 0.01 && tone(&out[2], 3.0 * wanted) > 0.01);
    }
    // At 0 the shape is a sine too.
    let mut b = with("sto", json!({ "shape": 0.0 }), json!({}), &["x.shaped > out"]);
    b.play(0.3);
    let out = b.play(0.5);
    assert!(tone(&out[0], 261.6) < 0.002 && tone(&out[0], 392.4) < 0.002);
    // High and folded: what lies between its overtones stays far below.
    let mut b = with("sto", json!({ "frequency": 3000.0, "shape": 100.0 }), json!({}), &["x.shaped > out"]);
    b.play(0.3);
    let out = b.play(0.5);
    let wrong = (1..40).map(|k| 100.0 + 500.0 * f64::from(k)).filter(|f| f % 3000.0 > 50.0).map(|f| tone(&out[0], f)).fold(0.0, f64::max);
    assert!(wrong < 0.005, "{wrong}");
}

#[test]
fn sto_sub_has_a_gate() {
    let of = |v: f64| {
        let mut b = with("sto", json!({}), json!({ "v": volts(v) }), &["v.sum > x.subGate", "x.sub > out"]);
        peak(&b.play(0.1)[0])
    };
    assert_eq!(of(0.0), 0.0);
    assert!(of(5.0) > 0.55);
}

#[test]
fn ripples_sings_in_tune() {
    for (volt, wanted) in [(0.0, 500.0), (1.0, 1000.0), (3.0, 4000.0)] {
        let mut b = with("ripples", json!({ "frequency": 500.0, "resonance": 100.0 }), json!({ "v": volts(volt) }), &["v.sum > x.pitch", "x.low > out"]);
        b.play(1.0);
        let out = b.play(0.5);
        near(cents(hertz(&out[0]), wanted), 0.0, 15.0);
        assert!((0.2..1.0).contains(&peak(&out[0])), "{}", peak(&out[0]));
        assert!(tone(&out[0], 3.0 * wanted) < 0.05 * tone(&out[0], wanted));
    }
    // At three quarters it does not yet.
    let mut b = with("ripples", json!({ "frequency": 500.0, "resonance": 72.0 }), json!({}), &["x.low > out"]);
    b.play(1.0);
    assert!(peak(&b.play(0.5)[0]) < 0.001);
}

#[test]
fn ripples_takes_away_what_it_should() {
    // A sine of 1000 hertz, and the corner two octaves below or above.
    let of = |corner: f64, steep: f64, out: &str| {
        let more = json!({ "osc": { "kind": "sto", "name": "S", "params": { "frequency": 1000.0 } } });
        let mut b = with("ripples", json!({ "frequency": corner, "steep": steep }), more, &["osc.sine > x.in2", &format!("x.{out} > out")]);
        b.play(0.3);
        20.0 * (f64::from(peak(&b.play(0.3)[0])) / 0.5).log10()
    };
    // 7 volts on its amplifier are a little more than what goes in.
    let more = of(16_000.0, 0.0, "low");
    assert!((0.0..4.0).contains(&more), "{more}");
    let (two, four) = (of(250.0, 0.0, "low") - more, of(250.0, 1.0, "low") - more);
    near(two, -24.6, 1.5);
    near(four, -49.0, 2.5);
    assert!(of(4000.0, 1.0, "high") < -11.0 && of(100.0, 1.0, "high") > -1.0);
    near(of(1000.0, 0.0, "band"), 0.0, 1.0);

    let shut = json!({ "v": volts(0.0), "osc": { "kind": "sto", "name": "S" } });
    let mut b = with("ripples", json!({}), shut, &["osc.sine > x.in2", "v.sum > x.levelCv", "x.low > out", "x.high > out"]);
    b.play(0.1);
    let out = b.play(0.2);
    assert!(peak(&out[0]) == 0.0 && peak(&out[1]) > 0.0);
}

#[test]
fn pamela_keeps_time() {
    // Four a beat, one, one in two beats, three in eight, and nothing but the offset.
    let p = json!({
        "bpm": 120.0, "rate1": 20, "rate2": 14, "rate3": 12, "rate4": 20, "steps4": 8, "hits4": 3, "wave5": 0, "level5": 0, "offset5": 40,
        "rate7": 14, "wave7": 2, "rate8": 20, "wave8": 7, "loop8": 4,
    });
    let mut b = with("pamela", p, json!({}), &["x.out1 > out", "x.out2 > out", "x.out3 > out", "x.out4 > out", "x.out5 > out", "x.out7 > out", "x.out8 > out"]);
    let out = b.play(16.0);
    let count = |k: usize| out[k].windows(2).filter(|w| w[0] < 0.25 && w[1] >= 0.25).count() + usize::from(out[k][0] >= 0.25);
    assert_eq!([count(0), count(1), count(2), count(3)], [128, 32, 16, 48]);
    // From nothing, like every knob.
    assert!(out[4][4000..].iter().all(|s| (*s - 0.2).abs() < 1e-5));
    near(f64::from(peak(&out[5])), 0.5, 0.001);
    let bar = RATE as usize / 2;
    let all: Vec<f32> = (0..32).map(|k| out[6][k * bar / 4 + 100]).collect();
    assert!(all[4..].chunks(4).all(|four| four == &all[4..8]) && all[4] != all[5], "{all:?}");
}

#[test]
fn pamela_follows_a_clock_and_stops() {
    let p = json!({ "rate1": 20, "rate2": 14 });
    let quick = json!({ "c": { "kind": "pamela", "name": "C", "params": { "bpm": 150.0, "rate1": 20 } } });
    let mut b = with("pamela", p.clone(), quick, &["c.out1 > x.clock", "x.out1 > out", "x.out2 > out", "c.out2 > out"]);
    b.play(4.0);
    let out = b.play(8.0);
    near(ups(&out[0], 0.2).len() as f64, 80.0, 1.0);
    near(ups(&out[1], 0.2).len() as f64, 20.0, 1.0);

    let mut b = with("pamela", p, json!({ "v": volts(0.0) }), &["v.sum > x.runGate", "x.out1 > out"]);
    assert_eq!(peak(&b.play(1.0)[0]), 0.0);
}

#[test]
fn follower_says_how_loud() {
    let tone = json!({ "osc": { "kind": "sto", "name": "S" }, "vca": volts(0.0) });
    let mut b = with("follower", json!({ "gain": 0.0 }), tone, &["osc.sine > x.in", "x.out > out", "x.inverted > out", "x.gate > out"]);
    b.play(0.3);
    let out = b.play(0.3);
    assert!(out[0].iter().all(|s| (*s - 0.5).abs() < 0.01), "it does not tremble with the sound");
    assert!(out[1].iter().all(|s| (*s - 0.5).abs() < 0.01) && out[2].iter().all(|s| *s == 1.0));
}

fn beat_hears(bpm: f64) {
    {
        // A kick on each beat, a snare on every second one, a hat on eighths, and a bass between.
        let drum = |model: f64, hertz: f64| json!({ "kind": "plaits", "name": "D", "params": { "model": model, "frequency": hertz } });
        let song = json!({
            "c": { "kind": "pamela", "name": "C", "params": { "bpm": bpm, "rate1": 14, "rate2": 12, "phase2": 50, "rate3": 17, "rate4": 20, "chance4": 50, "rate5": 14, "width5": 5 } },
            "kick": drum(13.0, 50.0), "snare": drum(14.0, 200.0), "hat": drum(15.0, 400.0), "bass": drum(11.0, 110.0),
            "a": { "kind": "mix", "name": "M" }, "b": { "kind": "mix", "name": "N" },
        });
        let cables = ["c.out1 > kick.trigger", "c.out2 > snare.trigger", "c.out3 > hat.trigger", "c.out4 > bass.trigger", "kick.out > a.in1", "snare.out > a.in2", "hat.out > a.in3", "a.out > b.in1", "bass.out > b.in2", "b.out > x.in", "x.beat > out", "x.clock > out", "c.out1 > out"];
        let mut b = with("beat", json!({}), song, &cables);
        let start = b.play(10.0);
        println!("{:?}", ups(&start[0], 0.5).iter().map(|x| ups(&start[2], 0.2).iter().map(|r| (*x as f64 - *r as f64) / 48.0).min_by(|a, b| a.abs().total_cmp(&b.abs())).unwrap().round()).collect::<Vec<_>>());
        let out = b.play(10.0);
        let (beats, real) = (ups(&out[0], 0.5), ups(&out[2], 0.2));
        near(beats.len() as f64, 10.0 * bpm / 60.0, 1.5);
        near(ups(&out[1], 0.5).len() as f64, 40.0 * bpm / 60.0, 3.0);
        // The song ends before the last of its beats is there.
        let off: Vec<f64> = beats.iter().filter(|x| **x < out[0].len() - 4800).map(|x| real.iter().map(|r| *x as f64 - *r as f64).min_by(|a, b| a.abs().total_cmp(&b.abs())).unwrap() / 48.0).collect();
        println!("{bpm}: {off:.1?}");
        let most = off.iter().fold(0.0f64, |m, o| m.max(o.abs()));
        assert!(most < 25.0, "{bpm}: {off:.1?} ms");
    }
}

#[test]
fn beat_hears_84() {
    beat_hears(84.0);
}

#[test]
fn beat_hears_100() {
    beat_hears(100.0);
}

#[test]
fn beat_hears_128() {
    beat_hears(128.0);
}

#[test]
fn beat_hears_165() {
    beat_hears(165.0);
}

#[test]
fn beat_hears_a_clock() {
    // Nothing but the gates of another module, which make a click where they end too.
    for (bpm, rate) in [(90.0, 14), (120.0, 14), (140.0, 14), (120.0, 17), (120.0, 20), (100.0, 20)] {
        let mut b = with("beat", json!({}), json!({ "c": { "kind": "pamela", "name": "C", "params": { "bpm": bpm, "rate1": rate } } }), &["c.out1 > x.in", "x.beat > out"]);
        b.play(5.0);
        let beats = ups(&b.play(6.0)[0], 0.5).len() as f64;
        println!("{bpm} {rate}: {beats}");
        near(beats, 6.0 * bpm / 60.0, 1.5);
    }
}

#[test]
fn beat_is_silent_in_silence() {
    let mut b = with("beat", json!({}), json!({ "c": clock(120.0) }), &["x.clock > out"]);
    assert_eq!(peak(&b.play(1.0)[0]), 0.0);
}

fn clouds(params: Value, cables: &[&str]) -> Bench {
    let more = json!({ "osc": { "kind": "sto", "name": "S", "params": { "frequency": 440.0 } }, "c": clock(120.0), "v": volts(5.0) });
    with("clouds", params, more, cables)
}

#[test]
fn clouds_plays_grains() {
    let wet = |more: Value| {
        let mut p = json!({ "mix": 100.0, "reverb": 0.0, "spread": 0.0, "size": 0.3 });
        p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        p
    };
    for (pitch, wanted) in [(0.0, 440.0), (12.0, 880.0), (-12.0, 220.0)] {
        let mut b = clouds(wet(json!({ "pitch": pitch })), &["osc.sine > x.left", "x.outLeft > out", "x.outRight > out"]);
        b.play(2.0);
        let out = b.play(2.0);
        let (right, wrong) = (spread(&out[0], wanted), spread(&out[0], wanted * 1.5));
        assert!(right > 20.0 * wrong, "{pitch}: {right} {wrong}");
        assert!((0.1..1.1).contains(&peak(&out[0])), "{}", peak(&out[0]));
        assert!((loud(&out[0]) / 0.35 - 1.0).abs() < 0.6, "{}", loud(&out[0]));
    }
    // Nothing by itself in the middle of Density, and one for each trigger.
    let mut b = clouds(wet(json!({ "density": 0.0 })), &["osc.sine > x.left", "x.outLeft > out"]);
    assert!(peak(&b.play(1.0)[0]) < 1e-6);
    let mut b = clouds(wet(json!({ "density": 0.0, "size": 0.1 })), &["osc.sine > x.left", "c.out1 > x.trigger", "x.outLeft > out"]);
    b.play(1.0);
    let out = b.play(2.0);
    let silent = out[0].iter().filter(|s| s.abs() < 1e-6).count() as f64 / out[0].len() as f64;
    near(silent, 0.8, 0.02);
    // Everything up. It holds for a long time.
    let mut b = clouds(json!({ "mix": 100.0, "feedback": 100.0, "reverb": 100.0, "density": 100.0, "texture": 100.0, "gain": 6.0 }), &["osc.sine > x.left", "x.outLeft > out"]);
    b.play(10.0);
    let most = peak(&b.play(2.0)[0]);
    assert!(most < 1.21, "{most}");
}

/// How much there is around a frequency. Grains smear it.
fn spread(sound: &[f32], hertz: f64) -> f64 {
    (-10..=10).map(|k| tone(sound, hertz + f64::from(k)).powi(2)).sum::<f64>().sqrt()
}

#[test]
fn clouds_freezes() {
    let p = |freeze: f64| json!({ "mix": 100.0, "reverb": 0.0, "freeze": freeze });
    let mut b = clouds(p(0.0), &["osc.sine > x.left", "x.outLeft > out"]);
    b.play(2.0);
    b.graph.set_param("x", 11, 1.0);
    b.graph.set_param("osc", 0, 0.0);
    b.play(4.0);
    let out = b.play(1.0);
    assert!(spread(&out[0], 440.0) > 0.05, "what was there goes on");
}

#[test]
fn plaits_plays_all_of_its_models() {
    for model in 0..16 {
        let mut lowest = f32::MAX;
        for (h, t, m) in [(50.0, 50.0, 50.0), (0.0, 0.0, 0.0), (100.0, 100.0, 100.0), (100.0, 0.0, 100.0), (0.0, 100.0, 0.0), (20.0, 70.0, 90.0)] {
            for hertz in [55.0, 440.0, 3520.0] {
                let p = json!({ "model": model, "harmonics": h, "timbre": t, "morph": m, "frequency": hertz });
                let mut b = with("plaits", p, json!({}), &["x.out > out", "x.aux > out"]);
                b.play(0.2);
                // By itself the string is struck at random, and may be still for half a second.
                let out = b.play(if model == 11 && h == 50.0 { 4.0 } else { 0.5 });
                for (k, sound) in out.iter().enumerate() {
                    assert!(peak(sound) < 0.8, "{model} {k} at {h} {t} {m} {hertz}: {}", peak(sound));
                    let mean = sound.iter().sum::<f32>() / sound.len() as f32;
                    assert!(mean.abs() < 0.04, "{model} {k} at {h} {t} {m} {hertz} leans {mean}");
                }
                if h == 50.0 {
                    println!("{:>2} {hertz:>5}: {:.3} {:.3}  {:.3} {:.3}", model + 1, peak(&out[0]), loud(&out[0]), peak(&out[1]), loud(&out[1]));
                    lowest = lowest.min(loud(&out[0]));
                }
            }
        }
        assert!(lowest > 0.02, "{model}: {lowest}");
    }
}

#[test]
fn plaits_is_in_tune() {
    for (model, h) in [(0, 50.0), (1, 50.0), (2, 17.0), (4, 0.0), (5, 0.0), (11, 50.0), (11, 80.0), (12, 50.0)] {
        for hertz in [110.0, 440.0] {
            let cables = if model > 10 { vec!["c.out1 > x.trigger", "x.out > out"] } else { vec!["x.out > out"] };
            let p = json!({ "model": model, "harmonics": h, "timbre": 20.0, "morph": 70.0, "frequency": hertz });
            let mut b = with("plaits", p, json!({ "c": clock(30.0) }), &cables);
            b.play(0.3);
            let out = b.play(1.0);
            let best = (-60..=60).map(|c| f64::from(c) * 0.5).max_by(|a, b| {
                let at = |c: f64| tone(&out[0], hertz * (c / 1200.0).exp2());
                at(*a).total_cmp(&at(*b))
            });
            println!("{model} {h} {hertz}: {best:?}");
            near(best.unwrap(), 0.0, if h == 80.0 { 20.0 } else { 3.0 });
        }
    }
}

#[test]
fn plaits_waits_for_its_trigger() {
    for model in 0..16 {
        let p = json!({ "model": model, "decay": 20.0, "frequency": 220.0, "morph": 30.0 });
        let late = json!({ "c": { "kind": "pamela", "name": "C", "params": { "bpm": 30.0, "rate1": 14, "width1": 10, "phase1": 50 } } });
        let mut b = with("plaits", p, late, &["c.out1 > x.trigger", "x.out > out"]);
        let out = b.play(2.9);
        let at = |from: f64, to: f64| peak(&out[0][(from * f64::from(RATE)) as usize..(to * f64::from(RATE)) as usize]);
        assert!(at(0.1, 0.9) < 0.005, "{model} before: {}", at(0.1, 0.9));
        // Single clicks can come late.
        assert!(at(1.0, 1.1) > if model == 10 { 0.0 } else { 0.05 }, "{model} struck: {}", at(1.0, 1.1));
        assert!(at(2.7, 2.9) < 0.3 * at(1.0, 1.1).max(0.05), "{model} after: {}", at(2.7, 2.9));
    }
}
