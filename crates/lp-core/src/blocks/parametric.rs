//! Eight bands, each of any type, at any frequency and as narrow as wanted. The filters are those of the small EQ.
//!
//! A band that is switched on or off, or becomes another type, fades. Everything else moves while it sounds.
//! While somebody looks it also measures what comes out, for the picture behind the curve, and also where CV has the bands.

use super::eq::Shape;
use super::{amplitude, both, is_on, linear, log, pedal, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, CHUNK, Effect, Io, Processor, Value, Values};
use lp_protocol::*;
use std::cell::Cell;
use std::f64::consts::{FRAC_1_SQRT_2, PI};
use std::sync::Arc;

pub struct Parametric;

pub const PARAMETRIC: &str = "parametric-eq";

const BANDS: usize = 8;
const FREQUENCIES: (f64, f64) = (20.0, 20_000.0);
const GAIN: (f64, f64) = (-18.0, 18.0);
const WIDTHS: (f64, f64) = (0.1, 18.0);
/// Each step is another 12 dB per octave.
const SLOPES: usize = 4;
/// How long a band takes to come and go.
const FADE_SECONDS: f64 = 0.01;
/// The Q gets twice or half as much in no less than this. What a narrow band holds would be far too loud in a wide one.
const Q_SECONDS: f64 = 0.02;

/// The types, by the number in the parameter. The interface has their names (`parametric.ts`).
const LOW_CUT: u8 = 0;
const LOW_SHELF: u8 = 1;
const BELL: u8 = 2;
const HIGH_SHELF: u8 = 3;
const HIGH_CUT: u8 = 4;
const NOTCH: u8 = 5;
const BAND_PASS: u8 = 6;

/// Whether it is on, its type, and where it is. Four are ready to be dragged, and change nothing until then.
const START: [(bool, u8, f64); BANDS] = [
    (false, LOW_CUT, 30.0),
    (true, LOW_SHELF, 100.0),
    (true, BELL, 400.0),
    (false, BELL, 800.0),
    (false, BELL, 1500.0),
    (true, BELL, 2500.0),
    (true, HIGH_SHELF, 8000.0),
    (false, HIGH_CUT, 18_000.0),
];

/// The parameters of one band, one band after the other.
const ON: usize = 0;
const TYPE: usize = 1;
const AT: usize = 2;
const LIFT: usize = 3;
const WIDTH: usize = 4;
const SLOPE: usize = 5;
const EACH: usize = 6;
/// After the bands.
const OUTPUT: usize = BANDS * EACH;
const WHOLE: usize = OUTPUT + 1;

/// How many parts the picture of the sound has, from the lowest to the highest frequency in equal ratios.
const COLUMNS: usize = 96;
/// How often in a second the sound is measured.
const LOOKS: f32 = 24.0;
/// Nothing was measured, in decibels.
const SILENCE: f32 = -120.0;
/// Whether it works right now, for each band its type or -1, frequency, gain, Q and slope, and then the columns in decibels.
const TOLD: usize = 1 + BANDS * 5 + COLUMNS;

impl KindOf for Parametric {
    fn kind(&self) -> Kind {
        let mut params = Vec::new();
        for (i, (on, kind, at)) in START.into_iter().enumerate() {
            let (id, title) = (|name: &str| format!("{name}{}", i + 1), |name: &str| format!("{name} {}", i + 1));
            params.extend([
                Param { default: if on { 1.0 } else { 0.0 }, ..switch(&id("band"), &title("Band")) },
                linear(&id("type"), &title("Type"), Unit::None, (0.0, BAND_PASS as f64), kind as f64),
                log(&id("freq"), &title("Freq"), Unit::Hertz, FREQUENCIES, at),
                linear(&id("gain"), &title("Gain"), Unit::Decibels, GAIN, 0.0),
                log(&id("q"), &title("Q"), Unit::None, WIDTHS, if kind == BELL { 1.0 } else { 0.71 }),
                linear(&id("slope"), &title("Slope"), Unit::None, (0.0, SLOPES as f64 - 1.0), 1.0),
            ]);
        }
        params.push(linear("output", "Output", Unit::Decibels, GAIN, 0.0));
        pedal(PARAMETRIC, "Parametric EQ", params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Eight { params: self.kind().params })
    }
}

struct Eight {
    params: Vec<Param>,
}

impl Effect for Eight {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        1
    }
    fn trace(&self) -> usize {
        TOLD
    }
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor> {
        Box::new(Equalizer {
            rate: rate as f64,
            bands: std::array::from_fn(|i| Band {
                kind: START[i].1,
                stages: 0,
                share: 0.0,
                q: 1.0,
                shapes: [Shape::flat(); SLOPES],
                memory: vec![[[0.0; 2]; SLOPES]; inputs[0]],
            }),
            told: [[0.0; 5]; BANDS],
            spectrum: Spectrum::new(rate),
            watched: Cell::new(0),
            worked: Cell::new(false),
        })
    }
}

