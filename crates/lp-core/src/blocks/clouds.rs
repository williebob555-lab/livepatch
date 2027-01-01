//! After Mutable Instruments' Clouds: the last seconds of a sound, played again in many small pieces.
//!
//! A piece ("grain") has its own place in the recording, pitch and window. New
//! ones begin by themselves, as often as Density says, or at a trigger. Only
//! the granular way of the module is here.

use super::modular::{Gate, VOLT, effect, module, port, ratio};
use super::noise::Dice;
use super::reverb::Ring;
use super::{amplitude, between, is_on, linear, log, memory, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::{PI, TAU};
use std::sync::Arc;

pub struct Clouds;

/// How much it remembers at least, in seconds.
const MEMORY: f32 = 4.0;
/// How long a grain is, in seconds.
const SIZES: (f64, f64) = (0.016, 1.0);
const PITCHES: (f64, f64) = (-24.0, 24.0);
const GAINS: (f64, f64) = (-18.0, 6.0);
const GRAINS: usize = 40;
/// So many sound at the same time when Density is at its end.
const OVERLAP: f32 = 24.0;
/// This far from the middle of Density nothing begins by itself.
const QUIET: f32 = 0.06;
/// From here on Texture blurs the grains.
const BLURRY: f32 = 0.75;
const BLURS: [[f32; 3]; 2] = [[0.0043, 0.0121, 0.0231], [0.0051, 0.0107, 0.0263]];
/// Its room: four delays in seconds.
const ROOM: [f32; 4] = [0.0531, 0.0673, 0.0797, 0.0971];
/// Grains that lie by chance on top of each other grow with the root of how many there are.
const LIMIT: f32 = 1.0;
/// What goes round is kept from booming below this, in hertz.
const RUMBLE: f32 = 60.0;

const POSITION: usize = 0;
const SIZE: usize = 1;
const PITCH: usize = 2;
const GAIN: usize = 3;
const DENSITY: usize = 4;
const TEXTURE: usize = 5;
/// Dry and wet, spread, feedback, reverb.
const BLENDS: usize = 6;
/// Which of the four the knob has.
const BLEND: usize = 10;
const FREEZE: usize = 11;

impl KindOf for Clouds {
    fn kind(&self) -> Kind {
        let (cv, audio) = (Signal::Cv, Signal::Audio);
        let share = |id: &str, title: &str, at: f64| linear(id, title, Unit::Percent, (0.0, 100.0), at);
        module("clouds", "Clouds", vec![
            port("left", "In L", Direction::In, audio),
            port("right", "In R", Direction::In, audio),
            port("freezeGate", "Freeze", Direction::In, cv),
            port("trigger", "Trig", Direction::In, cv),
            port("positionCv", "Pos.", Direction::In, cv),
            port("sizeCv", "Size", Direction::In, cv),
            port("pitchCv", "V/Oct", Direction::In, cv),
            port("blendCv", "Blend", Direction::In, cv),
            port("densityCv", "Dens.", Direction::In, cv),
            port("textureCv", "Text.", Direction::In, cv),
            port("outLeft", "Out L", Direction::Out, audio),
            port("outRight", "Out R", Direction::Out, audio),
        ], vec![
            share("position", "Position", 20.0),
            log("size", "Size", Unit::Seconds, SIZES, 0.15),
            linear("pitch", "Pitch", Unit::None, PITCHES, 0.0),
            linear("gain", "In gain", Unit::Decibels, GAINS, 0.0),
            linear("density", "Density", Unit::Percent, (-100.0, 100.0), 55.0),
            share("texture", "Texture", 60.0),
            share("mix", "Dry/wet", 50.0),
            share("spread", "Spread", 50.0),
            share("feedback", "Feedback", 0.0),
            share("reverb", "Reverb", 25.0),
            linear("blend", "Blend", Unit::None, (0.0, 3.0), 0.0),
            switch("freeze", "Freeze"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| {
            let long = ((MEMORY * rate) as usize).next_power_of_two();
            let ring = |seconds: f32| Ring::new((seconds * rate) as usize + 8);
            Box::new(Cloud {
                rate,
                tape: [memory(long, 0.0), memory(long, 0.0)],
                head: 0,
                filled: 0,
                grains: [Grain::default(); GRAINS],
                next: 0.0,
                trigger: Gate::default(),
                gate: Gate::default(),
                dice: Dice::default(),
                moving: 1.0,
                loud: 1.0,
                blurs: BLURS.map(|side| side.map(ring)),
                room: ROOM.map(ring),
                dull: [0.0; 4],
                back: [0.0; 2],
                low: [0.0; 2],
                peak: 0.0,
            })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

#[derive(Clone, Copy, Default)]
struct Grain {
    /// Samples it still lasts.
    left: f32,
    /// One sample as a share of all that it had.
    share: f32,
    /// Where it reads, in samples from the start of the tape.
    at: f64,
    speed: f64,
    sides: [f32; 2],
    shape: f32,
}

struct Cloud {
    rate: f32,
    tape: [Vec<f32>; 2],
    head: usize,
    filled: usize,
    grains: [Grain; GRAINS],
    next: f32,
    trigger: Gate,
    gate: Gate,
    dice: Dice,
    /// 1 while it records, 0 when it is frozen. What lies between fades the edge of the recording.
    moving: f32,
    loud: f32,
    blurs: [[Ring; 3]; 2],
    room: [Ring; 4],
    dull: [f32; 4],
    back: [f32; 2],
    low: [f32; 2],
    peak: f32,
}

/// From a square with soft edges through a triangle to a bell. `t` from 0 to 1.
fn window(t: f32, shape: f32) -> f32 {
    let edge = t.min(1.0 - t).max(0.0) * 2.0;
    if shape < 0.5 {
        // The edges get longer until they meet.
        let long = 0.02 + 0.98 * shape * 2.0;
        (edge / long).min(1.0)
    } else {
        let bell = 0.5 - 0.5 * (PI * edge).cos();
        edge + (bell - edge) * (shape - 0.5) * 2.0
    }
}

impl Cloud {
    fn start(&mut self, position: f32, seconds: f32, speed: f64, spread: f32, shape: f32, filled: usize) {
        let Some(grain) = self.grains.iter_mut().find(|g| g.left <= 0.0) else { return };
        let long = (seconds * self.rate).max(32.0);
        let room = filled as f64;
        // A grain that runs faster than the recording begins farther back, so that it does not overtake it.
        let ahead = (f64::from(long) * (speed - f64::from(self.moving > 0.0))).max(0.0) + 4.0;
        let most = (room - f64::from(long) * (1.0 - speed).max(0.0) - 4.0).max(ahead);
        let ago = (ahead + f64::from(position) * (most - ahead)).min(room.max(4.0));
        let pan = self.dice.roll() * spread;
        let length = self.tape[0].len() as f64;
        *grain = Grain {
            left: long,
            share: 1.0 / long,
            at: (self.head as f64 - ago).rem_euclid(length),
            speed,
            sides: [(1.0 - pan).min(1.0), (1.0 + pan).min(1.0)],
            shape,
        };
    }
}

impl Processor for Cloud {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let length = self.tape[0].len();
        let stereo = inputs.is_wired(1);
        let halting = 1.0 / (0.01 * self.rate);
        let low = 1.0 - (-TAU * RUMBLE / self.rate).exp();
        let frames_of = |seconds: f32| (seconds * self.rate) as usize;
        let (blurs, room) = (BLURS.map(|side| side.map(frames_of)), ROOM.map(frames_of));
        let sinking = (-1.0 / (0.3 * self.rate)).exp();
        for i in 0..frames {
            let cv = |input: usize| {
                let cv = inputs.get(input, 0)[i];
                if cv.is_finite() { cv } else { 0.0 }
            };
            let value = |param: usize| values[param].at(i, frames);
            // 8 volts turn these knobs all the way.
            let turned = |param: usize, input: usize| (value(param) / 100.0 + cv(input) / (8.0 * VOLT)).clamp(0.0, 1.0);
            let chosen = values[BLEND].to.round() as usize;
            let blend = |k: usize| if k == chosen { turned(BLENDS + k, 7) } else { value(BLENDS + k) / 100.0 };
            let (mix, spread, feedback, reverb) = (blend(0), blend(1), blend(2), blend(3));

            self.gate.opens(cv(2));
            let frozen = is_on(values[FREEZE]) || self.gate.high;
            self.moving = if frozen { (self.moving - halting).max(0.0) } else { (self.moving + halting).min(1.0) };
            let gain = amplitude(value(GAIN));
            let left = cv(0) * gain;
            let dry = [left, if stereo { cv(1) * gain } else { left }];
            if self.moving > 0.0 {
                for side in 0..2 {
                    self.low[side] += (self.back[side] - self.low[side]) * low;
                    let round = self.back[side] - self.low[side];
                    let new = dry[side] + round * feedback * 1.1;
                    // Never louder than the tape can take, so that it can go round for ever.
                    let new = new * self.moving;
                    self.tape[side][self.head] = (new / 1.5).tanh() * 1.5;
                }
                self.head = (self.head + 1) % length;
                self.filled = (self.filled + 1).min(length - 8);
            }

            let pitch = f64::from((value(PITCH) / 12.0).exp2() * ratio(cv(6).clamp(-0.6, 0.6)));
            let seconds = (value(SIZE) * (cv(5) / VOLT * 0.75).exp2()).clamp(SIZES.0 as f32, SIZES.1 as f32);
            let density = (value(DENSITY) / 100.0 + cv(8) / (5.0 * VOLT)).clamp(-1.0, 1.0);
            let much = ((density.abs() - QUIET) / (1.0 - QUIET)).max(0.0);
            let overlap = OVERLAP * much * much * much;
            let texture = turned(TEXTURE, 9);
            let mut begins = self.trigger.opens(cv(3));
            if much > 0.0 {
                self.next -= overlap / (seconds * self.rate);
                if self.next <= 0.0 {
                    begins = true;
                    // To the left as regular as a clock, to the right whenever it likes.
                    self.next += if density < 0.0 { 1.0 } else { -((self.dice.roll() * 0.5 + 0.5).max(0.001)).ln() };
                    self.next = self.next.max(0.02);
                }
            }
            if begins && self.filled > 64 {
                let filled = self.filled;
                self.start(turned(POSITION, 4), seconds, pitch, spread, (texture / BLURRY).min(1.0), filled);
            }

            let mut wet = [0.0f32; 2];
            for grain in self.grains.iter_mut().filter(|g| g.left > 0.0) {
                let whole = grain.at as usize;
                let t = (grain.at - whole as f64) as f32;
                let at = [length - 1, 0, 1, 2].map(|k| (whole + k) & (length - 1));
                let loud = window(1.0 - grain.left * grain.share, grain.shape);
                for side in 0..2 {
                    let tape = &self.tape[side][..length];
                    wet[side] += between(at.map(|k| tape[k]), t) * loud * grain.sides[side];
                }
                grain.at += grain.speed;
                if grain.at >= length as f64 {
                    grain.at -= length as f64;
                }
                grain.left -= 1.0;
            }
            let aim = 1.0 / (1.0 + 0.5 * overlap).sqrt();
            self.loud += (aim - self.loud) * halting;
            let blurry = ((texture - BLURRY) / (1.0 - BLURRY)).max(0.0) * 0.7;
            for side in 0..2 {
                let mut x = wet[side] * self.loud;
                for (ring, &long) in self.blurs[side].iter_mut().zip(&blurs[side]) {
                    let old = ring.get(long);
                    let inside = x - blurry * old;
                    ring.push(inside);
                    // It fades in from the sound as it is to the blurred one.
                    let blurred = old + blurry * inside;
                    x += (blurred - x) * (blurry * 6.0).min(1.0);
                }
                wet[side] = (x / LIMIT).tanh() * LIMIT;
            }
            self.back = wet;

            // The room hears the grains, and only as much of itself as is wanted.
            let mut lines = [0.0f32; 4];
            let keep = 0.55 + 0.42 * reverb;
            for k in 0..4 {
                self.dull[k] += (self.room[k].get(room[k]) - self.dull[k]) * 0.35;
                lines[k] = self.dull[k] * keep;
            }
            let half = lines.iter().sum::<f32>() * 0.5;
            // A long room piles up. This holds it back.
            let into = reverb * (1.0 - keep * keep).sqrt();
            for k in 0..4 {
                self.room[k].push(lines[k] - half + wet[k % 2] * into);
            }
            let echo = [lines[0] + lines[2], lines[1] + lines[3]];
            // Both are as loud as they are in the middle, as far as the ear goes.
            let (dryly, wetly) = ((mix * PI / 2.0).cos(), (mix * PI / 2.0).sin());
            for side in 0..2 {
                let out = dry[side] * dryly + (wet[side] + echo[side]) * wetly;
                // At most what its supply gives.
                let out = if out.abs() > 1.0 { out.signum() * (1.0 + 0.2 * ((out.abs() - 1.0) / 0.2).tanh()) } else { out };
                self.peak = (self.peak * sinking).max(out.abs());
                outputs.get(side, 0)[i] = out;
            }
        }
        if !self.back.iter().chain(&self.dull).all(|x| x.is_finite()) {
            self.reset();
        }
    }

    /// Bit 0 is the freeze lamp, and the next four how loud it is.
    fn reading(&self) -> f32 {
        let loud = [0.03, 0.1, 0.25, 0.5].iter().enumerate().map(|(k, at)| u32::from(self.peak > *at) << (k + 1)).sum::<u32>();
        (u32::from(self.moving < 0.5) + loud) as f32
    }

    fn reset(&mut self) {
        for tape in &mut self.tape {
            tape.fill(0.0);
        }
        for ring in self.blurs.iter_mut().flatten().chain(&mut self.room) {
            ring.past.fill(0.0);
        }
        (self.grains, self.filled, self.dull, self.back, self.low, self.peak) = ([Grain::default(); GRAINS], 0, [0.0; 4], [0.0; 2], [0.0; 2], 0.0);
    }
}
