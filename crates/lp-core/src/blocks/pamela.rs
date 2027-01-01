//! After ALM's Pamela's PRO Workout: one clock, and eight outputs that each make something else of it.
//!
//! Every output is computed from where the clock is, and from nothing else. So
//! all of them stay together for ever, and a knob can be turned at any time.

use super::modular::{Gate, VOLT, effect, module, port};
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::{PI, TAU};
use std::sync::Arc;

pub struct Pamela;

const OUTPUTS: usize = 8;
const TEMPO: (f64, f64) = (10.0, 330.0);
/// Times a beat. Below 0 it is divided: -4 is once in four beats. The names are in `pamela.ts`.
pub const RATES: [f32; 29] = [
    -512.0, -256.0, -128.0, -64.0, -32.0, -16.0, -12.0, -8.0, -6.0, -5.0, -4.0, -3.0, -2.0, -1.5, 1.0, 4.0 / 3.0, 1.5, 2.0, 8.0 / 3.0, 3.0, 4.0, 5.0, 6.0, 8.0, 12.0, 16.0, 24.0, 32.0, 48.0,
];
const ONCE: usize = 14;
/// Notes of the scales, one bit for each semitone from C. The first is none at all.
const SCALES: [u16; 9] = [0, 0xFFF, 0b1010_1011_0101, 0b0101_1010_1101, 0b0010_1001_0101, 0b0100_1010_1001, 0b0110_1010_1101, 0b0000_1000_0001, 0b0000_0000_0001];
/// Where CV goes: nowhere, then from the first input and from the second to each of these.
const GOALS: [usize; 6] = [LEVEL, OFFSET, WIDTH, PHASE, CHANCE, RATE];
/// It finds its outputs every so many samples.
const EVERY: usize = 4;
/// At full level.
const HIGHEST: f32 = 5.0 * VOLT;
/// A clock this much later than the one before counts as stopped, and this soon is no second one.
const LATE: f32 = 2.5;

/// Gate, triangle, sine, trapezoid, hump, falling and rising curve, random, smooth random.
const WAVES: usize = 9;
const RANDOM: usize = 7;
const SMOOTH: usize = 8;

/// Those of the whole module, then those of each output.
const BPM: usize = 0;
const RUN: usize = 1;
const PULSES: usize = 2;
const FIRST: usize = 3;
const RATE: usize = 0;
const WAVE: usize = 1;
const LEVEL: usize = 2;
const OFFSET: usize = 3;
const WIDTH: usize = 4;
const PHASE: usize = 5;
const STEPS: usize = 6;
const HITS: usize = 7;
const ROTATE: usize = 8;
const CHANCE: usize = 9;
const LOOP: usize = 10;
const SCALE: usize = 11;
const SWING: usize = 12;
const CV: usize = 13;
const EACH: usize = 14;

/// What the outputs do before anything is set: a pulse, a beat, a bar, something random and something slow.
const START: [(usize, usize); OUTPUTS] = [(20, 0), (17, 0), (ONCE, 0), (10, 0), (17, 5), (20, RANDOM), (10, 2), (7, SMOOTH)];

impl KindOf for Pamela {
    fn kind(&self) -> Kind {
        let mut params = vec![
            linear("bpm", "BPM", Unit::None, TEMPO, 120.0),
            Param { default: 1.0, ..switch("run", "Run") },
            linear("pulses", "Clock in", Unit::None, (1.0, 24.0), 4.0),
        ];
        for (n, (rate, wave)) in START.iter().enumerate() {
            let many = |id: &str, title: &str, range: (f64, f64), at: f64| linear(&format!("{id}{}", n + 1), title, Unit::None, range, at);
            let share = |id: &str, title: &str, at: f64| linear(&format!("{id}{}", n + 1), title, Unit::Percent, (0.0, 100.0), at);
            params.extend([
                many("rate", "Rate", (0.0, RATES.len() as f64 - 1.0), *rate as f64),
                many("wave", "Wave", (0.0, WAVES as f64 - 1.0), *wave as f64),
                share("level", "Level", 100.0),
                share("offset", "Offset", 0.0),
                share("width", "Width", 50.0),
                share("phase", "Phase", 0.0),
                many("steps", "E-Steps", (0.0, 32.0), 0.0),
                many("hits", "E-Trigs", (1.0, 32.0), 4.0),
                many("rotate", "E-Rotate", (0.0, 31.0), 0.0),
                share("chance", "Chance", 100.0),
                many("loop", "Loop", (0.0, 64.0), 0.0),
                many("scale", "Scale", (0.0, SCALES.len() as f64 - 1.0), 0.0),
                linear(&format!("swing{}", n + 1), "Swing", Unit::Percent, (50.0, 75.0), 50.0),
                many("cv", "CV", (0.0, 2.0 * GOALS.len() as f64), 0.0),
            ]);
        }
        let mut ports: Vec<Port> = [("clock", "Clk"), ("runGate", "Run"), ("cv1", "CV1"), ("cv2", "CV2")].map(|(id, title)| port(id, title, Direction::In, Signal::Cv)).into();
        ports.extend((1..=OUTPUTS).map(|n| port(&format!("out{n}"), &n.to_string(), Direction::Out, Signal::Cv)));
        module("pamela", "Pamela's PRO Workout", ports, params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Working { rate, ..Working::default() }))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
    fn shows(&self) -> bool {
        true
    }
}