struct Band {
    /// What it is now. To become something else it fades out first.
    kind: u8,
    stages: usize,
    /// How much of it is heard.
    share: f64,
    q: f64,
    shapes: [Shape; SLOPES],
    /// For each channel and stage.
    memory: Vec<[[f64; 2]; SLOPES]>,
}

fn has_gain(kind: u8) -> bool {
    matches!(kind, LOW_SHELF | BELL | HIGH_SHELF)
}
fn is_cut(kind: u8) -> bool {
    matches!(kind, LOW_CUT | HIGH_CUT)
}
fn type_of(values: &Values) -> u8 {
    values[TYPE].to.round() as u8
}
/// It leaves the sound as it is, all through this chunk.
fn is_flat(values: &Values, kind: u8) -> bool {
    has_gain(kind) && values[LIFT] == Value::default()
}

/// Stages in a row that are as flat as they can be together. The Q of the band makes the last one ring, so 0.71 is flat.
fn shapes(rate: f64, kind: u8, stages: usize, q: f64, values: &Values) -> [Shape; SLOPES] {
    // Where the frequency lies between nothing and half the rate.
    let w = (PI * (values[AT].to as f64 / rate).min(0.49)).tan();
    let gain = values[LIFT].to as f64;
    let k = 1.0 / q;
    std::array::from_fn(|i| {
        if i >= stages {
            return Shape::flat();
        }
        let stage = || {
            let own = 0.5 / ((2 * (stages - 1 - i) + 1) as f64 * PI / (4 * stages) as f64).cos();
            if i == 0 { own * q / FRAC_1_SQRT_2 } else { own }
        };
        match kind {
            LOW_CUT => Shape::low_cut(w, stage()),
            LOW_SHELF => Shape::low(w, gain, q),
            HIGH_SHELF => Shape::high(w, gain, q),
            HIGH_CUT => Shape::new(w, 1.0 / stage(), [0.0, 0.0, 1.0]),
            NOTCH => Shape::new(w, k, [1.0, -k, 0.0]),
            BAND_PASS => Shape::new(w, k, [0.0, k, 0.0]),
            _ => Shape::bell(w, gain, q),
        }
    })
}

struct Equalizer {
    rate: f64,
    bands: [Band; BANDS],
    told: [[f32; 5]; BANDS],
    spectrum: Spectrum,
    /// For how many more chunks somebody looks. While there is a picture to make it also works when it changes nothing.
    watched: Cell<u32>,
    worked: Cell<bool>,
}

fn of_band(values: &Values, i: usize) -> &Values {
    &values[i * EACH..(i + 1) * EACH]
}

