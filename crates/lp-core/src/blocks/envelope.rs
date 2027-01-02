//! Attack, decay, sustain and release, from a gate.

use super::modular::{Gate, effect, module, port};
use super::{linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Envelope;

const TIMES: (f64, f64) = (0.001, 10.0);
/// It aims this far past the end of each way, so that it bends like a capacitor
/// and still arrives in the time on the knob.
pub const PAST_TOP: f32 = 0.3;
pub const PAST_END: f32 = 0.01;

const ATTACK: usize = 0;
const DECAY: usize = 1;
const SUSTAIN: usize = 2;
const RELEASE: usize = 3;

impl KindOf for Envelope {
    fn kind(&self) -> Kind {
        module("envelope", "Envelope", vec![
            port("gate", "Gate", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Cv),
        ], vec![
            log("attack", "Attack", Unit::Seconds, TIMES, 0.005),
            log("decay", "Decay", Unit::Seconds, TIMES, 0.3),
            linear("sustain", "Sustain", Unit::Percent, (0.0, 100.0), 60.0),
            log("release", "Release", Unit::Seconds, TIMES, 0.3),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Rising { rate, gate: Gate::default(), climbs: false, level: 0.0 }))
    }
}

struct Rising {
    rate: f32,
    gate: Gate,
    /// Still in the attack.
    climbs: bool,
    level: f32,
}

/// The share of the way to its aim that is left after a sample, for a way of
/// `seconds` over a distance of 1 that aims `past` it.
pub fn left(seconds: f32, rate: f32, past: f32) -> f32 {
    ((past / (1.0 + past)).ln() / (seconds * rate)).exp()
}

impl Processor for Rising {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let up = left(values[ATTACK].to, self.rate, PAST_TOP);
        let down = left(values[DECAY].to, self.rate, PAST_END);
        let out = left(values[RELEASE].to, self.rate, PAST_END);
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let gate = inputs.get(0, 0);
        for (i, to) in outputs.get(0, 0).iter_mut().enumerate() {
            if self.gate.opens(gate[i]) {
                self.climbs = true;
            }
            let sustain = values[SUSTAIN].at(i, frames) / 100.0;
            if !self.gate.high {
                self.climbs = false;
                self.level = (-PAST_END + (self.level + PAST_END) * out).max(0.0);
            } else if self.climbs {
                self.level = 1.0 + PAST_TOP + (self.level - 1.0 - PAST_TOP) * up;
                if self.level >= 1.0 {
                    self.level = 1.0;
                    self.climbs = false;
                }
            } else if self.level > sustain {
                let aim = sustain - PAST_END;
                self.level = (aim + (self.level - aim) * down).max(sustain);
            } else {
                // The knob was turned up while the key is down.
                self.level += (sustain - self.level) * (1.0 - down);
            }
            *to = self.level;
        }
    }

    fn reset(&mut self) {
        (self.gate, self.climbs, self.level) = (Gate::default(), false, 0.0);
    }
}
