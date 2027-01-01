//! Plays a recording: as a whole, cut into slices at its hits, or as a cloud of grains.
//!
//! What it plays is on a [`Tape`], from a file or recorded from its jack. A gate
//! plays one voice, with the pitch of the jack beside it. MIDI plays as many as there
//! are keys down. Middle C is the recording at its own speed, or the first slice, and
//! each semitone from there is the next one. While Play is on it goes on by itself.

use super::modular::{Gate, OCTAVES, module, port};
use super::noise::Dice;
use super::{amplitude, between, fall, is_on, linear, log, lowest, switch};
use crate::kinds::KindOf;
use crate::samples::{BARS, EMPTY, Hand, Held, MOST_CUTS, Tape};
use lp_graph::{AtomicF32, CHUNK, Effect, Io, Midi, Processor, Value, Values};
use lp_protocol::*;
use std::any::Any;
use std::f32::consts::TAU;
use std::sync::Arc;
use std::sync::atomic::Ordering::*;

pub const SAMPLER: &str = "sampler";
/// The setting with the name of its file, and the one with cuts that were set by hand.
pub const SAMPLE: &str = "sample";
pub const CUTS: &str = "cuts";

pub struct Sampler;

const PITCHES: (f64, f64) = (-24.0, 24.0);
/// In seconds.
const ATTACKS: (f64, f64) = (0.001, 5.0);
const RELEASES: (f64, f64) = (0.005, 10.0);
const SIZES: (f64, f64) = (0.01, 1.0);
const LEVELS: (f64, f64) = (-60.0, 12.0);
/// How many grains sound at once with Density at both ends.
const OVERLAPS: (f32, f32) = (0.5, 16.0);
/// How long a voice takes to make way, and to fade into the place that it jumps to.
const CHOKE: f32 = 0.003;
const JUMP: f32 = 0.002;
/// A shorter part than this is none, and neither is a shorter recording.
const SHORTEST: f32 = 0.01;
/// Keys that sound at once, and the room for those that are on their way out.
const KEYS: usize = 16;
const VOICES: usize = 24;
const GRAINS: usize = 64;
/// So far from Position a grain can begin, as a share of the part that is played.
const SCATTER: f32 = 0.25;

const MODE: usize = 0;
const START: usize = 1;
const END: usize = 2;
const CUT: usize = 3;
const HITS: usize = 4;
const SLICE: usize = 5;
const POSITION: usize = 6;
const TRAVEL: usize = 7;
const SIZE: usize = 8;
const DENSITY: usize = 9;
const SPREAD: usize = 10;
const PITCH: usize = 11;
const ATTACK: usize = 12;
const RELEASE: usize = 13;
const LEVEL: usize = 14;
const LOOP: usize = 15;
const SHOT: usize = 16;
const REVERSE: usize = 17;
const RECORD: usize = 18;
const PLAY: usize = 19;

/// The values of Mode.
const SLICES: u32 = 1;
const CLOUD: u32 = 2;
/// Into how many equal parts each value of Cut goes. The first is cut at the hits, and the last by hand.
const EQUAL: [usize; 6] = [0, 4, 8, 16, 32, 0];
pub const BY_HAND: usize = 5;

/// The picture: what it does (0 empty, 1 ready, 2 recording, 3 reading its file, 4 the file is missing), seconds, how many slices, where
/// each begins, then pairs of a place and a side for everything that sounds, and the bars. A place of -1 is none, and a side of 2 is a voice.
const HEAD: usize = 3;
const SPOTS: usize = 32;

