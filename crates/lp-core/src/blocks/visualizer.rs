//! Hears what music does, for pictures that move with it. The sound passes unchanged, and the pictures are in the
//! interface (`views.ts` in packages/bench and `shows.ts` in packages/gear).

use super::modular::module;
use super::spectrum::{Fourier, SILENCE};
use super::views::{Watch, pass, view};
use super::{fall, jack, linear};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Visualizer;

/// Hills, a tunnel, mercury and marbles.
const SCENES: f64 = 4.0;
const COLUMNS: usize = 48;
const LOOKS: f32 = 40.0;
/// Where the bass ends and the highs begin, in hertz.
const SPLITS: [f32; 2] = [160.0, 2500.0];
/// How long a part of the sound stays after it was loud.
const FALLS_SECONDS: [f32; 3] = [0.16, 0.12, 0.07];
/// Quiet music moves as much as loud music: the loudest of the last while is all the way up. Below this it is silence.
const FORGETS_SECONDS: f32 = 8.0;
const SILENT: f32 = 0.003;
/// A beat is a bass this much louder than it was a moment ago, and the next one comes no sooner than this.
const HIT: f32 = 1.5;
const AGAIN_SECONDS: f32 = 0.18;
const USUAL_SECONDS: f32 = 0.35;

const PARAMS: usize = 4;
/// Where the parameters stand with their CV, the bass, the middle and the highs from 0 to 1, how many beats there were,
/// and the columns in decibels, where 0 is the loudest lately.
const TOLD: usize = PARAMS + 4 + COLUMNS;

impl KindOf for Visualizer {
    fn kind(&self) -> Kind {
        module("visualizer", "Visualizer", vec![jack("in", Direction::In), jack("out", Direction::Out)], vec![
            linear("scene", "Scene", Unit::None, (0.0, SCENES - 1.0), 0.0),
            linear("color", "Color", Unit::Percent, (0.0, 100.0), 55.0),
            linear("motion", "Motion", Unit::Percent, (0.0, 100.0), 50.0),
            linear("react", "React", Unit::Percent, (0.0, 200.0), 100.0),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        view(self.kind(), TOLD, |rate, _| {
            Box::new(Dancing {
                rate,
                watch: Watch::new(rate),
                told: [0.0; PARAMS],
                sound: Fourier::new(rate, COLUMNS, LOOKS),
                splits: SPLITS.map(|hertz| 1.0 - (-std::f32::consts::TAU * hertz / rate).exp()),
                falls: FALLS_SECONDS.map(|seconds| fall(seconds, rate)),
                low: [0.0; 2],
                parts: [0.0; 3],
                loudest: [SILENT; 3],
                usual: 0.0,
                since: 0,
                hits: 0,
            })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Dancing {
    rate: f32,
    watch: Watch,
    told: [f32; PARAMS],
    sound: Fourier,
    splits: [f32; 2],
    falls: [f32; 3],
    /// The sound below each split.
    low: [f32; 2],
    /// How loud the bass, the middle and the highs are, and the loudest that each was.
    parts: [f32; 3],
    loudest: [f32; 3],
    /// The bass as it was on average, and samples since the last beat.
    usual: f32,
    since: usize,
    hits: u32,
}

impl Processor for Dancing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        pass(&inputs, &mut outputs);
        if !self.watch.looks() {
            return;
        }
        self.told = std::array::from_fn(|i| values[i].to);
        let channels = inputs.channels(0);
        for i in 0..frames {
            let now = (0..channels).map(|c| inputs.get(0, c)[i]).sum::<f32>() / channels as f32;
            let now = if now.is_finite() { now } else { 0.0 };
            self.sound.hear(now);
            for (low, part) in self.low.iter_mut().zip(self.splits) {
                *low += (now - *low) * part;
            }
            for ((part, falls), now) in self.parts.iter_mut().zip(self.falls).zip([self.low[0], self.low[1] - self.low[0], now - self.low[1]]) {
                *part = (*part * falls).max(now.abs());
            }
        }
        self.sound.work(frames);
        let forgets = fall(FORGETS_SECONDS, self.rate / frames as f32);
        for (loudest, part) in self.loudest.iter_mut().zip(self.parts) {
            *loudest = (*loudest * forgets).max(part).max(SILENT);
        }
        // The highs of a sound that has hardly any are no louder for that.
        let most = self.loudest.iter().copied().fold(0.0, f32::max);
        self.loudest.iter_mut().for_each(|v| *v = v.max(most * 0.06));
        self.since = self.since.saturating_add(frames);
        let bass = self.parts[0];
        if bass > self.usual * HIT && bass > self.loudest[0] * 0.35 && bass > SILENT && self.since as f32 > AGAIN_SECONDS * self.rate {
            self.since = 0;
            self.hits = (self.hits + 1) % 4096;
        }
        self.usual += (bass - self.usual) * (1.0 - fall(USUAL_SECONDS, self.rate / frames as f32));
    }

    fn is_neutral(&self, _: &Values) -> bool {
        !self.watch.is_on()
    }

    fn trace(&self, to: &[AtomicF32]) {
        self.watch.look();
        // A part that is hardly there is not there.
        let part = |i: usize| if self.parts[i] < SILENT * 0.3 { 0.0 } else { self.parts[i] / self.loudest[i] };
        let top = 20.0 * self.loudest.iter().copied().fold(0.0, f32::max).log10();
        let numbers = self.told.iter().copied().chain([part(0), part(1), part(2), self.hits as f32]);
        let silent = self.parts.iter().all(|v| *v < SILENT * 0.3);
        let all = numbers.chain(self.sound.columns.iter().map(|d| if silent { SILENCE } else { d - top }));
        to.iter().zip(all).for_each(|(to, v)| to.store(v));
    }

    fn reset(&mut self) {
        self.sound.forget();
        (self.low, self.parts, self.loudest, self.usual) = ([0.0; 2], [0.0; 3], [SILENT; 3], 0.0);
    }
}
