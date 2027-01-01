//! Lets a gate through or not, by chance. What does not go out of one jack goes out of the other.

use super::modular::{Gate, module, port, telling};
use super::noise::Dice;
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Chance;

/// How many of the last gates the interface is told of.
const PAST: usize = 12;

impl KindOf for Chance {
    fn kind(&self) -> Kind {
        module("chance", "Chance", vec![
            port("in", "Gate", Direction::In, Signal::Cv),
            port("yes", "Yes", Direction::Out, Signal::Cv),
            port("no", "No", Direction::Out, Signal::Cv),
        ], vec![linear("chance", "Chance", Unit::Percent, (0.0, 100.0), 50.0), switch("latch", "Latch")])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2 + PAST, |_, _| Box::<Tossing>::default())
    }
    fn shows(&self) -> bool {
        true
    }
}

#[derive(Default)]
struct Tossing {
    gate: Gate,
    dice: Dice,
    yes: bool,
    /// How many gates there have been, and how the last ones went: 1 for yes, -1 for no. The newest is the first.
    count: u32,
    past: [f32; PAST],
}

impl Processor for Tossing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let latch = is_on(values[1]);
        for i in 0..frames {
            if self.gate.opens(inputs.get(0, 0)[i]) {
                // From 0 to 1. At 0 % none goes through, and at 100 % every one.
                self.yes = (self.dice.roll() + 1.0) * 50.0 < values[0].at(i, frames) || values[0].to >= 100.0;
                self.count = (self.count + 1) % 1_000_000;
                self.past.rotate_right(1);
                self.past[0] = if self.yes { 1.0 } else { -1.0 };
            }
            // Before the first gate nothing has been decided.
            let high = if latch { self.count > 0 } else { self.gate.high };
            outputs.get(0, 0)[i] = f32::from(high && self.yes);
            outputs.get(1, 0)[i] = f32::from(high && !self.yes);
        }
    }

    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(f32::from(self.gate.high));
        to[1].store(self.count as f32);
        to[2..].iter().zip(self.past).for_each(|(to, past)| to.store(past));
    }
}
