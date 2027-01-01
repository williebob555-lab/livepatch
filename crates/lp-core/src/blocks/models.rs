//! The sixteen models of [`Plaits`](super::plaits), each after what its manual says it does.
//!
//! All of them get the same: a pitch and three knobs from 0 to 1. Each gives two
//! sounds from -1 to 1. Nothing is taken from the code of the module.

use super::noise::Dice;
use super::reverb::Ring;
use super::sto::blep;
use std::f32::consts::{PI, TAU};
use std::sync::{Arc, OnceLock};

pub const MODELS: usize = 16;
/// From this one on they fade out by themselves, and have no gate at the end.
pub const STRUCK: usize = 11;

pub struct Ask {
    /// Turns a sample.
    pub step: f32,
    pub harmonics: f32,
    pub timbre: f32,
    pub morph: f32,
    /// A trigger arrives now.
    pub hit: bool,
    /// Triggers can arrive at all.
    pub struck: bool,
    pub accent: f32,
    pub decay: f32,
}

const SINES: usize = 24;
/// What an organ has, in overtones.
const DRAWBARS: [usize; 8] = [1, 2, 3, 4, 6, 8, 10, 12];
const SAWS: usize = 8;
const DUST: usize = 6;
const MODES: usize = 24;
/// The longest string, down to this many hertz.
const DEEPEST: f32 = 12.0;

/// Eight banks would be four that go from wave to wave without steps, and the same with steps.
const BANKS: usize = 4;
const ROWS: usize = 8;
const WAVE: usize = 256;
/// Each wave with fewer and fewer overtones, for higher and higher notes.
const CUTS: [usize; 4] = [64, 24, 8, 2];

/// In semitones from the root.
const CHORDS: [[f32; 4]; 11] = [
    [0.0, 0.05, 11.95, 12.0],
    [0.0, 7.0, 12.0, 19.0],
    [0.0, 5.0, 7.0, 12.0],
    [0.0, 3.0, 7.0, 12.0],
    [0.0, 3.0, 7.0, 10.0],
    [0.0, 3.0, 10.0, 14.0],
    [0.0, 3.0, 10.0, 17.0],
    [0.0, 2.0, 9.0, 16.0],
    [0.0, 4.0, 11.0, 14.0],
    [0.0, 4.0, 7.0, 11.0],
    [0.0, 4.0, 7.0, 12.0],
];
/// How far apart the two oscillators of the first model are. Between 0 and a fifth they only beat.
const APART: [(f32, f32); 7] = [(0.0, 0.0), (0.08, 0.0), (0.45, 0.3), (0.62, 7.0), (0.72, 7.0), (0.88, 12.0), (1.0, 12.0)];
/// Whole ratios first, and the ones in between that ring.
const RATIOS: [f32; 13] = [0.5, 0.75, 1.0, 1.414, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 7.0, 9.0];

/// Three resonances in hertz and how loud the last two are, for a man's voice.
const VOWELS: [[f32; 5]; 8] = [
    [730.0, 1090.0, 2440.0, 0.6, 0.3],
    [570.0, 840.0, 2410.0, 0.5, 0.15],
    [300.0, 870.0, 2240.0, 0.35, 0.1],
    [440.0, 1020.0, 2240.0, 0.45, 0.15],
    [490.0, 1350.0, 1690.0, 0.5, 0.35],
    [530.0, 1840.0, 2480.0, 0.45, 0.35],
    [390.0, 1990.0, 2550.0, 0.35, 0.35],
    [270.0, 2290.0, 3010.0, 0.25, 0.3],
];
/// Made of vowels, 8 for a hiss and 9 for nothing.
const WORDS: [[usize; 8]; 5] = [[0, 2, 7, 5, 0, 3, 7, 2], [8, 7, 9, 8, 5, 5, 4, 9], [2, 0, 7, 9, 2, 0, 7, 9], [8, 0, 4, 1, 9, 8, 7, 7], [3, 1, 2, 9, 5, 7, 8, 9]];

/// A filter with a low, a middle and a high part, solved at each sample (Simper, 2013).
#[derive(Clone, Copy, Default)]
struct Swing {
    a: f32,
    b: f32,
}

impl Swing {
    /// `step` is turns a sample and `damp` is 1 / Q.
    fn hears(&mut self, x: f32, step: f32, damp: f32) -> [f32; 3] {
        self.takes(x, (PI * step.clamp(1e-5, 0.45)).tan(), damp)
    }
    fn takes(&mut self, x: f32, g: f32, damp: f32) -> [f32; 3] {
        let a1 = 1.0 / (1.0 + g * (g + damp));
        let v3 = x - self.b;
        let band = a1 * self.a + a1 * g * v3;
        let low = self.b + g * band;
        self.a = 2.0 * band - self.a;
        self.b = 2.0 * low - self.b;
        [low, band, x - damp * band - low]
    }
}

