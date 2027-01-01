//! The channel EQ of a small console: low cut, bass, a mid that can be moved,
//! and treble.

use super::{effect, is_on, one_in_one_out, lowest, log, linear, rests_at};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f64::consts::{FRAC_1_SQRT_2, PI};
use std::sync::Arc;

pub struct Eq;

const CUT: (f64, f64) = (20.0, 400.0);
const GAIN: (f64, f64) = (-15.0, 15.0);
const MID: (f64, f64) = (100.0, 8000.0);
const LOW_AT: f64 = 80.0;
const HIGH_AT: f64 = 12_000.0;
/// How narrow the mid is.
const MID_Q: f64 = 0.9;
/// How long the low cut takes to come and go.
const CUT_SECONDS: f64 = 0.01;

const LOW_CUT: usize = 0;
const LOW: usize = 1;
const MIDDLE: usize = 2;
const MID_AT: usize = 3;
const HIGH: usize = 4;
const ON: usize = 5;

impl KindOf for Eq {
    fn kind(&self) -> Kind {
        effect("eq", "EQ", vec![
            lowest(log("lowCut", "Low cut", Unit::Hertz, CUT, CUT.0), "Off"),
            linear("low", "Low", Unit::Decibels, GAIN, 0.0),
            linear("mid", "Mid", Unit::Decibels, GAIN, 0.0),
            log("midFreq", "Mid freq", Unit::Hertz, MID, 1000.0),
            linear("high", "High", Unit::Decibels, GAIN, 0.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |rate, channels| {
            Box::new(Equalizer {
                rate: rate as f64,
                bands: [Shape::flat(); 4],
                memory: vec![[[0.0; 2]; 4]; channels],
                cut: 0.0,
                begun: false,
            })
        })
    }
}

/// A state variable filter after Andrew Simper (cytomic.com), which stays
/// calm when it is moved quickly. All that a band needs per sample.
#[derive(Clone, Copy, PartialEq)]
pub(super) struct Shape {
    a: [f64; 3],
    /// How much of the input, the band and the low part are in the output.
    m: [f64; 3],
}

impl Shape {
    pub fn flat() -> Self {
        Self { a: [1.0, 0.0, 0.0], m: [1.0, 0.0, 0.0] }
    }

    pub fn new(g: f64, k: f64, m: [f64; 3]) -> Self {
        let a1 = 1.0 / (1.0 + g * (g + k));
        Self { a: [a1, g * a1, g * g * a1], m }
    }

    pub fn low_cut(w: f64, q: f64) -> Self {
        let k = 1.0 / q;
        Self::new(w, k, [1.0, -k, -1.0])
    }

    pub fn low(w: f64, decibels: f64, q: f64) -> Self {
        let (a, k) = (10f64.powf(decibels / 40.0), 1.0 / q);
        Self::new(w / a.sqrt(), k, [1.0, k * (a - 1.0), a * a - 1.0])
    }

    pub fn high(w: f64, decibels: f64, q: f64) -> Self {
        let (a, k) = (10f64.powf(decibels / 40.0), 1.0 / q);
        Self::new(w * a.sqrt(), k, [a * a, k * (1.0 - a) * a, 1.0 - a * a])
    }

    pub fn bell(w: f64, decibels: f64, q: f64) -> Self {
        let a = 10f64.powf(decibels / 40.0);
        let k = 1.0 / (q * a);
        Self::new(w, k, [1.0, k * (a * a - 1.0), 0.0])
    }

    pub fn between(from: &Self, to: &Self, share: f64) -> Self {
        let mix = |a: [f64; 3], b: [f64; 3]| std::array::from_fn(|i| a[i] + (b[i] - a[i]) * share);
        Self { a: mix(from.a, to.a), m: mix(from.m, to.m) }
    }

    pub fn run(&self, memory: &mut [f64; 2], x: f64) -> f64 {
        let [s1, s2] = *memory;
        let v3 = x - s2;
        let v1 = self.a[0] * s1 + self.a[1] * v3;
        let v2 = s2 + self.a[1] * s1 + self.a[2] * v3;
        *memory = [2.0 * v1 - s1, 2.0 * v2 - s2];
        self.m[0] * x + self.m[1] * v1 + self.m[2] * v2
    }
}

struct Equalizer {
    rate: f64,
    bands: [Shape; 4],
    memory: Vec<[[f64; 2]; 4]>,
    /// How much of the low cut is heard. Off is not a frequency.
    cut: f64,
    begun: bool,
}

impl Equalizer {
    fn shapes(&self, values: &Values) -> [Shape; 4] {
        // Where the frequency lies between nothing and half the rate.
        let w = |hertz: f64| (PI * (hertz / self.rate).min(0.49)).tan();
        let value = |i: usize| values[i].to as f64;
        [
            Shape::low_cut(w(value(LOW_CUT)), FRAC_1_SQRT_2),
            Shape::low(w(LOW_AT), value(LOW), FRAC_1_SQRT_2),
            Shape::bell(w(value(MID_AT)), value(MIDDLE), MID_Q),
            Shape::high(w(HIGH_AT), value(HIGH), FRAC_1_SQRT_2),
        ]
    }
}

impl Processor for Equalizer {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let moves = |i: usize| values[i].from != values[i].to;
        let from = self.bands;
        let cut_wanted = if values[LOW_CUT].to as f64 > CUT.0 { 1.0 } else { 0.0 };
        if !self.begun || (0..ON).any(moves) {
            self.bands = self.shapes(values);
        }
        let from = if self.begun { from } else { self.bands };
        if !self.begun {
            self.cut = cut_wanted;
        }
        self.begun = true;
        let still = from == self.bands;
        let step = (cut_wanted - self.cut).signum() / (CUT_SECONDS * self.rate);
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let mut cut = self.cut;
        for (channel, memory) in self.memory.iter_mut().enumerate() {
            cut = self.cut;
            let input = inputs.get(0, channel);
            let output = outputs.get(0, channel);
            for (i, (to, x)) in output.iter_mut().zip(input).enumerate() {
                let share = (i + 1) as f64 / frames as f64;
                let shape = |band: usize| {
                    if still { self.bands[band] } else { Shape::between(&from[band], &self.bands[band], share) }
                };
                let x = *x as f64;
                if cut != cut_wanted {
                    cut = (cut + step).clamp(0.0, 1.0);
                }
                // It listens also while it is off, so that it can come in at any time.
                let mut y = x + (shape(LOW_CUT).run(&mut memory[LOW_CUT], x) - x) * cut;
                for band in [LOW, MIDDLE, 3] {
                    y = shape(band).run(&mut memory[band], y);
                }
                *to = y as f32;
            }
        }
        self.cut = cut;
        // One bad sample must not stay in the memory for ever.
        if self.memory.iter().flatten().flatten().any(|s| !s.is_finite()) {
            self.memory.fill([[0.0; 2]; 4]);
        }
    }

    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[LOW_CUT], CUT.0) && [LOW, MIDDLE, HIGH].iter().all(|&i| rests_at(values[i], 0.0))
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        self.memory.fill([[0.0; 2]; 4]);
        self.begun = false;
    }
}

