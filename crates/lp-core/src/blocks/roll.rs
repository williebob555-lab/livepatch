//! Plays notes that were drawn on it, or recorded from a keyboard, round and round.
//!
//! The notes are in the config. The main thread puts them on a [`Sheet`] that the audio
//! thread reads, so that a note can be moved while it plays. Time is counted in ticks.
//! Each note that sounds counts its own down, so it ends whatever happens to the sheet.

use super::modular::{Gate, module, port};
use super::notes::{SHOWN, Sent, Told, told};
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Outputs, Processor, Values};
use lp_protocol::*;
use rtrb::{Consumer, Producer, RingBuffer};
use std::any::Any;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::*};
use std::sync::{Arc, Mutex, PoisonError};

pub struct Roll;

pub const ROLL: &str = "roll";
/// The setting with its notes, each as [key, start, length, velocity].
pub const NOTES: &str = "notes";
/// Of a beat.
pub const TICKS: u32 = 96;
pub const MOST_NOTES: usize = 512;
const BEATS: u32 = 4;
const MOST_BARS: u32 = 16;
/// Ticks between the lines of the grid: none, then 1/4, 1/8, 1/16, 1/32, and triplets of 1/8 and 1/16.
const GRIDS: [u32; 7] = [1, 96, 48, 24, 12, 32, 16];
/// So many keys can sound or be recorded at once.
const KEYS: usize = 32;
/// After so many periods without a pulse the clock has stopped.
const PERIODS: f64 = 2.5;

const TEMPO: usize = 0;
const BARS: usize = 1;
const GRID: usize = 2;
const RUN: usize = 3;
const RECORD: usize = 4;
const PULSES: usize = 5;

/// A note as it is drawn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Note {
    pub key: u8,
    pub start: u32,
    pub length: u32,
    pub velocity: u8,
}

impl Note {
    /// From the config, if it is one.
    pub fn read(value: &serde_json::Value) -> Option<Self> {
        let [key, start, length, velocity] = value.as_array()?.iter().map(|v| Some(v.as_f64()?.round())).collect::<Option<Vec<_>>>()?.try_into().ok()?;
        let most = f64::from(MOST_BARS * BEATS * TICKS);
        let fits = (0.0..128.0).contains(&key) && (0.0..most).contains(&start) && (1.0..=most).contains(&length) && (1.0..128.0).contains(&velocity);
        fits.then_some(Self { key: key as u8, start: start as u32, length: length as u32, velocity: velocity as u8 })
    }
    pub fn write(&self) -> serde_json::Value {
        serde_json::json!([self.key, self.start, self.length, self.velocity])
    }
    /// In one number, so that nobody reads half of a note.
    fn pack(self) -> u64 {
        u64::from(self.key) | u64::from(self.velocity) << 8 | u64::from(self.start) << 16 | u64::from(self.length) << 40
    }
    fn unpack(from: u64) -> Self {
        Self { key: from as u8, velocity: (from >> 8) as u8, start: (from >> 16) as u32 & 0xFF_FFFF, length: (from >> 40) as u32 }
    }
}

pub struct Sheet {
    count: AtomicUsize,
    all: [AtomicU64; MOST_NOTES],
}

impl Sheet {
    fn get(&self) -> impl Iterator<Item = Note> + '_ {
        self.all[..self.count.load(Acquire).min(MOST_NOTES)].iter().map(|note| Note::unpack(note.load(Relaxed)))
    }
}

/// What a Piano Roll has in it, for the main thread.
pub struct Paper {
    sheet: Arc<Sheet>,
    played: Mutex<Option<Consumer<Note>>>,
}

impl Paper {
    pub fn set(&self, notes: &[Note]) {
        for (to, note) in self.sheet.all.iter().zip(notes) {
            to.store(note.pack(), Relaxed);
        }
        self.sheet.count.store(notes.len().min(MOST_NOTES), Release);
    }
    /// What was recorded since the last time.
    pub fn played(&self) -> Vec<Note> {
        let mut played = self.played.lock().unwrap_or_else(PoisonError::into_inner);
        played.as_mut().map(|played| std::iter::from_fn(|| played.pop().ok()).collect()).unwrap_or_default()
    }
}

impl KindOf for Roll {
    fn kind(&self) -> Kind {
        let cv = |id: &str, title: &str| port(id, title, Direction::In, Signal::Cv);
        module(
            ROLL,
            "Piano Roll",
            vec![port("midi", "MIDI", Direction::In, Signal::Midi), cv("clock", "Clock"), cv("reset", "Reset"), port("notes", "MIDI", Direction::Out, Signal::Midi)],
            vec![
                log("tempo", "Tempo", Unit::None, (20.0, 300.0), 120.0),
                linear("bars", "Bars", Unit::None, (1.0, f64::from(MOST_BARS)), 2.0),
                linear("grid", "Grid", Unit::None, (0.0, GRIDS.len() as f64 - 1.0), 3.0),
                Param { default: 1.0, ..switch("run", "Run") },
                switch("record", "Record"),
                linear("pulses", "Pulses", Unit::None, (1.0, 24.0), 4.0),
                // Only for the picture: the lowest key in it.
                linear("bottom", "Lowest key", Unit::None, (0.0, 104.0), 48.0),
            ],
        )
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        let sheet = Arc::new(Sheet { count: AtomicUsize::new(0), all: std::array::from_fn(|_| AtomicU64::new(0)) });
        Arc::new(Rolling { params: self.kind().params, paper: Paper { sheet, played: Mutex::default() } })
    }
}

