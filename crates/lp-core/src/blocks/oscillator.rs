//! A tone with one volt per octave, in four shapes at once.
//!
//! The corners of saw and pulse, and the bends of the triangle, are rounded by
//! what a band-limited wave would have there ("PolyBLEP" and "PolyBLAMP",
//! Esqueda, Välimäki and Bilbao, "Rounding Corners with BLAMP", 2016), so that
//! high notes stay free of tones that nobody played.

use super::modular::{MIDDLE_C, SWING, effect, module, port, ratio};
use super::{linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Oscillator;

const FREQUENCIES: (f64, f64) = (MIDDLE_C / 16.0, MIDDLE_C * 16.0);
/// Semitones.
const FINE: (f64, f64) = (-1.0, 1.0);
const WIDTHS: (f64, f64) = (5.0, 95.0);
const AMOUNTS: (f64, f64) = (-100.0, 100.0);

const FREQUENCY: usize = 0;
const FINELY: usize = 1;
const WIDTH: usize = 2;
const FM: usize = 3;
const PWM: usize = 4;

impl KindOf for Oscillator {
    fn kind(&self) -> Kind {
        let (cv, audio) = (Signal::Cv, Signal::Audio);
        module("oscillator", "Oscillator", vec![
            port("pitch", "1V/Oct", Direction::In, cv),
            port("fm", "FM", Direction::In, cv),
            port("pwm", "PWM", Direction::In, cv),
            port("sine", "Sine", Direction::Out, audio),
            port("triangle", "Tri", Direction::Out, audio),
            port("saw", "Saw", Direction::Out, audio),
            port("pulse", "Pulse", Direction::Out, audio),
        ], vec![
            log("frequency", "Frequency", Unit::Hertz, FREQUENCIES, MIDDLE_C),
            linear("fine", "Fine", Unit::None, FINE, 0.0),
            linear("width", "Width", Unit::Percent, WIDTHS, 50.0),
            linear("fmAmount", "FM", Unit::Percent, AMOUNTS, 0.0),
            linear("pwmAmount", "PWM", Unit::Percent, AMOUNTS, 0.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Swinging { rate, phase: 0.0 }))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
}

struct Swinging {
    rate: f32,
    /// 0 to 1. In double precision, so that low notes stay in tune.
    phase: f64,
}

/// What rounds a step of height 2 upwards at phase 0. `t` is the phase, `step` what it moves in a sample.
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

/// What rounds a bend at phase 0, where the slope grows by 1 for each sample.
pub fn blamp(t: f32, step: f32) -> f32 {
    let x = if t < step { 1.0 - t / step } else if t > 1.0 - step { 1.0 + (t - 1.0) / step } else { return 0.0 };
    x * x * x / 6.0
}

impl Processor for Swinging {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let mut waves = [[0.0f32; lp_graph::CHUNK]; 4];
        for i in 0..frames {
            let value = |param: usize| values[param].at(i, frames);
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv } else { 0.0 }
            };
            let tuned = value(FREQUENCY) * (value(FINELY) / 12.0).exp2();
            let hertz = tuned * ratio((cv(0) + cv(1) * value(FM) / 100.0).clamp(-2.0, 2.0));
            // Above that there is nothing left to hear, and the corners would run into each other.
            let step = (hertz / self.rate).min(0.45);
            let width = (value(WIDTH) / 100.0 + cv(2) * value(PWM) / 100.0).clamp(0.05, 0.95);
            let t = self.phase as f32;
            let behind = |by: f32| (t + by).rem_euclid(1.0).min(0.999_999_9);
            waves[0][i] = (std::f32::consts::TAU * t).sin();
            // Starts at 0 like the sine: up to the top at a quarter, down until three quarters.
            let bends = blamp(behind(0.25), step) - blamp(behind(0.75), step);
            waves[1][i] = 1.0 - 4.0 * (behind(0.25) - 0.5).abs() + 8.0 * step * bends;
            waves[2][i] = 2.0 * t - 1.0 - blep(t, step);
            // Without the constant part that a narrow pulse has, which would push speakers to one side.
            let edge = behind(1.0 - width);
            waves[3][i] = if t < width { 1.0 } else { -1.0 } + blep(t, step) - blep(edge, step) - (2.0 * width - 1.0);
            self.phase = (self.phase + step as f64).fract();
        }
        for (output, wave) in waves.iter().enumerate() {
            outputs.get(output, 0).iter_mut().zip(wave).for_each(|(to, wave)| *to = wave * SWING);
        }
    }

    fn reset(&mut self) {
        self.phase = 0.0;
    }
}