pub struct Voice {
    rate: f32,
    dice: Dice,
    /// Whatever the model needs them for.
    phases: [f32; 16],
    values: [f32; 32],
    swings: [Swing; MODES],
    tunes: [(f32, f32, f32); MODES],
    string: Ring,
    waves: Arc<Vec<f32>>,
    /// Samples since the last trigger.
    since: f32,
    /// Samples until the slow part is found anew.
    until: u32,
}

/// Found this often, in samples, is what hardly changes from one to the next.
const SELDOM: u32 = 16;

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn sine(turns: f32) -> f32 {
    (TAU * turns).sin()
}

fn semitones(s: f32) -> f32 {
    (s / 12.0).exp2()
}

/// A saw that falls from 1 to -1.
fn saw(t: f32, step: f32) -> f32 {
    1.0 - 2.0 * t + blep(t, step)
}

/// A square with its edge at `width`, with nothing of it at 0 hertz.
fn pulse(t: f32, step: f32, width: f32) -> f32 {
    let high = if t < width { 1.0 } else { -1.0 };
    high + blep(t, step) - blep((t + 1.0 - width).fract(), step) - (2.0 * width - 1.0)
}

fn along(points: &[(f32, f32)], x: f32) -> f32 {
    let k = points.iter().skip(1).position(|p| x <= p.0).unwrap_or(points.len() - 2);
    let (a, b) = (points[k], points[k + 1]);
    lerp(a.1, b.1, ((x - a.0) / (b.0 - a.0)).clamp(0.0, 1.0))
}

/// From one of a list to the next, with a rest on each.
fn stepping(list: &[f32], x: f32) -> f32 {
    let at = x.clamp(0.0, 1.0) * (list.len() - 1) as f32;
    let k = (at as usize).min(list.len() - 2);
    let t = ((at - k as f32 - 0.35) / 0.3).clamp(0.0, 1.0);
    lerp(list[k], list[k + 1], t * t * (3.0 - 2.0 * t))
}

/// How loud an overtone of a wave in the table is.
fn overtone(bank: usize, row: usize, column: usize, k: usize) -> f32 {
    let (r, c, n) = (row as f32 / 7.0, column as f32 / 7.0, k as f32);
    match bank {
        // From a sine to a saw, and from all overtones to every second one.
        0 => {
            let even = if k.is_multiple_of(2) { 1.0 - r } else { 1.0 };
            even / n.powf(4.0 - 3.0 * c)
        }
        // A hill that moves up, sharper from row to row.
        1 => {
            let off = (n - 1.0 - 23.0 * c * c) / (6.0 - 5.0 * r);
            (-0.5 * off * off).exp() * 0.5 + 0.35 / (n * n)
        }
        // Like a comb: every few overtones one is missing.
        2 => (PI * n * (0.5 - 0.44 * c)).sin().abs() / n.powf(1.6 - r),
        // Dice, but the same ones each time.
        _ => {
            let x = (k * 7919 + row * 104_729 + column * 1299) as u32;
            let x = (x ^ (x >> 7)).wrapping_mul(0x9E37_79B9) >> 20;
            (x as f32 / 4096.0 - 0.3).max(0.0) / n.powf(1.3 - 0.9 * r)
        }
    }
}

fn waves() -> Arc<Vec<f32>> {
    static ALL: OnceLock<Arc<Vec<f32>>> = OnceLock::new();
    ALL.get_or_init(|| {
        let sines: Vec<f32> = (0..WAVE).map(|i| sine(i as f32 / WAVE as f32)).collect();
        let mut all = Vec::with_capacity(BANKS * ROWS * ROWS * CUTS.len() * WAVE);
        for bank in 0..BANKS {
            for row in 0..ROWS {
                for column in 0..ROWS {
                    let loud: Vec<f32> = (1..=CUTS[0]).map(|k| overtone(bank, row, column, k)).collect();
                    let wave = |cut: usize| (0..WAVE).map(|i| (1..=cut).map(|k| loud[k - 1] * sines[i * k % WAVE]).sum::<f32>()).collect::<Vec<_>>();
                    let peak = wave(CUTS[0]).iter().fold(0.01f32, |most, x| most.max(x.abs()));
                    for cut in CUTS {
                        all.extend(wave(cut).iter().map(|x| x / peak));
                    }
                }
            }
        }
        Arc::new(all)
    })
    .clone()
}

impl Voice {
    pub fn new(rate: f32) -> Self {
        Self {
            rate,
            dice: Dice::default(),
            phases: [0.0; 16],
            values: [0.0; 32],
            swings: [Swing::default(); MODES],
            tunes: [(0.0, 1.0, 0.0); MODES],
            string: Ring::new((rate / DEEPEST) as usize + 16),
            waves: waves(),
            since: 1e9,
            until: 0,
        }
    }

    /// Another model begins with nothing of the last one.
    pub fn changes(&mut self, _: usize) {
        (self.phases, self.values, self.swings, self.since, self.until) = ([0.0; 16], [0.0; 32], [Swing::default(); MODES], 1e9, 0);
        // Emptying the string would take long. So it only knows how much of it is old.
        self.values[31] = self.string.past.len() as f32;
    }