struct Rolling {
    params: Vec<Param>,
    paper: Paper,
}

impl Effect for Rolling {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        2
    }
    fn outputs(&self) -> usize {
        0
    }
    fn midi_inputs(&self) -> usize {
        1
    }
    fn midi_outputs(&self) -> usize {
        1
    }
    fn width(&self, _: usize, _: &[usize]) -> usize {
        1
    }
    fn trace(&self) -> usize {
        3 + 2 * SHOWN
    }
    fn holds(&self) -> Option<&dyn Any> {
        Some(&self.paper)
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let (taken, played) = RingBuffer::new(MOST_NOTES);
        *self.paper.played.lock().unwrap_or_else(PoisonError::into_inner) = Some(played);
        Box::new(Player {
            sheet: self.paper.sheet.clone(),
            taken,
            rate: f64::from(rate),
            at: 0.0,
            next: 0,
            total: TICKS,
            runs: false,
            midi: false,
            mark: None,
            age: 0.0,
            period: f64::from(rate) * 0.5 / f64::from(TICKS),
            clock: Gate::default(),
            reset: Gate::default(),
            sounds: [Sounds::default(); KEYS],
            pressed: [Pressed::default(); KEYS],
            sent: Sent::default(),
        })
    }
}

#[derive(Clone, Copy, Default)]
struct Sounds {
    key: u8,
    /// Ticks until it ends. Nothing sounds here at 0.
    left: u32,
}

/// A key that is down, for the recording.
#[derive(Clone, Copy, Default)]
struct Pressed {
    down: bool,
    key: u8,
    velocity: u8,
    tick: u32,
    /// Ticks since.
    long: u32,
}

struct Player {
    sheet: Arc<Sheet>,
    taken: Producer<Note>,
    rate: f64,
    /// Where it is, in ticks since the beginning, and the next one that has not been played.
    at: f64,
    next: u64,
    /// Ticks until it begins again.
    total: u32,
    runs: bool,
    /// A MIDI clock leads, which has come through its MIDI jack.
    midi: bool,
    /// The tick of the last pulse from outside, or none since the start, and how long ago that was.
    mark: Option<u64>,
    age: f64,
    /// Samples for a tick.
    period: f64,
    clock: Gate,
    reset: Gate,
    sounds: [Sounds; KEYS],
    pressed: [Pressed; KEYS],
    sent: Sent,
}

impl Player {
    fn end_notes(&mut self, outputs: &mut Outputs, i: u32) {
        for sounds in self.sounds.iter_mut().filter(|s| s.left > 0) {
            sounds.left = 0;
            self.sent.off(outputs, i, 0, sounds.key);
        }
    }

    fn stop(&mut self, outputs: &mut Outputs, i: u32) {
        self.runs = false;
        self.mark = None;
        self.end_notes(outputs, i);
        self.pressed.iter_mut().for_each(|p| p.down = false);
    }

    fn start(&mut self, tick: u64) {
        (self.runs, self.at, self.next, self.mark) = (true, tick as f64, tick, None);
    }

    /// A pulse from outside that is worth so many ticks.
    fn pulse(&mut self, ticks: u64) {
        if self.age > 0.0 && self.age < 4.0 * self.rate {
            let new = self.age / ticks as f64;
            self.period = if (new / self.period - 1.0).abs() > 0.15 { new } else { self.period + (new - self.period) * 0.12 };
        }
        self.age = 0.0;
        let mark = self.mark.map_or(self.next, |mark| mark + ticks);
        (self.mark, self.at) = (Some(mark), mark as f64);
    }

    fn tick(&mut self, outputs: &mut Outputs, i: u32) {
        let here = (self.next % u64::from(self.total)) as u32;
        self.next += 1;
        for sounds in self.sounds.iter_mut().filter(|s| s.left > 0) {
            sounds.left -= 1;
            if sounds.left == 0 {
                self.sent.off(outputs, i, 0, sounds.key);
            }
        }
        for pressed in self.pressed.iter_mut().filter(|p| p.down) {
            pressed.long = (pressed.long + 1).min(self.total);
        }
        for note in self.sheet.get().filter(|n| n.start == here) {
            if let Some(free) = self.sounds.iter_mut().find(|s| s.left == 0) {
                *free = Sounds { key: note.key, left: note.length };
                self.sent.on(outputs, i, 0, note.key, note.velocity);
            }
        }
    }

