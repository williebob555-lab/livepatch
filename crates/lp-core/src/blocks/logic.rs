//! One gate of a computer, of any kind: two voltages that are high or low make a third.

use super::modular::{Gate, effect, module, port};
use super::linear;
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Logic;

pub const LOGIC: &str = "logic";

/// By the number of its `type`. Of NOT only the first input counts. The names are in the interface (`logic.ts`).
const TYPES: [fn(bool, bool) -> bool; 7] = [
    |a, b| a && b,
    |a, b| a || b,
    |a, b| a != b,
    |a, b| !(a && b),
    |a, b| !(a || b),
    |a, b| a == b,
    |a, _| !a,
];

impl KindOf for Logic {
    fn kind(&self) -> Kind {
        module(LOGIC, "Logic", vec![
            port("a", "A", Direction::In, Signal::Cv),
            port("b", "B", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Cv),
        ], vec![linear("type", "Type", Unit::None, (0.0, TYPES.len() as f64 - 1.0), 0.0)])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |_, _| Box::<Deciding>::default())
    }
    fn shows(&self) -> bool {
        true
    }
}

#[derive(Default)]
struct Deciding {
    a: Gate,
    b: Gate,
    out: bool,
}

impl Processor for Deciding {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let of = TYPES[(values[0].to.round() as usize).min(TYPES.len() - 1)];
        let (a, b, out) = (inputs.get(0, 0), inputs.get(1, 0), &mut outputs.get(0, 0)[..frames]);
        for ((a, b), out) in a.iter().zip(b).zip(out) {
            self.a.opens(*a);
            self.b.opens(*b);
            self.out = of(self.a.high, self.b.high);
            *out = f32::from(self.out);
        }
    }

    /// What is high: 1 for A, 2 for B and 4 for the output, added up.
    fn reading(&self) -> f32 {
        f32::from(u8::from(self.a.high) | u8::from(self.b.high) << 1 | u8::from(self.out) << 2)
    }
}
