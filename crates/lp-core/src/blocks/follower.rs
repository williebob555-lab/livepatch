//! How loud something is, as a voltage.

use super::modular::{effect, module, port};
use super::{amplitude, linear, log};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Follower;

const GAINS: (f64, f64) = (0.0, 40.0);
const ATTACKS: (f64, f64) = (0.001, 1.0);
const RELEASES: (f64, f64) = (0.01, 5.0);
const THRESHOLDS: (f64, f64) = (0.0, 10.0);
/// The gate shuts at this share of the voltage that opens it.
const LOWER: f32 = 0.7;
/// It measures the loudest of this much time, in seconds, so that a low note does not make it tremble.
const LOOKS: f32 = 0.012;

const GAIN: usize = 0;
const ATTACK: usize = 1;
const RELEASE: usize = 2;
const THRESHOLD: usize = 3;

impl KindOf for Follower {
    fn kind(&self) -> Kind {
        module("follower", "Follower", vec![
            port("in", "In", Direction::In, Signal::Audio),
            port("out", "Out", Direction::Out, Signal::Cv),
            port("inverted", "Inv", Direction::Out, Signal::Cv),
            port("gate", "Gate", Direction::Out, Signal::Cv),
        ], vec![
            linear("gain", "Gain", Unit::Decibels, GAINS, 12.0),
            log("attack", "Attack", Unit::Seconds, ATTACKS, 0.005),
            log("release", "Release", Unit::Seconds, RELEASES, 0.2),
            linear("threshold", "Gate at", Unit::None, THRESHOLDS, 3.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, inputs| Box::new(Listening { rate, channels: inputs[0], now: 0.0, peak: 0.0, left: 0, open: false }))
    }
}

struct Listening {
    rate: f32,
    channels: usize,
    now: f32,
    peak: f32,
    /// Samples for which the peak holds.
    left: u32,
    open: bool,
}

impl Processor for Listening {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let (up, down) = (1.0 - super::fall(values[ATTACK].to / 3.0, self.rate), 1.0 - super::fall(values[RELEASE].to / 3.0, self.rate));
        let hold = (LOOKS * self.rate) as u32;
        for i in 0..frames {
            let loud = (0..self.channels).fold(0.0f32, |most, c| most.max(inputs.get(0, c)[i].abs()));
            let loud = if loud.is_finite() { loud } else { 0.0 };
            if loud >= self.peak || self.left == 0 {
                (self.peak, self.left) = (loud, hold);
            }
            self.left -= 1;
            let aim = (self.peak * amplitude(values[GAIN].at(i, frames))).min(1.0);
            self.now += (aim - self.now) * if aim > self.now { up } else { down };
            let at = values[THRESHOLD].at(i, frames) / 10.0;
            self.open = self.now > if self.open { at * LOWER } else { at.max(0.001) };
            outputs.get(0, 0)[i] = self.now;
            outputs.get(1, 0)[i] = 1.0 - self.now;
            outputs.get(2, 0)[i] = f32::from(self.open);
        }
    }

    /// The voltage, as 0 to 20, and 32 more while the gate is open.
    fn reading(&self) -> f32 {
        (self.now * 20.0).round() + if self.open { 32.0 } else { 0.0 }
    }

    fn reset(&mut self) {
        (self.now, self.peak, self.left, self.open) = (0.0, 0.0, 0, false);
    }
}