    pub fn reset(&mut self) {
        self.changes(0);
        self.string.past.fill(0.0);
    }

    pub fn is_sane(&self) -> bool {
        self.values.iter().chain(&self.phases).all(|x| x.is_finite()) && self.swings.iter().all(|s| s.a.is_finite() && s.b.is_finite())
    }

    pub fn sample(&mut self, model: usize, ask: &Ask) -> [f32; 2] {
        self.since = if ask.hit { 0.0 } else { self.since + 1.0 };
        match model {
            0 => self.pair(ask),
            1 => self.folds(ask),
            2 => self.two_sines(ask),
            3 => self.grains(ask),
            4 => self.overtones(ask),
            5 => self.table(ask),
            6 => self.chord(ask),
            7 => self.speaks(ask),
            8 => self.swarm(ask),
            9 => self.clocked_noise(ask),
            10 => self.dust(ask),
            11 => self.plucked(ask),
            12 => self.rings(ask),
            13 => self.kick(ask),
            14 => self.snare(ask),
            _ => self.hat(ask),
        }
    }

    fn turn(&mut self, k: usize, step: f32) -> f32 {
        self.phases[k] = (self.phases[k] + step).fract();
        self.phases[k]
    }

    /// True once in `SELDOM` samples.
    fn seldom(&mut self) -> bool {
        let now = self.until == 0;
        self.until = if now { SELDOM - 1 } else { self.until - 1 };
        now
    }

    /// 1: two classic oscillators, one a square and the other a saw.
    fn pair(&mut self, ask: &Ask) -> [f32; 2] {
        let side = 2.0 * ask.harmonics - 1.0;
        let apart = along(&APART, side.abs()) * side.signum();
        let steps = [ask.step, (ask.step * semitones(apart)).min(0.4)];
        let (a, b) = (self.turn(0, steps[0]), self.turn(1, steps[1]));
        // First the square gets wider, then it is a faster one that the slower one starts again and again.
        let synced = |t: f32, step: f32, more: f32| {
            let ratio = 1.0 + more * 5.0;
            let inner = (t * ratio).fract();
            pulse(inner, (step * ratio).min(0.45), 0.5) * if more > 0.0 { 1.0 - t.powi(8) } else { 1.0 }
        };
        let square = if ask.timbre < 0.5 { pulse(a, steps[0], 0.04 + 0.92 * ask.timbre) } else { synced(a, steps[0], 2.0 * ask.timbre - 1.0) };
        // From a triangle to a saw, and then one with a notch in it.
        let triangle = 1.0 - 4.0 * (b - 0.5).abs();
        let falling = saw(b, steps[1]);
        let other = if ask.morph < 0.5 {
            lerp(-triangle, falling, 2.0 * ask.morph)
        } else {
            falling - (2.0 * ask.morph - 1.0) * saw((b + 0.5).fract(), steps[1])
        };
        [(square + other) * 0.5, (synced(a, steps[0], ask.timbre) + synced(b, steps[1], ask.morph)) * 0.45]
    }

    /// 2: a slanted triangle that is shaped, and then folded.
    fn folds(&mut self, ask: &Ask) -> [f32; 2] {
        let t = self.turn(0, ask.step);
        let slant = 0.5 + 0.47 * (2.0 * ask.morph - 1.0);
        let slant = slant.clamp(2.0 * ask.step, 1.0 - 2.0 * ask.step);
        let line = if t < slant { 2.0 * t / slant - 1.0 } else { 1.0 - 2.0 * (t - slant) / (1.0 - slant) };
        let round = (line * PI / 2.0).sin();
        let hard = (line * (1.0 + 12.0 * ask.harmonics * ask.harmonics)).tanh();
        let shaped = if ask.harmonics < 0.5 { lerp(line, round, 2.0 * ask.harmonics) } else { lerp(round, hard, 2.0 * ask.harmonics - 1.0) };
        // High notes are folded less, or they would be more noise than note.
        let fold = ask.timbre * (1.0 - 8.0 * ask.step).max(0.0);
        let once = (shaped * (1.0 + 6.5 * fold * fold.sqrt()) * PI / 2.0).sin();
        let aside = ((round * (0.3 + 3.2 * fold) + 0.35 * fold) * PI).sin() - (0.35 * fold * PI).sin();
        [once * 0.9, aside * 0.8]
    }

