//! How two ears hear a sound from somewhere, measured on a person (`data/head.py` says where from), and a line that
//! delays by an amount that may move.

use super::{between, memory};
use lp_graph::CHUNK;

/// Metres in a second.
pub const SOUND: f32 = 343.0;
/// Half of the way from ear to ear, in metres.
const EAR: f32 = 0.0875;
/// What sits in front of each answer, in samples of the measurement, so that another rate can have it too.
const LEAD: f64 = 8.0;
/// Points that one direction is made of.
const NEAR: usize = 4;
/// This quickly a delay goes to where it should be.
const MOVE_SECONDS: f32 = 0.06;

static DATA: &[u8] = include_bytes!("../../data/head.bin");

/// The answers of the right ear at one rate. The left one is its mirror.
pub struct Head {
    at: Vec<[f32; 3]>,
    answers: Vec<f32>,
    pub taps: usize,
}

impl Head {
    /// Takes a while and memory.
    pub fn new(rate: f32) -> Self {
        let short = |at: usize| f64::from(i16::from_le_bytes([DATA[at], DATA[at + 1]]));
        let whole = |at: usize| u16::from_le_bytes([DATA[at], DATA[at + 1]]) as usize;
        let (points, long) = (whole(4), whole(6));
        let measured = f64::from(u32::from_le_bytes([DATA[8], DATA[9], DATA[10], DATA[11]]));
        let step = measured / f64::from(rate);
        let taps = ((long as f64 + LEAD) / step).ceil() as usize;
        let mut head = Self { at: Vec::with_capacity(points), answers: Vec::with_capacity(points * taps), taps };
        const SIDE: f64 = 16.0;
        // How much of each measured sample is in each of ours.
        let parts: Vec<(usize, Vec<f64>)> = (0..taps)
            .map(|i| {
                let here = i as f64 * step - LEAD;
                let first = (here - SIDE).ceil().max(0.0) as usize;
                let last = ((here + SIDE).floor().max(-1.0) + 1.0) as usize;
                let part = |k: usize| {
                    let x = here - k as f64;
                    let sinc = if x.abs() < 1e-9 { 1.0 } else { (x * std::f64::consts::PI).sin() / (x * std::f64::consts::PI) };
                    sinc * (0.5 + 0.5 * (x / SIDE * std::f64::consts::PI).cos()) * step
                };
                (first, (first..last.min(long).max(first)).map(part).collect())
            })
            .collect();
        for point in 0..points {
            let from = 12 + point * (3 + long) * 2;
            head.at.push(std::array::from_fn(|k| (short(from + 2 * k) / 32767.0) as f32));
            let answer = from + 6;
            head.answers.extend(parts.iter().map(|(first, parts)| {
                parts.iter().enumerate().map(|(k, part)| part * short(answer + 2 * (first + k)) / 8192.0).sum::<f64>() as f32
            }));
        }
        head
    }

    /// The answers of the left and of the right ear to a sound from there: right, up and to the back, 1 long.
    pub fn hear(&self, [x, y, z]: [f32; 3], to: [&mut [f32]; 2]) {
        for (side, to) in [-1.0, 1.0].into_iter().zip(to) {
            self.right(&[x * side, y, z], to);
        }
    }

    fn right(&self, from: &[f32; 3], to: &mut [f32]) {
        // The nearest ones, and the one behind them that says how far they reach.
        let mut near = [(f32::MAX, 0usize); NEAR + 1];
        for (i, at) in self.at.iter().enumerate() {
            let far = (0..3).map(|k| (at[k] - from[k]).powi(2)).sum::<f32>().sqrt();
            if far < near[NEAR].0 {
                near[NEAR] = (far, i);
                let mut place = NEAR;
                while place > 0 && near[place].0 < near[place - 1].0 {
                    near.swap(place, place - 1);
                    place -= 1;
                }
            }
        }
        let reach = near[NEAR].0;
        let weights: [f32; NEAR] = std::array::from_fn(|i| ((reach - near[i].0).max(1e-6) / (reach * near[i].0.max(1e-4))).powi(2));
        let all: f32 = weights.iter().sum();
        to.fill(0.0);
        for (weight, (_, point)) in weights.iter().zip(near) {
            let answer = &self.answers[point * self.taps..][..self.taps];
            to.iter_mut().zip(answer).for_each(|(to, a)| *to += a * weight / all);
        }
    }
}

/// How much later than in the middle of the head a sound from there is in the left and the right ear, in seconds.
/// Always the same on top, so that neither is early.
pub fn late([x, ..]: [f32; 3]) -> [f32; 2] {
    let x = x.clamp(-1.0, 1.0);
    let half = EAR / SOUND * (x.asin() + x) / 2.0;
    let most = EAR / SOUND * (std::f32::consts::FRAC_PI_2 + 1.0) / 2.0;
    [most + half, most - half]
}

/// Keeps the last samples of a sound.
pub struct Past {
    all: Vec<f32>,
    at: usize,
}

