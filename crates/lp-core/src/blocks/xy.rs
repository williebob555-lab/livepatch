//! A dot on a pad. It gives its place as two voltages, and blends up to eight sources that stand around the pad.

use super::midi_in::glide;
use super::modular::{VOLT, module, port};
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Xy;

const INPUTS: usize = 8;
/// Where they stand, from -1 to 1, right and up. The corners come first, so that four make a square. The interface has
/// the same places (`modulation.ts`).
const PLACES: [[f32; 2]; INPUTS] = [[-1.0, 1.0], [1.0, 1.0], [-1.0, -1.0], [1.0, -1.0], [0.0, 1.0], [1.0, 0.0], [0.0, -1.0], [-1.0, 0.0]];
/// At both ends of the pad.
const VOLTS: f64 = 5.0;
/// This quickly a source comes and goes, so that nothing clicks.
const SMOOTH_SECONDS: f32 = 0.004;

const X: usize = 0;
const Y: usize = 1;
const GLIDE: usize = 2;
const EVEN: usize = 3;

impl KindOf for Xy {
    fn kind(&self) -> Kind {
        let volts = |id: &str, title: &str| linear(id, title, Unit::None, (-VOLTS, VOLTS), 0.0);
        let mut ports: Vec<_> = ('a'..='h').map(|c| port(&c.to_string(), &c.to_uppercase().to_string(), Direction::In, Signal::Audio)).collect();
        ports.extend([port("out", "Out", Direction::Out, Signal::Audio), port("x", "X", Direction::Out, Signal::Cv), port("y", "Y", Direction::Out, Signal::Cv)]);
        // As loud in the middle as at a source, for sounds. Voltages would become too high by that.
        module("xy", "XY Pad", ports, vec![volts("x", "X"), volts("y", "Y"), glide(), Param { default: 1.0, ..switch("even", "Sound") }])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Pad { params: self.kind().params })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Pad {
    params: Vec<Param>,
}

impl Effect for Pad {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        INPUTS
    }
    fn outputs(&self) -> usize {
        3
    }
    fn trace(&self) -> usize {
        2 + INPUTS
    }
    /// The blend is as wide as the widest source.
    fn width(&self, output: usize, inputs: &[usize]) -> usize {
        if output == 0 { inputs.iter().copied().max().unwrap_or(1) } else { 1 }
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Blending { rate, at: None, gains: [0.0; INPUTS] })
    }
}

struct Blending {
    rate: f32,
    at: Option<[f32; 2]>,
    gains: [f32; INPUTS],
}

/// How much of each source is heard with the dot here, from -1 to 1 both ways. Those without a cable don't count.
fn shares(at: [f32; 2], wired: impl Fn(usize) -> bool, even: bool) -> [f32; INPUTS] {
    let mut all: [f32; INPUTS] = std::array::from_fn(|i| {
        // The larger of both ways, so that corners and sides are as far from the middle as each other.
        let far = (PLACES[i][0] - at[0]).abs().max((PLACES[i][1] - at[1]).abs());
        if wired(i) { far.max(1e-3).powi(-3) } else { 0.0 }
    });
    let sum: f32 = if even { all.iter().map(|v| v * v).sum::<f32>().sqrt() } else { all.iter().sum() };
    if sum > 0.0 {
        all.iter_mut().for_each(|v| *v /= sum);
    }
    all
}

impl Processor for Blending {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let wanted = [values[X].to, values[Y].to];
        let from = self.at.unwrap_or(wanted);
        // After the time of the glide it is there but for a hundredth.
        let glide = values[GLIDE].to;
        let part = if glide > 0.0 { 1.0 - (-4.6 * frames as f32 / (glide * self.rate)).exp() } else { 1.0 };
        let to: [f32; 2] = std::array::from_fn(|k| from[k] + (wanted[k] - from[k]) * part);
        self.at = Some(to);
        let way: [f32; CHUNK] = std::array::from_fn(|i| ((i + 1) as f32 / frames as f32).min(1.0));
        for k in 0..2 {
            for (out, way) in outputs.get(1 + k, 0).iter_mut().zip(way) {
                *out = (from[k] + (to[k] - from[k]) * way) * VOLT;
            }
        }
        let aims = shares(to.map(|v| v / VOLTS as f32), |i| inputs.is_wired(i), is_on(values[EVEN]));
        let follow = 1.0 - (-(frames as f32) / (SMOOTH_SECONDS * self.rate)).exp();
        let before = self.gains;
        for (gain, aim) in self.gains.iter_mut().zip(aims) {
            *gain += (aim - *gain) * follow;
            if (aim - *gain).abs() < 1e-5 {
                *gain = aim;
            }
        }
        for channel in 0..outputs.channels(0) {
            let out = outputs.get(0, channel);
            out.fill(0.0);
            for (input, (from, to)) in before.iter().zip(&self.gains).enumerate() {
                // One channel goes to all of them, and a source with fewer leaves the others as they are.
                let wide = inputs.channels(input);
                if (*from == 0.0 && *to == 0.0) || (wide > 1 && channel >= wide) {
                    continue;
                }
                let sound = inputs.get(input, if wide == 1 { 0 } else { channel });
                for ((out, s), way) in out.iter_mut().zip(sound).zip(way) {
                    *out += s * (from + (to - from) * way);
                }
            }
        }
    }

    fn trace(&self, to: &[AtomicF32]) {
        let at = self.at.unwrap_or_default();
        to.iter().zip(at.iter().chain(&self.gains)).for_each(|(to, v)| to.store(*v));
    }
}
