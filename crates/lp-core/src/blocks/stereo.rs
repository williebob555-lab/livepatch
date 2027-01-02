//! Where a sound is between left and right, and whether the two go together. The sound passes unchanged.

use super::modular::module;
use super::views::{Watch, pass, view};
use super::{fall, is_on, jack, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Stereo;

/// How many moments of the sound the picture shows, and about how many of them there are in a second.
const DOTS: usize = 256;
const TAKEN_AT: f32 = 16_000.0;
/// The time that the numbers beside the picture are an average of.
const AVERAGE_SECONDS: f32 = 0.15;
const PARAMS: usize = 3;
const HOLD: usize = 2;
/// Where the parameters stand with their CV, how alike both sides are from -1 to 1, the level of each, and the dots
/// with left and right, the oldest first.
const TOLD: usize = PARAMS + 3 + 2 * DOTS;

impl KindOf for Stereo {
    fn kind(&self) -> Kind {
        module("stereo-view", "Stereo View", vec![jack("in", Direction::In), jack("out", Direction::Out)], vec![
            linear("zoom", "Zoom", Unit::None, (0.0, 30.0), 6.0),
            log("trail", "Trail", Unit::Seconds, (0.02, 1.0), 0.15),
            switch("hold", "Hold"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        view(self.kind(), TOLD, |rate, _| {
            let every = (rate / TAKEN_AT).round().max(1.0) as usize;
            Box::new(Watching { watch: Watch::new(rate), told: [0.0; PARAMS], every, skipped: 0, keeps: fall(AVERAGE_SECONDS, rate), sums: [0.0; 3], dots: [[0.0; 2]; DOTS], at: 0 })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Watching {
    watch: Watch,
    told: [f32; PARAMS],
    every: usize,
    skipped: usize,
    keeps: f32,
    /// Averages of left and right squared, and of left times right.
    sums: [f32; 3],
    dots: [[f32; 2]; DOTS],
    at: usize,
}

impl Processor for Watching {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        pass(&inputs, &mut outputs);
        if !self.watch.looks() {
            return;
        }
        self.told = std::array::from_fn(|i| values[i].to);
        if is_on(values[HOLD]) {
            return;
        }
        // Mono is the same on both sides.
        let (left, right) = (inputs.get(0, 0), inputs.get(0, inputs.channels(0).min(2) - 1));
        for i in 0..frames {
            let (l, r) = (left[i], right[i]);
            if !(l.is_finite() && r.is_finite()) {
                continue;
            }
            for (sum, now) in self.sums.iter_mut().zip([l * l, r * r, l * r]) {
                *sum = now + (*sum - now) * self.keeps;
            }
            self.skipped += 1;
            if self.skipped >= self.every {
                self.skipped = 0;
                self.dots[self.at] = [l, r];
                self.at = (self.at + 1) % DOTS;
            }
        }
    }

    fn is_neutral(&self, _: &Values) -> bool {
        !self.watch.is_on()
    }

    fn trace(&self, to: &[AtomicF32]) {
        self.watch.look();
        let [l, r, both] = self.sums;
        let power = (l * r).sqrt();
        let alike = if power > 1e-9 { (both / power).clamp(-1.0, 1.0) } else { 0.0 };
        let (new, old) = self.dots.split_at(self.at);
        let numbers = self.told.iter().copied().chain([alike, l.sqrt(), r.sqrt()]);
        let all = numbers.chain(old.iter().chain(new).flatten().copied());
        to.iter().zip(all).for_each(|(to, v)| to.store(v));
    }

    fn reset(&mut self) {
        if self.told[HOLD] < 0.5 {
            (self.sums, self.dots) = ([0.0; 3], [[0.0; 2]; DOTS]);
        }
    }
}