impl KindOf for Sampler {
    fn kind(&self) -> Kind {
        let (cv, audio) = (Signal::Cv, Signal::Audio);
        let share = |id: &str, title: &str, at: f64| linear(id, title, Unit::Percent, (0.0, 100.0), at);
        module(SAMPLER, "Sampler", vec![
            port("in", "In", Direction::In, audio),
            port("midi", "MIDI", Direction::In, Signal::Midi),
            port("gate", "Gate", Direction::In, cv),
            port("pitch", "1V/Oct", Direction::In, cv),
            port("out", "Out", Direction::Out, audio),
        ], vec![
            linear("mode", "Mode", Unit::None, (0.0, 2.0), 0.0),
            share("start", "Start", 0.0),
            share("end", "End", 100.0),
            linear("cut", "Cut", Unit::None, (0.0, BY_HAND as f64), 0.0),
            share("hits", "Hits", 60.0),
            lowest(linear("slice", "Slice", Unit::None, (0.0, MOST_CUTS as f64), 0.0), "Next"),
            share("position", "Position", 25.0),
            linear("travel", "Speed", Unit::Percent, (-200.0, 200.0), 25.0),
            log("size", "Size", Unit::Seconds, SIZES, 0.12),
            share("density", "Density", 65.0),
            share("spread", "Spread", 40.0),
            linear("pitch", "Pitch", Unit::None, PITCHES, 0.0),
            log("attack", "Attack", Unit::Seconds, ATTACKS, 0.001),
            log("release", "Release", Unit::Seconds, RELEASES, 0.06),
            lowest(linear("level", "Level", Unit::Decibels, LEVELS, 0.0), "Off"),
            switch("loop", "Loop"),
            Param { default: 1.0, ..switch("shot", "One shot") },
            switch("reverse", "Reverse"),
            switch("record", "Record"),
            switch("play", "Play"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Sampling { params: self.kind().params, held: Held::default() })
    }
    fn sounds_alone(&self) -> bool {
        true
    }
    /// What it records and plays is to be seen with no other sound too.
    fn shows(&self) -> bool {
        true
    }
}

struct Sampling {
    params: Vec<Param>,
    held: Held,
}

impl Effect for Sampling {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        3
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
    /// The same whatever is plugged in, or a cable would end what sounds.
    fn takes(&self, input: usize, _: usize) -> usize {
        if input == 0 { 2 } else { 1 }
    }
    fn trace(&self) -> usize {
        HEAD + MOST_CUTS + 2 * SPOTS + BARS
    }
    fn holds(&self) -> Option<&dyn Any> {
        Some(&self.held)
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Player {
            rate,
            hand: self.held.hand(rate),
            voices: [Voice::default(); VOICES],
            grains: [Grain::default(); GRAINS],
            born: 0,
            slices: [0.0; MOST_CUTS + 1],
            count: 0,
            cut_as: None,
            next: 0,
            gate: Gate::default(),
            recording: false,
            armed: false,
            playing: false,
            mode: None,
            dice: Dice::default(),
        })
    }
}

/// Who plays a voice.
#[derive(Clone, Copy, PartialEq, Default)]
enum By {
    #[default]
    Nobody,
    Key(u8),
    Jack,
    /// The switch.
    Play,
}

#[derive(Clone, Copy, Default)]
struct Voice {
    by: By,
    /// Down, or to go on to its end.
    held: bool,
    cloud: bool,
    /// It has a part of its own. Otherwise it plays what is between Start and End.
    slice: bool,
    /// The number of the voice, so that the oldest can be found.
    born: u64,
    /// In frames of the tape.
    at: f64,
    from: f64,
    to: f64,
    /// Semitones from the recording as it is.
    tune: f32,
    loud: f32,
    /// How far it is open, and how far it has made way for another.
    open: f32,
    left: f32,
    /// Where it was before it jumped, and how much of that is still heard.
    old: f64,
    old_share: f32,
    /// A cloud: when the next grain begins, and how far it has moved.
    wait: f32,
    moved: f64,
}

#[derive(Clone, Copy, Default)]
struct Grain {
    /// Samples it still lasts, and one sample as a share of all.
    left: f32,
    share: f32,
    at: f64,
    speed: f64,
    sides: [f32; 2],
    voice: usize,
}

struct Player {
    rate: f32,
    hand: Hand,
    voices: [Voice; VOICES],
    grains: [Grain; GRAINS],
    born: u64,
    /// Where each slice begins, in frames, and then the end of the last one.
    slices: [f32; MOST_CUTS + 1],
    count: usize,
    /// What that was worked out from.
    cut_as: Option<[u32; 7]>,
    /// The slice that comes next, when none is chosen.
    next: usize,
    gate: Gate,
    recording: bool,
    /// Record was off since the last recording. One that is full does not begin again by itself.
    armed: bool,
    playing: bool,
    mode: Option<u32>,
    dice: Dice,
}

/// The settings of one chunk that everything needs.
#[derive(Clone, Copy)]
struct Now {
    mode: u32,
    /// What is between Start and End.
    from: f64,
    to: f64,
    /// Frames of the tape for each sample.
    pace: f64,
    wired: bool,
    chosen: usize,
    loops: bool,
    shot: bool,
    reverse: bool,
}

fn read(tape: &Tape, at: f64) -> [f32; 2] {
    let whole = at.floor();
    let t = (at - whole) as f32;
    let [a, b, c, d] = [-1, 0, 1, 2].map(|k| tape.at(whole as isize + k));
    [0, 1].map(|side| between([a[side], b[side], c[side], d[side]], t))
}

impl Player {
    /// Ends in a moment, whatever it is.
    fn choke(&mut self, which: impl Fn(&Voice) -> bool) {
        for voice in self.voices.iter_mut().filter(|v| v.by != By::Nobody && which(v)) {
            voice.by = match voice.by {
                // Nobody can let go of it any more.
                By::Key(_) | By::Jack | By::Play => By::Key(u8::MAX),
                By::Nobody => By::Nobody,
            };
            voice.held = false;
            voice.left = voice.left.min(0.999);
        }
    }