    /// 3: one sine shakes the phase of another.
    fn two_sines(&mut self, ask: &Ask) -> [f32; 2] {
        let ratio = stepping(&RATIOS, ask.harmonics);
        let a = self.turn(0, ask.step);
        let b = self.turn(1, (ask.step * ratio).min(0.49));
        let under = self.turn(2, ask.step * 0.5);
        let deep = 1.1 * ask.timbre * ask.timbre * (1.0 - 2.5 * ask.step * ratio.max(1.0)).clamp(0.0, 1.0);
        let round = 2.0 * ask.morph - 1.0;
        let own = (round.abs() - 0.05).max(0.0);
        // To the right the shaking one shakes itself, to the left both shake each other.
        let back = if round > 0.0 { self.values[0] * own * 0.25 } else { self.values[1] * own * 0.4 };
        let shake = sine(b + back);
        let out = sine(a + shake * deep);
        self.values[0] = 0.5 * (self.values[0] + shake);
        self.values[1] = 0.5 * (self.values[1] + out);
        [out * 0.9, sine(under + shake * deep * 0.25) * 0.9]
    }

    /// 4: in each turn a short sine of another pitch begins anew.
    fn grains(&mut self, ask: &Ask) -> [f32; 2] {
        let t = self.turn(0, ask.step);
        let hertz = 90.0 * 90f32.powf(ask.timbre);
        let first = (hertz / self.rate / ask.step).max(0.5);
        let most = 0.45 / ask.step;
        let second = first * semitones(24.0 * (2.0 * ask.harmonics - 1.0));
        let fade = (1.0 - t).powf(0.4 + 5.0 * (1.0 - ask.morph)) * (t / (4.0 * ask.step)).min(1.0);
        let burst = |ratio: f32| (TAU * t * ratio.min(most)).sin();
        let out = (burst(first) + burst(second) * 0.8) * fade * 0.65;
        // The same after Casio: a saw in front of a cosine sounds like a filter that rings.
        let window = lerp((1.0 - t) * (1.0 - t), 1.0 - t, ask.morph);
        let whole = (TAU * t * first.min(most)).cos();
        let mode = ask.harmonics;
        let z = window * lerp(whole, whole.max(-0.2) + 0.2, mode) + 0.5 * blep(t, ask.step) - 0.5 * lerp(0.0, 0.5, mode);
        self.values[0] += (z - self.values[0]) * 0.0005;
        [out, (z - self.values[0]) * 0.8]
    }

    /// 5: two dozen sines. The knobs say where the loud ones are.
    fn overtones(&mut self, ask: &Ask) -> [f32; 2] {
        if self.seldom() {
            let bumps = 1.0 + 5.0 * ask.harmonics * ask.harmonics;
            let at = 1.0 + (SINES - 1) as f32 * ask.timbre * ask.timbre;
            let sharp = 0.35 + 6.0 * (1.0 - ask.morph).powi(2);
            let gap = SINES as f32 / bumps;
            let mut louds = [0.0f32; SINES];
            for (k, loud) in louds.iter_mut().enumerate() {
                let n = (k + 1) as f32;
                let off = (n - at).abs();
                // The bumps farther away are lower.
                let near = (off / gap).round();
                let hill = (-((off - near * gap) / sharp).powi(2)).exp() * 0.55f32.powf(near);
                *loud = hill * ((0.48 - n * ask.step) * 20.0).clamp(0.0, 1.0);
            }
            let sum = louds.iter().map(|x| x * x).sum::<f32>().sqrt().max(0.2);
            for (aim, loud) in self.values.iter_mut().zip(louds) {
                *aim = loud / sum;
            }
        }
        let t = self.turn(0, ask.step);
        let (s, c) = (TAU * t).sin_cos();
        let (mut before, mut now) = (0.0, s);
        let (mut out, mut organ) = (0.0, 0.0);
        for k in 0..SINES {
            // What the swings have here is how loud the overtone is by now.
            let loud = &mut self.swings[k].a;
            *loud += (self.values[k] - *loud) * 0.01;
            out += now * *loud;
            if let Some(bar) = DRAWBARS.iter().position(|d| *d == k + 1) {
                let off = bar as f32 - 7.0 * ask.timbre;
                let wide = 0.6 + 4.0 * ask.morph;
                organ += now * (-(off / wide) * (off / wide)).exp() * f32::from((k + 1) as f32 * ask.step < 0.45);
            }
            (before, now) = (now, 2.0 * c * now - before);
        }
        [out * 0.75, organ * 0.7 / (1.0 + 1.6 * ask.morph)]
    }

    fn wave(&self, bank: usize, row: usize, column: usize, cut: usize, t: f32) -> f32 {
        let from = (((bank * ROWS + row) * ROWS + column) * CUTS.len() + cut) * WAVE;
        let at = t * WAVE as f32;
        let k = at as usize;
        lerp(self.waves[from + (k & (WAVE - 1))], self.waves[from + ((k + 1) & (WAVE - 1))], at - k as f32)
    }

    /// Between four waves that are next to each other in the table.
    fn place(&self, bank: usize, x: f32, y: f32, t: f32, step: f32) -> f32 {
        let cut = CUTS.iter().position(|n| *n as f32 * step < 0.5).unwrap_or(CUTS.len() - 1);
        let (column, row) = ((x as usize).min(ROWS - 2), (y as usize).min(ROWS - 2));
        let (x, y) = (x - column as f32, y - row as f32);
        let at = |r: usize| lerp(self.wave(bank, row + r, column, cut, t), self.wave(bank, row + r, column + 1, cut, t), x);
        lerp(at(0), at(1), y)
    }