impl Processor for Equalizer {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let channels = inputs.channels(0);
        for channel in 0..channels {
            outputs.get(0, channel).copy_from_slice(inputs.get(0, channel));
        }
        let fade = 1.0 / (FADE_SECONDS * self.rate);
        for (i, band) in self.bands.iter_mut().enumerate() {
            let values = of_band(values, i);
            let kind = type_of(values);
            let stages = if is_cut(kind) { (values[SLOPE].to.round() as usize + 1).min(SLOPES) } else { 1 };
            let on = is_on(values[ON]);
            self.told[i] = [if on { kind as f32 } else { -1.0 }, values[AT].to, values[LIFT].to, values[WIDTH].to, stages as f32 - 1.0];
            let q = values[WIDTH].to as f64;
            let fresh = band.share == 0.0;
            if fresh {
                if !on {
                    continue;
                }
                (band.kind, band.stages, band.q) = (kind, stages, q);
                band.memory.fill([[0.0; 2]; SLOPES]);
            }
            let wanted = if on && (band.kind, band.stages) == (kind, stages) { 1.0 } else { 0.0 };
            if is_flat(values, band.kind) {
                // Nobody hears it come or go.
                band.share = wanted;
                band.memory.fill([[0.0; 2]; SLOPES]);
                band.q = q;
                band.shapes = shapes(self.rate, band.kind, band.stages, q, values);
                continue;
            }
            let moves = band.q != q || values[AT..=WIDTH].iter().any(|v| v.from != v.to);
            let most = (frames as f64 / (Q_SECONDS * self.rate)).exp2();
            band.q = q.clamp(band.q / most, band.q * most);
            let to = if fresh || moves {
                shapes(self.rate, band.kind, band.stages, band.q, values)
            } else {
                band.shapes
            };
            let from = if fresh { to } else { band.shapes };
            let still = from == to;
            let step = if wanted > band.share { fade } else { -fade };
            let mut share = band.share;
            for (channel, memory) in band.memory.iter_mut().enumerate() {
                share = band.share;
                for (i, sample) in outputs.get(0, channel).iter_mut().enumerate() {
                    let way = (i + 1) as f64 / frames as f64;
                    let x = *sample as f64;
                    let mut y = x;
                    for ((from, to), memory) in from.iter().zip(&to).zip(memory.iter_mut()).take(band.stages) {
                        y = if still { to.run(memory, y) } else { Shape::between(from, to, way).run(memory, y) };
                    }
                    if share != wanted {
                        share = (share + step).clamp(0.0, 1.0);
                    }
                    *sample = (x + (y - x) * share) as f32;
                }
                // One bad sample must not stay in the memory for ever.
                if memory.iter().flatten().any(|s| !s.is_finite()) {
                    *memory = [[0.0; 2]; SLOPES];
                }
            }
            (band.share, band.shapes) = (share, to);
        }
        let output = values[OUTPUT];
        if output != Value::default() {
            let gain = both(output, amplitude);
            for channel in 0..channels {
                for (i, sample) in outputs.get(0, channel).iter_mut().enumerate() {
                    *sample *= gain.at(i, frames);
                }
            }
        }
        self.worked.set(true);
        let watched = self.watched.get();
        if watched > 0 {
            self.watched.set(watched - 1);
            for i in 0..frames {
                let sum: f32 = (0..channels).map(|channel| outputs.get(0, channel)[i]).sum();
                self.spectrum.hear(sum / channels as f32);
            }
            self.spectrum.work(frames);
        }
    }

    fn is_neutral(&self, values: &Values) -> bool {
        self.watched.get() == 0
            && values[OUTPUT] == Value::default()
            && self.bands.iter().enumerate().all(|(i, band)| {
                let values = of_band(values, i);
                // One that still fades is heard, whatever it will be.
                (band.share == 0.0 || is_flat(values, band.kind)) && (!is_on(values[ON]) || is_flat(values, type_of(values)))
            })
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[WHOLE])
    }

    fn trace(&self, to: &[AtomicF32]) {
        // Half a second, which is longer than any cycle.
        self.watched.set((self.rate / CHUNK as f64 / 2.0) as u32);
        let works = self.worked.replace(false);
        to[0].store(if works { 1.0 } else { 0.0 });
        for (to, told) in to[1..].iter().zip(self.told.iter().flatten()) {
            to.store(*told);
        }
        for (to, decibels) in to[1 + BANDS * 5..].iter().zip(&self.spectrum.columns) {
            to.store(if works { *decibels } else { SILENCE });
        }
    }

    fn reset(&mut self) {
        for band in &mut self.bands {
            band.share = 0.0;
        }
        self.spectrum.forget();
    }
}

/// How loud each part of the sound is, by a Fourier transform. That is too much for one chunk, so each does one step of it.
struct Spectrum {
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
    columns: [f32; COLUMNS],
}

impl Spectrum {
    fn new(rate: f32) -> Self {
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
            columns: [SILENCE; COLUMNS],
        }
    }

    fn hear(&mut self, sample: f32) {
        self.heard[self.at] = if sample.is_finite() { sample } else { 0.0 };
        self.at = (self.at + 1) % self.heard.len();
    }

    fn work(&mut self, frames: usize) {
        self.rests = self.rests.saturating_sub(frames);
        let size = self.heard.len();
        let steps = size.trailing_zeros() as usize;
        match self.step {
            None if self.rests == 0 => {
                self.rests = (self.rate / LOOKS) as usize;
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
        let (low, ratio) = (FREQUENCIES.0 as f32, (FREQUENCIES.1 / FREQUENCIES.0) as f32);
        let place = |column: f32| low * ratio.powf(column / COLUMNS as f32) * size as f32 / self.rate;
        for (i, column) in self.columns.iter_mut().enumerate() {
            let (from, to) = (place(i as f32), place(i as f32 + 1.0));
            let (first, last) = (from.ceil() as usize, to.floor() as usize);
            let most = if first <= last {
                // With its neighbours, or a part with a single one would jump about.
                (first.saturating_sub(1)..=last + 1).map(power).fold(0.0, f32::max)
            } else {
                // Narrower than what can be told apart: between its neighbours.
                let middle = (from + to) / 2.0;
                let part = middle.fract();
                power(middle as usize) * (1.0 - part) + power(middle as usize + 1) * part
            };
            *column = (10.0 * most.max(1e-12).log10()).max(SILENCE);
        }
    }

    fn forget(&mut self) {
        self.heard.fill(0.0);
        self.columns.fill(SILENCE);
        (self.rests, self.step) = (0, None);
    }
}