    fn release(&mut self, by: By, now: &Now) {
        for voice in self.voices.iter_mut().filter(|v| v.by == by) {
            if voice.cloud || now.loops || !now.shot || by == By::Play {
                voice.held = false;
            }
            voice.by = By::Key(u8::MAX);
        }
    }

    /// `tune` is in semitones from middle C.
    fn start(&mut self, by: By, tune: f32, loud: f32, now: &Now) {
        // While it is not known where the hits are, there are no slices yet.
        if now.to - now.from < f64::from(SHORTEST * self.rate) * now.pace || self.recording || (now.mode == SLICES && self.count == 0) {
            return;
        }
        self.choke(|v| v.by == by);
        let mut voice = Voice { by, held: true, cloud: now.mode == CLOUD, loud, tune, left: 1.0, from: now.from, to: now.to, ..Default::default() };
        if now.mode == SLICES {
            let count = self.count as i64;
            let keyed = matches!(by, By::Key(_)) || (by == By::Jack && now.wired);
            let chosen = now.chosen as i64 - 1;
            let slice = if keyed {
                tune.round() as i64 + chosen.max(0)
            } else if chosen >= 0 {
                chosen
            } else {
                self.next += 1;
                self.next as i64 - 1
            };
            let slice = slice.rem_euclid(count) as usize;
            self.next = slice + 1;
            (voice.from, voice.to) = (f64::from(self.slices[slice]), f64::from(self.slices[slice + 1]));
            (voice.slice, voice.tune) = (true, 0.0);
        }
        voice.at = if now.reverse { voice.to } else { voice.from };
        self.born += 1;
        voice.born = self.born;
        let sounding = |v: &Voice| v.by != By::Nobody && v.left == 1.0;
        if self.voices.iter().filter(|v| sounding(v)).count() >= KEYS {
            let oldest = self.voices.iter().filter(|v| sounding(v)).map(|v| v.born).min();
            self.choke(|v| Some(v.born) == oldest);
        }
        let free = self.voices.iter().position(|v| v.by == By::Nobody);
        let place = free.or_else(|| (0..VOICES).min_by_key(|&i| self.voices[i].born)).unwrap_or(0);
        self.grains.iter_mut().filter(|g| g.voice == place).for_each(|g| g.left = 0.0);
        self.voices[place] = voice;
    }

    fn hear(&mut self, message: Midi, now: &Now) {
        let [status, key, velocity] = message.bytes;
        match status & 0xF0 {
            0x90 if velocity > 0 => self.start(By::Key(key & 0x7F), f32::from(key & 0x7F) - 60.0, f32::from(velocity & 0x7F) / 127.0, now),
            0x80 | 0x90 => self.release(By::Key(key & 0x7F), now),
            0xB0 if key == 123 => (0..128).for_each(|key| self.release(By::Key(key), now)),
            _ => {}
        }
    }

