//! Echoes, as from a tape: turning the time bends their pitch and never clicks.

use super::{both, linear, log, lowest, pedal, rests_at, shares, is_on};
use crate::kinds::KindOf;
use lp_graph::{CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::{FRAC_PI_2, TAU};
use std::sync::Arc;

pub struct Delay;

const TIMES: (f64, f64) = (0.01, 2.0);
const TONES: (f64, f64) = (400.0, 20_000.0);
/// The tape runs at most this much faster or slower while the time changes.
const HURRY: f32 = 0.7;
/// How fast the time follows the knob, in seconds.
const FOLLOW: f32 = 0.08;
/// The two ways a worn tape sways: how often in a second, and how far, in seconds.
const WOW: (f32, f32) = (0.6, 0.003);
const FLUTTER: (f32, f32) = (6.3, 0.0002);
/// What stays in the echoes has no direct current: below this, in hertz, it fades away.
const GROUND: f32 = 10.0;

const TIME: usize = 0;
const REPEATS: usize = 1;
const TONE: usize = 2;
const WOBBLE: usize = 3;
const MIX: usize = 4;
const ON: usize = 5;

impl KindOf for Delay {
    fn kind(&self) -> Kind {
        pedal("delay", "Delay", vec![
            log("time", "Time", Unit::Seconds, TIMES, 0.35),
            linear("repeats", "Repeats", Unit::Percent, (0.0, 100.0), 40.0),
            log("tone", "Tone", Unit::Hertz, TONES, 6000.0),
            lowest(linear("wobble", "Wobble", Unit::Percent, (0.0, 100.0), 0.0), "Off"),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 25.0), "Dry"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        super::one_in_one_out(self.kind(), |rate, channels| Box::new(Tape::new(rate, channels)))
    }
}

struct Tape {
    rate: f32,
    lines: Vec<Line>,
    /// Frames in each line, a power of two.
    long: usize,
    at: usize,
    /// How much of the line was written since it began. What is older counts as silence, so that forgetting takes no time.
    filled: usize,
    /// In frames. Below 0 it has not begun.
    time: f32,
    wow: f32,
    flutter: f32,
}

struct Line {
    tape: Vec<f32>,
    /// The tone, and the part of the sound that does not move.
    dull: f32,
    ground: f32,
}

impl Tape {
    fn new(rate: f32, channels: usize) -> Self {
        let long = (((TIMES.1 as f32 + 2.0 * (WOW.1 + FLUTTER.1)) * rate) as usize + CHUNK + 8).next_power_of_two();
        let lines = (0..channels).map(|_| Line { tape: super::memory(long, 0.0), dull: 0.0, ground: 0.0 }).collect();
        Self { rate, lines, long, at: 0, filled: 0, time: -1.0, wow: 0.0, flutter: 0.0 }
    }
}

/// Unchanged up to full level, and never more than twice that, so that endless repeats can pile up without harm.
fn bend(x: f32) -> f32 {
    if x.abs() <= 1.0 { x } else { x.signum() * (1.0 + (x.abs() - 1.0).tanh()) }
}

impl Processor for Tape {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let mask = self.long - 1;
        let follow = 1.0 - (-1.0 / (FOLLOW * self.rate)).exp();
        let ground = 1.0 - (-TAU * GROUND / self.rate).exp();
        let dull = both(values[TONE], |hertz| 1.0 - (-TAU * hertz / self.rate).exp());
        let (dry, wet) = shares(values[MIX]);
        let mut times = [0.0f32; CHUNK];
        for (i, time) in times[..frames].iter_mut().enumerate() {
            let wanted = values[TIME].at(i, frames) * self.rate;
            if self.time < 0.0 {
                self.time = wanted;
            }
            self.time += ((wanted - self.time) * follow).clamp(-HURRY, HURRY);
            *time = self.time;
        }
        let (wow, flutter) = (WOW.0 / self.rate, FLUTTER.0 / self.rate);
        let (inputs, mut outputs) = io.split();
        for (channel, line) in self.lines.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            // The other side sways at another moment, which makes the echoes wide.
            let aside = channel as f32 * FRAC_PI_2;
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let worn = values[WOBBLE].at(i, frames) / 100.0;
                let mut back = times[i];
                if worn > 0.0 {
                    let sway = |(_, far): (f32, f32), phase: f32| far * (1.0 + (TAU * phase + aside).sin());
                    back += worn * self.rate * (sway(WOW, self.wow + i as f32 * wow) + sway(FLUTTER, self.flutter + i as f32 * flutter));
                }
                let whole = back as usize;
                let at = |k: usize| if k <= self.filled + i { line.tape[(self.at + i).wrapping_sub(k) & mask] } else { 0.0 };
                // `whole` is at least 1, because the shortest time is many frames.
                let echo = super::between([at(whole - 1), at(whole), at(whole + 1), at(whole + 2)], back - whole as f32);
                line.dull += (echo - line.dull) * dull.at(i, frames);
                line.ground += (line.dull - line.ground) * ground;
                let echo = line.dull - line.ground;
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                line.tape[(self.at + i) & mask] = bend(sound + echo * values[REPEATS].at(i, frames) / 100.0);
                *to = sound * dry.at(i, frames) + echo * wet.at(i, frames);
            }
        }
        self.at = (self.at + frames) & mask;
        self.filled = (self.filled + frames).min(self.long - CHUNK);
        self.wow = (self.wow + frames as f32 * wow).fract();
        self.flutter = (self.flutter + frames as f32 * flutter).fract();
    }

    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[MIX], 0.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        (self.filled, self.time) = (0, -1.0);
        for line in &mut self.lines {
            (line.dull, line.ground) = (0.0, 0.0);
        }
    }
}
