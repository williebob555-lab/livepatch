//! Keeps what it hears at each trigger until the next one.

use super::midi_in::glide;
use super::modular::{Gate, SWING, effect, module, port};
use super::noise::Dice;
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct SampleHold;

impl KindOf for SampleHold {
    fn kind(&self) -> Kind {
        module("sample-hold", "S&H", vec![
            port("in", "In", Direction::In, Signal::Cv),
            port("trigger", "Trig", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Cv),
        ], vec![glide()])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Holding { rate, gate: Gate::default(), dice: Dice::default(), way: Way::default() }))
    }
}

/// From one value to the next in a straight line.
#[derive(Default)]
pub struct Way {
    now: f32,
    to: f32,
    step: f32,
}

impl Way {
    pub fn go(&mut self, to: f32, seconds: f32, rate: f32) {
        self.to = to;
        self.step = (to - self.now) / (seconds * rate).max(1.0);
    }
    pub fn step(&mut self) -> f32 {
        self.now += self.step;
        if self.step == 0.0 || (self.to - self.now) * self.step.signum() <= 0.0 {
            self.now = self.to;
            self.step = 0.0;
        }
        self.now
    }
    pub fn aim(&self) -> f32 {
        self.to
    }
}

struct Holding {
    rate: f32,
    gate: Gate,
    dice: Dice,
    way: Way,
}

impl Processor for Holding {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        for i in 0..frames {
            if self.gate.opens(inputs.get(1, 0)[i]) {
                // With nothing plugged in it takes from a noise of its own.
                let new = if inputs.is_wired(0) { inputs.get(0, 0)[i] } else { self.dice.roll() * SWING };
                self.way.go(new, values[0].to, self.rate);
            }
            outputs.get(0, 0)[i] = self.way.step();
        }
    }
}
