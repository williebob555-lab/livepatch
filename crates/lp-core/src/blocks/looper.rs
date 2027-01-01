//! Records what comes in and plays it round and round, with more on top of it.
//!
//! The first time that Record is on makes the loop, as long as it was on. After
//! that it adds to what is there. Clear empties it, whichever way it turns.
//!
//! One head goes along the loop. Whenever it has to jump, a second one starts at
//! the new place and the two fade into each other, for playing and for recording.

use super::modular::module;
use super::{jack, linear, memory, shares, switch, is_on};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Looper;

/// In seconds, and the shortest loop or part of one.
const LONGEST: f32 = 60.0;
const SHORTEST: f32 = 0.02;
/// How long the two heads take to fade into each other.
const JUMP: f32 = 0.004;
/// How long it takes for the loop to come in and go out.
const OPEN: f32 = 0.002;
/// Tape speed in percent. Below 0 it runs backwards.
const SPEEDS: (f64, f64) = (-200.0, 200.0);
/// Slower than this share of the usual speed it gets quieter, and it is silent when it stands.
const SLOW: f32 = 0.02;

const START: usize = 0;
const END: usize = 1;
const SPEED: usize = 2;
const KEEP: usize = 3;
const MIX: usize = 4;
const RECORD: usize = 5;
const PLAY: usize = 6;
const CLEAR: usize = 7;

/// The picture of the loop: what it does (see `State`), where the head is as a share of the whole, how many seconds it has, and
/// then the loudest sample in each of these parts.
const BARS: usize = 128;
const HEAD: usize = 3;
#[derive(Clone, Copy)]
enum State {
    Empty = 0,
    Stopped = 1,
    Playing = 2,
    Recording = 3,
    Adding = 4,
}

impl KindOf for Looper {
    fn kind(&self) -> Kind {
        module("looper", "Looper", vec![jack("in", Direction::In), jack("out", Direction::Out)], vec![
            linear("start", "Start", Unit::Percent, (0.0, 100.0), 0.0),
            linear("end", "End", Unit::Percent, (0.0, 100.0), 100.0),
            linear("speed", "Speed", Unit::Percent, SPEEDS, 100.0),
            linear("keep", "Keep", Unit::Percent, (0.0, 100.0), 100.0),
            linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 50.0),
            switch("record", "Record"),
            Param { default: 1.0, ..switch("play", "Play") },
            switch("clear", "Clear"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Tape { params: self.kind().params })
    }
    fn sounds_alone(&self) -> bool {
        true
    }
}

struct Tape {
    params: Vec<Param>,
}

impl Effect for Tape {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        1
    }
    /// Always stereo. With the width of its cable it would be another one, with an
    /// empty tape, as soon as that cable is pulled.
    fn takes(&self, _: usize, _: usize) -> usize {
        2
    }
    fn trace(&self) -> usize {
        HEAD + BARS
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let frames = |seconds: f32| (seconds * rate) as usize;
        let around = 4 * frames(JUMP) + 8;
        Box::new(Looping {
            rate,
            around,
            tape: memory(frames(LONGEST) + 2 * around, [0.0; 2]),
            before: memory(around, [0.0; 2]),
            before_at: 0,
            longest: frames(LONGEST),
            shortest: frames(SHORTEST),
            long: 0,
            written: 0,
            recording: false,
            behind: 0,
            now: Head::default(),
            old: None,
            clear: None,
            heard: 0.0,
            adding: 0.0,
            bars: [0.0; BARS],
            bar: 1,
            loudest: 0.0,
            in_bar: usize::MAX,
        })
    }
}

#[derive(Default, Clone, Copy)]
struct Head {
    at: f64,
    /// How much of it is heard while the two fade.
    share: f32,
}

