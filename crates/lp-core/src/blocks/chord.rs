//! Makes a chord of each key.

use super::modular::{module, port, telling};
use super::notes::{SHOWN, Sent, Told, told};
use super::{linear, lowest};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Chord;

/// In semitones from the key. The interface has their names.
const CHORDS: [&[u8]; 12] =
    [&[0, 4, 7], &[0, 3, 7], &[0, 7, 12], &[0, 2, 7], &[0, 5, 7], &[0, 4, 7, 10], &[0, 4, 7, 11], &[0, 3, 7, 10], &[0, 4, 7, 14], &[0, 3, 7, 10, 14], &[0, 3, 6], &[0, 12]];
const MOST: usize = 5;
const MAJOR: [bool; 12] = [true, false, true, false, true, true, false, true, false, true, false, true];
const MINOR: [bool; 12] = [true, false, true, true, false, true, false, true, true, false, true, false];
/// Notes that are still to come, while a chord is strummed.
const COMING: usize = 64;

const CHORD: usize = 0;
const TURN: usize = 1;
const STRUM: usize = 2;
const SCALE: usize = 3;
const ROOT: usize = 4;

impl KindOf for Chord {
    fn kind(&self) -> Kind {
        module(
            "chord",
            "Chord",
            vec![port("midi", "MIDI", Direction::In, Signal::Midi), port("notes", "MIDI", Direction::Out, Signal::Midi)],
            vec![
                linear("chord", "Chord", Unit::None, (0.0, (CHORDS.len() - 1) as f64), 0.0),
                linear("inversion", "Inversion", Unit::None, (0.0, 3.0), 0.0),
                lowest(linear("strum", "Strum", Unit::Seconds, (0.0, 0.15), 0.0), "Off"),
                linear("key", "Key", Unit::None, (0.0, 2.0), 0.0),
                linear("root", "Root", Unit::None, (0.0, 11.0), 0.0),
            ],
        )
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2 * SHOWN, |rate, _| Box::new(Stacking::new(rate)))
    }
}

#[derive(Clone, Copy, Default)]
struct Note {
    /// The key that it is for.
    key: u8,
    channel: u8,
    note: u8,
    velocity: u8,
    /// Samples until it begins.
    wait: f32,
}

struct Stacking {
    rate: f32,
    /// What each key plays now, so that turning a knob never leaves a note behind. 255 is none.
    keys: Box<[[[u8; MOST]; 128]; 16]>,
    coming: [Note; COMING],
    count: usize,
    sent: Sent,
}

const NONE: u8 = 255;

/// The nearest note of the scale, and the lower one of two.
fn into_scale(note: u8, root: u8, scale: &[bool; 12]) -> u8 {
    let fits = |note: i32| scale[(note - i32::from(root)).rem_euclid(12) as usize];
    let note = i32::from(note);
    (0..6).flat_map(|by| [note - by, note + by]).find(|&n| fits(n)).unwrap_or(note).clamp(0, 127) as u8
}

impl Stacking {
    fn new(rate: f32) -> Self {
        Self { rate, keys: Box::new([[[NONE; MOST]; 128]; 16]), coming: [Note::default(); COMING], count: 0, sent: Sent::default() }
    }

    fn release(&mut self, outputs: &mut lp_graph::Outputs, at: u32, channel: u8, key: u8) {
        let mut kept = 0;
        for i in 0..self.count {
            let note = self.coming[i];
            if note.key == key && note.channel == channel {
                // It never began.
                let plays = &mut self.keys[channel as usize][key as usize];
                plays.iter_mut().filter(|n| **n == note.note).for_each(|n| *n = NONE);
            } else {
                self.coming[kept] = note;
                kept += 1;
            }
        }
        self.count = kept;
        for note in std::mem::replace(&mut self.keys[channel as usize][key as usize], [NONE; MOST]) {
            if note != NONE {
                self.sent.off(outputs, at, channel, note);
            }
        }
    }

    fn press(&mut self, outputs: &mut lp_graph::Outputs, at: u32, (channel, key, velocity): (u8, u8, u8), values: &Values) {
        self.release(outputs, at, channel, key);
        let whole = |param: usize, most: usize| (values[param].to.round().max(0.0) as usize).min(most);
        let chord = CHORDS[whole(CHORD, CHORDS.len() - 1)];
        let mut notes = [NONE; MOST];
        let scale = [None, Some(&MAJOR), Some(&MINOR)][whole(SCALE, 2)];
        for (i, tone) in chord.iter().enumerate() {
            // An inversion puts its lowest notes an octave up.
            let up = if i < whole(TURN, 3).min(chord.len() - 1) { 12 } else { 0 };
            let note = u32::from(key) + u32::from(*tone) + up;
            if note > 127 {
                continue;
            }
            let note = scale.map_or(note as u8, |scale| into_scale(note as u8, whole(ROOT, 11) as u8, scale));
            // Two tones can meet on one note of the scale.
            if !notes.contains(&note) {
                notes[i] = note;
            }
        }
        self.keys[channel as usize][key as usize] = notes;
        notes.sort_unstable();
        let apart = values[STRUM].to * self.rate;
        for (i, note) in notes.into_iter().filter(|n| *n != NONE).enumerate() {
            if i == 0 || apart < 1.0 || self.count == COMING {
                self.sent.on(outputs, at, channel, note, velocity);
            } else {
                self.coming[self.count] = Note { key, channel, note, velocity, wait: at as f32 + i as f32 * apart };
                self.count += 1;
            }
        }
    }

    /// What is due until this frame.
    fn come(&mut self, outputs: &mut lp_graph::Outputs, until: f32) {
        let mut i = 0;
        while i < self.count {
            let note = self.coming[i];
            if note.wait < until {
                self.sent.on(outputs, note.wait.max(0.0) as u32, note.channel, note.note, note.velocity);
                self.count -= 1;
                self.coming.copy_within(i + 1..self.count + 1, i);
            } else {
                i += 1;
            }
        }
    }
}

impl Processor for Stacking {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames() as f32;
        let (inputs, mut outputs) = io.split();
        for message in inputs.midi(0) {
            self.come(&mut outputs, message.at as f32);
            match told(message.bytes) {
                Told::On { channel, note, velocity } => self.press(&mut outputs, message.at, (channel, note, velocity), values),
                Told::Off { channel, note } => self.release(&mut outputs, message.at, channel, note),
                Told::Quiet => {
                    self.count = 0;
                    self.keys.iter_mut().flatten().for_each(|notes| *notes = [NONE; MOST]);
                    self.sent.quiet(&mut outputs, message.at);
                }
                Told::Other => outputs.send(0, *message),
            }
        }
        self.come(&mut outputs, frames);
        self.coming[..self.count].iter_mut().for_each(|note| note.wait -= frames);
    }
    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
    fn trace(&self, to: &[AtomicF32]) {
        self.sent.show(to);
    }
}
