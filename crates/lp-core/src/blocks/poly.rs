//! A whole synthesizer that plays chords: up to sixteen voices, each with two
//! oscillators, a filter and an envelope of its own.
//!
//! The waves are those of the Oscillator, and the filter is that of the Filter,
//! without its drive. The place of the filter is worked out at every eighth
//! sample, with a straight line in between.

use super::envelope::{PAST_END, PAST_TOP, left};
use super::midi_in::glide;
use super::modular::{MIDDLE_C, SWING, port};
use super::noise::Dice;
use super::oscillator::{blamp, blep};
use super::{both, amplitude, linear, log, lowest};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::{PI, TAU};
use std::sync::Arc;

pub struct Poly;

pub const VOICES: usize = 16;
const TIMES: (f64, f64) = (0.001, 10.0);
/// From 4 on it sings.
const FEEDBACK: f32 = 4.1;
/// How much of the bass that resonance takes away is given back.
const BASS: f32 = 0.5;
/// How far the envelope opens the filter at 100 %, in octaves.
const OPENS: f32 = 6.0;
/// One voice, so that a chord of four is about as loud as an oscillator.
const EACH: f32 = 0.5;
/// What the softest key is, against the hardest.
const SOFTEST: f32 = 0.15;
/// Semitones at either end of the pitch strip, and what the whole wheel sways by.
const BEND: f32 = 2.0;
const SWAY: f32 = 0.5;
const SWAYS: f32 = 5.5;
const SMOOTH_SECONDS: f32 = 0.005;
/// Samples from one place of the filter to the next.
const STRIDE: usize = 8;
/// Below this nobody hears the end of a note.
const SILENT: f32 = 1e-5;
const MIDDLE: f32 = 60.0;

const SHAPE: usize = 0;
const WIDTH: usize = 1;
const SECOND: usize = 2;
const DETUNE: usize = 3;
const BLEND: usize = 4;
const NOISE: usize = 5;
const CUTOFF: usize = 6;
const RESONANCE: usize = 7;
const AMOUNT: usize = 8;
const TRACK: usize = 9;
const ATTACK: usize = 10;
const DECAY: usize = 11;
const SUSTAIN: usize = 12;
const RELEASE: usize = 13;
const GLIDE: usize = 14;
const COUNT: usize = 15;
const SPREAD: usize = 16;
const LEVEL: usize = 17;

fn params() -> Vec<Param> {
    let share = |id: &str, title: &str, default: f64| linear(id, title, Unit::Percent, (0.0, 100.0), default);
    vec![
        linear("shape", "Shape", Unit::None, (0.0, 3.0), 2.0),
        linear("width", "Width", Unit::Percent, (5.0, 95.0), 50.0),
        linear("second", "Second", Unit::None, (-24.0, 24.0), 0.0),
        linear("detune", "Detune", Unit::None, (0.0, 50.0), 8.0),
        share("blend", "Blend", 50.0),
        share("noise", "Noise", 0.0),
        log("cutoff", "Cutoff", Unit::Hertz, (20.0, 20_000.0), 900.0),
        share("resonance", "Reso", 20.0),
        linear("amount", "Env", Unit::Percent, (-100.0, 100.0), 40.0),
        share("track", "Track", 50.0),
        log("attack", "Attack", Unit::Seconds, TIMES, 0.005),
        log("decay", "Decay", Unit::Seconds, TIMES, 0.6),
        share("sustain", "Sustain", 50.0),
        log("release", "Release", Unit::Seconds, TIMES, 0.4),
        glide(),
        linear("voices", "Voices", Unit::None, (1.0, VOICES as f64), 8.0),
        share("spread", "Spread", 40.0),
        lowest(linear("level", "Level", Unit::Decibels, (-36.0, 12.0), 0.0), "Off"),
    ]
}