struct Looping {
    rate: f32,
    /// Frames in front of the loop and behind it. The heads go there while they fade.
    around: usize,
    /// Frame 0 of the loop is at `around`.
    tape: Vec<[f32; 2]>,
    /// The last sounds before a recording, so that the loop also has what led up to it.
    before: Vec<[f32; 2]>,
    before_at: usize,
    longest: usize,
    shortest: usize,
    /// Frames of the loop. 0 as long as there is none.
    long: usize,
    /// Frames of the first recording so far.
    written: usize,
    recording: bool,
    /// Frames still to be recorded behind the end.
    behind: usize,
    now: Head,
    old: Option<Head>,
    /// Which way the switch was, once it is known.
    clear: Option<bool>,
    /// How far the loop is open, and the recording on top of it.
    heard: f32,
    adding: f32,
    bars: [f32; BARS],
    /// Frames in each bar.
    bar: usize,
    /// In the part that the head is in, while it adds something, and which part that is.
    loudest: f32,
    in_bar: usize,
}

/// Never more than twice full level, so that many layers can pile up without harm.
fn bend(x: f32) -> f32 {
    if x.abs() <= 1.0 { x } else { x.signum() * (1.0 + (x.abs() - 1.0).tanh()) }
}

impl Looping {
    fn empty(&mut self) {
        (self.long, self.written, self.recording, self.behind) = (0, 0, false, 0);
        (self.now, self.old) = (Head::default(), None);
        (self.bars, self.bar, self.in_bar) = ([0.0; BARS], 1, usize::MAX);
        (self.heard, self.adding) = (0.0, 0.0);
    }

    fn begin(&mut self) {
        self.recording = true;
        self.written = 0;
        for i in 0..self.around {
            self.tape[i] = self.before[(self.before_at + i) % self.around];
        }
    }

    fn finish(&mut self) {
        (self.long, self.recording, self.behind) = (self.written, false, self.around);
        (self.now, self.old) = (Head { at: 0.0, share: 1.0 }, None);
    }

    fn show(&mut self, frame: usize, level: f32) {
        while frame / self.bar >= BARS {
            // Twice as much in each.
            for i in 0..BARS {
                self.bars[i] = if 2 * i < BARS { self.bars[2 * i].max(self.bars[2 * i + 1]) } else { 0.0 };
            }
            self.bar *= 2;
        }
        let bar = &mut self.bars[frame / self.bar];
        *bar = bar.max(level);
    }

    /// Moves on by one frame, and says whether it jumped. `from` and `to` are the ends of the part that is played.
    fn step(&mut self, speed: f64, from: f64, to: f64) -> bool {
        let fade = (JUMP * self.rate).min((to - from) as f32 / 4.0).max(1.0);
        let near = fade as f64 * speed.abs();
        // The heads can be this far outside while they fade.
        let slack = 2.0 * (JUMP * self.rate) as f64 + 2.0;
        let left = if speed >= 0.0 { to - self.now.at } else { self.now.at - from };
        let wrong = if speed >= 0.0 { self.now.at < from - slack } else { self.now.at > to + slack };
        let jumps = self.old.is_none() && (left <= near || wrong);
        if jumps {
            // It comes to the other end just as this one leaves here, so a round is exactly as long as the part.
            let short = if wrong { 0.0 } else { left.clamp(0.0, near) };
            let at = if speed >= 0.0 { from - short } else { to + short };
            self.old = Some(Head { share: 1.0, ..self.now });
            self.now = Head { at, share: 0.0 };
        }
        self.now.at += speed;
        if let Some(old) = &mut self.old {
            old.at += speed;
            self.now.share = (self.now.share + 1.0 / fade).min(1.0);
            old.share = 1.0 - self.now.share;
            if old.share == 0.0 {
                self.old = None;
            }
        }
        jumps
    }

