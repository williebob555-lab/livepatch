//! Turns down what is louder than the threshold.
//!
//! The level is measured and smoothed in decibels, first the release and then
//! the attack ("smooth, decoupled peak detector" in Giannoulis, Massberg and
//! Reiss, "Digital Dynamic Range Compressor Design", 2012).

use super::{amplitude, both, effect, fall, is_on, linear, log, loudest, one_in_one_out, rests_at};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Compressor;

const THRESHOLDS: (f64, f64) = (-60.0, 0.0);
const RATIOS: (f64, f64) = (1.0, 20.0);
const ATTACKS: (f64, f64) = (0.0005, 0.1);
const RELEASES: (f64, f64) = (0.02, 1.0);
const MAKE_UPS: (f64, f64) = (0.0, 24.0);
/// It begins this far below the threshold and works fully this far above it.
const KNEE: f32 = 3.0;

/// So few decibels are none.
const UNHEARD: f32 = 1e-4;

const THRESHOLD: usize = 0;
const RATIO: usize = 1;
const ATTACK: usize = 2;
const RELEASE: usize = 3;
const MAKE_UP: usize = 4;
const ON: usize = 5;

impl KindOf for Compressor {
    fn kind(&self) -> Kind {
        effect("compressor", "Compressor", vec![
            linear("threshold", "Threshold", Unit::Decibels, THRESHOLDS, THRESHOLDS.1),
            log("ratio", "Ratio", Unit::Ratio, RATIOS, 4.0),
            log("attack", "Attack", Unit::Seconds, ATTACKS, 0.01),
            log("release", "Release", Unit::Seconds, RELEASES, 0.15),
            linear("makeUp", "Make-up", Unit::Decibels, MAKE_UPS, 0.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |rate, _| Box::new(Compressing { rate, held: 0.0, down: 0.0 }))
    }
}

struct Compressing {
    rate: f32,
    /// How far down it wants to be, after the release.
    held: f32,
    /// How far down it is, in decibels.
    down: f32,
}

/// How far a level above the threshold is turned down once everything has settled.
fn wanted(over: f32, ratio: f32) -> f32 {
    let slope = 1.0 - 1.0 / ratio;
    if over <= -KNEE {
        0.0
    } else if over < KNEE {
        slope * (over + KNEE).powi(2) / (4.0 * KNEE)
    } else {
        slope * over
    }
}

impl Processor for Compressing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (attack, release) = (fall(values[ATTACK].to, self.rate), fall(values[RELEASE].to, self.rate));
        let make_up = both(values[MAKE_UP], amplitude);
        let ratio = values[RATIO];
        // Most of the time a channel is below it, and then there is little to compute.
        let quiet = amplitude(values[THRESHOLD].from.min(values[THRESHOLD].to) - KNEE);
        let mut gains = [0.0f32; lp_graph::CHUNK];
        let (inputs, mut outputs) = io.split();
        for (i, gain) in gains[..frames].iter_mut().enumerate() {
            let level = loudest(&inputs, i);
            let wanted = if level > quiet && level.is_finite() {
                wanted(20.0 * level.log10() - values[THRESHOLD].at(i, frames), ratio.at(i, frames))
            } else {
                0.0
            };
            self.held = wanted.max(release * self.held + (1.0 - release) * wanted);
            self.down = attack * self.down + (1.0 - attack) * self.held;
            *gain = make_up.at(i, frames) * if self.down < UNHEARD { 1.0 } else { amplitude(-self.down) };
        }
        for channel in 0..outputs.channels(0) {
            let samples = outputs.get(0, channel).iter_mut().zip(inputs.get(0, channel));
            samples.zip(&gains).for_each(|((to, from), gain)| *to = from * gain);
        }
    }

    fn is_neutral(&self, values: &Values) -> bool {
        let never_turns_down = rests_at(values[THRESHOLD], THRESHOLDS.1) || rests_at(values[RATIO], RATIOS.0);
        never_turns_down && rests_at(values[MAKE_UP], MAKE_UPS.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        (self.held, self.down) = (0.0, 0.0);
    }

    /// How far it turns down right now, in decibels.
    fn reading(&self) -> f32 {
        self.down
    }
}
