//! Slow movement, to turn other knobs with.

use super::log;
use super::modular::{Gate, SWING, effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Lfo;

const RATES: (f64, f64) = (0.02, 50.0);

impl KindOf for Lfo {
    fn kind(&self) -> Kind {
        module("lfo", "LFO", vec![
            port("reset", "Reset", Direction::In, Signal::Cv),
            port("sine", "Sine", Direction::Out, Signal::Cv),
            port("triangle", "Tri", Direction::Out, Signal::Cv),
            port("square", "Square", Direction::Out, Signal::Cv),
            port("random", "Random", Direction::Out, Signal::Cv),
        ], vec![log("rate", "Rate", Unit::Hertz, RATES, 1.0)])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Turning { rate, phase: 0.0, gate: Gate::default(), seed: 0x2545_f491, random: 0.0 }))
    }
}

struct Turning {
    rate: f32,
    phase: f64,
    gate: Gate,
    seed: u32,
    /// Another one at the start of each round.
    random: f32,
}

impl Turning {
    fn draw(&mut self) {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 17;
        self.seed ^= self.seed << 5;
        self.random = self.seed as f32 / u32::MAX as f32 * 2.0 - 1.0;
    }
}

impl Processor for Turning {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let mut waves = [[0.0f32; lp_graph::CHUNK]; 4];
        for i in 0..frames {
            if self.gate.opens(inputs.get(0, 0)[i]) {
                self.phase = 0.0;
                self.draw();
            }
            let t = self.phase as f32;
            waves[0][i] = (std::f32::consts::TAU * t).sin();
            waves[1][i] = 1.0 - 4.0 * ((t + 0.25).fract() - 0.5).abs();
            waves[2][i] = if t < 0.5 { 1.0 } else { -1.0 };
            waves[3][i] = self.random;
            self.phase += (values[0].at(i, frames) / self.rate) as f64;
            if self.phase >= 1.0 {
                self.phase = self.phase.fract();
                self.draw();
            }
        }
        for (output, wave) in waves.iter().enumerate() {
            outputs.get(output, 0).iter_mut().zip(wave).for_each(|(to, wave)| *to = wave * SWING);
        }
    }

    fn reset(&mut self) {
        self.phase = 0.0;
    }
}
