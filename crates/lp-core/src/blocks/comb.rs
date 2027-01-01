//! A very short echo of itself, so short that one hears a note: its frequency and all multiples of it stand out like the
//! teeth of a comb. With enough ring it is a string, and whatever goes in plucks it.

use super::modular::{port, ratio};
use super::{bend, both, is_on, linear, log, lowest, pedal, rests_at, shares};
use crate::kinds::KindOf;
use lp_graph::{CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::TAU;
use std::sync::Arc;

pub struct Comb;

const TUNES: (f64, f64) = (20.0, 4000.0);
/// With a pitch in its jack it can go this high.
const HIGHEST: f32 = 8000.0;
const TONES: (f64, f64) = (400.0, 20_000.0);
/// What is left after one round at full ring. The pictures in `screens.ts` have the same.
const ROUND: f32 = 0.998;
/// So loud a ringing comb would be much louder than the sound. This much of that is taken back.
const TAKEN: f32 = 0.22;
/// How fast it follows a new pitch, in seconds.
const FOLLOW: f32 = 0.002;
/// What goes round has no direct current: below this, in hertz, it fades away.
const GROUND: f32 = 4.0;
/// The length is worked out again after so many samples.
const STEP: usize = 8;

const TUNE: usize = 0;
const RING: usize = 1;
const TONE: usize = 2;
const MIX: usize = 3;
const ON: usize = 4;

impl KindOf for Comb {
    fn kind(&self) -> Kind {
        let mut kind = pedal("comb", "Comb", vec![
            log("tune", "Tune", Unit::Hertz, TUNES, 220.0),
            linear("ring", "Ring", Unit::Percent, (-100.0, 100.0), 70.0),
            log("tone", "Tone", Unit::Hertz, TONES, 8000.0),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 100.0), "Dry"),
        ]);
        kind.ports.insert(1, port("pitch", "1V/Oct", Direction::In, Signal::Cv));
        kind
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        super::modular::effect(self.kind(), false, true, |rate, inputs| Box::new(Strings::new(rate, inputs[0])))
    }
}

struct Strings {
    rate: f32,
    lines: Vec<Line>,
    /// Frames in each line, a power of two.
    long: usize,
    at: usize,
    /// How much of the lines was written since they began. What is older counts as silence.
    filled: usize,
    /// How long a round is, in frames. Below 0 it has not begun.
    round: f32,
}

struct Line {
    tape: Vec<f32>,
    dull: f32,
    ground: f32,
}

impl Strings {
    fn new(rate: f32, channels: usize) -> Self {
        let long = ((rate / TUNES.0 as f32 * 1.2) as usize + CHUNK + 8).next_power_of_two();
        let lines = (0..channels).map(|_| Line { tape: super::memory(long, 0.0), dull: 0.0, ground: 0.0 }).collect();
        Self { rate, lines, long, at: 0, filled: 0, round: -1.0 }
    }

    /// The frames in a line for this note, when what else is in the way round also takes some time.
    fn frames(&self, hertz: f32, dull: f32, ground: f32) -> f32 {
        let w = TAU * hertz / self.rate;
        let (tone, floor) = (1.0 - dull, 1.0 - ground);
        // How far behind the tone is at that note, and how far ahead what has no direct current is.
        let behind = (tone * w.sin()).atan2(1.0 - tone * w.cos());
        let ahead = w.sin().atan2(1.0 - w.cos()) - (floor * w.sin()).atan2(1.0 - floor * w.cos());
        (self.rate / hertz + (ahead - behind) / w).max(2.0)
    }
}

/// How much goes round again. The last part of the knob is the finest, because there the sound lasts.
fn again(ring: f32) -> f32 {
    let r = (ring / 100.0).clamp(-1.0, 1.0);
    r.signum() * (1.0 - (1.0 - r.abs()).powi(2)) * ROUND
}

impl Processor for Strings {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let mask = self.long - 1;
        let follow = 1.0 - (-1.0 / (FOLLOW * self.rate)).exp();
        let ground = 1.0 - (-TAU * GROUND / self.rate).exp();
        let dull = both(values[TONE], |hertz| 1.0 - (-TAU * hertz / self.rate).exp());
        let (around, loud) = (both(values[RING], again), both(values[RING], |ring| (1.0 - again(ring).powi(2)).powf(TAKEN)));
        let (dry, wet) = shares(values[MIX]);
        let (inputs, mut outputs) = io.split();
        let mut rounds = [0.0f32; CHUNK];
        let mut wanted = 0.0;
        for (i, round) in rounds[..frames].iter_mut().enumerate() {
            if i % STEP == 0 {
                let cv = inputs.get(1, 0)[i];
                let pitch = if cv.is_finite() { ratio(cv.clamp(-1.0, 1.0)) } else { 1.0 };
                let hertz = (values[TUNE].at(i, frames) * pitch).clamp(TUNES.0 as f32, HIGHEST.min(self.rate / 5.0));
                wanted = self.frames(hertz, dull.at(i, frames), ground);
            }
            if self.round < 0.0 {
                self.round = wanted;
            }
            self.round += (wanted - self.round) * follow;
            *round = self.round;
        }
        for (channel, line) in self.lines.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                let whole = rounds[i] as usize;
                let at = |k: usize| if k <= self.filled + i { line.tape[(self.at + i).wrapping_sub(k) & mask] } else { 0.0 };
                let back = super::between([at(whole - 1), at(whole), at(whole + 1), at(whole + 2)], rounds[i] - whole as f32);
                line.dull += (back - line.dull) * dull.at(i, frames);
                line.ground += (line.dull - line.ground) * ground;
                let now = bend(sound + (line.dull - line.ground) * around.at(i, frames));
                line.tape[(self.at + i) & mask] = now;
                *to = sound * dry.at(i, frames) + now * loud.at(i, frames) * wet.at(i, frames);
            }
        }
        self.at = (self.at + frames) & mask;
        self.filled = (self.filled + frames).min(self.long - CHUNK);
    }

    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[MIX], 0.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        (self.filled, self.round) = (0, -1.0);
        for line in &mut self.lines {
            (line.dull, line.ground) = (0.0, 0.0);
        }
    }
}
