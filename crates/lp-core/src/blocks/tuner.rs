//! Hears which note is played and how far it is off, and says so on its screen and as CV. The sound passes unchanged.
//!
//! The pitch is found with YIN (de Cheveigné and Kawahara): how much does the sound differ from itself a little
//! later, for every delay up to the longest period. The first delay with hardly any difference is the period. The
//! first and not the best, because two periods fit as well as one, and a bass would then be read an octave too low.
//! That comparison is too much for one cycle, so each chunk does a few delays of it, on a copy of the sound.

use super::modular::{MIDDLE_C, SWING, VOLT, module, port};
use super::{fall, is_on, jack, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Tuner;

pub const TUNER: &str = "tuner";

/// What A4 is, in hertz. Old music goes down to 415, and many orchestras tune to 442 or more.
const REFERENCES: (f64, f64) = (410.0, 470.0);
/// How many cents off still count as in tune.
const TOLERANCES: (f64, f64) = (1.0, 25.0);
const SEMITONES: (f64, f64) = (-12.0, 12.0);
/// Its pictures, and how notes are written, are in the interface (`tuner.ts`). Here they are only kept.
const VIEWS: f64 = 5.0;

const REFERENCE: usize = 0;
const TOLERANCE: usize = 1;
const SPEED: usize = 3;
const MUTE: usize = 6;

const OUT: usize = 0;
const PITCH: usize = 1;
const CENTS: usize = 2;
const LOCK: usize = 3;

/// About the rate that it listens at. The highest note needs no more, and more would only cost.
const LISTENS_AT: f32 = 24_000.0;
/// How much of the sound is compared, and the longest and the shortest delay, all in samples at that rate. The
/// longest is 24 Hz, below the lowest key of a piano, and the shortest 2.4 kHz.
const COMPARED: usize = 1024;
const LONGEST: usize = 1000;
const SHORTEST: usize = 10;
const HEARD: usize = 2048;
/// Two delays fit when less than this is left of the usual difference.
const FITS: f32 = 0.12;
/// How often in a second it looks.
const LOOKS: f32 = 12.0;
/// Below this level, as an average, nobody plays.
const SILENCE: f32 = 1.5e-4;
/// How sure it has to be to say that a note is in tune.
const SURE: f32 = 0.35;
/// This many cents away it is another note, and as close as this it is still the same one.
const ANOTHER: f32 = 70.0;
const AGREE: f32 = 8.0;
/// How long a note stays on the screen after it has ended.
const STAYS_SECONDS: f32 = 0.35;
/// The CV goes to a new note in about this time, so that it does not click, and the sound goes silent in it.
const SMOOTH_SECONDS: f32 = 0.004;

/// The pitch in hertz or 0, how sure that is, and what A4 and the tolerance are now with their CV, so that the
/// screen can not say anything else than the jacks.
const TOLD: usize = 4;

impl KindOf for Tuner {
    fn kind(&self) -> Kind {
        let cv = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Cv);
        module(TUNER, "Tuner", vec![jack("in", Direction::In), jack("out", Direction::Out), cv("pitch", "1V/Oct"), cv("cents", "Cents"), cv("lock", "Lock")], vec![
            linear("a4", "A4", Unit::Hertz, REFERENCES, 440.0),
            linear("tolerance", "In tune", Unit::None, TOLERANCES, 5.0),
            linear("transpose", "Transpose", Unit::None, SEMITONES, 0.0),
            linear("speed", "Speed", Unit::Percent, (0.0, 100.0), 50.0),
            linear("view", "View", Unit::None, (0.0, VIEWS - 1.0), 0.0),
            switch("flats", "Flats"),
            switch("mute", "Mute"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Ear { params: self.kind().params })
    }
    /// One can tune to it with its output going nowhere.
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
        4
    }
    fn width(&self, output: usize, inputs: &[usize]) -> usize {
        if output == OUT { inputs[0] } else { 1 }
    }
    fn trace(&self) -> usize {
        TOLD
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let every = (rate / LISTENS_AT).round().max(1.0);
        Box::new(Tuning {
            rate,
            every: every as usize,
            slow: rate / every,
            // Two of these in a row keep away what would come back as another note.
            softens: 1.0 - (-std::f32::consts::TAU * 0.2 / every).exp(),
            smooths: 1.0 - fall(SMOOTH_SECONDS, rate),
            soft: [0.0; 2],
            level: 0.0,
            skipped: 0,
            heard: [0.0; HEARD],
            at: 0,
            copy: [0.0; HEARD],
            differs: [0.0; LONGEST + 1],
            delay: None,
            hertz: 0.0,
            new: true,
            sure: 0.0,
            reference: 440.0,
            tolerance: 5.0,
            pitch: 0.0,
            cents: 0.0,
            gain: 1.0,
        })
    }
}

struct Tuning {
    rate: f32,
    /// It listens to one sample of this many, which is at the rate `slow`.
    every: usize,
    slow: f32,
    softens: f32,
    smooths: f32,
    soft: [f32; 2],
    level: f32,
    skipped: usize,
    heard: [f32; HEARD],
    at: usize,
    /// What it heard when it began to compare, the oldest first, and how much that differs from itself at each delay.
    copy: [f32; HEARD],
    differs: [f32; LONGEST + 1],
    /// The next delay, while it compares.
    delay: Option<usize>,
    hertz: f32,
    /// It is not sure yet where this note is.
    new: bool,
    sure: f32,
    reference: f32,
    tolerance: f32,
    /// Where the CV stands now.
    pitch: f32,
    cents: f32,
    gain: f32,
}

/// Eight sums side by side, which a processor does at once.
fn difference(a: &[f32], b: &[f32]) -> f32 {
    let mut sums = [0.0f32; 8];
    for (a, b) in a.as_chunks::<8>().0.iter().zip(b.as_chunks::<8>().0) {
        for ((sum, a), b) in sums.iter_mut().zip(a).zip(b) {
            *sum += (a - b) * (a - b);
        }
    }
    sums.iter().sum()
}

/// Where the lowest point is between samples, by a parabola through three of them.
fn lowest_at(all: &[f32], i: usize) -> f32 {
    if i == 0 || i + 1 >= all.len() {
        return i as f32;
    }
    let (a, b, c) = (all[i - 1], all[i], all[i + 1]);
    let bend = a - 2.0 * b + c;
    let off = 0.5 * (a - c) / bend;
    if bend.abs() > 1e-12 && off.abs() < 1.0 { i as f32 + off } else { i as f32 }
}

impl Tuning {
    fn compare(&mut self, frames: usize, speed: f32) {
        let Some(from) = self.delay else {
            if self.level > SILENCE {
                let (new, old) = self.heard.split_at(self.at);
                self.copy[..old.len()].copy_from_slice(old);
                self.copy[old.len()..].copy_from_slice(new);
                self.delay = Some(1);
            } else {
                self.sure *= fall(STAYS_SECONDS, self.rate / frames as f32);
                if self.sure < 0.02 {
                    (self.sure, self.hertz) = (0.0, 0.0);
                }
            }
            return;
        };
        let count = (LONGEST as f32 * LOOKS * frames as f32 / self.rate).ceil() as usize;
        let to = (from + count).min(LONGEST + 1);
        for delay in from..to {
            self.differs[delay] = difference(&self.copy[..COMPARED], &self.copy[delay..delay + COMPARED]);
        }
        self.delay = Some(to);
        if to > LONGEST {
            self.delay = None;
            self.decide(speed);
        }
    }

    fn decide(&mut self, speed: f32) {
        // Each difference as a share of the usual one up to there. Then a low value means the same for every sound.
        let mut shares = [1.0f32; LONGEST + 1];
        let mut sum = 0.0;
        for delay in 1..=LONGEST {
            sum += self.differs[delay];
            if sum > 1e-12 {
                shares[delay] = self.differs[delay] * delay as f32 / sum;
            }
        }
        let best = match (SHORTEST..=LONGEST).find(|&d| shares[d] < FITS) {
            // Down to the bottom of that dip.
            Some(first) => (first..LONGEST).find(|&d| shares[d + 1] >= shares[d]).unwrap_or(LONGEST),
            None => (SHORTEST..=LONGEST).min_by(|&a, &b| shares[a].total_cmp(&shares[b])).unwrap_or(LONGEST),
        };
        let sure = ((0.55 - shares[best]) / 0.45).clamp(0.0, 1.0);
        self.sure = (self.sure + sure) / 2.0;
        if sure < 0.1 {
            return;
        }
        let mut period = lowest_at(&shares, best);
        // Several periods later the same dip says it that many times more exactly. Where the overtones of a string
        // are not quite in line it may be another dip, and then the first one counts.
        let times = (LONGEST as f32 / period).floor().min(8.0);
        let far = (period * times).round() as usize;
        if times >= 2.0 && far + 2 < LONGEST {
            let bottom = (far - 2..=far + 2).min_by(|&a, &b| self.differs[a].total_cmp(&self.differs[b])).unwrap_or(far);
            let finer = lowest_at(&self.differs, bottom) / times;
            if (finer - period).abs() < period * 0.03 {
                period = finer;
            }
        }
        let hertz = self.slow / period;
        // A new note is taken at once. The first look at it may have had some of the old one in it, so it is smoothed
        // only from where two looks agree.
        let apart = if self.hertz > 0.0 { (hertz / self.hertz).log2().abs() * 1200.0 } else { f32::INFINITY };
        self.new = apart > if self.new { AGREE } else { ANOTHER };
        if self.new {
            self.hertz = hertz;
        } else {
            self.hertz += (hertz - self.hertz) * (0.08 + 0.85 * speed);
        }
    }

    /// From the nearest note, -50 to 50.
    fn off(&self) -> f32 {
        let notes = 12.0 * (self.hertz / self.reference).log2();
        (notes - notes.round()) * 100.0
    }
}

impl Processor for Tuning {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        (self.reference, self.tolerance) = (values[REFERENCE].to, values[TOLERANCE].to);
        let (inputs, mut outputs) = io.split();
        let channels = inputs.channels(0);
        for i in 0..frames {
            let now = (0..channels).map(|c| inputs.get(0, c)[i]).sum::<f32>() / channels as f32;
            self.soft[0] += (now - self.soft[0]) * self.softens;
            self.soft[1] += (self.soft[0] - self.soft[1]) * self.softens;
            self.skipped += 1;
            if self.skipped >= self.every {
                self.skipped = 0;
                self.heard[self.at] = self.soft[1];
                self.at = (self.at + 1) % HEARD;
                self.level += (self.soft[1].abs() - self.level) * 0.001;
            }
        }
        // Something that is no number would stay in there for ever.
        if !(self.soft[1].is_finite() && self.level.is_finite()) {
            self.reset();
        }
        self.compare(frames, values[SPEED].to / 100.0);

        // After the last note the CV stays at it, so that a synth that follows does not slide away while it fades.
        let (mut pitch, mut cents, mut lock) = (self.pitch, 0.0, 0.0);
        if self.hertz > 0.0 {
            let off = self.off();
            pitch = (self.hertz / MIDDLE_C as f32).log2() * VOLT;
            cents = off / 50.0 * SWING;
            lock = f32::from(self.sure >= SURE && off.abs() <= self.tolerance);
        }
        let silent = is_on(values[MUTE]);
        let mut gains = [1.0f32; lp_graph::CHUNK];
        for (i, gain) in gains[..frames].iter_mut().enumerate() {
            self.pitch += (pitch - self.pitch) * self.smooths;
            self.cents += (cents - self.cents) * self.smooths;
            let step = 1.0 / (SMOOTH_SECONDS * self.rate);
            self.gain = if silent { (self.gain - step).max(0.0) } else { (self.gain + step).min(1.0) };
            *gain = self.gain;
            outputs.get(PITCH, 0)[i] = self.pitch;
            outputs.get(CENTS, 0)[i] = self.cents;
            outputs.get(LOCK, 0)[i] = lock;
        }
        for channel in 0..outputs.channels(OUT) {
            let samples = outputs.get(OUT, channel).iter_mut().zip(inputs.get(0, channel));
            samples.zip(&gains).for_each(|((to, from), gain)| *to = from * gain);
        }
    }

    fn reading(&self) -> f32 {
        self.hertz
    }

    fn trace(&self, to: &[AtomicF32]) {
        for (to, now) in to.iter().zip([self.hertz, self.sure, self.reference, self.tolerance]) {
            to.store(now);
        }
    }

    fn reset(&mut self) {
        (self.soft, self.level) = ([0.0; 2], 0.0);
        self.heard = [0.0; HEARD];
        self.delay = None;
        (self.hertz, self.sure) = (0.0, 0.0);
    }
}