    /// Where the slices are, if anything about that has changed.
    fn cut(&mut self, values: &Values, now: &Now) {
        let tape = &self.hand.tape;
        let way = (values[CUT].to.round() as usize).min(BY_HAND);
        let waits = way == 0 && tape.listening.load(Relaxed);
        let key = [
            tape.frames() as u32,
            tape.hits.version.load(Acquire),
            self.hand.own.version.load(Acquire),
            way as u32 | u32::from(waits) << 8,
            values[HITS].to.to_bits(),
            (now.from as f32).to_bits(),
            (now.to as f32).to_bits(),
        ];
        if self.cut_as == Some(key) {
            return;
        }
        self.cut_as = Some(key);
        let (from, to) = (now.from as f32, now.to as f32);
        let frames = tape.frames() as f32;
        self.count = 0;
        if to <= from || waits {
            return;
        }
        if EQUAL[way] > 0 {
            self.count = EQUAL[way];
            for i in 0..self.count {
                self.slices[i] = from + (to - from) * i as f32 / self.count as f32;
            }
        } else {
            let by_hand = way == BY_HAND;
            // From only the strongest to every one of them.
            let least = (1.0 - values[HITS].to / 100.0).powi(2);
            let mut before = false;
            let shortest = SHORTEST * tape.rate() as f32;
            for (at, strength) in if by_hand { self.hand.own.get() } else { tape.hits.get() } {
                let at = at * frames;
                if !by_hand && strength < least {
                    continue;
                }
                if at < from + shortest {
                    // The part begins within this slice, or right at it.
                    before = true;
                } else if at < to - shortest {
                    if self.count == 0 && before {
                        self.slices[0] = from;
                        self.count = 1;
                    }
                    if self.count < MOST_CUTS {
                        self.slices[self.count] = at;
                        self.count += 1;
                    }
                }
            }
            if self.count == 0 {
                self.slices[0] = from;
                self.count = 1;
            }
        }
        self.slices[self.count] = to;
    }

    fn record(&mut self, wanted: bool) {
        if !wanted {
            self.armed = true;
        }
        if wanted && self.armed && !self.recording {
            self.recording = true;
            self.armed = false;
            // What sounds has to fade out first, but its tape is written from the start: so it ends at once.
            self.voices = [Voice::default(); VOICES];
            self.grains = [Grain::default(); GRAINS];
            self.hand.tape.begin(self.rate as u32);
            self.playing = false;
        } else if self.recording && (!wanted || self.hand.tape.frames() as f32 >= crate::samples::LONGEST_TAKE * self.rate) {
            self.recording = false;
            self.hand.tape.finish();
            self.next = 0;
        }
    }

    /// Begins a grain of this voice.
    fn grain(&mut self, place: usize, position: f32, seconds: f32, spread: f32, speed: f64, pace: f64) {
        let (place_in, pan) = (self.dice.roll(), self.dice.roll());
        let voice = &self.voices[place];
        let Some(grain) = self.grains.iter_mut().find(|g| g.left <= 0.0) else { return };
        let long = (seconds * self.rate).max(32.0);
        let part = voice.to - voice.from;
        let scatter = f64::from(place_in * spread * spread * SCATTER) * part;
        // Round and round in the part that is played.
        let at = voice.from + (f64::from(position) * part + voice.moved * pace + scatter).rem_euclid(part.max(1.0));
        let run = f64::from(long) * speed;
        // Not past the end of the recording, where it would fall silent in the middle.
        let frames = self.hand.tape.frames() as f64;
        let most = (frames - run.max(0.0)).max(0.0);
        let at = at.clamp((-run.min(0.0)).min(most), most);
        let pan = pan * spread;
        *grain = Grain { left: long, share: 1.0 / long, at, speed, sides: [(1.0 - pan).min(1.0), (1.0 + pan).min(1.0)], voice: place };
    }
}

impl Processor for Player {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        if self.hand.next.slots() > 0 {
            if self.recording {
                self.recording = false;
                self.hand.tape.recording.store(false, Relaxed);
            }
            self.choke(|_| true);
            if self.voices.iter().all(|v| v.by == By::Nobody) {
                self.hand.change();
                (self.playing, self.next, self.cut_as) = (false, 0, None);
            }
        }
        self.record(is_on(values[RECORD]));
        let tape = self.hand.tape.clone();
        let mode = values[MODE].to.round() as u32;
        if self.mode.replace(mode).is_some_and(|was| was != mode) {
            self.choke(|_| true);
            self.playing = false;
        }
        let long = tape.frames() as f64;
        let [a, b] = [START, END].map(|end| f64::from(values[end].to) / 100.0 * long);
        let now = Now {
            mode,
            from: a.min(b),
            to: a.max(b),
            pace: f64::from(tape.rate()) / f64::from(self.rate),
            wired: inputs.is_wired(2),
            chosen: values[SLICE].to.round() as usize,
            loops: is_on(values[LOOP]),
            shot: is_on(values[SHOT]),
            reverse: is_on(values[REVERSE]),
        };
        self.cut(values, &now);
        // No voice may hold on to a part that is not there any more.
        for voice in self.voices.iter_mut().filter(|v| v.by != By::Nobody && !v.slice) {
            (voice.from, voice.to) = (now.from, now.to);
        }