    fn read(&self, head: &Head) -> [f32; 2] {
        let place = head.at + self.around as f64;
        let whole = place.floor();
        let at = |k: isize| self.tape.get((whole as isize + k) as usize).copied().unwrap_or_default();
        let [a, b, c, d] = [at(-1), at(0), at(1), at(2)];
        let t = (place - whole) as f32;
        [0, 1].map(|side| super::between([a[side], b[side], c[side], d[side]], t) * head.share)
    }

    /// Puts sound where the head is. At another speed than the usual one, it is spread over the frames that it goes by.
    fn add(&mut self, head: Head, speed: f64, sound: [f32; 2]) {
        let wide = speed.abs().max(1.0);
        let place = head.at + self.around as f64;
        let first = (place - wide).ceil().max(0.0) as usize;
        let last = (place + wide).floor().max(0.0) as usize;
        let share = (speed.abs() / wide) as f32 * head.share;
        for i in first..=last.min(self.tape.len() - 1) {
            let part = share * (1.0 - (i as f64 - place).abs() / wide) as f32;
            for side in 0..2 {
                self.tape[i][side] = bend(self.tape[i][side] + sound[side] * part);
            }
        }
    }

    /// What is there fades by `keep` once, as the head goes from `was` to where it is.
    fn wear(&mut self, was: f64, keep: f32) {
        let (low, high) = if was < self.now.at { (was, self.now.at) } else { (self.now.at, was) };
        let (low, high) = (low.floor() + 1.0, high.floor());
        let mut i = low;
        while i <= high {
            let at = i + self.around as f64;
            if at >= 0.0 && (at as usize) < self.tape.len() {
                let share = 1.0 + (keep - 1.0) * self.adding * self.now.share;
                self.tape[at as usize].iter_mut().for_each(|s| *s *= share);
            }
            i += 1.0;
        }
    }

    /// While something is added, the picture is made anew part by part.
    fn look(&mut self) {
        let place = self.now.at;
        if place < 0.0 || place >= self.long as f64 {
            return;
        }
        let frame = self.tape[place as usize + self.around];
        let level = frame[0].abs().max(frame[1].abs());
        let bar = (place as usize / self.bar).min(BARS - 1);
        if bar != self.in_bar {
            // The one it comes from was gone through from its edge, unless this has only begun.
            if self.in_bar < BARS {
                self.bars[self.in_bar] = self.loudest;
            }
            self.loudest = if self.in_bar == usize::MAX { self.bars[bar] } else { 0.0 };
            self.in_bar = bar;
        }
        self.loudest = self.loudest.max(level);
        self.bars[bar] = self.bars[bar].max(level);
    }
}

