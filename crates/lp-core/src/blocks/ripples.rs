//! After Mutable Instruments' Ripples (2020): four poles in a row, heard at different places.
//!
//! Solved like the [`Filter`](super::filter), but what is bent here is the way
//! back, as by the amplifier that the module has there. So it sings as a clean
//! sine, and a loud sound stays clean unless the first input drives it.

use super::modular::{SWING, VOLT, effect, module, port, ratio};
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::PI;
use std::sync::Arc;

pub struct Ripples;

const CUTOFFS: (f64, f64) = (20.0, 20_000.0);
/// The first input at its loudest.
const MOST_IN: f32 = 5.0;
/// It begins to sing at three quarters of the knob, with a feedback of 4.
const FEEDBACK: f32 = 4.0 / 0.75;
/// What the voltage on the low pass's amplifier is without a plug, and the one that leaves it as loud as it is.
const NORMAL: f32 = 7.0 * VOLT;
const UNITY: f32 = 5.0 * VOLT;
/// How much of the bass that resonance takes away is given back.
const BASS: f32 = 0.35;

const CUTOFF: usize = 0;
const RESONANCE: usize = 1;
const LEVEL: usize = 2;
const AMOUNT: usize = 3;
const STEEP: usize = 4;

impl KindOf for Ripples {
    fn kind(&self) -> Kind {
        let (cv, audio) = (Signal::Cv, Signal::Audio);
        module("ripples", "Ripples", vec![
            port("in1", "In 1", Direction::In, audio),
            port("in2", "In 2", Direction::In, audio),
            port("fm", "FM", Direction::In, cv),
            port("pitch", "V/Oct", Direction::In, cv),
            port("resonanceCv", "Reso", Direction::In, cv),
            port("levelCv", "Level", Direction::In, cv),
            port("high", "HP", Direction::Out, audio),
            port("band", "BP", Direction::Out, audio),
            port("low", "LP", Direction::Out, audio),
        ], vec![
            log("frequency", "Frequency", Unit::Hertz, CUTOFFS, 1000.0),
            linear("resonance", "Reso", Unit::Percent, (0.0, 100.0), 0.0),
            linear("level", "In 1", Unit::Percent, (0.0, 100.0), 20.0),
            linear("fmAmount", "FM", Unit::Percent, (-100.0, 100.0), 0.0),
            Param { default: 1.0, ..switch("steep", "24 dB") },
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Poles { rate, stages: [0.0; 4], steep: -1.0, seed: 1 }))
    }
}

struct Poles {
    rate: f32,
    stages: [f32; 4],
    /// From two poles to four, so that the switch doesn't click. Below 0 it has not begun.
    steep: f32,
    seed: u32,
}

impl Processor for Poles {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let opened = inputs.is_wired(5);
        let steep = f32::from(is_on(values[STEEP]));
        if self.steep < 0.0 {
            self.steep = steep;
        }
        let quickly = 1.0 / (0.01 * self.rate);
        for i in 0..frames {
            let value = |param: usize| values[param].at(i, frames);
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv } else { 0.0 }
            };
            self.steep += (steep - self.steep).clamp(-quickly, quickly);
            let hertz = (value(CUTOFF) * ratio((cv(3) + cv(2) * value(AMOUNT) / 100.0).clamp(-2.0, 2.0))).clamp(5.0, self.rate * 0.45);
            let g = (PI * hertz / self.rate).tan();
            let g = g / (1.0 + g);
            // 8 volts turn the resonance all the way.
            let k = (value(RESONANCE) / 100.0 + cv(4) / (8.0 * VOLT)).clamp(0.0, 1.0) * FEEDBACK;
            self.seed = self.seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let hiss = (self.seed >> 16) as f32 / 65_536.0 * 1e-6;
            // Up to 7 volts nearly as it is, and then it gives in.
            let first = cv(0) * value(LEVEL) / 100.0 * MOST_IN;
            let x = (first / 0.9).tanh() * 0.9 + cv(1) + hiss;
            let rest = self.stages.iter().fold(0.0, |sum, s| sum * g + s * (1.0 - g));
            let g4 = g * g * g * g;
            // Where it ends up if nothing were bent, and then what the bent way back makes of it.
            let (fed, back) = (x * (1.0 + k * BASS), (g4 * x + rest) / (1.0 + k * g4));
            let u = fed - k * (back / SWING).tanh() * SWING;
            let mut y = [u, 0.0, 0.0, 0.0, 0.0];
            for (n, s) in self.stages.iter_mut().enumerate() {
                let v = (y[n] - *s) * g;
                y[n + 1] = v + *s;
                *s = y[n + 1] + v;
            }
            if !y[4].is_finite() {
                self.stages = [0.0; 4];
                y = [0.0; 5];
            }
            let high = y[0] - y[1];
            let band2 = 2.0 * (y[1] - y[2]);
            let band4 = 4.0 * (y[2] - 2.0 * y[3] + y[4]);
            let low = y[2] + (y[4] - y[2]) * self.steep;
            let level = (if opened { cv(5).max(0.0) } else { NORMAL }) / UNITY;
            // Above 5 volts it gives in more and more.
            let level = if level > 1.0 { 1.0 + (level - 1.0).tanh() * 0.5 } else { level };
            outputs.get(0, 0)[i] = high;
            outputs.get(1, 0)[i] = band2 + (band4 - band2) * self.steep;
            outputs.get(2, 0)[i] = low * level;
        }
    }

    fn reset(&mut self) {
        (self.stages, self.steep) = ([0.0; 4], -1.0);
    }
}
