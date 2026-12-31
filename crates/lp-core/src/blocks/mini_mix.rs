//! Adds up three signals, sound or CV, each as much as its knob says. Below 0 a
//! signal is turned upside down.

use super::linear;
use super::modular::{module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct MiniMix;

const INPUTS: usize = 3;

impl KindOf for MiniMix {
    fn kind(&self) -> Kind {
        let number = |i: usize| (i + 1).to_string();
        let mut ports: Vec<_> = (0..INPUTS).map(|i| port(&format!("in{}", number(i)), &format!("In {}", number(i)), Direction::In, Signal::Audio)).collect();
        ports.push(port("out", "Out", Direction::Out, Signal::Audio));
        let levels = (0..INPUTS).map(|i| linear(&format!("level{}", number(i)), &format!("In {}", number(i)), Unit::Percent, (-100.0, 100.0), 100.0));
        module("mini-mix", "Mini Mix", ports, levels.collect())
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Adding { params: self.kind().params })
    }
}

struct Adding {
    params: Vec<Param>,
}

impl Effect for Adding {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        INPUTS
    }
    fn outputs(&self) -> usize {
        1
    }
    /// As wide as the widest input, so that stereo stays stereo.
    fn width(&self, _: usize, inputs: &[usize]) -> usize {
        inputs.iter().copied().max().unwrap_or(1)
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Sum)
    }
}

struct Sum;

impl Processor for Sum {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        for channel in 0..outputs.channels(0) {
            let out = outputs.get(0, channel);
            out.fill(0.0);
            for (input, level) in values[..INPUTS].iter().enumerate() {
                // One channel goes to all of them, as with cables.
                let from = match inputs.channels(input) {
                    1 => inputs.get(input, 0),
                    n if channel < n => inputs.get(input, channel),
                    _ => continue,
                };
                for (i, (to, from)) in out.iter_mut().zip(from).enumerate() {
                    *to += from * level.at(i, frames) / 100.0;
                }
            }
        }
    }
}
