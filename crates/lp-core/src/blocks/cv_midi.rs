//! Makes notes of a pitch and a gate, for what plays from MIDI.

use super::modular::{Gate, OCTAVES, module, port, telling};
use super::notes::{MIDDLE, SHOWN, Sent};
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Midi, Outputs, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct CvMidi;

/// A sequencer changes its pitch together with its gate, but not always at the same sample.
const WAITS: f32 = 0.001;
/// While a gate is open, a pitch has to stay for so long to be a new note. Otherwise a glide would play all of them.
const STAYS: f32 = 0.004;
/// How far past the middle between two notes it has to be, in semitones.
const PAST: f32 = 0.6;
/// What synthesizers bend by, in semitones, if nobody has set them otherwise.
const BEND: f32 = 2.0;
/// Seconds from one value of a wheel to the next.
const APART: f32 = 0.005;

const CHANNEL: usize = 0;
const VELOCITY: usize = 1;
const BENDS: usize = 2;

impl KindOf for CvMidi {
    fn kind(&self) -> Kind {
        let cv = |id: &str, title: &str| port(id, title, Direction::In, Signal::Cv);
        module(
            "cv-midi",
            "CV to MIDI",
            vec![cv("pitch", "1V/Oct"), cv("gate", "Gate"), cv("velocity", "Velocity"), cv("mod", "Mod"), port("midi", "MIDI", Direction::Out, Signal::Midi)],
            vec![linear("channel", "Channel", Unit::None, (1.0, 16.0), 1.0), linear("loudness", "Velocity", Unit::None, (1.0, 127.0), 100.0), switch("bend", "Bend")],
        )
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2 * SHOWN, |rate, _| Box::new(Writing::new(rate)))
    }
}

struct Writing {
    rate: f32,
    gate: Gate,
    sent: Sent,
    channel: u8,
    note: Option<u8>,
    /// Samples until the note of a gate that has opened is read.
    waits: f32,
    /// How long the pitch has been on another note.
    other: (u8, f32),
    bent: i32,
    wheel: i32,
    /// Since the last value of a wheel.
    age: f32,
}

fn key(semitones: f32) -> u8 {
    (semitones + MIDDLE).round().clamp(0.0, 127.0) as u8
}

impl Writing {
    fn new(rate: f32) -> Self {
        Self { rate, gate: Gate::default(), sent: Sent::default(), channel: 0, note: None, waits: 0.0, other: (0, 0.0), bent: 8192, wheel: 0, age: 0.0 }
    }
    fn end(&mut self, outputs: &mut Outputs, at: u32) {
        if let Some(note) = self.note.take() {
            self.sent.off(outputs, at, self.channel, note);
        }
    }
    fn bend(&mut self, outputs: &mut Outputs, at: u32, semitones: f32) {
        let value = ((semitones / BEND * 8192.0).round() as i32 + 8192).clamp(0, 16_383);
        if value != self.bent {
            self.bent = value;
            outputs.send(0, Midi { at, bytes: [0xE0 | self.channel, (value & 127) as u8, (value >> 7) as u8] });
        }
    }
}

impl Processor for Writing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let channel = values[CHANNEL].to.round().clamp(1.0, 16.0) as u8 - 1;
        let bends = is_on(values[BENDS]);
        if channel != self.channel {
            self.end(&mut outputs, 0);
            self.channel = channel;
            (self.bent, self.wheel) = (8192, 0);
        }
        if !bends {
            self.bend(&mut outputs, 0, 0.0);
        }
        for i in 0..frames {
            let at = i as u32;
            let pitch = inputs.get(0, 0)[i] * OCTAVES * 12.0;
            let velocity = if inputs.is_wired(2) { inputs.get(2, 0)[i] * 127.0 } else { values[VELOCITY].to };
            let velocity = velocity.round().clamp(1.0, 127.0) as u8;
            if self.gate.opens(inputs.get(1, 0)[i]) {
                self.end(&mut outputs, at);
                self.waits = WAITS * self.rate;
            }
            if !self.gate.high {
                self.waits = 0.0;
                self.end(&mut outputs, at);
                continue;
            }
            if self.waits > 0.0 {
                self.waits -= 1.0;
                if self.waits <= 0.0 {
                    let note = key(pitch);
                    if bends {
                        self.bend(&mut outputs, at, pitch + MIDDLE - f32::from(note));
                    }
                    self.sent.on(&mut outputs, at, channel, note, velocity);
                    (self.note, self.other) = (Some(note), (note, 0.0));
                }
                continue;
            }
            let Some(note) = self.note else { continue };
            let off = pitch + MIDDLE - f32::from(note);
            // Bent as far as a wheel goes, and then it is another note.
            let far = if bends { BEND } else { PAST };
            let now = key(pitch);
            if off.abs() <= far || now == note {
                self.other.1 = 0.0;
                continue;
            }
            self.other = (now, if self.other.0 == now { self.other.1 + 1.0 } else { 0.0 });
            if self.other.1 >= STAYS * self.rate || bends {
                if bends {
                    self.bend(&mut outputs, at, pitch + MIDDLE - f32::from(now));
                }
                // The new one before the old one ends, so that a synth with one voice slides on.
                self.sent.on(&mut outputs, at, channel, now, velocity);
                self.sent.off(&mut outputs, at, channel, note);
                (self.note, self.other) = (Some(now), (now, 0.0));
            }
        }
        // The wheels, at the end of a stretch.
        self.age += frames as f32;
        if self.age >= APART * self.rate && frames > 0 {
            let (at, last) = (frames as u32 - 1, frames - 1);
            self.age = 0.0;
            if let (true, Some(note)) = (bends, self.note) {
                let off = inputs.get(0, 0)[last] * OCTAVES * 12.0 + MIDDLE - f32::from(note);
                self.bend(&mut outputs, at, off.clamp(-BEND, BEND));
            }
            let wheel = if inputs.is_wired(3) { (inputs.get(3, 0)[last] * 127.0).round().clamp(0.0, 127.0) as i32 } else { 0 };
            if wheel != self.wheel {
                self.wheel = wheel;
                outputs.send(0, Midi { at, bytes: [0xB0 | self.channel, 1, wheel as u8] });
            }
        }
    }
    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
    fn trace(&self, to: &[AtomicF32]) {
        self.sent.show(to);
    }
}
