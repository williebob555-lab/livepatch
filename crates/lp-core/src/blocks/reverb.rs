//! A room of any size, or one that never ends.
//!
//! Eight delays feed each other through a matrix that keeps all of the energy
//! (Jot and Chaigne, "Digital delay networks for designing artificial
//! reverberators", 1991), so the decay is exact, and when the sound is frozen it
//! stays for good. Four all-passes in front blur what goes in.

use super::{linear, log, lowest, pedal, rests_at, shares, is_on, switch};
use crate::kinds::KindOf;
use lp_graph::{CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::TAU;
use std::sync::Arc;

pub struct Reverb;

const DECAYS: (f64, f64) = (0.2, 20.0);
const PRE_DELAYS: (f64, f64) = (0.0, 0.25);
const TONES: (f64, f64) = (400.0, 20_000.0);

const LINES: usize = 8;
/// In seconds at a size of 100 %. None is a multiple of another.
const LENGTHS: [f32; LINES] = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617, 0.0713, 0.0799];
/// The smallest and the largest room, as a share of those.
const SIZES: (f32, f32) = (0.25, 2.0);
const BLURS: [f32; 4] = [0.004_77, 0.003_59, 0.012_73, 0.009_31];
const BLUR: f32 = 0.65;
/// The delays sway a little, each at its own pace, or the room would ring like metal. In seconds.
const SWAY: f32 = 0.000_25;
/// How fast the size follows its knob, in seconds, and how much faster or slower the sound can run meanwhile.
const FOLLOW: f32 = 0.15;
const HURRY: f32 = 0.5;
/// How long freezing takes, in seconds.
const FREEZE: f32 = 0.05;
/// As loud as the dry sound at the usual settings, measured with noise.
const LOUD: f32 = 0.62;

const DECAY: usize = 0;
const PRE_DELAY: usize = 1;
const SIZE: usize = 2;
const TONE: usize = 3;
const MIX: usize = 4;
const FROZEN: usize = 5;
const ON: usize = 6;

impl KindOf for Reverb {
    fn kind(&self) -> Kind {
        pedal("reverb", "Reverb", vec![
            log("decay", "Decay", Unit::Seconds, DECAYS, 2.2),
            Param { curve: Curve::Power { exponent: 2.0 }, ..linear("preDelay", "Pre-delay", Unit::Seconds, PRE_DELAYS, 0.01) },
            linear("size", "Size", Unit::Percent, (0.0, 100.0), 45.0),
            log("tone", "Tone", Unit::Hertz, TONES, 6500.0),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 25.0), "Dry"),
            switch("freeze", "Freeze"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Room { params: self.kind().params })
    }
}

struct Room {
    params: Vec<Param>,
}

impl Effect for Room {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        1
    }
    /// A room is around you also when something plays in one place of it.
    fn width(&self, _: usize, inputs: &[usize]) -> usize {
        inputs[0].max(2)
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let long = |seconds: f32| (seconds * rate) as usize;
        Box::new(Echoing {
            rate,
            before: Ring::new(long(PRE_DELAYS.1 as f32) + CHUNK + 4),
            blurs: BLURS.map(|seconds| Ring::new(long(seconds) + 4)),
            lines: LENGTHS.map(|seconds| Ring::new(long(seconds * SIZES.1 + 2.0 * SWAY) + 8)),
            lengths: [-1.0; LINES],
            dull: [0.0; LINES],
            phase: 0.0,
            frozen: 0.0,
        })
    }
}

/// The last sounds, in frames ago.
pub(super) struct Ring {
    pub(super) past: Vec<f32>,
    at: usize,
}

impl Ring {
    pub(super) fn new(frames: usize) -> Self {
        Self { past: super::memory(frames.next_power_of_two(), 0.0), at: 0 }
    }
    /// 1 is the newest.
    pub(super) fn get(&self, ago: usize) -> f32 {
        self.past[self.at.wrapping_sub(ago) & (self.past.len() - 1)]
    }
    pub(super) fn push(&mut self, sample: f32) {
        self.past[self.at] = sample;
        self.at = (self.at + 1) & (self.past.len() - 1);
    }
}

struct Echoing {
    rate: f32,
    before: Ring,
    blurs: [Ring; 4],
    lines: [Ring; LINES],
    /// In frames. Below 0 they have not begun.
    lengths: [f32; LINES],
    dull: [f32; LINES],
    phase: f32,
    /// 0 to 1.
    frozen: f32,
}

/// Every one to every other, with none louder than before.
fn exchange(x: &mut [f32; LINES]) {
    for half in [1, 2, 4] {
        for i in 0..LINES {
            if i & half == 0 {
                (x[i], x[i | half]) = (x[i] + x[i | half], x[i] - x[i | half]);
            }
        }
    }
    x.iter_mut().for_each(|v| *v *= 0.353_553_4);
}

