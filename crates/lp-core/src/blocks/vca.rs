//! Loudness by CV.

use super::linear;
use super::modular::{effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Vca;

const LEVEL: usize = 0;
const AMOUNT: usize = 1;

impl KindOf for Vca {
    fn kind(&self) -> Kind {
        module("vca", "VCA", vec![
            port("in", "In", Direction::In, Signal::Audio),
            port("cv", "CV", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Audio),
        ], vec![
            linear("level", "Level", Unit::Percent, (0.0, 100.0), 0.0),
            linear("amount", "CV", Unit::Percent, (0.0, 100.0), 100.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, true, |rate, _| Box::new(Amplifier { gain: 0.0, most: 1.0 / (0.00025 * rate) }))
    }
}

struct Amplifier {
    gain: f32,
    /// The gain moves no faster than from end to end in a quarter of a millisecond, so
    /// that a gate can play it without a click.
    most: f32,
}

impl Processor for Amplifier {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let mut gains = [0.0f32; lp_graph::CHUNK];
        for (i, gain) in gains[..frames].iter_mut().enumerate() {
            let cv = inputs.get(1, 0)[i];
            let cv = if cv.is_finite() { cv } else { 0.0 };
            let wanted = (values[LEVEL].at(i, frames) / 100.0 + cv * values[AMOUNT].at(i, frames) / 100.0).clamp(0.0, 1.0);
            self.gain += (wanted - self.gain).clamp(-self.most, self.most);
            *gain = self.gain;
        }
        for channel in 0..outputs.channels(0) {
            let samples = outputs.get(0, channel).iter_mut().zip(inputs.get(0, channel));
            samples.zip(&gains).for_each(|((to, from), gain)| *to = from * gain);
        }
    }

    fn reset(&mut self) {
        self.gain = 0.0;
    }
}
