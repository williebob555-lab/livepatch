//! Puts a sound somewhere in the room of a Speakers block. Every speaker plays more of it the nearer it is, and all
//! together are always as loud as each other.

use super::midi_in::glide;
use super::modular::{SWING, module, port};
use super::speakers::MOST;
use super::{amplitude, linear};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::any::Any;
use std::sync::Arc;

pub struct Panner;

pub const PANNER: &str = "panner";
/// This quickly a speaker gets louder or softer, so that nothing clicks.
const SMOOTH_SECONDS: f32 = 0.008;
/// The smallest sound, in metres. In a speaker it would otherwise be nowhere else at all.
const POINT: f32 = 0.12;
/// Speakers within this height of each other are in one plane, and then height says nothing.
const FLAT: f32 = 0.25;
/// Two that stand for a room when there is none.
const PAIR: [[f32; 3]; 2] = [[-1.5, 1.5, 1.2], [1.5, 1.5, 1.2]];

const X: usize = 0;
const Y: usize = 1;
const Z: usize = 2;
const SIZE: usize = 3;
const WIDTH: usize = 4;
const GLIDE: usize = 5;
const LEVEL: usize = 6;

/// Where the speakers are, which the main thread writes down here.
pub struct Plan {
    /// Width, depth, height, and the height of the ears.
    pub room: [AtomicF32; 4],
    /// To the right, to the front and up, and 1 for a subwoofer.
    pub speakers: [[AtomicF32; 4]; MOST],
}

impl Default for Plan {
    fn default() -> Self {
        let number = |v: f32| AtomicF32::new(v);
        Self {
            room: [4.0, 5.0, 2.5, 1.2].map(number),
            speakers: std::array::from_fn(|i| {
                let [x, y, z] = PAIR[i % 2];
                [x, y, z, 0.0].map(number)
            }),
        }
    }
}

impl KindOf for Panner {
    fn kind(&self) -> Kind {
        let percent = |id: &str, title: &str, range, default| linear(id, title, Unit::Percent, range, default);
        let whole = (-100.0, 100.0);
        let cv = |id: &str, title: &str| port(id, title, Direction::In, Signal::Cv);
        module(
            PANNER,
            "Panner",
            vec![port("in", "In", Direction::In, Signal::Audio), cv("x", "X"), cv("y", "Y"), cv("z", "Z"), port("out", "Out", Direction::Out, Signal::Audio)],
            vec![
                percent("x", "Pan", whole, 0.0),
                percent("y", "Depth", whole, 60.0),
                percent("z", "Height", whole, 0.0),
                percent("size", "Size", (0.0, 100.0), 0.0),
                percent("width", "Width", (0.0, 100.0), 40.0),
                glide(),
                linear("level", "Level", Unit::Decibels, (-24.0, 12.0), 0.0),
            ],
        )
    }
    /// The mixes are the speakers of the room that it plays in.
    fn effect(&self, _: &[Strip], mixes: &[Mix]) -> Arc<dyn Effect> {
        let count = if mixes.is_empty() { PAIR.len() } else { mixes.len().min(MOST) };
        Arc::new(Moving { params: self.kind().params, plan: Arc::default(), count })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Moving {
    params: Vec<Param>,
    plan: Arc<Plan>,
    count: usize,
}

impl Effect for Moving {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        4
    }
    fn outputs(&self) -> usize {
        1
    }
    fn width(&self, _: usize, _: &[usize]) -> usize {
        self.count
    }
    fn takes(&self, _: usize, plugged: usize) -> usize {
        plugged.min(2)
    }
    /// Where it is, in percent of the room, and how loud.
    fn trace(&self) -> usize {
        4
    }
    fn holds(&self) -> Option<&dyn Any> {
        Some(&*self.plan)
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Places { rate, plan: self.plan.clone(), count: self.count, at: None, gains: None, heard: 0.0 })
    }
}

struct Places {
    rate: f32,
    plan: Arc<Plan>,
    count: usize,
    at: Option<[f32; 3]>,
    /// Of both sides of the sound.
    gains: Option<[[f32; MOST]; 2]>,
    heard: f32,
}

