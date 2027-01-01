//! Moves every tone in a sound by the same number of hertz, up or down. That is no change of pitch: what was in tune
//! with itself no longer is, as with a bell. By a hertz or two it turns slowly, like a phaser that never comes back.
//!
//! The sound is split into two that are a quarter of a turn apart at every frequency, by two rows of all-pass filters, and
//! a pair of sines turns one into the other. The filters are made for the rate that the core runs at, by the sums of Laurent
//! de Soras' HIIR library (after Valenzuela and Constantinides, 1983).

use super::modular::port;
use super::{bend, is_on, linear, lowest, pedal, shares};
use crate::kinds::KindOf;
use lp_graph::{CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f64::consts::{FRAC_PI_4, PI, TAU};
use std::sync::Arc;

pub struct Shifter;

/// In hertz. The picture in `screens.ts` is as wide as this.
const SHIFTS: (f64, f64) = (-2000.0, 2000.0);
const FINE: (f64, f64) = (-10.0, 10.0);
/// So much of what comes out goes in again at most.
const AGAIN: f32 = 0.95;
/// The filters in both rows together, and from where on they are right, in hertz.
const FILTERS: usize = 14;
const RIGHT_FROM: f64 = 16.0;
/// What goes round has no direct current: below this, in hertz, it fades away.
const GROUND: f32 = 10.0;

const SHIFT: usize = 0;
const FINELY: usize = 1;
const FEEDBACK: usize = 2;
const MIX: usize = 3;
const ON: usize = 4;

impl KindOf for Shifter {
    fn kind(&self) -> Kind {
        let mut kind = pedal("shifter", "Frequency Shifter", vec![
            linear("shift", "Shift", Unit::Hertz, SHIFTS, 200.0),
            linear("fine", "Fine", Unit::Hertz, FINE, 0.0),
            linear("feedback", "Feedback", Unit::Percent, (0.0, 100.0), 0.0),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 100.0), "Dry"),
        ]);
        // The same the other way: up where the first goes down.
        kind.ports.push(port("mirror", "Mirror", Direction::Out, Signal::Audio));
        kind
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        super::modular::effect(self.kind(), false, true, |rate, inputs| Box::new(Turning::new(rate, inputs[0])))
    }
}

struct Turning {
    rate: f32,
    filters: [f64; FILTERS],
    /// 0 to 1.
    phase: f64,
    sides: Vec<Side>,
}

#[derive(Clone, Copy, Default)]
struct Side {
    /// What went into each filter and what came out, one and two samples ago.
    held: [[f64; 4]; FILTERS],
    /// One of the two rows is a sample late.
    late: f64,
    again: f32,
    ground: f32,
}

/// Filters that keep two sounds a quarter of a turn apart from this frequency on, as a share of the rate.
fn split(from: f64) -> [f64; FILTERS] {
    let k = ((1.0 - 4.0 * from) * FRAC_PI_4).tan().powi(2);
    let root = (1.0 - k * k).powf(0.25);
    let e = 0.5 * (1.0 - root) / (1.0 + root);
    let e4 = e.powi(4);
    let q = e * (1.0 + e4 * (2.0 + e4 * (15.0 + 150.0 * e4)));
    let order = (2 * FILTERS + 1) as f64;
    std::array::from_fn(|n| {
        let c = (n + 1) as f64;
        let turn = |i: i32| if i % 2 == 0 { 1.0 } else { -1.0 };
        let above: f64 = (0..12).map(|i| turn(i) * q.powi(i * (i + 1)) * (f64::from(2 * i + 1) * c * PI / order).sin()).sum();
        let under: f64 = (1..12).map(|i| turn(i) * q.powi(i * i) * (f64::from(2 * i) * c * PI / order).cos()).sum();
        let w = (above * q.powf(0.25) / (under + 0.5)).powi(2);
        let x = ((1.0 - w * k) * (1.0 - w / k)).sqrt() / (1.0 + w);
        (1.0 - x) / (1.0 + x)
    })
}

impl Turning {
    fn new(rate: f32, channels: usize) -> Self {
        Self { rate, filters: split(RIGHT_FROM / f64::from(rate)), phase: 0.0, sides: vec![Side::default(); channels] }
    }
}

impl Side {
    /// The sound, and the same a quarter of a turn on.
    fn split(&mut self, filters: &[f64; FILTERS], sound: f64) -> (f64, f64) {
        let mut rows = [sound, sound];
        for (n, held) in self.held.iter_mut().enumerate() {
            let x = rows[n % 2];
            let [x1, x2, y1, y2] = *held;
            let y = filters[n] * (x + y2) - x2;
            *held = [x, x1, y, y1];
            rows[n % 2] = y;
        }
        (std::mem::replace(&mut self.late, rows[1]), rows[0])
    }
}

impl Processor for Turning {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (dry, wet) = shares(values[MIX]);
        let ground = 1.0 - (-std::f32::consts::TAU * GROUND / self.rate).exp();
        let mut turns = [(0.0f64, 0.0f64); CHUNK];
        for (i, turn) in turns[..frames].iter_mut().enumerate() {
            let hertz = f64::from(values[SHIFT].at(i, frames) + values[FINELY].at(i, frames));
            self.phase = (self.phase + hertz / f64::from(self.rate)).rem_euclid(1.0);
            *turn = (TAU * self.phase).sin_cos();
        }
        let (inputs, mut outputs) = io.split();
        for (channel, side) in self.sides.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            let mut mirror = [0.0f32; CHUNK];
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                let again = values[FEEDBACK].at(i, frames) / 100.0 * AGAIN;
                let (a, b) = side.split(&self.filters, f64::from(sound + bend(side.again * again)));
                let (sin, cos) = turns[i];
                let moved = (a * cos + b * sin) as f32;
                side.ground += (moved - side.ground) * ground;
                side.again = moved - side.ground;
                // As loud however often it goes round.
                let wet = wet.at(i, frames) * (1.0 - again * again).sqrt();
                let dry = sound * dry.at(i, frames);
                *to = dry + moved * wet;
                mirror[i] = dry + (a * cos - b * sin) as f32 * wet;
            }
            outputs.get(1, channel).copy_from_slice(&mirror[..frames]);
        }
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        self.sides.fill(Side::default());
    }
}