    /// 6: four tables with 64 waves each. In the second half of Harmonics nothing lies between the waves.
    fn table(&mut self, ask: &Ask) -> [f32; 2] {
        let t = self.turn(0, ask.step);
        let bank = (ask.harmonics * 7.999) as usize;
        let (mut x, mut y) = (ask.morph * 6.999, ask.timbre * 6.999);
        if bank >= BANKS {
            (x, y) = (x.round().min(6.999), y.round().min(6.999));
        }
        let bank = if bank < BANKS { bank } else { 7 - bank };
        // Another bank or wave is faded to.
        let now = self.place(bank, x, y, t, ask.step);
        if self.values[1] != bank as f32 {
            (self.values[1], self.values[0]) = (bank as f32, self.values[2] - now);
        }
        self.values[0] *= 0.99;
        let out = now + self.values[0];
        self.values[2] = out;
        [out * 0.9, (out * 15.5).round() / 15.5 * 0.9]
    }

    /// 7: four notes, wherever they lie on the keys.
    fn chord(&mut self, ask: &Ask) -> [f32; 2] {
        let chord = &CHORDS[((ask.harmonics * 11.0) as usize).min(10)];
        // Three octaves of the chord in a row, and a window over four of them that moves up.
        let from = ask.timbre * 8.0;
        let mut out = 0.0;
        for k in 0..12 {
            let aim = ((from + 4.0 - k as f32).clamp(0.0, 1.0) * (k as f32 + 1.0 - from).clamp(0.0, 1.0)).min(1.0);
            let loud = &mut self.values[k];
            *loud += (aim - *loud) * 0.002;
            let loud = *loud;
            let note = chord[k % 4] + 12.0 * ((k / 4) as f32 - 1.0);
            let step = (ask.step * semitones(note)).min(0.4);
            let t = self.turn(k, step);
            if loud > 0.001 {
                out += instrument(t, step, ask.morph) * loud;
            }
        }
        let t = self.turn(12, ask.step);
        [out * 0.32, instrument(t, ask.step, ask.morph) * 0.8]
    }

    /// 8: a voice, from vowels that flow into each other to whole words.
    fn speaks(&mut self, ask: &Ask) -> [f32; 2] {
        let words = ask.harmonics > 1.0 / 3.0;
        // A trigger says the word, and without one Morph goes through it.
        let said = self.since / self.rate / (0.3 + 1.7 * ask.decay);
        let at = if words && ask.struck { said.min(1.0) } else { ask.morph };
        if self.seldom() {
            let (a, b, t) = if words {
                let word = &WORDS[(((ask.harmonics - 1.0 / 3.0) * 1.5 * 5.0) as usize).min(4)];
                let place = at * 6.999;
                let k = place as usize;
                // Each sound stays for a moment, and the way to the next is short.
                (word[k], word[k + 1], ((place - k as f32 - 0.6) / 0.4).max(0.0))
            } else {
                let place = at * 6.999;
                (place as usize, place as usize + 1, place.fract())
            };
            let shape = |k: usize| match k {
                8 => ([4200.0, 5500.0, 7000.0, 1.0, 1.0], 0.0, 1.0),
                9 => (VOWELS[3], 0.0, 0.0),
                _ => (VOWELS[k], 1.0, 0.0),
            };
            let ((a, sung, hissed), (b, sings, hisses)) = (shape(a), shape(b));
            for k in 0..5 {
                self.values[k] = lerp(a[k], b[k], t);
            }
            (self.values[5], self.values[6]) = (lerp(sung, sings, t), lerp(hissed, hisses, t));
        }
        // From a giant to a mouse.
        let size = semitones(24.0 * (ask.timbre - 0.5)) / self.rate;
        let t = self.turn(0, ask.step);
        let throat = {
            // It opens slowly and shuts at once.
            let open = if t < 0.6 { (t / 0.6).powi(2) * (3.0 - 2.0 * t / 0.6) } else { (1.0 - (t - 0.6) / 0.12).max(0.0) };
            let sharp = open - self.values[10];
            self.values[10] += sharp * (TAU * 200.0 / self.rate).min(1.0);
            sharp
        };
        let (voiced, hiss) = (self.values[5], self.values[6]);
        self.values[7] += (voiced - self.values[7]) * 0.003;
        self.values[8] += (hiss - self.values[8]) * 0.003;
        let source = throat * self.values[7] + self.dice.roll() * 0.05 * self.values[8];
        let mut out = 0.0;
        for k in 0..3 {
            let loud = if k == 0 { 1.0 } else { self.values[2 + k] };
            let hertz = self.values[k];
            out += self.swings[k].hears(source, hertz * size, 0.1 + 0.02 * k as f32)[1] * loud * if k % 2 == 0 { 1.0 } else { -1.0 };
        }
        [(out * 3.0).tanh(), source * 4.0]
    }