impl Processor for Looping {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let clear = is_on(values[CLEAR]);
        if self.clear.is_some_and(|was| was != clear) {
            self.empty();
        }
        self.clear = Some(clear);
        let (record, play) = (is_on(values[RECORD]), is_on(values[PLAY]));
        let (dry, wet) = shares(values[MIX]);
        let open = 1.0 / (OPEN * self.rate);
        let (inputs, mut outputs) = io.split();
        let mut sound = [[0.0f32; CHUNK]; 2];
        #[allow(clippy::needless_range_loop, reason = "it is the same frame of everything")]
        for i in 0..frames {
            let input = [0, 1].map(|side| {
                let sample = inputs.get(0, side)[i];
                if sample.is_finite() { sample } else { 0.0 }
            });
            if self.long == 0 && record && !self.recording {
                self.begin();
            }
            self.before[self.before_at] = input;
            self.before_at = (self.before_at + 1) % self.around;
            if self.long == 0 {
                if self.recording {
                    let at = self.written;
                    self.tape[self.around + at] = input;
                    self.show(at, input[0].abs().max(input[1].abs()));
                    self.written += 1;
                    if self.written >= self.longest || (!record && self.written >= self.shortest) {
                        self.finish();
                    }
                }
                continue;
            }
            if self.behind > 0 {
                let at = self.around + self.long + (self.around - self.behind);
                self.tape[at] = input;
                self.behind -= 1;
            }
            let towards = |now: f32, on: bool| if on { (now + open).min(1.0) } else { (now - open).max(0.0) };
            self.heard = towards(self.heard, play);
            self.adding = towards(self.adding, record);
            if self.heard == 0.0 && self.adding == 0.0 {
                // From the start again next time.
                self.stop(values, i, frames);
                continue;
            }
            let speed = (values[SPEED].at(i, frames) / 100.0) as f64;
            let (from, to) = self.part(values, i, frames);
            let loud = (speed.abs() as f32 / SLOW).min(1.0) * self.heard;
            let mut played = self.read(&self.now);
            if let Some(old) = &self.old {
                let more = self.read(old);
                played = [played[0] + more[0], played[1] + more[1]];
            }
            for side in 0..2 {
                sound[side][i] = played[side] * loud;
            }
            if self.adding > 0.0 {
                let input = input.map(|s| s * self.adding);
                let (now, old) = (self.now, self.old);
                self.add(now, speed, input);
                if let Some(old) = old {
                    self.add(old, speed, input);
                }
                self.look();
                let was = self.now.at;
                if !self.step(speed, from, to) {
                    self.wear(was, values[KEEP].at(i, frames) / 100.0);
                }
            } else {
                self.in_bar = usize::MAX;
                self.step(speed, from, to);
            }
        }
        for (side, sound) in sound.iter().enumerate() {
            let input = inputs.get(0, side);
            for (i, to) in outputs.get(0, side).iter_mut().enumerate() {
                *to = input[i] * dry.at(i, frames) + sound[i] * wet.at(i, frames);
            }
        }
    }

    /// The loop is not to be forgotten, so nothing happens in `reset`.
    fn is_neutral(&self, values: &Values) -> bool {
        let silent = self.long == 0 || (self.heard == 0.0 && !is_on(values[PLAY]));
        let still = silent && self.behind == 0 && self.adding == 0.0 && !self.recording && !is_on(values[RECORD]);
        still && self.clear == Some(is_on(values[CLEAR])) && values[MIX].from <= 50.0 && values[MIX].to <= 50.0
    }

    fn trace(&self, to: &[AtomicF32]) {
        let state = match (self.long, self.recording) {
            (0, false) => State::Empty,
            (0, true) => State::Recording,
            _ if self.adding > 0.0 => State::Adding,
            _ if self.heard > 0.0 => State::Playing,
            _ => State::Stopped,
        };
        let long = if self.long == 0 { self.written } else { self.long };
        to[0].store(state as u8 as f32);
        to[1].store(if self.long == 0 { 1.0 } else { (self.now.at / self.long as f64).clamp(0.0, 1.0) as f32 });
        to[2].store(long as f32 / self.rate);
        // As many as there are, stretched over all places.
        let used = (long as f32 / self.bar as f32).max(1.0);
        for (i, to) in to[HEAD..].iter().enumerate() {
            let place = ((i as f32 + 0.5) / BARS as f32 * used) as usize;
            to.store(if long == 0 { 0.0 } else { self.bars[place.min(BARS - 1)] });
        }
    }
}

impl Looping {
    /// The part that is played, in frames. Its ends may be the other way round.
    fn part(&self, values: &Values, i: usize, frames: usize) -> (f64, f64) {
        let long = self.long as f64;
        let [a, b] = [START, END].map(|end| values[end].at(i, frames) as f64 / 100.0 * long);
        let (from, to) = (a.min(b), a.max(b));
        let to = to.max(from + self.shortest as f64).min(long);
        (from.min(to - self.shortest as f64).max(0.0), to)
    }

    fn stop(&mut self, values: &Values, i: usize, frames: usize) {
        let (from, to) = self.part(values, i, frames);
        self.old = None;
        self.now = Head { at: if values[SPEED].to < 0.0 { to } else { from }, share: 1.0 };
        self.in_bar = usize::MAX;
    }
}