/// Which lines a channel has the other way round. Any two of the first eight differ in half of them.
fn side(channel: usize, line: usize) -> f32 {
    // The first row would be all alike, and the first channel is to be as wide as the others.
    if (((channel + 1) % LINES) & line).count_ones().is_multiple_of(2) { 1.0 } else { -1.0 }
}

impl Processor for Echoing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (dry, wet) = shares(values[MIX]);
        let follow = 1.0 - (-1.0 / (FOLLOW * self.rate)).exp();
        let to = values[SIZE].to / 100.0;
        let size = SIZES.0 * (SIZES.1 / SIZES.0).powf(to);
        // Whole frames, because reading between two would wear off the highs of a frozen sound.
        let lengths = LENGTHS.map(|seconds| (seconds * size * self.rate).round());
        if self.lengths[0] < 0.0 {
            self.lengths = lengths;
        }
        // What is left after one way through each delay, for 60 dB in the time set.
        let rests = lengths.map(|frames| (-6.907_755 * frames / (values[DECAY].to * self.rate)).exp());
        let bright = 1.0 - (-TAU * values[TONE].to / self.rate).exp();
        // A long decay piles up. This holds back a part of it.
        let into = LOUD * (1.0 - rests[LINES / 2].powi(2)).sqrt().sqrt();
        let freezing = 1.0 / (FREEZE * self.rate);
        let blurs = BLURS.map(|seconds| (seconds * self.rate) as usize);
        let turn = TAU / self.rate;

        let (inputs, mut outputs) = io.split();
        let many = inputs.channels(0);
        let mut heard = [[0.0f32; CHUNK]; LINES];
        #[allow(clippy::needless_range_loop, reason = "it is the same frame of everything")]
        for i in 0..frames {
            self.frozen = if is_on(values[FROZEN]) { (self.frozen + freezing).min(1.0) } else { (self.frozen - freezing).max(0.0) };
            let open = 1.0 - self.frozen;
            let sum = (0..many).map(|c| inputs.get(0, c)[i]).sum::<f32>() / many as f32;
            let pre = values[PRE_DELAY].at(i, frames) * self.rate;
            let whole = pre as usize;
            self.before.push(if sum.is_finite() { sum } else { 0.0 });
            let mut new = self.before.get(whole + 1) + (self.before.get(whole + 2) - self.before.get(whole + 1)) * (pre - whole as f32);
            for (blur, &long) in self.blurs.iter_mut().zip(&blurs) {
                let old = blur.get(long);
                let inside = new - BLUR * old;
                blur.push(inside);
                new = old + BLUR * inside;
            }
            new *= into * open;

            self.phase += turn;
            let mut x = [0.0f32; LINES];
            for k in 0..LINES {
                self.lengths[k] += ((lengths[k] - self.lengths[k]) * follow).clamp(-HURRY, HURRY);
                if (lengths[k] - self.lengths[k]).abs() < 0.01 {
                    self.lengths[k] = lengths[k];
                }
                let sway = if open > 0.0 { SWAY * self.rate * open * (1.0 + (self.phase * (0.31 + 0.13 * k as f32) + k as f32).sin()) } else { 0.0 };
                let back = self.lengths[k] + sway;
                let whole = back as usize;
                let line = &self.lines[k];
                let echo = if back == whole as f32 { line.get(whole) } else { super::between([line.get(whole - 1), line.get(whole), line.get(whole + 1), line.get(whole + 2)], back - whole as f32) };
                heard[k][i] = echo;
                self.dull[k] += (echo - self.dull[k]) * bright;
                x[k] = self.dull[k] * rests[k] * open + echo * self.frozen;
            }
            exchange(&mut x);
            for (k, line) in self.lines.iter_mut().enumerate() {
                line.push(x[k] + if k % 2 == 0 { new } else { -new });
            }
        }
        // All of them turn once in this many rounds, so that the number stays small.
        if self.phase > TAU * 100.0 {
            self.phase -= TAU * 100.0;
        }
        if !heard[0][frames - 1].is_finite() {
            self.reset();
            heard = [[0.0; CHUNK]; LINES];
        }
        for channel in 0..outputs.channels(0) {
            let input = inputs.get(0, channel.min(many - 1));
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let room: f32 = heard.iter().enumerate().map(|(k, line)| line[i] * side(channel, k)).sum();
                *to = input[i] * dry.at(i, frames) + room * wet.at(i, frames);
            }
        }
    }

    fn is_neutral(&self, values: &Values) -> bool {
        // A frozen sound waits for the mix to come back.
        rests_at(values[MIX], 0.0) && !is_on(values[FROZEN])
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        for ring in self.lines.iter_mut().chain(&mut self.blurs).chain([&mut self.before]) {
            ring.past.fill(0.0);
        }
        (self.lengths, self.dull, self.frozen) = ([-1.0; LINES], [0.0; LINES], 0.0);
    }
}