impl KindOf for Poly {
    fn kind(&self) -> Kind {
        super::modular::module("poly", "Poly Synth", vec![port("midi", "MIDI", Direction::In, Signal::Midi), port("out", "Out", Direction::Out, Signal::Audio)], params())
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Voiced(params()))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Voiced(Vec<Param>);

impl Effect for Voiced {
    fn params(&self) -> &[Param] {
        &self.0
    }
    fn inputs(&self) -> usize {
        0
    }
    fn outputs(&self) -> usize {
        1
    }
    fn midi_inputs(&self) -> usize {
        1
    }
    fn width(&self, _: usize, _: &[usize]) -> usize {
        2
    }
    fn trace(&self) -> usize {
        2 * VOICES
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Choir::new(rate))
    }
}

#[derive(Clone, Copy, Default)]
struct Voice {
    key: u8,
    velocity: f32,
    /// A finger is on it, or the pedal holds it.
    down: bool,
    held: bool,
    climbs: bool,
    level: f32,
    /// Semitones from middle C, on its way from the note before.
    pitch: f32,
    phases: [f64; 2],
    stages: [f32; 4],
    /// The place of the filter at the last stride.
    g: f32,
    /// When it began or was let go. The one that waits longest is taken first.
    since: u32,
}

impl Voice {
    fn open(&self) -> bool {
        self.down || self.held
    }
    fn sounds(&self) -> bool {
        self.open() || self.level > SILENT
    }
}

struct Choir {
    rate: f32,
    voices: [Voice; VOICES],
    clock: u32,
    pedal: bool,
    /// The note that was played last, for the glide.
    last: Option<f32>,
    bend: (f32, f32),
    wheel: (f32, f32),
    sway: f32,
    dice: Dice,
}

/// All that is the same for every voice in one stretch.
struct Shared {
    shape: f32,
    width: f32,
    second: f32,
    blend: f32,
    noise: f32,
    cutoff: f32,
    feedback: f32,
    amount: f32,
    track: f32,
    up: f32,
    fall: f32,
    sustain: f32,
    out: f32,
    way: f32,
    /// What the strip and the wheel add, in semitones.
    moved: f32,
}

/// Sine, triangle, saw and pulse, and everything between two neighbours.
fn wave(shape: f32, t: f32, step: f32, width: f32) -> f32 {
    let behind = |by: f32| (t + by).rem_euclid(1.0).min(0.999_999_9);
    let one = |which: usize| match which {
        0 => (TAU * t).sin(),
        1 => 1.0 - 4.0 * (behind(0.25) - 0.5).abs() + 8.0 * step * (blamp(behind(0.25), step) - blamp(behind(0.75), step)),
        2 => 2.0 * t - 1.0 - blep(t, step),
        _ => (if t < width { 1.0 } else { -1.0 }) + blep(t, step) - blep(behind(1.0 - width), step) - (2.0 * width - 1.0),
    };
    let lower = (shape as usize).min(2);
    let part = shape - lower as f32;
    let mut sum = 0.0;
    if part < 1.0 {
        sum += one(lower) * (1.0 - part);
    }
    if part > 0.0 {
        sum += one(lower + 1) * part;
    }
    sum
}

impl Choir {
    fn new(rate: f32) -> Self {
        Self { rate, voices: [Voice::default(); VOICES], clock: 0, pedal: false, last: None, bend: (0.0, 0.0), wheel: (0.0, 0.0), sway: 0.0, dice: Dice::default() }
    }

    fn press(&mut self, key: u8, velocity: u8, count: usize, glides: bool) {
        self.clock = self.clock.wrapping_add(1);
        let clock = self.clock;
        // The same key again, then one that is silent, then one that was let go, and at last the oldest.
        let rank = |v: &Voice| if v.sounds() && v.key == key { 0 } else if !v.sounds() { 1 } else if !v.open() { 2 } else { 3 };
        let Some(voice) = self.voices[..count].iter_mut().min_by_key(|v| (rank(v), std::cmp::Reverse(clock.wrapping_sub(v.since)))) else { return };
        let pitch = f32::from(key) - MIDDLE;
        if !voice.sounds() {
            *voice = Voice { phases: voice.phases, ..Voice::default() };
        }
        voice.pitch = self.last.filter(|_| glides).unwrap_or(pitch);
        (voice.key, voice.velocity) = (key, f32::from(velocity) / 127.0);
        (voice.down, voice.held, voice.climbs, voice.since) = (true, false, true, clock);
        self.last = Some(pitch);
    }