    /// 9: eight saws that come and go.
    fn swarm(&mut self, ask: &Ask) -> [f32; 2] {
        let often = 1.5 * 60f32.powf(ask.timbre) / self.rate;
        let long = 0.15 + 0.85 * ask.morph;
        let (mut out, mut aux) = (0.0, 0.0);
        for k in 0..SAWS {
            // How far this grain is, and its pitch.
            let life = self.values[k] + often * (1.0 + 0.07 * k as f32);
            self.values[k] = if life >= 1.0 { life.fract() } else { life };
            if life >= 1.0 || self.values[k + SAWS] == 0.0 {
                let far = ask.harmonics * ask.harmonics;
                self.values[k + SAWS] = semitones(self.dice.roll() * (0.1 + 24.0 * far));
                self.values[k] = if life >= 1.0 { life.fract() } else { k as f32 / SAWS as f32 };
            }
            let t = self.values[k];
            // With Morph all the way up they never end.
            let window = if t < long { (PI * t / long).sin() } else { 0.0 };
            let window = lerp(window, 1.0, ((ask.morph - 0.8) * 5.0).max(0.0));
            let step = (ask.step * self.values[k + SAWS]).min(0.4);
            let phase = self.turn(k, step);
            out += saw(phase, step) * window;
            aux += sine(phase) * window;
        }
        [out * 0.3, aux * 0.35]
    }

    /// 10: noise from a clock, through a filter.
    fn clocked_noise(&mut self, ask: &Ask) -> [f32; 2] {
        let clock = (50.0 * 900f32.powf(ask.timbre) / self.rate).min(1.0);
        self.phases[0] += clock;
        if self.phases[0] >= 1.0 {
            self.phases[0] -= 1.0;
            self.values[0] = self.dice.roll();
        }
        let x = self.values[0];
        let damp = 2.0 * 0.004f32.powf(ask.morph);
        let much = damp.sqrt().min(1.0);
        let [low, band, high] = self.swings[0].hears(x * much, ask.step, damp);
        let out = if ask.harmonics < 0.5 { lerp(low, band, 2.0 * ask.harmonics) } else { lerp(band, high, 2.0 * ask.harmonics - 1.0) };
        let apart = semitones(36.0 * ask.harmonics);
        let one = self.swings[1].hears(x * much, ask.step, damp)[1];
        let two = self.swings[2].hears(x * much, (ask.step * apart).min(0.45), damp)[1];
        [(out * 1.3).tanh(), ((one + two) * 0.9).tanh()]
    }

    /// 11: single clicks, each in a resonance of its own.
    fn dust(&mut self, ask: &Ask) -> [f32; 2] {
        let often = 0.5 * 4000f32.powf(ask.timbre) / self.rate / DUST as f32;
        let damp = 1.2 * 0.006f32.powf(ask.morph);
        let (mut out, mut raw) = (0.0, 0.0);
        for k in 0..DUST {
            let mut click = 0.0;
            if self.dice.roll() * 0.5 + 0.5 < often {
                click = 0.4 + 0.6 * self.dice.roll().abs();
                self.values[k] = semitones(self.dice.roll() * 30.0 * ask.harmonics * ask.harmonics);
            }
            let tuned = if self.values[k] == 0.0 { 1.0 } else { self.values[k] };
            raw += click * if k % 2 == 0 { 1.0 } else { -1.0 };
            // A click is over in one sample, whatever the rate, so it has to be higher the lower it rings.
            out += self.swings[k].hears(click * 3.0 / (ask.step * 8.0).sqrt(), ask.step * tuned, damp)[1];
        }
        self.values[10] += (raw * 4.0 - self.values[10]) * 0.35;
        [(out * 0.9).tanh(), self.values[10].clamp(-1.0, 1.0)]
    }

    /// What strikes the string and the modes: a short noise at a trigger, or a drizzle without any.
    fn strikes(&mut self, ask: &Ask, period: f32) -> f32 {
        if ask.struck {
            if self.since < period { self.dice.roll() * (0.3 + 0.7 * ask.accent) } else { 0.0 }
        } else {
            let often = 0.5 * 2000f32.powf(ask.timbre * 0.8) / self.rate;
            if self.dice.roll() * 0.5 + 0.5 < often { self.dice.roll() * 16.0 } else { 0.0 }
        }
    }