/// What one output does in the step it is in. It is found once, when the step begins.
#[derive(Clone, Copy, Default, PartialEq)]
struct Step {
    /// The step and the settings it was made of.
    of: [i64; 8],
    plays: bool,
    /// This random value and the next.
    now: f32,
    next: f32,
}

#[derive(Default)]
struct Working {
    rate: f32,
    beats: f64,
    running: bool,
    clock: Gate,
    gate: Gate,
    /// Pulses since the start, samples since the last one, and samples between the last two.
    pulses: u64,
    since: f32,
    period: f32,
    salt: u32,
    steps: [Step; OUTPUTS],
    aims: [f32; OUTPUTS],
    out: [f32; OUTPUTS],
}

/// A number from 0 to 1 that is always the same for the same step.
fn chance(salt: u32, output: usize, step: i64, which: u32) -> f32 {
    let mut x = salt ^ (output as u32 + 1).wrapping_mul(0x9E37_79B9) ^ (step as u32).wrapping_mul(0x85EB_CA6B) ^ which.wrapping_mul(0xC2B2_AE35);
    for shift in [16, 13, 16] {
        x = (x ^ (x >> shift)).wrapping_mul(0x45D9_F3B5);
    }
    (x >> 8) as f32 / (1 << 24) as f32
}

/// From 0 to 1, over `t` from 0 to 1.
fn shape(wave: usize, t: f32, width: f32) -> f32 {
    let side = |t: f32, at: f32| if t < at { t / at } else { (1.0 - t) / (1.0 - at) };
    let at = width.clamp(0.001, 0.999);
    match wave {
        0 => f32::from(t < width),
        1 => side(t, at),
        // Its top moves with the width.
        2 => {
            let t = if t < at { t / at * 0.5 } else { 0.5 + (t - at) / (1.0 - at) * 0.5 };
            0.5 - 0.5 * (TAU * t).cos()
        }
        3 => (side(t, 0.5) * (1.0 + 3.0 * width)).min(1.0),
        4 => if t < at { (PI * t / at).sin() } else { 0.0 },
        5 => {
            let fast = 1.0 + 11.0 * (1.0 - width);
            ((-fast * t).exp() - (-fast).exp()) / (1.0 - (-fast).exp())
        }
        _ => {
            let fast = 1.0 + 11.0 * (1.0 - width);
            (1.0 - (-fast * t).exp()) / (1.0 - (-fast).exp())
        }
    }
}

/// The nearest note of the scale, in volts.
fn tuned(volts: f32, scale: u16) -> f32 {
    let semitones = volts / VOLT * 12.0;
    let around = semitones.round() as i32;
    let best = (around - 6..=around + 6)
        .filter(|n| scale >> n.rem_euclid(12) & 1 == 1)
        .min_by(|a, b| (*a as f32 - semitones).abs().total_cmp(&(*b as f32 - semitones).abs()));
    best.unwrap_or(around) as f32 / 12.0 * VOLT
}

impl Working {
    fn starts(&mut self) {
        (self.beats, self.pulses, self.since) = (0.0, 0, 0.0);
        self.salt = self.salt.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        self.steps = Default::default();
    }

    /// One sample on, with a clock plugged in.
    fn follows(&mut self, ticks: bool, a_beat: f64) {
        self.since += 1.0;
        if ticks {
            if self.pulses > 0 && self.since < self.rate * 20.0 {
                self.period = self.since;
            }
            // Where this pulse is, however long it took.
            self.beats = self.pulses as f64 / a_beat;
            self.pulses += 1;
            self.since = 0.0;
        } else if self.pulses > 0 && self.period > 0.0 {
            // On as fast as the last time, but never over the next pulse before it is there.
            let t = f64::from((self.since / self.period).min(0.999));
            self.beats = (self.pulses as f64 - 1.0 + t) / a_beat;
        }
    }