/// How loud each speaker plays what is at this place, in percent of the room.
fn shares(plan: &Plan, count: usize, [x, y, z]: [f32; 3], size: f32) -> [f32; MOST] {
    let [width, depth, height, ear] = plan.room.each_ref().map(AtomicF32::load);
    let up = if z > 0.0 { z / 100.0 * (height - ear).max(0.0) } else { z / 100.0 * ear };
    let here = [x / 200.0 * width, y / 200.0 * depth, ear + up];
    let blur = POINT + size / 100.0 * 0.5 * width.max(depth);
    let all: [[f32; 4]; MOST] = std::array::from_fn(|i| plan.speakers[i].each_ref().map(AtomicF32::load));
    let all = &all[..count];
    let heights = all.iter().filter(|s| s[3] < 0.5).map(|s| s[2]);
    let (low, high) = heights.fold((f32::MAX, f32::MIN), |(low, high), z| (low.min(z), high.max(z)));
    let tall = high - low > FLAT;
    let mut shares = [0.0; MOST];
    for (share, at) in shares.iter_mut().zip(all).filter(|(_, at)| at[3] < 0.5) {
        let far: f32 = (0..if tall { 3 } else { 2 }).map(|k| (at[k] - here[k]).powi(2)).sum();
        *share = (far + blur * blur).powf(-1.5);
    }
    let power = shares.iter().map(|s| s * s).sum::<f32>().sqrt();
    if power > 0.0 {
        shares.iter_mut().for_each(|s| *s /= power);
    }
    shares
}

impl Processor for Places {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        // Five volts go from the middle to a wall.
        let wanted: [f32; 3] = std::array::from_fn(|k| {
            let cv = inputs.get(1 + k, 0)[frames - 1] / SWING * 100.0;
            (values[[X, Y, Z][k]].to + if cv.is_finite() { cv } else { 0.0 }).clamp(-100.0, 100.0)
        });
        let from = self.at.unwrap_or(wanted);
        let glide = values[GLIDE].to;
        let part = if glide > 0.0 { 1.0 - (-4.6 * frames as f32 / (glide * self.rate)).exp() } else { 1.0 };
        let at: [f32; 3] = std::array::from_fn(|k| from[k] + (wanted[k] - from[k]) * part);
        self.at = Some(at);
        let sides = inputs.channels(0);
        let apart = if sides > 1 { values[WIDTH].to } else { 0.0 };
        let level = amplitude(values[LEVEL].to);
        let aims = [-apart, apart].map(|side| shares(&self.plan, self.count, [at[0] + side, at[1], at[2]], values[SIZE].to).map(|s| s * level));
        let before = self.gains.unwrap_or(aims);
        let follow = 1.0 - (-(frames as f32) / (SMOOTH_SECONDS * self.rate)).exp();
        let mut now = before;
        for (now, aim) in now.iter_mut().flatten().zip(aims.iter().flatten()) {
            *now += (aim - *now) * follow;
            if (aim - *now).abs() < 1e-5 {
                *now = *aim;
            }
        }
        self.gains = Some(now);
        for speaker in 0..outputs.channels(0) {
            let out = outputs.get(0, speaker);
            out.fill(0.0);
            for side in 0..sides.min(2) {
                let (from, to) = (before[side][speaker], now[side][speaker]);
                for (i, (out, s)) in out.iter_mut().zip(inputs.get(0, side)).enumerate() {
                    *out += s * (from + (to - from) * (i + 1) as f32 / frames as f32);
                }
            }
        }
        let peak = (0..sides).flat_map(|c| inputs.get(0, c)).fold(0.0f32, |peak, s| peak.max(s.abs()));
        self.heard = peak.max(self.heard * super::fall(0.15, self.rate / frames as f32));
    }

    fn trace(&self, to: &[AtomicF32]) {
        let at = self.at.unwrap_or_default();
        to.iter().zip(at.into_iter().chain([self.heard])).for_each(|(to, v)| to.store(v));
    }
}
