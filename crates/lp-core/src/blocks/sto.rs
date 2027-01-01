//! After Make Noise's STO: a small oscillator with a sine, a sine that folds, and a square an octave below.

use super::modular::{Gate, SWING, VOLT, effect, module, port, ratio};
use super::{linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::TAU;
use std::sync::Arc;

pub struct Sto;

const FREQUENCIES: (f64, f64) = (8.0, 4000.0);
/// Semitones.
const FINE: (f64, f64) = (-2.5, 2.5);
/// How far linear FM goes at its most: 5 volts move the frequency by this many times itself.
const LINEAR: f32 = 4.0;
/// Below this, in hertz, linear FM hears nothing, so that it never changes the note itself.
const GROUND: f32 = 5.0;
/// 8 volts turn the shape all the way.
const SHAPE_VOLTS: f32 = 8.0 * VOLT;
/// How much of itself a sine goes over the edge at full shape, in quarter turns.
const FOLDS: f32 = 3.6;
/// The square below is a little louder than the others, 12 volts from edge to edge.
const SUB: f32 = 6.0 * VOLT;
/// The folds are computed this many times for each sample, so that they don't ring at high notes.
const OVER: usize = 4;

const FREQUENCY: usize = 0;
const FINELY: usize = 1;
const LIN: usize = 2;
const SHAPE: usize = 3;

impl KindOf for Sto {
    fn kind(&self) -> Kind {
        let (cv, audio) = (Signal::Cv, Signal::Audio);
        module("sto", "STO", vec![
            port("pitch", "1V/Oct", Direction::In, cv),
            port("expo", "Expo", Direction::In, cv),
            port("linear", "Lin", Direction::In, cv),
            port("shapeCv", "Shape", Direction::In, cv),
            port("sync", "Sync", Direction::In, cv),
            port("subGate", "S-Gate", Direction::In, cv),
            port("shaped", "Shape", Direction::Out, audio),
            port("sub", "Sub", Direction::Out, audio),
            port("sine", "Sine", Direction::Out, audio),
        ], vec![
            log("frequency", "Freq", Unit::Hertz, FREQUENCIES, 130.8),
            linear("fine", "Fine", Unit::None, FINE, 0.0),
            linear("linearAmount", "Lin", Unit::Percent, (0.0, 100.0), 0.0),
            linear("shape", "Shape", Unit::Percent, (0.0, 100.0), 0.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Turning { rate, phase: 0.0, below: 0.0, sync: Gate::default(), gate: Gate::default(), ground: 0.0, smooth: [0.0; 2], dc: 0.0 }))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
}

struct Turning {
    rate: f32,
    /// 0 to 1.
    phase: f64,
    /// The same, of the square an octave below.
    below: f64,
    sync: Gate,
    gate: Gate,
    ground: f32,
    smooth: [f32; 2],
    dc: f32,
}

/// What rounds a step of height 2 upwards at phase 0.
pub fn blep(t: f32, step: f32) -> f32 {
    if t < step {
        let x = t / step - 1.0;
        -x * x
    } else if t > 1.0 - step {
        let x = (t - 1.0) / step + 1.0;
        x * x
    } else {
        0.0
    }
}

/// Sine at 0. To the right each half goes over its top and comes down again, and the two halves do so
/// unevenly, which brings in the even overtones too.
fn folded(t: f32, shape: f32) -> f32 {
    let s = (TAU * t).sin();
    let much = 1.0 + shape * FOLDS;
    let aside = 0.55 * shape * (1.0 - shape * 0.5);
    let bent = ((s + aside) * much * TAU / 4.0).sin() - (aside * much * TAU / 4.0).sin();
    // At 0 it is the sine itself.
    let early = (shape * 8.0).min(1.0);
    s + (bent * 0.85 - s) * early
}

impl Processor for Turning {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let ground = 1.0 - (-TAU * GROUND / self.rate).exp();
        let always = !inputs.is_wired(5);
        // Two poles at 0.4 of the rate keep out most of what lies above it.
        let soft = 1.0 - (-TAU * 0.4 / OVER as f32).exp();
        for i in 0..frames {
            let value = |param: usize| values[param].at(i, frames);
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv } else { 0.0 }
            };
            let linear = cv(2);
            self.ground += (linear - self.ground) * ground;
            let hertz = value(FREQUENCY) * (value(FINELY) / 12.0).exp2() * ratio((cv(0) + cv(1)).clamp(-2.0, 2.0));
            let push = 1.0 + (linear - self.ground) / SWING * LINEAR * value(LIN) / 100.0;
            let step = (hertz * push.max(0.0) / self.rate).min(0.45);
            // A plug in the socket makes the knob its amount.
            let knob = value(SHAPE) / 100.0;
            let shape = if inputs.is_wired(3) { knob * (cv(3) / SHAPE_VOLTS).clamp(0.0, 1.0) } else { knob };
            if self.sync.opens(cv(4)) {
                self.phase = 0.0;
            }
            if self.gate.opens(cv(5)) {
                self.below = 0.0;
            }
            let from = self.phase as f32;
            for k in 1..=OVER {
                let t = (from + step * k as f32 / OVER as f32).fract();
                self.smooth[0] += (folded(t, shape) - self.smooth[0]) * soft;
                self.smooth[1] += (self.smooth[0] - self.smooth[1]) * soft;
            }
            self.dc += (self.smooth[1] - self.dc) * ground;
            outputs.get(0, 0)[i] = (self.smooth[1] - self.dc) * SWING;
            let t = self.below as f32;
            let square = if t < 0.5 { 1.0 } else { -1.0 } + blep(t, step * 0.5) - blep((t + 0.5).fract(), step * 0.5);
            outputs.get(1, 0)[i] = if always || self.gate.high { square * SUB } else { 0.0 };
            outputs.get(2, 0)[i] = (TAU * from).sin() * SWING;
            self.phase = (self.phase + f64::from(step)).fract();
            self.below = (self.below + f64::from(step) * 0.5).fract();
        }
    }

    fn reset(&mut self) {
        (self.phase, self.below, self.ground, self.smooth, self.dc) = (0.0, 0.0, 0.0, [0.0; 2], 0.0);
    }
}