        let play = is_on(values[PLAY]);
        if self.playing && !play {
            self.release(By::Play, &now);
            self.playing = false;
        }
        let (attack, release) = (1.0 / (values[ATTACK].to * self.rate), fall(values[RELEASE].to / 5.0, self.rate));
        let (choke, jump) = (1.0 / (CHOKE * self.rate), 1.0 / (JUMP * self.rate));
        let seconds = values[SIZE].to;
        let overlap = OVERLAPS.0 * (OVERLAPS.1 / OVERLAPS.0).powf(values[DENSITY].to / 100.0);
        // Grains lie by chance on top of each other, and grow with the root of how many there are.
        let cloudy = 1.0 / (0.5 * overlap).max(1.0).sqrt();
        let (position, spread) = (values[POSITION].to / 100.0, values[SPREAD].to / 100.0);
        let travel = f64::from(values[TRAVEL].to / 100.0);
        let level = |v: f32| if f64::from(v) <= LEVELS.0 { 0.0 } else { amplitude(v) };
        let level = Value { from: level(values[LEVEL].from), to: level(values[LEVEL].to) };
        let way = if now.reverse { -1.0 } else { 1.0 };

        let mut messages = inputs.midi(0).iter().peekable();
        let mut sound = [[0.0f32; CHUNK]; 2];
        for i in 0..frames {
            if self.recording {
                let input = [0, 1].map(|side| inputs.get(0, side)[i]).map(|s| if s.is_finite() { s } else { 0.0 });
                tape.push(input);
            }
            while let Some(message) = messages.next_if(|m| m.at as usize <= i || i + 1 == frames) {
                self.hear(*message, &now);
            }
            let pitch = inputs.get(2, 0)[i];
            let pitch = if pitch.is_finite() { pitch.clamp(-0.8, 0.8) * OCTAVES * 12.0 } else { 0.0 };
            let was = self.gate.high;
            if self.gate.opens(inputs.get(1, 0)[i]) {
                self.start(By::Jack, pitch, 1.0, &now);
            } else if was && !self.gate.high {
                self.release(By::Jack, &now);
            }
            if play && !self.playing {
                self.start(By::Play, 0.0, 1.0, &now);
                self.playing = self.voices.iter().any(|v| v.by == By::Play);
            }
            let tuned = values[PITCH].at(i, frames);
            for place in 0..VOICES {
                let voice = &mut self.voices[place];
                if voice.by == By::Nobody {
                    continue;
                }
                // While the gate is open, its pitch can slide.
                if voice.by == By::Jack && !voice.slice {
                    voice.tune = pitch;
                }
                voice.open = if voice.held { (voice.open + attack).min(1.0) } else { voice.open * release };
                if voice.left < 1.0 {
                    voice.left -= choke;
                }
                if voice.left <= 0.0 || (!voice.held && voice.open < 1e-4) {
                    voice.by = By::Nobody;
                    continue;
                }
                let speed = f64::from(((voice.tune + tuned) / 12.0).exp2()) * now.pace * way;
                if voice.cloud {
                    voice.moved += travel;
                    voice.wait -= overlap / (seconds * self.rate);
                    if voice.wait <= 0.0 {
                        // Not as regular as a clock, or the grains would hum.
                        voice.wait = (voice.wait + 1.0 + 0.6 * self.dice.roll()).max(0.02);
                        self.grain(place, position, seconds, spread, speed, now.pace);
                    }
                    continue;
                }
                let gain = voice.open * voice.left.min(1.0) * voice.loud;
                let goes_on = voice.by == By::Play || (now.loops && voice.held);
                // How many samples it is from its end.
                let rest = (if way > 0.0 { voice.to - voice.at } else { voice.at - voice.from }) / speed.abs();
                if rest <= 0.0 {
                    if !goes_on {
                        voice.by = By::Nobody;
                        continue;
                    }
                    let part = (voice.to - voice.from).max(1.0);
                    // To the sample, or a loop would slowly run out of time.
                    let over = if way > 0.0 { voice.at - voice.to } else { voice.from - voice.at }.rem_euclid(part);
                    (voice.old, voice.old_share) = (voice.at, 1.0);
                    if voice.by == By::Play && voice.slice && now.chosen == 0 && self.count > 0 {
                        let slice = self.next % self.count;
                        self.next = slice + 1;
                        (voice.from, voice.to) = (f64::from(self.slices[slice]), f64::from(self.slices[slice + 1]));
                    }
                    voice.at = if way > 0.0 { voice.from + over } else { voice.to - over };
                }
                let mut heard = read(&tape, voice.at).map(|s| s * (1.0 - voice.old_share));
                if voice.old_share > 0.0 {
                    let old = read(&tape, voice.old);
                    heard = [0, 1].map(|side| heard[side] + old[side] * voice.old_share);
                    voice.old += speed;
                    voice.old_share = (voice.old_share - jump).max(0.0);
                }
                // So that it does not click where it ends, unless it goes round.
                let gain = if goes_on { gain } else { gain * (rest as f32 * jump).min(1.0) };
                voice.at += speed;
                for side in 0..2 {
                    sound[side][i] += heard[side] * gain;
                }
            }
            for grain in self.grains.iter_mut().filter(|g| g.left > 0.0) {
                let voice = &self.voices[grain.voice];
                if voice.by == By::Nobody {
                    grain.left = 0.0;
                    continue;
                }
                let window = 0.5 - 0.5 * (TAU * grain.left * grain.share).cos();
                let gain = window * cloudy * voice.open * voice.left.clamp(0.0, 1.0) * voice.loud;
                let heard = read(&tape, grain.at);
                for side in 0..2 {
                    sound[side][i] += heard[side] * gain * grain.sides[side];
                }
                grain.at += grain.speed;
                grain.left -= 1.0;
            }
        }
        for (side, sound) in sound.iter().enumerate() {
            for (i, to) in outputs.get(0, side).iter_mut().enumerate() {
                *to = sound[i] * level.at(i, frames);
            }
        }
    }