    /// 12: a string that is plucked (after Karplus and Strong).
    fn plucked(&mut self, ask: &Ask) -> [f32; 2] {
        let period = (1.0 / ask.step).clamp(8.0, self.string.past.len() as f32 - 8.0);
        let raw = self.strikes(ask, period);
        let bright = (ask.timbre * (0.6 + 0.4 * ask.accent)).clamp(0.0, 1.0);
        let soft = (TAU * 300.0 * 50f32.powf(bright) / self.rate).min(0.95);
        self.values[0] += (raw - self.values[0]) * soft;
        let struck = self.values[0] * 1.3;
        // How much of it is left after one round, for the time that Morph asks for.
        let seconds = 0.06 * 300f32.powf(ask.morph);
        let keep = (-6.9 * period / (seconds * self.rate)).exp();
        let keep = if ask.morph > 0.99 { 1.0 } else { keep };
        // The two all-passes of a stiff string, and the filter of a soft one, make it longer. That is taken off.
        let stiff = if ask.harmonics > 0.5 { -0.75 * (2.0 * ask.harmonics - 1.0) } else { 0.0 };
        let dull = (TAU * 800.0 * 25f32.powf(bright) / self.rate).min(0.98);
        let late = (1.0 - dull) / dull + 2.0 * (1.0 - stiff) / (1.0 + stiff);
        let buzz = (1.0 - 2.0 * ask.harmonics).max(0.0) * 0.02 * self.values[5].abs().min(1.0);
        let back = (period * (1.0 - buzz) - late).max(3.0);
        let whole = back as usize;
        // What is older than the model itself is from the last time.
        let new = self.string.past.len() - self.values[31] as usize;
        let was = super::between([whole - 1, whole, whole + 1, whole + 2].map(|k| if k > new { 0.0 } else { self.string.get(k) }), back - whole as f32);
        self.values[31] = (self.values[31] - 1.0).max(0.0);
        self.values[1] += (was - self.values[1]) * dull;
        let mut x = self.values[1];
        for k in [2, 3] {
            let y = stiff * x + self.values[k];
            self.values[k] = x - stiff * y;
            x = y;
        }
        // Nothing stays at 0 hertz.
        self.values[4] += (x - self.values[4]) * 3.0 / self.rate;
        let x = struck + (x - self.values[4]) * keep;
        let x = if x.abs() > 1.5 { x.signum() * 1.5 } else { x };
        self.string.push(x);
        self.values[5] = x;
        [x * 0.8, self.values[0]]
    }

    /// 13: what is struck has two dozen ways to ring, like a bar, a plate or a glass.
    fn rings(&mut self, ask: &Ask) -> [f32; 2] {
        let raw = self.strikes(ask, self.rate * 0.002);
        let soft = (TAU * 300.0 * 50f32.powf(ask.timbre) / self.rate).min(0.95);
        self.values[0] += (raw - self.values[0]) * soft;
        if self.seldom() {
            // From even steps, to those of a bar, and the other way to ones that crowd together.
            let bend = 2.0 * ask.harmonics - 1.0;
            let bend = if bend > 0.0 { 0.06 * bend * bend } else { -0.016 * bend * bend };
            let seconds = 0.08 * 250f32.powf(ask.morph);
            for (k, tune) in self.tunes.iter_mut().enumerate() {
                let n = (k + 1) as f32;
                let step = ask.step * n * (1.0 + bend * (n * n - 1.0)).max(0.05).sqrt();
                // High ones are over sooner, unless it is bright.
                let damp = (2.2 / (seconds * self.rate * step.max(1e-5))) * (1.0 + (n - 1.0) * (0.6 - 0.5 * ask.timbre));
                let loud = if step < 0.45 { (0.35 + 0.63 * ask.timbre).powf(n - 1.0) } else { 0.0 };
                *tune = ((PI * step.min(0.45)).tan(), damp.min(2.0), loud);
            }
        }
        let x = self.values[0];
        let mut out = 0.0;
        for (swing, (g, damp, loud)) in self.swings.iter_mut().zip(self.tunes) {
            if loud > 0.001 {
                out += swing.takes(x, g, damp)[1] * loud;
            }
        }
        [(out * 1.4).tanh(), x]
    }

    /// 14: a big drum: a sine that falls into its pitch, and another of two sines.
    fn kick(&mut self, ask: &Ask) -> [f32; 2] {
        let sounds = ask.struck || self.since < 1e8;
        let seconds = self.since / self.rate;
        let time = 0.08 * 25f32.powf(ask.morph);
        let env = if sounds { (-4.6 * seconds / time).exp() } else { 1.0 };
        let hard = ask.harmonics;
        let begins = (seconds / 0.000_7).min(1.0);
        let fall = if sounds { (-seconds / 0.006).exp() * (1.0 + 5.0 * hard) + (-seconds / 0.05).exp() * 0.35 } else { 0.0 };
        if ask.hit {
            (self.phases[0], self.phases[1]) = (0.0, 0.0);
        }
        let t = self.turn(0, (ask.step * (1.0 + fall)).min(0.4));
        let click = if sounds && seconds < 0.004 { self.dice.roll() * (1.0 - seconds / 0.004) * ask.timbre } else { 0.0 };
        self.values[0] += (click - self.values[0]) * (0.1 + 0.6 * ask.timbre);
        let drive = 1.0 + 7.0 * hard * hard;
        let body = (sine(t) * env * drive).tanh() / drive.tanh();
        let loud = 0.35 + 0.65 * ask.accent;
        let out = (body + self.values[0] * 0.8) * begins * loud;
        // The other one shakes its phase while it begins.
        let b = self.turn(1, (ask.step * (1.0 + 0.6 * fall)).min(0.4));
        let shake = sine(b * 2.0) * (-seconds / 0.03).exp() * (0.1 + 0.9 * ask.timbre) * f32::from(sounds);
        let aux = sine(b + 0.35 * shake + 0.02 * self.dice.roll() * (-seconds / 0.01).exp() * hard * f32::from(sounds)) * env * begins * loud;
        [self.ends(0, out, ask.hit) * 0.95, self.ends(1, aux, ask.hit) * 0.95]
    }