    fn record(&mut self, bytes: [u8; 3], grid: u32) {
        match told(bytes) {
            Told::On { note, velocity, .. } => {
                if let Some(free) = self.pressed.iter_mut().find(|p| !p.down) {
                    *free = Pressed { down: true, key: note, velocity, tick: (self.at as u64 % u64::from(self.total)) as u32, long: 0 };
                }
            }
            Told::Off { note, .. } => {
                let total = self.total;
                if let Some(pressed) = self.pressed.iter_mut().find(|p| p.down && p.key == note) {
                    pressed.down = false;
                    let start = (pressed.tick + grid / 2) / grid * grid % total;
                    let note = Note { key: pressed.key, start, length: pressed.long.max(1), velocity: pressed.velocity.max(1) };
                    let _ = self.taken.push(note);
                }
            }
            Told::Quiet => self.pressed.iter_mut().for_each(|p| p.down = false),
            Told::Other => {}
        }
    }
}

impl Processor for Player {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let on = is_on(values[RUN]);
        let records = is_on(values[RECORD]);
        self.total = values[BARS].to.round().clamp(1.0, MOST_BARS as f32) as u32 * BEATS * TICKS;
        let grid = GRIDS[(values[GRID].to.round().max(0.0) as usize).min(GRIDS.len() - 1)];
        let worth = (TICKS as f32 / values[PULSES].to.round().clamp(1.0, 24.0)).round() as u64;
        let wired = inputs.is_wired(0);
        if !records {
            self.pressed.iter_mut().for_each(|p| p.down = false);
        }
        let mut messages = inputs.midi(0).iter().peekable();
        for i in 0..frames {
            let now = i as u32;
            while let Some(message) = messages.next_if(|m| m.at as usize <= i || i + 1 == frames) {
                let song = (u64::from(message.bytes[2] & 127) << 7 | u64::from(message.bytes[1] & 127)) * u64::from(TICKS / 4);
                match message.bytes[0] {
                    _ if wired && message.bytes[0] >= 0xF0 => {}
                    0xF8 => {
                        if !self.midi {
                            self.midi = true;
                            self.stop(&mut outputs, now);
                            self.start(0);
                        }
                        self.pulse(u64::from(TICKS / 24));
                    }
                    0xFA | 0xFB => {
                        self.stop(&mut outputs, now);
                        self.midi = true;
                        self.start(if message.bytes[0] == 0xFA { 0 } else { self.next });
                        self.runs = on;
                    }
                    0xFC => {
                        self.midi = true;
                        self.stop(&mut outputs, now);
                    }
                    0xF2 if !self.runs => self.next = song,
                    _ if records && self.runs => self.record(message.bytes, grid),
                    _ => {}
                }
                match told(message.bytes) {
                    Told::On { channel, note, velocity } => self.sent.on(&mut outputs, now, channel, note, velocity),
                    Told::Off { channel, note } => self.sent.off(&mut outputs, now, channel, note),
                    _ => outputs.send(0, *message),
                }
            }
            if self.reset.opens(inputs.get(1, 0)[i]) {
                self.end_notes(&mut outputs, now);
                self.start(0);
            }
            let ticks = self.clock.opens(inputs.get(0, 0)[i]);
            if wired {
                self.midi = false;
                if ticks && on {
                    self.runs = true;
                    self.pulse(worth);
                }
            }
            if !on && self.runs {
                self.stop(&mut outputs, now);
            }
            if wired || self.midi {
                self.age += 1.0;
                let worth = if wired { worth } else { u64::from(TICKS / 24) };
                let late = self.age > (PERIODS * self.period * worth as f64).max(0.1 * self.rate);
                if self.runs && self.mark.is_some() && late {
                    self.stop(&mut outputs, now);
                }
                // Not past the next pulse, or a slower one would come twice.
                if let Some(mark) = self.mark {
                    self.at = (self.at + 1.0 / self.period).min((mark + worth) as f64 - 1e-6);
                }
                if self.mark.is_none() {
                    continue;
                }
            } else {
                if on && !self.runs {
                    self.start(0);
                }
                self.period = self.rate * 60.0 / f64::from(TICKS) / f64::from(values[TEMPO].at(i, frames));
            }
            while self.runs && self.next as f64 <= self.at {
                self.tick(&mut outputs, now);
            }
            if !wired && !self.midi && self.runs {
                self.at += 1.0 / self.period;
            }
        }
    }
    fn reset(&mut self) {
        self.runs = false;
        self.midi = false;
        self.mark = None;
        self.sounds = [Sounds::default(); KEYS];
        self.pressed = [Pressed::default(); KEYS];
        self.sent = Sent::default();
    }
    /// The place in beats, whether it runs, whether something from outside leads it, and the notes that sound.
    fn trace(&self, to: &[AtomicF32]) {
        to[0].store((self.at % f64::from(self.total) / f64::from(TICKS)) as f32);
        to[1].store(f32::from(self.runs));
        to[2].store(f32::from(self.midi || self.mark.is_some()));
        self.sent.show(&to[3..]);
    }
}
