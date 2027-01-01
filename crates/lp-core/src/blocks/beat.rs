//! Hears the beat of a song, and gives it out as a clock.
//!
//! What begins in five ranges of the sound is added up to one line, 200 times a
//! second. How well that line fits itself some time later gives the length of a
//! beat, and where its peaks keep coming gives the next one before it is there
//! (after Ellis, "Beat tracking by dynamic programming", 2007, and Stark, Davies
//! and Plumbley, "Real-time beat-synchronous analysis of musical audio", 2009).

use super::modular::{effect, module, port};
use super::{linear, memory};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::TAU;
use std::sync::Arc;

pub struct Beat;

/// Looks a second.
const LOOKS: f32 = 200.0;
/// The shortest and the longest beat in looks: 200 and 60 a minute.
const SHORTEST: usize = 60;
const LONGEST: usize = 200;
/// What fits itself after one beat should do so after two, three and four.
const FOLDS: usize = 4;
const LAGS: usize = FOLDS * LONGEST + 2;
const PAST: usize = 1024;
/// For how long it remembers the tempo, in seconds.
const REMEMBERS: f32 = 6.0;
/// Most music is near this many beats a minute. In octaves, how far from it is still likely.
const USUAL: (f32, f32) = (120.0, 0.9);
/// How much more likely a beat is for something in the middle of it, and at its quarters.
const PARTS: f32 = 0.3;
/// Where the ranges meet, in hertz.
const EDGES: [f32; 4] = [120.0, 400.0, 1500.0, 5000.0];
/// How much later the line shows a beat than it was heard, in looks.
const DELAY: f32 = 1.5;
/// Without anything new for this long, in seconds, the clock stops.
const SILENCE: f32 = 2.5;
/// How long a pulse is, in seconds, or half of its time if that is shorter.
const PULSE: f32 = 0.02;
/// Clocks to a beat.
pub const CLOCKS: [f64; 5] = [1.0, 2.0, 4.0, 8.0, 24.0];
/// Half of the beats, all of them, or twice as many.
const SPEEDS: [f64; 3] = [0.5, 1.0, 2.0];

const SENSE: usize = 0;
const CLOCK: usize = 1;
const SPEED: usize = 2;

