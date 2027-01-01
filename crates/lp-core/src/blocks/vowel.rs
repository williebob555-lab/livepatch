//! Lets a sound speak: four resonances, where a mouth has them for A, E, I, O and U.

use super::{amplitude, is_on, linear, lowest, one_in_one_out, pedal, rests_at, shares};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Value, Values};
use lp_protocol::*;
use std::f32::consts::PI;
use std::sync::Arc;

pub struct Vowel;

/// How many resonances there are.
const MANY: usize = 4;
/// Where they are, in hertz, and how loud, in decibels: for A, E, I, O and U. The picture in `screens.ts` has the same.
const MOUTHS: [[(f32, f32); MANY]; 5] = [
    [(700.0, 0.0), (1220.0, -3.0), (2600.0, -12.0), (3300.0, -18.0)],
    [(440.0, 0.0), (1850.0, -6.0), (2500.0, -10.0), (3400.0, -18.0)],
    [(280.0, 0.0), (2250.0, -8.0), (2900.0, -11.0), (3500.0, -18.0)],
    [(450.0, 0.0), (800.0, -4.0), (2550.0, -18.0), (3300.0, -22.0)],
    [(310.0, 0.0), (620.0, -8.0), (2400.0, -22.0), (3250.0, -26.0)],
];
/// Semitones.
const THROATS: (f64, f64) = (-12.0, 12.0);
/// How narrow a resonance is, from wide to sharp.
const NARROW: (f32, f32) = (2.5, 25.0);
/// A narrow one lets less through. This gives it back.
const LOUDER: f32 = 1.6;

const WHICH: usize = 0;
const THROAT: usize = 1;
const FOCUS: usize = 2;
const MIX: usize = 3;
const ON: usize = 4;

impl KindOf for Vowel {
    fn kind(&self) -> Kind {
        pedal("vowel", "Vowel", vec![
            linear("vowel", "Vowel", Unit::None, (0.0, MOUTHS.len() as f64 - 1.0), 0.0),
            linear("throat", "Throat", Unit::None, THROATS, 0.0),
            linear("focus", "Focus", Unit::Percent, (0.0, 100.0), 50.0),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 100.0), "Dry"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        one_in_one_out(self.kind(), |rate, channels| Box::new(Mouth { rate, held: vec![[[0.0; 2]; MANY]; channels] }))
    }
}

struct Mouth {
    rate: f32,
    /// What each resonance holds.
    held: Vec<[[f32; 2]; MANY]>,
}

#[derive(Clone, Copy, Default)]
struct Shape {
    g: [f32; MANY],
    /// How loud each one comes out. Every second one is turned over, or there would be a hole between two.
    loud: [f32; MANY],
    k: f32,
}

fn shape(vowel: f32, throat: f32, focus: f32, rate: f32) -> Shape {
    let first = (vowel.max(0.0) as usize).min(MOUTHS.len() - 2);
    let t = (vowel - first as f32).clamp(0.0, 1.0);
    let q = NARROW.0 * (NARROW.1 / NARROW.0).powf(focus / 100.0);
    let mut shape = Shape { k: 1.0 / q, ..Shape::default() };
    for n in 0..MANY {
        let ((f0, d0), (f1, d1)) = (MOUTHS[first][n], MOUTHS[first + 1][n]);
        let hertz = f0 * (f1 / f0).powf(t) * (throat / 12.0).exp2();
        shape.g[n] = (PI * (hertz / rate).min(0.45)).tan();
        let side = if n % 2 == 0 { 1.0 } else { -1.0 };
        shape.loud[n] = side * amplitude(d0 + (d1 - d0) * t) * q.sqrt() * LOUDER * shape.k;
    }
    shape
}

impl Processor for Mouth {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let of = |end: fn(Value) -> f32| shape(end(values[WHICH]), end(values[THROAT]), end(values[FOCUS]), self.rate);
        let to = of(|v| v.to);
        let from = if [WHICH, THROAT, FOCUS].iter().all(|&p| values[p].from == values[p].to) { to } else { of(|v| v.from) };
        let (dry, wet) = shares(values[MIX]);
        let (inputs, mut outputs) = io.split();
        for (channel, held) in self.held.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            for (i, out) in outputs.get(0, channel).iter_mut().enumerate() {
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                let along = |a: f32, b: f32| Value { from: a, to: b }.at(i, frames);
                let k = along(from.k, to.k);
                let mut voice = 0.0;
                for (n, [band, low]) in held.iter_mut().enumerate() {
                    // A state variable filter (Zavalishin), as in the EQ.
                    let g = along(from.g[n], to.g[n]);
                    let v1 = (*band + g * (sound - *low)) / (1.0 + g * (g + k));
                    let v2 = *low + g * v1;
                    (*band, *low) = (2.0 * v1 - *band, 2.0 * v2 - *low);
                    voice += v1 * along(from.loud[n], to.loud[n]);
                }
                *out = sound * dry.at(i, frames) + voice * wet.at(i, frames);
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
        self.held.fill([[0.0; 2]; MANY]);
    }
}
