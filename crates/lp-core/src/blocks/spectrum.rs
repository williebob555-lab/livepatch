//! How loud each part of a sound is, from the lowest to the highest. The sound passes unchanged.
//!
//! The picture itself is made in the interface (`views.ts`), which also decides how quickly it falls. Here the sound is
//! only measured, and only while somebody looks.

use super::modular::module;
use super::views::{Watch, view};
use super::{jack, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Spectrum;

const LOWEST: f32 = 20.0;
const HIGHEST: f32 = 20_000.0;
/// Nothing was measured, in decibels.
pub const SILENCE: f32 = -120.0;
const COLUMNS: usize = 120;
const LOOKS: f32 = 30.0;
/// Bars, a line, or the last seconds from above.
const STYLES: f64 = 3.0;
const PARAMS: usize = 5;
/// Where the parameters stand with their CV, the strongest part in hertz, and the columns in decibels.
const TOLD: usize = PARAMS + 1 + COLUMNS;

impl KindOf for Spectrum {
    fn kind(&self) -> Kind {
        module("spectrum", "Spectrum", vec![jack("in", Direction::In), jack("out", Direction::Out)], vec![
            linear("style", "Style", Unit::None, (0.0, STYLES - 1.0), 0.0),
            log("fall", "Fall", Unit::Seconds, (0.05, 5.0), 0.4),
            // Music has less of the high parts. With 3 dB more for each octave it looks as even as it sounds.
            linear("tilt", "Tilt", Unit::None, (0.0, 6.0), 3.0),
            linear("range", "Range", Unit::None, (24.0, 108.0), 72.0),
            switch("hold", "Hold"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        view(self.kind(), TOLD, |rate, _| Box::new(Measuring { watch: Watch::new(rate), told: [0.0; PARAMS], sound: Fourier::new(rate, COLUMNS, LOOKS) }))
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Measuring {
    watch: Watch,
    told: [f32; PARAMS],
    sound: Fourier,
}

impl Processor for Measuring {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        super::views::pass(&inputs, &mut outputs);
        if !self.watch.looks() {
            return;
        }
        self.told = std::array::from_fn(|i| values[i].to);
        let channels = inputs.channels(0);
        for i in 0..frames {
            let sum: f32 = (0..channels).map(|channel| inputs.get(0, channel)[i]).sum();
            self.sound.hear(sum / channels as f32);
        }
        self.sound.work(frames);
    }

    fn is_neutral(&self, _: &Values) -> bool {
        !self.watch.is_on()
    }

    fn trace(&self, to: &[AtomicF32]) {
        self.watch.look();
        let all = self.told.iter().chain([&self.sound.strongest]).chain(&self.sound.columns);
        to.iter().zip(all).for_each(|(to, v)| to.store(*v));
    }

    fn reset(&mut self) {
        self.sound.forget();
    }
}

/// How loud each part of the sound is, by a Fourier transform. That is too much for one chunk, so each does one step of it.
pub struct Fourier {
    rate: f32,
    heard: Vec<f32>,
    at: usize,
    window: Vec<f32>,
    /// Cosine and sine of each part of a half turn.
    turns: Vec<(f32, f32)>,
    parts: Vec<(f32, f32)>,
    /// How many samples until it measures again, and the next step while it does.
    rests: usize,
    step: Option<usize>,
    looks: f32,
    /// From the lowest to the highest frequency in equal ratios, in decibels.
    pub columns: Vec<f32>,
    /// The strongest part of the sound, in hertz, or 0 when there is hardly any.
    pub strongest: f32,
}

impl Fourier {
    /// `looks` is how often in a second it measures.
    pub fn new(rate: f32, columns: usize, looks: f32) -> Self {
        // About a twelfth of a second, in which the bass is still to be told apart.
        let size = ((rate / 12.0) as usize).next_power_of_two().clamp(1024, 16_384);
        let turn = |i: usize, parts: usize| i as f32 * std::f32::consts::TAU / parts as f32;
        Self {
            rate,
            heard: super::memory(size, 0.0),
            at: 0,
            window: (0..size).map(|i| 0.5 - 0.5 * turn(i, size).cos()).collect(),
            turns: (0..size / 2).map(|i| (turn(i, size).cos(), -turn(i, size).sin())).collect(),
            parts: super::memory(size, (0.0, 0.0)),
            rests: 0,
            step: None,
            looks,
            columns: vec![SILENCE; columns],
            strongest: 0.0,
        }
    }

    pub fn hear(&mut self, sample: f32) {
        self.heard[self.at] = if sample.is_finite() { sample } else { 0.0 };
        self.at = (self.at + 1) % self.heard.len();
    }

    /// After the sound of each chunk.
    pub fn work(&mut self, frames: usize) {
        self.rests = self.rests.saturating_sub(frames);
        let size = self.heard.len();
        let steps = size.trailing_zeros() as usize;
        match self.step {
            None if self.rests == 0 => {
                self.rests = (self.rate / self.looks) as usize;
                // In the order that the steps want them: by their number, read from behind.
                for (i, window) in self.window.iter().enumerate() {
                    self.parts[i.reverse_bits() >> (usize::BITS as usize - steps)] = (self.heard[(self.at + i) % size] * window, 0.0);
                }
                self.step = Some(0);
            }
            None => {}
            Some(step) if step < steps => {
                let half = 1 << step;
                for group in self.parts.chunks_exact_mut(2 * half) {
                    let (low, high) = group.split_at_mut(half);
                    for ((a, b), (cos, sin)) in low.iter_mut().zip(high).zip(self.turns.iter().step_by(size / 2 / half)) {
                        let c = (b.0 * cos - b.1 * sin, b.0 * sin + b.1 * cos);
                        *b = (a.0 - c.0, a.1 - c.1);
                        *a = (a.0 + c.0, a.1 + c.1);
                    }
                }
                self.step = Some(step + 1);
            }
            Some(_) => {
                self.read();
                self.step = None;
            }
        }
    }

    fn read(&mut self) {
        let size = self.parts.len();
        // A sine of 1 is 0 dB.
        let power = |i: usize| {
            let (a, b) = self.parts[i.min(size / 2 - 1)];
            (a * a + b * b) * (4.0 / size as f32).powi(2)
        };
        let (low, ratio) = (LOWEST, HIGHEST / LOWEST);
        let count = self.columns.len() as f32;
        let place = |column: f32| low * ratio.powf(column / count) * size as f32 / self.rate;
        for (i, column) in self.columns.iter_mut().enumerate() {
            let (from, to) = (place(i as f32), place(i as f32 + 1.0));
            let (first, last) = (from.ceil() as usize, to.floor() as usize);
            // Low columns are narrower than what can be told apart, so their edges lie between two parts.
            let between = |at: f32| power(at as usize) * (1.0 - at.fract()) + power(at as usize + 1) * at.fract();
            let most = (first..=last).map(power).fold(between(from).max(between(to)), f32::max);
            *column = (10.0 * most.max(1e-12).log10()).max(SILENCE);
        }
        let first = (LOWEST * size as f32 / self.rate).ceil() as usize;
        let (mut best, mut most) = (0, 1e-7);
        for i in first..size / 2 - 1 {
            let now = power(i);
            if now > most {
                (best, most) = (i, now);
            }
        }
        // It lies between two parts, by a parabola through the three around it.
        self.strongest = if best == 0 {
            0.0
        } else {
            let [a, b, c] = [best - 1, best, best + 1].map(|i| power(i).max(1e-12).ln());
            let off = (0.5 * (a - c) / (a - 2.0 * b + c)).clamp(-0.5, 0.5);
            (best as f32 + if off.is_finite() { off } else { 0.0 }) * self.rate / size as f32
        };
    }

    pub fn forget(&mut self) {
        self.heard.fill(0.0);
        self.columns.fill(SILENCE);
        self.strongest = 0.0;
        (self.rests, self.step) = (0, None);
    }
}