    fn hear(&mut self, [status, first, second]: [u8; 3], count: usize, glides: bool) {
        let (first, second) = (first & 0x7F, second & 0x7F);
        match status & 0xF0 {
            0x90 if second > 0 => self.press(first, second, count, glides),
            0x80 | 0x90 => {
                self.clock = self.clock.wrapping_add(1);
                for voice in self.voices.iter_mut().filter(|v| v.down && v.key == first) {
                    (voice.down, voice.held, voice.since) = (false, self.pedal, self.clock);
                }
            }
            0xB0 => match first {
                1 => self.wheel.1 = f32::from(second) / 127.0,
                64 => {
                    self.pedal = second >= 64;
                    if !self.pedal {
                        self.voices.iter_mut().for_each(|v| v.held = false);
                    }
                }
                120 | 123 => self.voices.iter_mut().for_each(|v| (v.down, v.held) = (false, false)),
                _ => {}
            },
            0xE0 => self.bend.1 = ((i32::from(second) << 7 | i32::from(first)) - 8192) as f32 / 8192.0 * BEND,
            _ => {}
        }
    }

    /// Adds all voices to these samples.
    fn sound(&mut self, s: &Shared, spread: f32, to: &mut [[f32; CHUNK]; 2], from: usize, until: usize) {
        let frames = until - from;
        for (place, voice) in self.voices.iter_mut().enumerate() {
            if !voice.sounds() {
                continue;
            }
            // One to the left and one to the right, and the later ones nearer to the middle.
            let side = if place % 2 == 0 { -1.0 } else { 1.0 } * (1.0 - (place / 2) as f32 / 8.0) * spread;
            let angle = (side + 1.0) * PI / 4.0;
            let loud = EACH * std::f32::consts::SQRT_2 * (SOFTEST + (1.0 - SOFTEST) * voice.velocity * voice.velocity);
            let (left, right) = (angle.cos() * loud, angle.sin() * loud);
            let aim = f32::from(voice.key) - MIDDLE;
            let mut steps = [0.0f32; 2];
            let (mut g, mut slope) = (voice.g, 0.0);
            for i in 0..frames {
                if i % STRIDE == 0 {
                    voice.pitch += (aim - voice.pitch) * s.way;
                    let tuned = voice.pitch + s.moved;
                    for (step, more) in steps.iter_mut().zip([0.0, s.second]) {
                        *step = (MIDDLE_C as f32 * ((tuned + more) / 12.0).exp2() / self.rate).min(0.45);
                    }
                    let octaves = tuned / 12.0 * s.track + voice.level * s.amount * (0.5 + 0.5 * voice.velocity);
                    let hertz = (s.cutoff * octaves.exp2()).clamp(10.0, self.rate.min(50_000.0) * 0.45);
                    let t = (PI * hertz / self.rate).tan();
                    let next = t / (1.0 + t);
                    if voice.g == 0.0 {
                        g = next;
                    }
                    slope = (next - g) / STRIDE.min(frames - i) as f32;
                    voice.g = next;
                }
                g += slope;
                // As in the Envelope.
                if !voice.open() {
                    voice.climbs = false;
                    voice.level = (-PAST_END + (voice.level + PAST_END) * s.out).max(0.0);
                } else if voice.climbs {
                    voice.level = 1.0 + PAST_TOP + (voice.level - 1.0 - PAST_TOP) * s.up;
                    if voice.level >= 1.0 {
                        (voice.level, voice.climbs) = (1.0, false);
                    }
                } else if voice.level > s.sustain {
                    let aim = s.sustain - PAST_END;
                    voice.level = (aim + (voice.level - aim) * s.fall).max(s.sustain);
                } else {
                    voice.level += (s.sustain - voice.level) * (1.0 - s.fall);
                }
                let mut x = 0.0;
                if s.blend < 1.0 {
                    x += wave(s.shape, voice.phases[0] as f32, steps[0], s.width) * (1.0 - s.blend);
                }
                if s.blend > 0.0 {
                    x += wave(s.shape, voice.phases[1] as f32, steps[1], s.width) * s.blend;
                }
                if s.noise > 0.0 {
                    x += self.dice.roll() * s.noise;
                }
                for (phase, step) in voice.phases.iter_mut().zip(steps) {
                    *phase = (*phase + f64::from(step)).fract();
                }
                let k = s.feedback;
                let rest = voice.stages.iter().fold(0.0, |sum, s| sum * g + s * (1.0 - g));
                let mut y = ((x * SWING * (1.0 + k * BASS) - k * rest) / (1.0 + k * g * g * g * g)).tanh();
                for stage in &mut voice.stages {
                    let v = (y - *stage) * g;
                    y = v + *stage;
                    *stage = y + v;
                }
                let sample = y * voice.level;
                to[0][from + i] += sample * left;
                to[1][from + i] += sample * right;
            }
            if voice.stages.iter().any(|s| !s.is_finite()) || !voice.sounds() {
                *voice = Voice { since: voice.since, ..Voice::default() };
            }
        }
    }
}