    fn output(&mut self, n: usize, value: impl Fn(usize) -> f32, cv: [f32; 2]) -> f32 {
        let goal = value(CV).round() as usize;
        let moved = |param: usize, full: f32, range: (f32, f32)| {
            let add = goal.checked_sub(1).map_or(0.0, |g| if GOALS[g % GOALS.len()] == param { cv[g / GOALS.len()] / HIGHEST * full } else { 0.0 });
            (value(param) + add).clamp(range.0, range.1)
        };
        let share = |param: usize| moved(param, 100.0, (0.0, 100.0)) / 100.0;
        let rate = RATES[moved(RATE, 14.0, (0.0, RATES.len() as f32 - 1.0)).round() as usize];
        let rate = if rate < 0.0 { -1.0 / f64::from(rate) } else { f64::from(rate) };
        let at = self.beats * rate + f64::from(share(PHASE));
        // Every other step comes late.
        let pair = (at / 2.0).floor();
        let (t, late) = (at / 2.0 - pair, f64::from(value(SWING)) / 100.0);
        let (step, t) = if t < late { (pair * 2.0, t / late) } else { (pair * 2.0 + 1.0, (t - late) / (1.0 - late)) };
        let (step, t) = (step as i64, t as f32);

        let whole = |param: usize| value(param).round() as i64;
        let (long, hits, rotate, round, wave) = (whole(STEPS), whole(HITS), whole(ROTATE), whole(LOOP), whole(WAVE) as usize);
        let sure = share(CHANCE);
        let of = [step, long, hits, rotate, round, (sure * 1000.0) as i64, wave as i64, 1];
        if self.steps[n].of != of {
            let salt = if round > 0 { 77 } else { self.salt };
            let within = |step: i64| if round > 0 { step.rem_euclid(round) } else { step };
            let plays = |step: i64| {
                let s = within(step);
                let hit = long == 0 || ((s + rotate).rem_euclid(long) * hits.min(long)).rem_euclid(long) < hits.min(long);
                hit && (sure >= 1.0 || chance(salt, n, s, 0) < sure)
            };
            // A random voltage stays until the next step that plays.
            let last = (0..64).map(|back| step - back).find(|s| plays(*s)).unwrap_or(step);
            self.steps[n] = Step { of, plays: plays(step), now: chance(salt, n, within(last), 1), next: chance(salt, n, within(step + 1), 1) };
        }
        let s = self.steps[n];
        let wave = match wave {
            RANDOM => s.now,
            SMOOTH => chance_between(s.now, s.next, t),
            wave if s.plays => shape(wave, t, share(WIDTH)),
            _ => 0.0,
        };
        let volts = (wave * share(LEVEL) + share(OFFSET)).clamp(0.0, 1.0) * HIGHEST;
        match SCALES[whole(SCALE) as usize] {
            0 => volts,
            scale => tuned(volts, scale),
        }
    }
}

fn chance_between(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t * t * (3.0 - 2.0 * t)
}

impl Processor for Working {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let (clocked, gated) = (inputs.is_wired(0), inputs.is_wired(1));
        let a_beat = f64::from(values[PULSES].to.round().max(1.0));
        for i in 0..frames {
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv } else { 0.0 }
            };
            self.gate.opens(cv(1));
            let run = is_on(values[RUN]) && (!gated || self.gate.high);
            if run && !self.running {
                self.starts();
            }
            let ticks = self.clock.opens(cv(0));
            let begun = !clocked || self.pulses > 0 || ticks;
            if run && clocked {
                self.follows(ticks, a_beat);
            } else if run && self.running {
                self.beats += f64::from(values[BPM].at(i, frames)) / 60.0 / f64::from(self.rate);
            }
            self.running = run;
            // With the clock gone for long it is as if it were stopped.
            let sounds = run && begun && !(clocked && self.period > 0.0 && self.since > self.period * LATE);
            // Every fourth sample is found, and the way to it is straight.
            if i % EVERY == 0 {
                for n in 0..OUTPUTS {
                    let value = |param: usize| values[FIRST + n * EACH + param].at(i, frames);
                    self.aims[n] = if sounds { self.output(n, value, [cv(2), cv(3)]) } else { 0.0 };
                }
            }
            let left = (EVERY - i % EVERY) as f32;
            for n in 0..OUTPUTS {
                self.out[n] += (self.aims[n] - self.out[n]) / left;
                outputs.get(n, 0)[i] = self.out[n];
            }
        }
    }

    /// A bit for each output that is above 1 volt, and one for running.
    fn reading(&self) -> f32 {
        let lamps = self.out.iter().enumerate().map(|(n, v)| u32::from(*v > VOLT) << n).sum::<u32>();
        (lamps + (u32::from(self.running) << OUTPUTS)) as f32
    }

    fn reset(&mut self) {
        let (rate, salt) = (self.rate, self.salt);
        *self = Self { rate, salt, ..Self::default() };
    }
}
