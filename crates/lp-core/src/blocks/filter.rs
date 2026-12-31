//! A resonant low pass of four poles in a row, as in a Moog.
//!
//! The four one-pole stages and the way back are solved together without a
//! delay (Zavalishin, "The Art of VA Filter Design", chapter 5), so the knob
//! stays in tune and full resonance sings by itself. What goes in is bent like
//! in a transistor, which also keeps the resonance finite.

use super::modular::{effect, module, port, ratio};
use super::{amplitude, linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::PI;
use std::sync::Arc;

pub struct Filter;

const CUTOFFS: (f64, f64) = (20.0, 20_000.0);
const DRIVES: (f64, f64) = (0.0, 24.0);
const AMOUNTS: (f64, f64) = (-100.0, 100.0);
/// From 4 on it sings.
const FEEDBACK: f32 = 4.3;
/// How much of the bass that resonance takes away is given back.
const BASS: f32 = 0.5;

const CUTOFF: usize = 0;
const RESONANCE: usize = 1;
const DRIVE: usize = 2;
const AMOUNT: usize = 3;

impl KindOf for Filter {
    fn kind(&self) -> Kind {
        module("filter", "Filter", vec![
            port("in", "In", Direction::In, Signal::Audio),
            port("pitch", "1V/Oct", Direction::In, Signal::Cv),
            port("cv", "CV", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Audio),
        ], vec![
            log("cutoff", "Cutoff", Unit::Hertz, CUTOFFS, 1000.0),
            linear("resonance", "Resonance", Unit::Percent, (0.0, 100.0), 0.0),
            linear("drive", "Drive", Unit::Decibels, DRIVES, 0.0),
            linear("amount", "CV", Unit::Percent, AMOUNTS, 0.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, true, |rate, inputs| Box::new(Ladder { rate, stages: vec![[0.0; 4]; inputs[0]], seed: 1 }))
    }
}

struct Ladder {
    rate: f32,
    stages: Vec<[f32; 4]>,
    seed: u32,
}

impl Processor for Ladder {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let mut poles = [(0.0f32, 0.0f32, 0.0f32); lp_graph::CHUNK];
        for (i, pole) in poles[..frames].iter_mut().enumerate() {
            let value = |param: usize| values[param].at(i, frames);
            let cv = (inputs.get(1, 0)[i] + inputs.get(2, 0)[i] * value(AMOUNT) / 100.0).clamp(-2.0, 2.0);
            let cv = if cv.is_finite() { cv } else { 0.0 };
            let hertz = (value(CUTOFF) * ratio(cv)).clamp(5.0, self.rate * 0.45);
            let g = (PI * hertz / self.rate).tan();
            *pole = (g / (1.0 + g), value(RESONANCE) / 100.0 * FEEDBACK, amplitude(value(DRIVE)));
        }
        for (channel, stages) in self.stages.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let (g, k, drive) = poles[i];
                // A real one is never quite silent, or it could not begin to sing.
                self.seed = self.seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let hiss = (self.seed >> 16) as f32 / 65_536.0 * 1e-6;
                // What the four stages will add by themselves in this sample.
                let rest = stages.iter().fold(0.0, |sum, s| sum * g + s * (1.0 - g));
                let g4 = g * g * g * g;
                let x = input[i] * drive + hiss;
                // Bent at the way in: solved for a straight line first, then bent once.
                let u = ((x * (1.0 + k * BASS) - k * rest) / (1.0 + k * g4)).tanh();
                let mut y = u;
                for s in stages.iter_mut() {
                    let v = (y - *s) * g;
                    y = v + *s;
                    *s = y + v;
                }
                *to = y;
            }
            if stages.iter().any(|s| !s.is_finite()) {
                *stages = [0.0; 4];
            }
        }
    }

    fn reset(&mut self) {
        self.stages.fill([0.0; 4]);
    }
}