    /// A hit while the last one still sounds would jump, so what was there is let go in a moment.
    fn ends(&mut self, k: usize, x: f32, hit: bool) -> f32 {
        let (last, rest) = (20 + k, 22 + k);
        if hit {
            self.values[rest] = self.values[last] - x;
        }
        self.values[rest] *= 1.0 - (1.0 / (0.001 * self.rate)).min(0.5);
        let out = x + self.values[rest];
        self.values[last] = out;
        out
    }

    /// 15: a small drum: two tones of its skin, and the wires below.
    fn snare(&mut self, ask: &Ask) -> [f32; 2] {
        let sounds = ask.struck || self.since < 1e8;
        let seconds = self.since / self.rate;
        let time = 0.05 * 20f32.powf(ask.morph);
        let env = |share: f32| if sounds { (-4.6 * seconds / (time * share)).exp() } else { 1.0 };
        if ask.hit {
            (self.phases[0], self.phases[1]) = (0.0, 0.0);
        }
        let fall = if sounds { 1.0 + 0.8 * (-seconds / 0.008).exp() } else { 1.0 };
        let a = self.turn(0, (ask.step * fall).min(0.4));
        let b = self.turn(1, (ask.step * 1.83 * fall).min(0.4));
        let skin = lerp(sine(a), sine(b), ask.timbre) * env(0.6);
        let hiss = self.dice.roll();
        let [_, band, high] = self.swings[0].hears(hiss, (2200.0 + 3000.0 * ask.timbre) / self.rate, 0.9);
        let wires = (band * 0.7 + high * 0.6) * env(1.0);
        let begins = (seconds / 0.000_5).min(1.0) * (0.35 + 0.65 * ask.accent);
        let h = ask.harmonics;
        let out = (skin * (1.0 - h * h) + wires * (0.1 + 0.9 * h)) * begins;
        let other = (sine(a + 0.35 * sine(b) * env(0.25)) * env(0.5) * (1.0 - h) + high * env(0.9) * h) * begins;
        [self.ends(0, out, ask.hit) * 0.9, self.ends(1, other, ask.hit) * 0.9]
    }

    /// 16: six squares that don't belong together, and noise.
    fn hat(&mut self, ask: &Ask) -> [f32; 2] {
        const METAL: [f32; 6] = [1.0, 1.304, 1.466, 1.787, 1.932, 2.536];
        let sounds = ask.struck || self.since < 1e8;
        let seconds = self.since / self.rate;
        let time = 0.02 * 60f32.powf(ask.morph);
        let env = if sounds { (-4.6 * seconds / time).exp() } else { 1.0 };
        let mut turns = [0.0f32; 6];
        let mut metal = 0.0;
        for (k, ratio) in METAL.iter().enumerate() {
            let step = (ask.step * 2.0 * ratio).min(0.4);
            turns[k] = self.turn(k, step);
            metal += pulse(turns[k], step, 0.5);
        }
        let hiss = self.dice.roll();
        // Two at a time against each other are even less of a tone.
        let pairs = (0..3).map(|k| sine(turns[2 * k]).signum() * sine(turns[2 * k + 1] * 2.0)).sum::<f32>();
        let cut = 500.0 * 24f32.powf(ask.timbre) / self.rate;
        let filter = |swings: &mut [Swing], x: f32| {
            let x = swings[0].hears(x, cut, 0.7)[2];
            swings[1].hears(x, cut, 1.0)[2]
        };
        let out = filter(&mut self.swings[0..2], lerp(metal * 0.35, hiss, ask.harmonics));
        let aux = filter(&mut self.swings[2..4], lerp(pairs * 0.5, hiss, ask.harmonics));
        let loud = env * (seconds / 0.000_3).min(1.0) * (0.35 + 0.65 * ask.accent);
        [self.ends(0, out * loud, ask.hit) * 0.9, self.ends(1, aux * loud, ask.hit) * 0.9]
    }
}

/// From an organ over strings to something thin.
fn instrument(t: f32, step: f32, morph: f32) -> f32 {
    let organ = sine(t) * 0.7 + sine(2.0 * t) * 0.35 + if step < 0.1 { sine(4.0 * t) * 0.2 } else { 0.0 };
    if morph < 0.4 {
        lerp(organ, saw(t, step), morph / 0.4)
    } else {
        lerp(saw(t, step), pulse(t, step, lerp(0.5, 0.08, morph)), (morph - 0.4) / 0.6)
    }
}