    fn trace(&self, to: &[AtomicF32]) {
        let tape = &self.hand.tape;
        let long = tape.frames();
        let state = match tape.state.load(Relaxed) {
            _ if self.recording => 2,
            EMPTY => u32::from(long > 0),
            other => other + 2,
        };
        to[0].store(state as f32);
        to[1].store(long as f32 / tape.rate() as f32);
        to[2].store(self.count as f32);
        let share = |at: f64| (at / long.max(1) as f64).clamp(0.0, 1.0) as f32;
        for (at, to) in self.slices.iter().zip(&to[HEAD..HEAD + MOST_CUTS]) {
            to.store(share(f64::from(*at)));
        }
        let voices = self.voices.iter().filter(|v| v.by != By::Nobody && !v.cloud).map(|v| (share(v.at), 2.0));
        let grains = self.grains.iter().filter(|g| g.left > 0.0).map(|g| (share(g.at), g.sides[1] - g.sides[0]));
        let mut spots = voices.chain(grains);
        for to in to[HEAD + MOST_CUTS..HEAD + MOST_CUTS + 2 * SPOTS].as_chunks::<2>().0 {
            let (at, side) = spots.next().unwrap_or((-1.0, 0.0));
            to[0].store(at);
            to[1].store(side);
        }
        tape.picture(&to[HEAD + MOST_CUTS + 2 * SPOTS..]);
    }
}
