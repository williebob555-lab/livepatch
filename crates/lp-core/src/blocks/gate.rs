//! Quiets a channel while nobody uses it, and says when somebody does.

use super::modular::port;
use super::{amplitude, effect, is_on, linear, log, loudest, lowest, one_in_one_out, rests_at};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Gate;

/// All the way down it is off.
const THRESHOLDS: (f64, f64) = (-80.0, 0.0);
const DEPTHS: (f64, f64) = (0.0, 80.0);
const HOLDS: (f64, f64) = (0.01, 2.0);
const RELEASES: (f64, f64) = (0.02, 2.0);
/// It closes this many decibels below the point where it opens, so that it does
/// not flutter.
const LOWER: f32 = 4.0;
/// Opening takes this long, so that the start of a word is not lost.
const OPENING_SECONDS: f32 = 0.001;

const THRESHOLD: usize = 0;
const DEPTH: usize = 1;
const HOLD: usize = 2;
const RELEASE: usize = 3;
const ON: usize = 4;

const OUT: usize = 0;
const GATE: usize = 1;

impl KindOf for Gate {
    fn kind(&self) -> Kind {
        let mut kind = effect("noise-gate", "Noise Gate", vec![
            lowest(linear("threshold", "Threshold", Unit::Decibels, THRESHOLDS, THRESHOLDS.0), "Off"),
            linear("depth", "Depth", Unit::Decibels, DEPTHS, 60.0),
            log("hold", "Hold", Unit::Seconds, HOLDS, 0.15),
            log("release", "Release", Unit::Seconds, RELEASES, 0.2),
        ]);
        kind.ports.push(port("gate", "Gate", Direction::Out, Signal::Cv));
        kind
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |rate, _| Box::new(Gating { rate, open: true, heard: false, quiet: 0.0, gain: 1.0 }))
    }
}

struct Gating {
    rate: f32,
    open: bool,
    /// It was loud since it opened. At the start it is open without that, and its gate out must not play a note then.
    heard: bool,
    /// Samples since it was loud the last time.
    quiet: f32,
    gain: f32,
}

impl Processor for Gating {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let always = values[THRESHOLD].to <= THRESHOLDS.0 as f32;
        let opens = amplitude(values[THRESHOLD].to);
        let closes = amplitude(values[THRESHOLD].to - LOWER);
        let (depth, hold) = (values[DEPTH].to, values[HOLD].to * self.rate);
        let floor = amplitude(-depth);
        // Even in decibels, and at the bottom when the release is over.
        let falls = amplitude(-depth / (values[RELEASE].to * self.rate));
        let rises = 1.0 / (OPENING_SECONDS * self.rate);
        let (mut gains, mut gates) = ([0.0f32; lp_graph::CHUNK], [0.0f32; lp_graph::CHUNK]);
        let (inputs, mut outputs) = io.split();
        for (i, (gain, gate)) in gains[..frames].iter_mut().zip(&mut gates).enumerate() {
            let level = loudest(&inputs, i);
            if always || level >= if self.open { closes } else { opens } {
                self.open = true;
                self.quiet = 0.0;
            } else {
                self.quiet += 1.0;
                self.open &= self.quiet <= hold;
            }
            // Without a threshold there is nothing to say.
            self.heard = self.open && !always && (self.heard || level >= opens);
            *gate = f32::from(self.heard);
            let target = if self.open { 1.0 } else { floor };
            self.gain = if self.gain < target {
                (self.gain + rises).min(target)
            } else {
                (self.gain * falls).max(target)
            };
            *gain = self.gain;
        }
        for channel in 0..outputs.channels(OUT) {
            let samples = outputs.get(OUT, channel).iter_mut().zip(inputs.get(0, channel));
            samples.zip(&gains).for_each(|((to, from), gain)| *to = from * gain);
        }
        outputs.get(GATE, 0).copy_from_slice(&gates[..frames]);
    }

    /// Not at a depth of 0: the sound stays as it is, but the gate out goes on.
    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[THRESHOLD], THRESHOLDS.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    /// Open, so that switching it on never cuts anything off.
    fn reset(&mut self) {
        (self.open, self.heard, self.quiet, self.gain) = (true, false, 0.0, 1.0);
    }

    /// 1 while it is open, 0 while it is closed.
    fn reading(&self) -> f32 {
        if self.open { 1.0 } else { 0.0 }
    }
}
