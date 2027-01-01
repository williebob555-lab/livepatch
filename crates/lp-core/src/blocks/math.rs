//! Adds, turns upside down, moves and multiplies CV or sound.

use super::linear;
use super::modular::{VOLT, effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Math;

/// In volts, as far as an oscillator swings.
const OFFSET: f64 = 5.0;

impl KindOf for Math {
    fn kind(&self) -> Kind {
        let amount = |id: &str, title: &str| linear(id, title, Unit::Percent, (-100.0, 100.0), 100.0);
        module("math", "Math", vec![
            port("a", "A", Direction::In, Signal::Cv),
            port("b", "B", Direction::In, Signal::Cv),
            port("sum", "Sum", Direction::Out, Signal::Cv),
            port("inverted", "Inverted", Direction::Out, Signal::Cv),
            port("product", "A×B", Direction::Out, Signal::Cv),
        ], vec![amount("amountA", "A"), amount("amountB", "B"), linear("offset", "Offset", Unit::None, (-OFFSET, OFFSET), 0.0)])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |_, _| Box::new(Sums))
    }
}

struct Sums;

impl Processor for Sums {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        for i in 0..frames {
            // Of stereo, both sides.
            let of = |input: usize| {
                let channels = inputs.channels(input);
                (0..channels).map(|c| inputs.get(input, c)[i]).sum::<f32>() / channels as f32 * values[input].at(i, frames) / 100.0
            };
            let (a, b) = (of(0), of(1));
            let sum = a + b + values[2].at(i, frames) * VOLT;
            outputs.get(0, 0)[i] = sum;
            outputs.get(1, 0)[i] = -sum;
            // Ten volts leave the other as it is.
            outputs.get(2, 0)[i] = a * b;
        }
    }
}