impl KindOf for Beat {
    fn kind(&self) -> Kind {
        module("beat", "Beat", vec![
            port("in", "In", Direction::In, Signal::Audio),
            port("clock", "Clock", Direction::Out, Signal::Cv),
            port("beat", "Beat", Direction::Out, Signal::Cv),
        ], vec![
            linear("sense", "Sense", Unit::Percent, (0.0, 100.0), 60.0),
            linear("clocks", "Clocks", Unit::None, (0.0, CLOCKS.len() as f64 - 1.0), 2.0),
            linear("speed", "Speed", Unit::None, (0.0, 2.0), 1.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, inputs| {
            Box::new(Hearing {
                rate,
                channels: inputs[0],
                low: [0.0; EDGES.len()],
                energy: [0.0; EDGES.len() + 1],
                before: [0.0; EDGES.len() + 1],
                usual: 0.0,
                usuals: [0.0; EDGES.len() + 1],
                until: 0.0,
                mean: 0.0,
                line: memory(PAST, 0.0),
                score: memory(PAST, 0.0),
                fits: [0.0; LAGS],
                at: 0,
                period: LOOKS * 60.0 / USUAL.0,
                next: f32::MAX,
                quiet: SILENCE,
                found: false,
                goes: false,
                phase: 0.0,
                beats: 0,
                counted: [0; 2],
                per_beat: [0.0; 2],
                pulses: [0.0; 2],
                speed: 1.0,
            })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Hearing {
    rate: f32,
    channels: usize,
    low: [f32; EDGES.len()],
    energy: [f32; EDGES.len() + 1],
    before: [f32; EDGES.len() + 1],
    /// How loud it is on average, in all and in each range.
    usual: f32,
    usuals: [f32; EDGES.len() + 1],
    /// Samples until the next look.
    until: f32,
    mean: f32,
    line: Vec<f32>,
    score: Vec<f32>,
    fits: [f32; LAGS],
    at: usize,
    /// A beat in looks.
    period: f32,
    /// Looks until the next beat.
    next: f32,
    quiet: f32,
    /// The place of the next beat is known.
    found: bool,
    goes: bool,
    /// From 0 to 1 within the beat. It only ever goes on.
    phase: f64,
    beats: u64,
    /// Clocks and beats so far, and how many of them a beat of the song has.
    counted: [u64; 2],
    per_beat: [f64; 2],
    /// Samples that a pulse still lasts.
    pulses: [f32; 2],
    speed: f32,
}

impl Hearing {
    fn ago(&self, list: &[f32], looks: usize) -> f32 {
        list[self.at.wrapping_sub(looks) & (PAST - 1)]
    }

    fn look(&mut self, sense: f32) {
        let mut new = 0.0;
        // The more sensitive, the quieter the sounds that count.
        let floor = 10f32.powf(-3.0 - 5.0 * sense) * self.rate / LOOKS;
        let all: f32 = self.energy.iter().sum();
        self.usual += (all - self.usual) / (LOOKS * 2.0);
        for ((now, before), usual) in self.energy.iter_mut().zip(&mut self.before).zip(&mut self.usuals) {
            // What is quiet beside the rest of the song counts little, or a hat would be as much as a drum.
            *usual += (*now - *usual) / (LOOKS * 2.0);
            let loud = (1.0 + *now / (floor + (*usual * self.usual).sqrt())).ln();
            new += (loud - *before).max(0.0);
            *before = loud;
            *now = 0.0;
        }
        self.mean += (new - self.mean) / (LOOKS * 1.5);
        let new = (new - self.mean).max(0.0);
        self.quiet = if new > 0.3 { 0.0 } else { self.quiet + 1.0 / LOOKS };
        self.at = (self.at + 1) & (PAST - 1);
        let at = self.at;
        self.line[at] = new;

        let keeps = (-1.0 / (REMEMBERS * LOOKS)).exp();
        for lag in SHORTEST / 4..LAGS {
            // Neighbours count too, since nobody plays like a machine.
            let then = 0.25 * self.ago(&self.line, lag - 1) + 0.5 * self.ago(&self.line, lag) + 0.25 * self.ago(&self.line, lag + 1);
            self.fits[lag] = self.fits[lag] * keeps + new * then;
        }
        // The tempo changes only now and then.
        if at.is_multiple_of(16) {
            let worth = |lag: usize| {
                let octaves = (LOOKS * 60.0 / lag as f32 / USUAL.0).log2() / USUAL.1;
                let fit = (1..=FOLDS).map(|k| self.fits[k * lag]).product::<f32>().max(0.0).powf(1.0 / FOLDS as f32);
                // Most beats have halves and quarters. An even row of clicks would else be taken three at a time as well as four.
                let parts: f32 = [2, 4].map(|n| self.fits[lag / n].max(self.fits[lag.div_ceil(n)]).clamp(0.0, fit)).iter().sum();
                (fit + PARTS * parts) * (-0.5 * octaves * octaves).exp()
            };
            let now = self.period.round() as usize;
            let best = (SHORTEST..=LONGEST).max_by(|a, b| worth(*a).total_cmp(&worth(*b))).unwrap_or(now);
            // It stays with what it has unless another one is clearly better.
            let near = (now.max(SHORTEST + 3) - 3..=(now + 3).min(LONGEST)).max_by(|a, b| worth(*a).total_cmp(&worth(*b))).unwrap_or(now);
            let take = if worth(best) > 1.15 * worth(near) { best } else { near };
            if worth(take) > 0.0 && take > SHORTEST && take < LONGEST {
                // Its top lies between two looks. Twice as far away it is twice as exact.
                let top = |lag: usize| {
                    let [a, b, c] = [self.fits[lag - 1], self.fits[lag], self.fits[lag + 1]];
                    let bow = a - 2.0 * b + c;
                    if bow < 0.0 { lag as f32 + (0.5 * (a - c) / bow).clamp(-1.0, 1.0) } else { lag as f32 }
                };
                let once = top(take);
                let around = (2.0 * once).round() as usize;
                let twice = (around - 2..=(around + 2).min(LAGS - 2)).max_by(|a, b| self.fits[*a].total_cmp(&self.fits[*b])).unwrap_or(around);
                let exact = if self.fits[twice] > 0.3 * self.fits[take] { top(twice) / 2.0 } else { once };
                let close = (exact / self.period - 1.0).abs() < 0.04;
                self.period += (exact - self.period) * if close { 0.2 } else { 1.0 };
            }
        }

        // How good a beat would be here: what is heard, and how good it was one beat ago.
        let score = 0.1 * new + 0.9 * self.best();
        let at = self.at;
        self.score[at] = score;
        self.next -= 1.0;
        // Half a beat after the last one it finds the place of the next.
        if self.phase > 0.5 && !self.found {
            (self.found, self.next) = (true, self.expects());
        }
        if self.quiet > SILENCE {
            self.goes = false;
        } else if !self.goes {
            (self.goes, self.found, self.phase, self.beats, self.next, self.counted) = (true, false, 0.0, 0, self.period, [u64::MAX; 2]);
        }
    }

    /// The best score around one beat ago.
    fn best(&self) -> f32 {
        let (from, to) = ((self.period * 0.6) as usize, (self.period * 1.6) as usize);
        (from..=to).fold(0.0f32, |best, ago| {
            let off = 6.0 * (ago as f32 / self.period).ln();
            best.max((-0.5 * off * off).exp() * self.ago(&self.score, ago))
        })
    }

    /// Looks until the best place for the beat after this one.
    fn expects(&self) -> f32 {
        // What has a score in the last beat comes again one beat later. One half a beat from now is taken
        // a little sooner than others, so that it stays where it is unless it is clearly better elsewhere.
        let long = self.period.round() as usize;
        let (mut best, mut at) = (0.0, self.period / 2.0);
        for ago in 0..long {
            let ahead = self.period - ago as f32;
            let off = (ahead - self.period / 2.0) / self.period;
            let worth = self.ago(&self.score, ago) * (-0.5 * off * off).exp();
            if worth > best {
                (best, at) = (worth, ahead);
            }
        }
        at - DELAY
    }
}

impl Processor for Hearing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let steps = EDGES.map(|hertz| 1.0 - (-TAU * hertz / self.rate).exp());
        let speed = SPEEDS[values[SPEED].to.round() as usize];
        let per_beat = [CLOCKS[values[CLOCK].to.round() as usize] * speed, speed];
        for i in 0..frames {
            let sound = (0..self.channels).map(|c| inputs.get(0, c)[i]).sum::<f32>() / self.channels as f32;
            let mut rest = if sound.is_finite() { sound } else { 0.0 };
            for (k, step) in steps.iter().enumerate() {
                self.low[k] += (rest - self.low[k]) * step;
                self.energy[k] += self.low[k] * self.low[k];
                rest -= self.low[k];
            }
            self.energy[EDGES.len()] += rest * rest;
            self.until -= 1.0;
            if self.until <= 0.0 {
                self.until += self.rate / LOOKS;
                self.look(values[SENSE].to / 100.0);
            }
            if self.goes {
                // It arrives at the next beat when that is there. So no clock is ever left out, or comes twice.
                let left = f64::from(self.next.max(0.5) * self.rate / LOOKS);
                let usual = 1.0 / f64::from(self.period * self.rate / LOOKS);
                self.phase += ((1.0 - self.phase) / left).clamp(0.6 * usual, 1.8 * usual);
                if self.phase >= 1.0 {
                    self.phase -= 1.0;
                    self.beats += 1;
                    (self.next, self.found) = (self.period, false);
                }
                for (k, per) in per_beat.iter().enumerate() {
                    let count = ((self.beats as f64 + self.phase) * per) as u64;
                    // Another setting counts otherwise, and that is no pulse.
                    if count != self.counted[k] && *per == self.per_beat[k] {
                        self.pulses[k] = PULSE.min(0.5 * self.period / LOOKS / *per as f32) * self.rate;
                    }
                    self.counted[k] = count;
                }
                self.per_beat = per_beat;
            }
            for (k, left) in self.pulses.iter_mut().enumerate() {
                outputs.get(k, 0)[i] = f32::from(*left > 0.0);
                *left = (*left - 1.0).max(0.0);
            }
        }
        self.speed = speed as f32;
    }

    /// Beats a minute times two, and one more at the start of each. 0 while it hears none.
    fn reading(&self) -> f32 {
        if !self.goes {
            return 0.0;
        }
        (60.0 * LOOKS / self.period * self.speed).round() * 2.0 + f32::from(self.phase < 0.15)
    }

    fn reset(&mut self) {
        (self.goes, self.quiet, self.pulses, self.fits) = (false, SILENCE, [0.0; 2], [0.0; LAGS]);
        self.line.fill(0.0);
        self.score.fill(0.0);
    }
}