impl Past {
    pub fn new(seconds: f32, rate: f32) -> Self {
        let long = ((seconds * rate) as usize + CHUNK + 8).next_power_of_two();
        Self { all: memory(long, 0.0), at: 0 }
    }
    pub fn write(&mut self, sound: &[f32]) {
        let mask = self.all.len() - 1;
        for s in sound {
            self.all[self.at & mask] = *s;
            self.at = self.at.wrapping_add(1);
        }
    }
    /// Adds what was written `late` samples before each of the last `to.len()` samples, times a gain. Both go along a
    /// straight line.
    pub fn read(&self, late: [f32; 2], gain: [f32; 2], to: &mut [f32]) {
        let mask = self.all.len() - 1;
        let frames = to.len();
        let most = (self.all.len() - frames - 4) as f32;
        let first = self.at.wrapping_sub(frames);
        let each = 1.0 / frames as f32;
        if late[0] == late[1] && late[0].fract() == 0.0 {
            let back = late[0].clamp(0.0, most) as usize;
            for (i, to) in to.iter_mut().enumerate() {
                let gain = gain[0] + (gain[1] - gain[0]) * (i + 1) as f32 * each;
                *to += self.all[first.wrapping_add(i).wrapping_sub(back) & mask] * gain;
            }
            return;
        }
        for (i, to) in to.iter_mut().enumerate() {
            let way = (i + 1) as f32 * each;
            let late = (late[0] + (late[1] - late[0]) * way).clamp(0.0, most);
            let back = late as usize;
            let here = |more: isize| {
                // Nothing is newer than the last sample.
                let back = (back as isize + more).max(i as isize + 1 - frames as isize);
                self.all[first.wrapping_add(i).wrapping_add_signed(-back) & mask]
            };
            *to += between([here(-1), here(0), here(1), here(2)], late.fract()) * (gain[0] + (gain[1] - gain[0]) * way);
        }
    }
    pub fn clear(&mut self) {
        self.all.fill(0.0);
    }
}

/// A delay that goes gently to where it should be, and rests at whole samples, where nothing is lost of the sound.
#[derive(Clone, Copy, Default)]
pub struct Late(Option<f32>);

impl Late {
    pub fn step(&mut self, seconds: f32, rate: f32, frames: usize) -> [f32; 2] {
        let wanted = (seconds * rate).round();
        let from = self.0.unwrap_or(wanted);
        let mut to = from + (wanted - from) * (1.0 - (-(frames as f32) / (MOVE_SECONDS * rate)).exp());
        if (to - wanted).abs() < 0.01 {
            to = wanted;
        }
        self.0 = Some(to);
        [from, to]
    }
}

/// Two ears that hear one sound from one direction.
pub struct Ears {
    /// The sound, newest last, with what the answers reach back to in front.
    sound: Vec<f32>,
    /// Two answers, and the two that they come from.
    now: Vec<f32>,
    before: Vec<f32>,
    from: Option<[f32; 3]>,
    moves: bool,
    /// Chunks since there was something to hear.
    quiet: usize,
}

impl Ears {
    pub fn new(head: &Head) -> Self {
        Self { sound: memory(head.taps + CHUNK, 0.0), now: memory(2 * head.taps, 0.0), before: memory(2 * head.taps, 0.0), from: None, moves: false, quiet: usize::MAX }
    }
    /// Where the sound is now.
    pub fn turn(&mut self, head: &Head, from: [f32; 3]) {
        self.moves = self.from.is_some_and(|f| f != from);
        if self.moves {
            std::mem::swap(&mut self.now, &mut self.before);
        }
        if self.moves || self.from.is_none() {
            let (left, right) = self.now.split_at_mut(head.taps);
            head.hear(from, [left, right]);
        }
        self.from = Some(from);
    }
    /// Writes what each ear hears. False when that is nothing.
    pub fn hear(&mut self, sound: &[f32], to: [&mut [f32]; 2]) -> bool {
        let (taps, frames) = (self.now.len() / 2, sound.len());
        self.quiet = if sound.iter().all(|s| *s == 0.0) { self.quiet.saturating_add(1) } else { 0 };
        if self.quiet.saturating_mul(frames) > taps + CHUNK {
            return false;
        }
        self.sound.copy_within(frames.., 0);
        let end = self.sound.len() - frames;
        self.sound[end..].copy_from_slice(sound);
        for (ear, to) in to.into_iter().enumerate() {
            to.fill(0.0);
            self.answer(&self.now[ear * taps..][..taps], to);
            if self.moves {
                let mut old = [0.0; CHUNK];
                self.answer(&self.before[ear * taps..][..taps], &mut old[..frames]);
                for (i, (to, old)) in to.iter_mut().zip(old).enumerate() {
                    *to = old + (*to - old) * ((i + 1) as f32 / frames as f32);
                }
            }
        }
        true
    }
    /// Eight taps at a time for a whole chunk, which the compiler makes wide steps of.
    fn answer(&self, answer: &[f32], to: &mut [f32]) {
        const TAPS: usize = 8;
        let end = self.sound.len() - to.len();
        let (eights, rest) = answer.as_chunks::<TAPS>();
        let mut whole = [0.0f32; CHUNK];
        if to.len() == CHUNK {
            for (k, taps) in eights.iter().enumerate() {
                // From the oldest that this tap needs to the newest.
                let sound = &self.sound[end - k * TAPS - (TAPS - 1)..][..CHUNK + TAPS - 1];
                for (i, to) in whole.iter_mut().enumerate() {
                    let s: &[f32; TAPS] = sound[i..i + TAPS].try_into().unwrap_or(&[0.0; TAPS]);
                    *to += s[7] * taps[0] + s[6] * taps[1] + s[5] * taps[2] + s[4] * taps[3] + s[3] * taps[4] + s[2] * taps[5] + s[1] * taps[6] + s[0] * taps[7];
                }
            }
            to.iter_mut().zip(whole).for_each(|(to, s)| *to += s);
        }
        let done = if to.len() == CHUNK { eights.len() * TAPS } else { 0 };
        let rest = if done > 0 { rest } else { answer };
        for (k, a) in rest.iter().enumerate() {
            let sound = &self.sound[end - done - k..][..to.len()];
            to.iter_mut().zip(sound).for_each(|(to, s)| *to += s * a);
        }
    }
    pub fn forget(&mut self) {
        self.sound.fill(0.0);
        (self.from, self.quiet) = (None, usize::MAX);
    }
}
