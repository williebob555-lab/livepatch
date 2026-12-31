//! Louder or quieter, and nothing else. Several cables in its input are added up.

use super::{amplitude, both, effect, is_on, linear, lowest, one_in_one_out, rests_at};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Gain;

/// All the way down it is silent.
const GAINS: (f64, f64) = (-60.0, 24.0);

const GAIN: usize = 0;
const ON: usize = 1;

impl KindOf for Gain {
    fn kind(&self) -> Kind {
        // Every strip of a mixer has a gain already.
        Kind { as_module: false, ..effect("gain", "Gain", vec![lowest(linear("gain", "Gain", Unit::Decibels, GAINS, 0.0), "Silent")]) }
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |_, _| Box::new(Louder))
    }
}

struct Louder;

impl Processor for Louder {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let gain = both(values[GAIN], |decibels| if decibels <= GAINS.0 as f32 { 0.0 } else { amplitude(decibels) });
        let (inputs, mut outputs) = io.split();
        for channel in 0..outputs.channels(0) {
            for (i, (to, from)) in outputs.get(0, channel).iter_mut().zip(inputs.get(0, channel)).enumerate() {
                *to = from * gain.at(i, frames);
            }
        }
    }
    fn is_neutral(&self, values: &Values) -> bool {
        self.is_off(values) || rests_at(values[GAIN], 0.0)
    }
    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }
}
