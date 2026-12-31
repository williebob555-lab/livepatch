//! A keyboard on the bench, played with the mouse or with the computer's keys.
//!
//! Its keys arrive as MIDI from [`crate::midi::port_of`], which is no jack of the
//! block. It plays one voice as CV, and all of its notes as MIDI.

use super::midi_in::{Voice, glide};
use super::modular::{effect, module, port};
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Midi, Outputs, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Keyboard;

const OCTAVES: f64 = 3.0;
/// A note is at least this long. Otherwise a quick click, whose two ends arrive
/// in the same cycle, would be none.
const LEAST_SECONDS: f32 = 0.02;

impl KindOf for Keyboard {
    fn kind(&self) -> Kind {
        let out = |id: &str, title: &str, signal| port(id, title, Direction::Out, signal);
        let ports = vec![out("midi", "MIDI", Signal::Midi), out("pitch", "1V/Oct", Signal::Cv), out("gate", "Gate", Signal::Cv), out("velocity", "Velocity", Signal::Cv)];
        module(crate::midi::KEYBOARD, "Keyboard", ports, vec![linear("octave", "Octave", Unit::None, (-OCTAVES, OCTAVES), 0.0), glide(), switch("hold", "Hold")])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), true, false, |rate, _| Box::new(Keys::new(rate)))
    }
}

#[derive(Clone, Copy, Default)]
struct Key {
    /// A finger is on it.
    down: bool,
    /// The note that it began. Another octave does not change that.
    note: Option<u8>,
    /// Samples that the note has to go on for.
    rest: u32,
}

struct Keys {
    rate: f32,
    keys: [Key; 128],
    /// How many of them sound. Without any there is nothing to look after.
    sounding: usize,
    newest: Option<u8>,
    voice: Voice,
}

impl Keys {
    fn new(rate: f32) -> Self {
        Self { rate, keys: [Key::default(); 128], sounding: 0, newest: None, voice: Voice::new(rate) }
    }

    fn say(&mut self, outputs: &mut Outputs, at: usize, glide: f32, bytes: [u8; 3]) {
        self.voice.hear(bytes, glide > 0.0);
        outputs.send(0, Midi { at: at as u32, bytes });
    }

    fn end(&mut self, key: usize, outputs: &mut Outputs, at: usize, glide: f32) {
        if let Some(note) = self.keys[key].note.take() {
            self.sounding -= 1;
            // Two keys can have the same note, if the octave changed between them.
            if !self.keys.iter().any(|k| k.note == Some(note)) {
                self.say(outputs, at, glide, [0x80, note, 0]);
            }
        }
    }

    fn press(&mut self, key: u8, velocity: u8, octave: i32, hold: bool, outputs: &mut Outputs, at: usize, glide: f32) {
        let was = self.keys[usize::from(key)];
        if hold && !self.keys.iter().any(|k| k.down) {
            // What is held makes way for the first new key, and the same key again only ends it.
            (0..128).for_each(|k| self.end(k, outputs, at, glide));
            if was.note.is_some() {
                self.keys[usize::from(key)].down = true;
                return;
            }
        } else {
            self.end(usize::from(key), outputs, at, glide);
        }
        let note = u8::try_from(i32::from(key) + 12 * octave).ok().filter(|n| *n < 128);
        self.keys[usize::from(key)] = Key { down: true, note, rest: (LEAST_SECONDS * self.rate) as u32 };
        if let Some(note) = note {
            self.sounding += 1;
            self.newest = Some(key);
            self.say(outputs, at, glide, [0x90, note, velocity]);
        }
    }
}

impl Processor for Keys {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let (octave, glide, hold) = (values[0].to.round() as i32, values[1].to, is_on(values[2]));
        if self.sounding > 0 {
            for key in 0..128 {
                let Key { down, note, rest } = self.keys[key];
                self.keys[key].rest = rest.saturating_sub(frames as u32);
                if note.is_some() && !down && !hold && rest == 0 {
                    self.end(key, &mut outputs, 0, glide);
                }
            }
        }
        // Everything arrives at the start of a cycle, so nothing is lost by taking it at the start of a chunk.
        for message in inputs.midi(0) {
            let [status, key, velocity] = message.bytes;
            match status & 0xF0 {
                0x90 if velocity > 0 => self.press(key & 0x7F, velocity & 0x7F, octave, hold, &mut outputs, 0, glide),
                0x80 | 0x90 => self.keys[usize::from(key & 0x7F)].down = false,
                _ => {}
            }
        }
        self.voice.sound(glide, frames, |i, all| {
            all.into_iter().take(3).enumerate().for_each(|(output, value)| outputs.get(output, 0)[i] = value);
        });
    }

    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }

    /// The key that sounds, as the interface numbers them.
    fn reading(&self) -> f32 {
        let sounds = |k: u8| self.keys[usize::from(k)].note.is_some();
        self.newest.filter(|k| sounds(*k)).or_else(|| (0..128).rev().find(|k| sounds(*k))).map_or(-1.0, f32::from)
    }
}
