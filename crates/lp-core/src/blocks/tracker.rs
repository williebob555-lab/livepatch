//! Plays a synth from a live signal: one note at a time from a string or a voice, as pitch, gate and level.
//!
//! The Tuner is exact and slow. This one is quick: every millisecond it compares the newest part of the sound with the
//! part just before it, for every length that one period can have. The first length where both are alike is the
//! period, so a note is known after two periods of it, and a high one sooner than a low one. Each comparison is only as
//! long as the period that it is for (YIN has one length for all, which makes the high notes wait for the low ones).
//!
//! The gate opens only when the pitch is known. So no note begins with the pitch of the one before.

use super::midi_in::glide;
use super::modular::{MIDDLE_C, VOLT, module, port};
use super::{amplitude, fall, is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Tracker;

pub const TRACKER: &str = "tracker";

const GAINS: (f64, f64) = (0.0, 40.0);
const THRESHOLDS: (f64, f64) = (0.1, 5.0);
/// From the lowest key of a piano to where a guitar string ends.
const LOWEST: (f64, f64) = (27.5, 330.0);

const GAIN: usize = 0;
const THRESHOLD: usize = 1;
const LOW: usize = 2;
const GLIDE: usize = 3;
const SNAP: usize = 4;

const PITCH: usize = 0;
const GATE: usize = 1;
const LEVEL: usize = 2;

/// About the rate that it listens at, and the samples at it from one look to the next, which is a millisecond. Longer
/// periods are searched at a half and a quarter of the rate, as twice as long ones are four times the work.
const LISTENS_AT: f32 = 24_000.0;
const STEP: usize = 24;
const RATES: usize = 3;
/// Periods in samples: up to `FINE` at each rate. The shortest is 1.7 kHz.
const SHORTEST: usize = 14;
const FINE: usize = 112;
const LONGEST: usize = 900;
/// No comparison is shorter than this, or a piece of a low note would fit a high one.
const COMPARED: usize = 48;
const HEARD: usize = 2 * LONGEST + 8;
const ROOM: usize = 4 * HEARD;
/// Short of the newest samples, so that the lower rates are complete at each look.
const _: () = assert!(STEP.is_multiple_of(1 << (RATES - 1)) && HEARD % STEP == ROOM % STEP && HEARD.is_multiple_of(1 << (RATES - 1)));

/// Two parts are alike when less than this is left of them when one is taken from the other, and less than that of
/// what shorter periods left.
const FITS: f32 = 0.1;
const SHARE: f32 = 0.25;
/// A half or a third of a period that leaves only this much more makes it doubtful.
const PARTS: f32 = 0.5;
/// With less than this left there is no need to look for a better one, which leaves only this share of it.
const CLEAN: f32 = 0.03;
const BETTER: f32 = 0.25;
/// The lowest rate finds a period only to so many samples, and a few more.
const AROUND: usize = 6;
/// A period with less than this much of the energy of the one before is the end of a note.
const STOPPED: f32 = 0.75;
/// Within this of the last pitch the note is held, and not bent.
const HELD: f32 = 0.006;
/// So many looks in a row have to agree, as close as this. More of them for a jump to an overtone or to half the note
/// without a new stroke, which is nearly always a mistake.
const AGREE: usize = 3;
const DOUBTS: usize = 14;
const CLOSE: f32 = 35.0;
/// As far as this it is the same note, which bends.
const BENDS: f32 = 70.0;
/// The level holds the loudest of so many looks, so that a low note does not make it tremble. When it has grown by
/// `STROKE` since `BEFORE` looks ago, a string was struck again, but not twice within `REST` looks.
const HOLDS: usize = 26;
const BEFORE: usize = 10;
const STROKE: f32 = 1.6;
const REST: usize = 70;
/// The gate shuts at this share of the level that opens it, or after so many looks without any pitch.
const LOWER: f32 = 0.5;
const LOST: usize = 60;
const LEVEL_SECONDS: f32 = 0.03;
/// How far beyond the middle between two notes a snapped pitch stays, in semitones.
const STICKS: f32 = 0.62;

/// For the screen: the pitch in hertz, whether the gate is open, the level, and where the gate opens, and what goes out
/// as pitch, which can be snapped or on its way.
const TOLD: usize = 5;

impl KindOf for Tracker {
    fn kind(&self) -> Kind {
        let cv = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Cv);
        module(TRACKER, "Pitch Tracker", vec![port("in", "In", Direction::In, Signal::Audio), cv("pitch", "1V/Oct"), cv("gate", "Gate"), cv("level", "Level")], vec![
            linear("gain", "Gain", Unit::Decibels, GAINS, 12.0),
            log("threshold", "Gate at", Unit::None, THRESHOLDS, 0.4),
            log("lowest", "Lowest", Unit::Hertz, LOWEST, 30.0),
            glide(),
            switch("snap", "Snap"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Ear { params: self.kind().params })
    }
    /// One wants to see that it hears right before it plays anything.
    fn shows(&self) -> bool {
        true
    }
}

struct Ear {
    params: Vec<Param>,
}

impl Effect for Ear {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        3
    }
    fn width(&self, _: usize, _: &[usize]) -> usize {
        1
    }
    fn trace(&self) -> usize {
        TOLD
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let every = (rate / LISTENS_AT).round().max(1.0);
        Box::new(Tracking {
            rate,
            every: every as usize,
            slow: rate / every,
            softens: 1.0 - (-std::f32::consts::TAU * 0.2 / every).exp(),
            soft: [0.0; 2],
            still: 0.0,
            skipped: 0,
            heard: [[0.0; ROOM]; RATES],
            energy: [0.0; HEARD + 1],
            at: HEARD,
            since: 0,
            loudest: 0.0,
            louds: [0.0; HOLDS],
            held: [0.0; BEFORE],
            looked: 0,
            rest: 0,
            sounding: false,
            open: false,
            lost: 0,
            last: 0.0,
            agreed: 0,
            hertz: 0.0,
            note: None,
            pitch: 0.0,
            level: 0.0,
            now: 0.0,
            threshold: 0.0,
        })
    }
}

struct Tracking {
    rate: f32,
    /// It listens to one sample of this many, which is at the rate `slow`.
    every: usize,
    slow: f32,
    softens: f32,
    soft: [f32; 2],
    /// What does not move in the sound, which is taken out.
    still: f32,
    skipped: usize,
    /// What it heard, the newest last before `at`, and the same at lower rates, before `at / 2` and `at / 4`.
    heard: [[f32; ROOM]; RATES],
    /// For the rate that is searched: the sum of the squares of so many of the newest samples.
    energy: [f32; HEARD + 1],
    at: usize,
    /// How much of that belongs to this note.
    since: usize,
    loudest: f32,
    louds: [f32; HOLDS],
    held: [f32; BEFORE],
    looked: usize,
    rest: usize,
    /// Something is loud enough, and then its pitch is known too.
    sounding: bool,
    open: bool,
    lost: usize,
    /// What the last look found, and how many in a row found the same.
    last: f32,
    agreed: usize,
    hertz: f32,
    /// The semitone that it is snapped to.
    note: Option<f32>,
    pitch: f32,
    level: f32,
    now: f32,
    threshold: f32,
}

/// What is left of the newest `long` samples when those `period` earlier are taken from them. Eight sums side by side.
fn less(heard: &[f32], period: usize, long: usize) -> f32 {
    let end = heard.len();
    let (a, b) = (&heard[end - long..], &heard[end - long - period..end - period]);
    let mut sums = [0.0f32; 8];
    let ((a8, a1), (b8, b1)) = (a.as_chunks::<8>(), b.as_chunks::<8>());
    for (a, b) in a8.iter().zip(b8) {
        for ((sum, a), b) in sums.iter_mut().zip(a).zip(b) {
            *sum += (a - b) * (a - b);
        }
    }
    sums.iter().sum::<f32>() + a1.iter().zip(b1).map(|(a, b)| (a - b) * (a - b)).sum::<f32>()
}

/// Sums up the squares from the newest sample on back.
fn sum_up(energy: &mut [f32], heard: &[f32], count: usize) {
    let mut sum = 0.0;
    for (to, x) in energy[1..=count].iter_mut().zip(heard.iter().rev()) {
        sum += x * x;
        *to = sum;
    }
}

/// The share that is left: 0 when both parts are alike, and about 1 when they have nothing in common.
fn left(heard: &[f32], energy: &[f32], period: usize, long: usize) -> f32 {
    less(heard, period, long) / (energy[long] + (energy[long + period] - energy[period]).max(0.0) + 1e-12)
}

fn cents(a: f32, b: f32) -> f32 {
    (a / b).log2() * 1200.0
}

/// The first period that fits, looking through them from short to long.
struct Search {
    /// What the shorter ones left, for each sample.
    sum: f32,
    count: f32,
    /// How much was left at the last two, and how much of the sum the last one was.
    before: [f32; 2],
    share: f32,
}

impl Search {
    /// What is left at the period before this one, when that is the bottom of a dip that is deep enough. The bottom is between samples,
    /// which counts for high notes.
    fn passes(&mut self, heard: &[f32], energy: &[f32], period: usize, long: usize) -> Option<f32> {
        let less = less(heard, period, long);
        let left = less / (energy[long] + (energy[long + period] - energy[period]).max(0.0) + 1e-12);
        let each = less / long as f32;
        self.sum += each;
        self.count += 1.0;
        let [a, b] = self.before;
        let (_, least) = bottom(a, b, left);
        let found = a >= b && left >= b && least < FITS && self.share * least <= SHARE * b;
        self.share = each * self.count / (self.sum + 1e-12);
        self.before = [b, left];
        found.then_some(least)
    }
}

/// Where the bottom of a dip is, seen from its lowest sample, and how low it is: by a parabola through three.
fn bottom(a: f32, b: f32, c: f32) -> (f32, f32) {
    let bend = a - 2.0 * b + c;
    if bend < 1e-9 {
        return (0.0, b);
    }
    let off = (0.5 * (a - c) / bend).clamp(-0.5, 0.5);
    (off, (b - 0.25 * (a - c) * off).max(0.0))
}

impl Tracking {
    fn hear(&mut self, now: f32) {
        if self.at == ROOM {
            for (k, heard) in self.heard.iter_mut().enumerate() {
                heard.copy_within((ROOM - HEARD) >> k..ROOM >> k, 0);
            }
            self.at = HEARD;
        }
        self.heard[0][self.at] = now;
        self.at += 1;
        for k in 1..RATES {
            if self.at.is_multiple_of(1 << k) {
                let at = self.at >> k;
                self.heard[k][at - 1] = (self.heard[k - 1][2 * at - 1] + self.heard[k - 1][2 * at - 2]) / 2.0;
            }
        }
        self.since = (self.since + 1).min(HEARD);
        self.loudest = self.loudest.max(now.abs());
    }

    /// The period in samples, if there is one, how much it leaves, and whether a part of it fits nearly as well.
    fn period(&mut self, lowest: f32) -> Option<(f32, f32, bool)> {
        let (at, since, energy) = (self.at, self.since, &mut self.energy);
        let longest = ((self.slow / lowest * 1.03) as usize).clamp(FINE, LONGEST);
        let mut search = Search { sum: 0.0, count: 0.0, before: [1.0; 2], share: 1.0 };
        let mut first: Option<(usize, f32)> = None;
        // The first that fits. But an overtone can be so strong that it nearly fits too, so a later one that fits much
        // better takes its place.
        for k in 0..RATES {
            let heard = &self.heard[k][..at >> k];
            // It begins a little before the end of the last rate, to see a dip that lies there.
            let (from, to) = (if k == 0 { SHORTEST / 2 } else { FINE / 2 - 2 }, if k + 1 < RATES { FINE } else { (longest >> k) + 1 });
            let long = |period: usize| period.max(COMPARED >> k);
            sum_up(energy, heard, (since >> k).min(2 * to + COMPARED));
            search.before = [1.0; 2];
            for period in from..=to.min((longest >> k) + 1) {
                if (period + long(period)) << k > since {
                    break;
                }
                let Some(left) = search.passes(heard, energy, period, long(period)) else { continue };
                let found = (period - 1) << k;
                if found >= SHORTEST && first.is_none_or(|(_, least)| left < least * BETTER) {
                    first = Some((found, left));
                }
                if left < CLEAN && found >= SHORTEST {
                    break;
                }
            }
            if first.is_some_and(|(_, least)| least < CLEAN) {
                break;
            }
        }
        let (near, _) = first?;
        // Exactly, from the whole rate and between its samples.
        let fine = &self.heard[0][..at];
        sum_up(energy, fine, since);
        // A little more than a period, as soon as there is so much. With just one the jump of a saw can hide at the ends.
        let long = (near + near / 4).max(COMPARED).min(self.since.saturating_sub(near + AROUND)).max(SHORTEST);
        let mut near_it = [0.0f32; 2 * AROUND + 1];
        for (i, to) in near_it.iter_mut().enumerate() {
            *to = left(fine, energy, near + i - AROUND, long);
        }
        let best = (1..2 * AROUND).min_by(|&a, &b| near_it[a].total_cmp(&near_it[b])).unwrap_or(AROUND);
        let (off, least) = bottom(near_it[best - 1], near_it[best], near_it[best + 1]);
        let mut period = (near + best - AROUND) as f32 + off;
        // A string that is being stopped has no pitch of its own any more.
        if energy[near] < STOPPED * (energy[2 * near] - energy[near]) {
            return None;
        }
        // A note that is held: a few periods later the same dip says it that many times more exactly.
        let known = self.slow / self.hertz;
        if self.open && (period / known - 1.0).abs() < HELD {
            let times = ((since.min(LONGEST) as f32 - 4.0) / period - 1.0).min(4.0).floor();
            let far = (period * times).round() as usize;
            if times >= 2.0 && far + 3 + long <= since {
                let there = [far - 3, far - 2, far - 1, far, far + 1, far + 2, far + 3].map(|p| left(fine, energy, p, long));
                let best = (1..6).min_by(|&a, &b| there[a].total_cmp(&there[b])).unwrap_or(3);
                let (off, far_least) = bottom(there[best - 1], there[best], there[best + 1]);
                if far_least < FITS {
                    period = ((far + best - 3) as f32 + off) / times;
                }
            }
        }
        // While a string is being plucked, two or three periods can fit before one does.
        let doubtful = (2..=5).any(|n| {
            let part = (period / n as f32).round() as usize;
            part >= SHORTEST && left(fine, energy, part, part.max(COMPARED)) < least + PARTS
        });
        Some((period, least, doubtful))
    }

    fn look(&mut self, gain: f32, lowest: f32) {
        self.looked += 1;
        self.louds[self.looked % HOLDS] = self.loudest;
        self.loudest = 0.0;
        let loud = self.louds.iter().fold(0.0f32, |a, b| a.max(*b));
        let before = std::mem::replace(&mut self.held[self.looked % BEFORE], loud);
        self.level = loud * gain;
        self.rest = self.rest.saturating_sub(1);

        let was = self.sounding;
        self.sounding = self.level > if was { self.threshold * LOWER } else { self.threshold };
        if !self.sounding {
            self.open = false;
            return;
        }
        if !was || (self.rest == 0 && loud > before * STROKE) {
            // A new note, which has nothing to do with what was heard until now.
            (self.since, self.agreed, self.lost, self.open, self.rest) = (STEP, 0, 0, false, REST);
        }
        let Some((period, least, doubtful)) = self.period(lowest) else {
            self.agreed = 0;
            self.lost += 1;
            if self.lost > LOST {
                self.open = false;
            }
            return;
        };
        let hertz = self.slow / period;
        self.agreed = if self.agreed > 0 && cents(hertz, self.last).abs() < CLOSE { self.agreed + 1 } else { 1 };
        self.last = hertz;
        self.lost = 0;
        if self.open && cents(hertz, self.hertz).abs() < BENDS {
            // What fits badly, as when the string is stopped, moves it little.
            self.hertz += (hertz - self.hertz) * 0.3 * (1.0 - least / FITS).clamp(0.25, 1.0).powi(2);
            return;
        }
        let times = if hertz > self.hertz { hertz / self.hertz } else { self.hertz / hertz };
        let doubtful = doubtful || self.open && times > 1.9 && (times - times.round()).abs() < 0.04 * times;
        if self.agreed >= if doubtful { DOUBTS } else { AGREE } {
            self.hertz = hertz;
            self.open = true;
        }
    }

    /// Where the pitch belongs, in volts.
    fn aim(&mut self, snap: bool) -> f32 {
        if self.hertz <= 0.0 {
            return self.pitch;
        }
        let notes = 12.0 * (self.hertz / MIDDLE_C as f32).log2();
        if !snap {
            self.note = None;
            return notes / 12.0 * VOLT;
        }
        let note = self.note.filter(|n| (n - notes).abs() < STICKS).unwrap_or(notes.round());
        self.note = Some(note);
        note / 12.0 * VOLT
    }
}

impl Processor for Tracking {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let channels = inputs.channels(0);
        let gain = amplitude(values[GAIN].to);
        self.threshold = values[THRESHOLD].to / 10.0;
        let way = if values[GLIDE].to > 0.0 { 1.0 - (0.01f32.ln() / (values[GLIDE].to * self.rate)).exp() } else { 1.0 };
        let follows = 1.0 - fall(LEVEL_SECONDS / 3.0, self.rate);
        let mut aim = self.aim(is_on(values[SNAP]));
        for i in 0..frames {
            let now = (0..channels).map(|c| inputs.get(0, c)[i]).sum::<f32>() / channels as f32;
            let now = if now.is_finite() { now.clamp(-8.0, 8.0) } else { 0.0 };
            self.soft[0] += (now - self.soft[0]) * self.softens;
            self.soft[1] += (self.soft[0] - self.soft[1]) * self.softens;
            self.skipped += 1;
            if self.skipped >= self.every {
                self.skipped = 0;
                self.still += (self.soft[1] - self.still) * 0.004;
                self.hear(self.soft[1] - self.still);
                if self.at.is_multiple_of(STEP) {
                    self.look(gain, values[LOW].to);
                    aim = self.aim(is_on(values[SNAP]));
                }
            }
            self.pitch += (aim - self.pitch) * way;
            self.now += (self.level.min(1.0) - self.now) * follows;
            outputs.get(PITCH, 0)[i] = self.pitch;
            outputs.get(GATE, 0)[i] = f32::from(self.open);
            outputs.get(LEVEL, 0)[i] = self.now;
        }
    }

    fn reading(&self) -> f32 {
        self.hertz
    }

    fn trace(&self, to: &[AtomicF32]) {
        for (to, now) in to.iter().zip([self.hertz, f32::from(self.open), self.now, self.threshold, self.pitch]) {
            to.store(now);
        }
    }

    fn reset(&mut self) {
        (self.soft, self.still, self.loudest) = ([0.0; 2], 0.0, 0.0);
        (self.louds, self.held) = ([0.0; HOLDS], [0.0; BEFORE]);
        (self.since, self.sounding, self.open, self.level, self.now) = (0, false, false, 0.0, 0.0);
    }
}