impl Processor for Choir {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let rate = self.rate;
        let count = (values[COUNT].to.round() as usize).clamp(1, VOICES);
        // Fewer than before: the others end.
        self.voices[count..].iter_mut().for_each(|v| (v.down, v.held) = (false, false));
        let seconds = values[GLIDE].to;
        let smooth = 1.0 - (-(frames as f32) / (SMOOTH_SECONDS * rate)).exp();
        self.bend.0 += (self.bend.1 - self.bend.0) * smooth;
        self.wheel.0 += (self.wheel.1 - self.wheel.0) * smooth;
        self.sway = (self.sway + SWAYS * frames as f32 / rate).fract();
        let share = |param: usize| values[param].to / 100.0;
        let shared = Shared {
            shape: values[SHAPE].to.clamp(0.0, 3.0),
            width: share(WIDTH).clamp(0.05, 0.95),
            second: values[SECOND].to.round() + values[DETUNE].to / 100.0,
            blend: share(BLEND),
            noise: share(NOISE),
            cutoff: values[CUTOFF].to,
            feedback: share(RESONANCE) * FEEDBACK,
            amount: share(AMOUNT) * OPENS,
            track: share(TRACK),
            up: left(values[ATTACK].to, rate, PAST_TOP),
            fall: left(values[DECAY].to, rate, PAST_END),
            sustain: share(SUSTAIN),
            out: left(values[RELEASE].to, rate, PAST_END),
            way: if seconds > 0.0 { 1.0 - (0.01f32.ln() * STRIDE as f32 / (seconds * rate)).exp() } else { 1.0 },
            moved: self.bend.0 + self.wheel.0 * SWAY * (TAU * self.sway).sin(),
        };
        let mut all = [[0.0f32; CHUNK]; 2];
        let mut at = 0;
        // Between two messages, and after the last.
        for message in inputs.midi(0).iter().map(Some).chain([None]) {
            let next = message.map_or(frames, |m| (m.at as usize).clamp(at, frames));
            if next > at {
                self.sound(&shared, share(SPREAD), &mut all, at, next);
            }
            at = next;
            if let Some(message) = message {
                self.hear(message.bytes, count, seconds > 0.0);
            }
        }
        let level = both(values[LEVEL], |d| if d <= -36.0 { 0.0 } else { amplitude(d) });
        for (channel, from) in all.iter().enumerate() {
            outputs.get(0, channel).iter_mut().zip(from).enumerate().for_each(|(i, (to, from))| *to = from * level.at(i, frames));
        }
    }

    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }

    /// For each voice its note, or -1, and how loud it is.
    fn trace(&self, to: &[AtomicF32]) {
        for (to, voice) in to.as_chunks::<2>().0.iter().zip(&self.voices) {
            to[0].store(if voice.sounds() { MIDDLE + voice.pitch } else { -1.0 });
            to[1].store(voice.level * voice.velocity.sqrt());
        }
    }
}
