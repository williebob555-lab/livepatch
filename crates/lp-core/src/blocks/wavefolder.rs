//! Turns a wave back on itself wherever it gets too high, as often as it has to. A plain tone gets a whole row of new ones
//! that way, and they move with its loudness.
//!
//! The corners would make tones that nobody played. Each sample therefore is the average of the fold between two samples
//! of the sound, from its antiderivative (Parker, Zavalishin and Le Bivic, "Reducing the Aliasing of Nonlinear
//! Waveshaping Using Continuous-Time Convolution", 2016).

use super::modular::SWING;
use super::{both, is_on, linear, lowest, one_in_one_out, pedal, rests_at, shares};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f64::consts::{FRAC_2_PI, FRAC_PI_2};
use std::sync::Arc;

pub struct Wavefolder;

/// How much louder the sound goes in at the end of the knob. At its start it is as it came. The picture in `screens.ts` has it too.
const MOST: f32 = 20.0;
/// Off its middle, a fold has direct current in it. Below this, in hertz, it is taken out.
const GROUND: f32 = 10.0;
/// At this much symmetry all of it is. In the middle nothing is, so that an LFO can be folded.
const LEANS: f32 = 0.1;

const FOLD: usize = 0;
const SYMMETRY: usize = 1;
const EDGES: usize = 2;
const MIX: usize = 3;
const ON: usize = 4;

impl KindOf for Wavefolder {
    fn kind(&self) -> Kind {
        pedal("wavefolder", "Wavefolder", vec![
            linear("fold", "Folds", Unit::Percent, (0.0, 100.0), 35.0),
            linear("symmetry", "Symmetry", Unit::Percent, (-100.0, 100.0), 0.0),
            lowest(linear("edges", "Edges", Unit::Percent, (0.0, 100.0), 50.0), "Round"),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 100.0), "Dry"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |rate, channels| Box::new(Folder { rate, sides: vec![Side::default(); channels] }))
    }
}

struct Folder {
    rate: f32,
    sides: Vec<Side>,
}

#[derive(Clone, Default)]
struct Side {
    was: f64,
    ground: f32,
}

/// Goes up through 0 and turns at 1 and -1, for ever. Sharp, and as a sine.
fn sharp(u: f64) -> f64 {
    ((u - 1.0).rem_euclid(4.0) - 2.0).abs() - 1.0
}
fn round(u: f64) -> f64 {
    (u * FRAC_PI_2).sin()
}
/// What has those as its slope.
fn below_sharp(u: f64) -> f64 {
    let v = (u + 1.0).rem_euclid(4.0) - 1.0;
    if v < 1.0 { v * v / 2.0 } else { 1.0 - (v - 2.0) * (v - 2.0) / 2.0 }
}
fn below_round(u: f64) -> f64 {
    -FRAC_2_PI * (u * FRAC_PI_2).cos()
}

/// The average of the fold between two places.
fn folded(a: f64, b: f64, edges: f64) -> f64 {
    if (b - a).abs() < 1e-5 {
        let u = (a + b) / 2.0;
        return round(u) + (sharp(u) - round(u)) * edges;
    }
    let (r, s) = (below_round(b) - below_round(a), below_sharp(b) - below_sharp(a));
    (r + (s - r) * edges) / (b - a)
}

impl Processor for Folder {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let gain = both(values[FOLD], |fold| MOST.powf(fold / 100.0) / SWING);
        let ground = 1.0 - (-std::f32::consts::TAU * GROUND / self.rate).exp();
        let (dry, wet) = shares(values[MIX]);
        let (inputs, mut outputs) = io.split();
        for (channel, side) in self.sides.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                let lean = values[SYMMETRY].at(i, frames) / 100.0;
                let edges = f64::from(values[EDGES].at(i, frames) / 100.0);
                let u = f64::from(sound * gain.at(i, frames));
                let lean64 = f64::from(lean);
                // Silence stays silent, wherever the middle is.
                let y = (folded(side.was + lean64, u + lean64, edges) - folded(lean64, lean64, edges)) as f32 * SWING;
                side.was = u;
                side.ground += (y - side.ground) * ground;
                let y = y - side.ground * (lean.abs() / LEANS).min(1.0);
                *to = sound * dry.at(i, frames) + y * wet.at(i, frames);
            }
        }
    }

    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[MIX], 0.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        self.sides.fill(Side::default());
    }
}
