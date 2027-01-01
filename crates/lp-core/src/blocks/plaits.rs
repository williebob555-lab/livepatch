//! After Mutable Instruments' Plaits: sixteen ways of making a sound behind the same few knobs.
//!
//! The ways themselves are in [`models`](super::models). Here is what is around them:
//! the three knobs with their amounts, a decay of its own that a trigger starts, and
//! the gate at the end that shuts like a struck drum.

use super::models::{Ask, MODELS, STRUCK, Voice};
use super::modular::{Gate, MIDDLE_C, SWING, VOLT, effect, module, port, ratio};
use super::{linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::TAU;
use std::sync::Arc;

pub struct Plaits;

/// Eight octaves from the lowest C of a piano's.
const FREQUENCIES: (f64, f64) = (MIDDLE_C / 16.0, MIDDLE_C * 16.0);
/// How long a trigger sounds, in seconds, with Decay at either end.
const DECAYS: (f32, f32) = (0.03, 6.0);
/// The gate at the end opens in this time.
const OPENS: f32 = 0.001_5;
/// How far its filter opens, in hertz.
const OPEN: f32 = 18_000.0;
/// Below this, in hertz, nothing comes out.
const GROUND: f32 = 8.0;
/// How fast a knob is followed, in seconds.
const FOLLOW: f32 = 0.004;
/// In octaves, how far FM and the decay reach at full amount.
const REACH: f32 = 5.0;

const MODEL: usize = 0;
const FREQUENCY: usize = 1;
const HARMONICS: usize = 2;
const TIMBRE: usize = 3;
const MORPH: usize = 4;
const TIMBRE_AMOUNT: usize = 5;
const FM_AMOUNT: usize = 6;
const MORPH_AMOUNT: usize = 7;
const COLOUR: usize = 8;
const DECAY: usize = 9;

impl KindOf for Plaits {
    fn kind(&self) -> Kind {
        let cv = Signal::Cv;
        let amount = |id: &str, title: &str| linear(id, title, Unit::Percent, (-100.0, 100.0), 0.0);
        let share = |id: &str, title: &str| linear(id, title, Unit::Percent, (0.0, 100.0), 50.0);
        module("plaits", "Plaits", vec![
            port("modelCv", "Model", Direction::In, cv),
            port("timbreCv", "Timbre", Direction::In, cv),
            port("fm", "FM", Direction::In, cv),
            port("morphCv", "Morph", Direction::In, cv),
            port("harmonicsCv", "Harmo", Direction::In, cv),
            port("trigger", "Trig", Direction::In, cv),
            port("level", "Level", Direction::In, cv),
            port("pitch", "V/Oct", Direction::In, cv),
            port("out", "Out", Direction::Out, Signal::Audio),
            port("aux", "Aux", Direction::Out, Signal::Audio),
        ], vec![
            linear("model", "Model", Unit::None, (0.0, MODELS as f64 - 1.0), 0.0),
            log("frequency", "Frequency", Unit::Hertz, FREQUENCIES, MIDDLE_C),
            share("harmonics", "Harmonics"),
            share("timbre", "Timbre"),
            share("morph", "Morph"),
            amount("timbreAmount", "Timbre CV"),
            amount("fmAmount", "FM"),
            amount("morphAmount", "Morph CV"),
            share("colour", "Gate colour"),
            share("decay", "Decay"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| {
            Box::new(Playing {
                rate,
                voice: Voice::new(rate),
                model: usize::MAX,
                fade: 0.0,
                trigger: Gate::default(),
                decay: 0.0,
                open: 0.0,
                knobs: [-1.0; 3],
                poles: [[0.0; 2]; 2],
                leans: [0.0; 2],
            })
        })
    }
    fn sounds_alone(&self) -> bool {
        true
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Playing {
    rate: f32,
    voice: Voice,
    model: usize,
    /// From 0 to 1 after another model was chosen.
    fade: f32,
    trigger: Gate,
    /// From 1 to 0 after a trigger.
    decay: f32,
    /// How far the gate at the end is open, from 0 to 1.
    open: f32,
    knobs: [f32; 3],
    poles: [[f32; 2]; 2],
    leans: [f32; 2],
}

impl Processor for Playing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let (struck, levelled) = (inputs.is_wired(5), inputs.is_wired(6));
        let follow = 1.0 - (-1.0 / (FOLLOW * self.rate)).exp();
        let seconds = DECAYS.0 * (DECAYS.1 / DECAYS.0).powf(values[DECAY].to / 100.0);
        let falls = super::fall(seconds / 5.0, self.rate);
        let opens = 1.0 - (-1.0 / (OPENS * self.rate)).exp();
        let ground = 1.0 - (-TAU * GROUND / self.rate).exp();
        let colour = values[COLOUR].to / 100.0;
        for i in 0..frames {
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv.clamp(-2.0, 2.0) } else { 0.0 }
            };
            let value = |param: usize| values[param].at(i, frames);
            let hit = self.trigger.opens(cv(5));
            // 8 volts go through all of them. With triggers, it changes only at a trigger.
            if hit || !struck || self.model == usize::MAX {
                let model = (values[MODEL].to + cv(0) / (8.0 * VOLT) * MODELS as f32).round().clamp(0.0, MODELS as f32 - 1.0) as usize;
                if model != self.model {
                    if self.model != usize::MAX {
                        self.fade = 0.0;
                    }
                    self.model = model;
                    self.voice.changes(model);
                }
            }
            self.fade = (self.fade + 1.0 / (0.003 * self.rate)).min(1.0);
            self.decay = if hit { 1.0 } else { self.decay * falls };
            let drum = self.model >= STRUCK;

            // An amount with no cable takes the decay, once there are triggers.
            let moved = |input: usize, param: usize| {
                let by = if inputs.is_wired(input) { cv(input) / (8.0 * VOLT) } else if struck { self.decay } else { 0.0 };
                by * value(param) / 100.0
            };
            let aims = [value(HARMONICS) / 100.0 + cv(4) / (8.0 * VOLT), value(TIMBRE) / 100.0 + moved(1, TIMBRE_AMOUNT), value(MORPH) / 100.0 + moved(3, MORPH_AMOUNT)];
            for (now, aim) in self.knobs.iter_mut().zip(aims) {
                let aim = aim.clamp(0.0, 1.0);
                *now += (aim - *now) * if *now < 0.0 { 1.0 } else { follow };
            }
            let fm = if inputs.is_wired(2) { cv(2) / VOLT } else if struck { self.decay * REACH } else { 0.0 } * value(FM_AMOUNT) / 100.0;
            let hertz = value(FREQUENCY) * ratio(cv(7)) * fm.exp2();
            let level = (cv(6) / (5.0 * VOLT)).clamp(0.0, 1.0);
            let ask = Ask {
                step: (hertz / self.rate).clamp(1e-6, 0.3),
                harmonics: self.knobs[0],
                timbre: self.knobs[1],
                morph: self.knobs[2],
                hit,
                struck,
                // How hard: what Level has at that moment.
                accent: if levelled { level } else { 0.8 },
                decay: values[DECAY].to / 100.0,
            };
            let mut heard = self.voice.sample(self.model, &ask);
            // No model gets louder than the supply lets it. Some lean to one side, and that would be a thump at the gate.
            for (x, lean) in heard.iter_mut().zip(&mut self.leans) {
                if x.abs() > 0.8 {
                    *x = x.signum() * (0.8 + 0.4 * ((x.abs() - 0.8) / 0.4).tanh());
                }
                *lean += (*x - *lean) * ground;
                *x -= *lean;
            }

            if !drum {
                let aim = match (struck, levelled) {
                    (false, false) => 1.0,
                    (false, true) => level,
                    (true, false) => self.decay,
                    (true, true) => self.decay * level,
                };
                // Light goes on at once, and out slowly.
                self.open += (aim - self.open) * if aim > self.open { opens } else { opens * 0.15 };
                if struck || levelled {
                    // To the left it only gets quieter, to the right duller too.
                    let shut = 30.0 * (OPEN / 30.0f32).powf(self.open.clamp(0.0, 1.0).sqrt());
                    let hertz = OPEN + (shut - OPEN) * colour.powf(0.3).min(1.0);
                    let g = 1.0 - (-TAU * hertz.min(self.rate * 0.4) / self.rate).exp();
                    for (x, poles) in heard.iter_mut().zip(&mut self.poles) {
                        poles[0] += (*x - poles[0]) * g;
                        poles[1] += (poles[0] - poles[1]) * g;
                        *x = (*x + (poles[1] - *x) * colour.min(0.5) * 2.0) * self.open;
                    }
                }
            }
            for (k, x) in heard.into_iter().enumerate() {
                outputs.get(k, 0)[i] = x * SWING * self.fade;
            }
        }
        if !self.voice.is_sane() || !self.poles.iter().flatten().all(|x| x.is_finite()) {
            self.reset();
        }
    }

    /// The model that sounds, counted from 1.
    fn reading(&self) -> f32 {
        if self.model == usize::MAX { 0.0 } else { self.model as f32 + 1.0 }
    }

    fn reset(&mut self) {
        self.voice.reset();
        (self.decay, self.open, self.poles, self.leans) = (0.0, 0.0, [[0.0; 2]; 2], [0.0; 2]);
    }
}
