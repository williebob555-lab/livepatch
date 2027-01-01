//! Noise in three colours, all as loud as each other.

use super::modular::{SWING, effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Noise;

/// What an even spread from -5 to 5 volts has on average.
const LEVEL: f64 = SWING as f64 * 0.577_350_27;
/// Red noise falls from here on, in hertz.
const RED: f64 = 30.0;
/// Pink noise is the sum of this many red ones, each two octaves above the one before.
const PINKS: usize = 7;
const LOWEST: f64 = 6.0;

impl KindOf for Noise {
    fn kind(&self) -> Kind {
        let out = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Audio);
        module("noise", "Noise", vec![out("white", "White"), out("pink", "Pink"), out("red", "Red")], vec![])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Hiss::new(f64::from(rate))))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
}

/// Another number each time, from -1 to 1.
pub struct Dice(u32);

impl Default for Dice {
    fn default() -> Self {
        // Every one goes its own way: two Noise blocks must not play the same.
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
        Self(NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed).wrapping_mul(0x9E37_79B9) | 1)
    }
}

impl Dice {
    pub fn roll(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (f64::from(self.0) / f64::from(u32::MAX) * 2.0 - 1.0) as f32
    }
}

/// Follows what comes in more slowly the smaller `step` is.
#[derive(Clone, Copy)]
struct Slow {
    step: f64,
    gain: f64,
    now: f64,
}

struct Hiss {
    dice: Dice,
    pink: [Slow; PINKS],
    red: Slow,
}

impl Hiss {
    fn new(rate: f64) -> Self {
        let step = |hertz: f64| 1.0 - (-std::f64::consts::TAU * hertz / rate).exp();
        let mut pink: [Slow; PINKS] = std::array::from_fn(|k| {
            let hertz = LOWEST * 4f64.powi(k as i32);
            // Half as loud for each two octaves, or 3 decibels for each one.
            Slow { step: step(hertz.min(rate * 0.45)), gain: 1.0 / hertz.sqrt(), now: 0.0 }
        });
        // How loud all of them are together. Each hears the same white noise.
        let power: f64 = pink.iter().flat_map(|a| pink.iter().map(move |b| a.gain * b.gain * a.step * b.step / (1.0 - (1.0 - a.step) * (1.0 - b.step)))).sum();
        let white = 1.0 / 3f64.sqrt();
        pink.iter_mut().for_each(|p| p.gain *= LEVEL / (white * power.sqrt()));
        let s = step(RED);
        let red = Slow { step: s, gain: LEVEL / (white * (s / (2.0 - s)).sqrt()), now: 0.0 };
        Self { dice: Dice::default(), pink, red }
    }
}

impl Processor for Hiss {
    fn process(&mut self, io: &mut Io, _: &Values) {
        let frames = io.frames();
        let (_, mut outputs) = io.split();
        for i in 0..frames {
            let white = self.dice.roll();
            let mut slowly = |s: &mut Slow| {
                s.now += s.step * (f64::from(white) - s.now);
                s.now * s.gain
            };
            outputs.get(0, 0)[i] = white * SWING;
            outputs.get(1, 0)[i] = self.pink.iter_mut().map(&mut slowly).sum::<f64>() as f32;
            outputs.get(2, 0)[i] = slowly(&mut self.red) as f32;
        }
    }
}
