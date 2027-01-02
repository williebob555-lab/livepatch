//! Takes MIDI apart: each thing that a keyboard or an app sends, as CV of its own,
//! so that it can move any knob.

use super::linear;
use super::lowest;
use super::midi_in::{Voice, glide};
use super::modular::{SWING, module, port, telling};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct MidiCv;

/// Controllers that can be chosen, and what they are at first: what keyboards call brightness, resonance, attack and release.
const FIRST: [f64; 4] = [74.0, 71.0, 73.0, 72.0];
const SMOOTH_SECONDS: f32 = 0.005;

const GLIDE: usize = 0;
const CHANNEL: usize = 1;
const NUMBER: usize = 2;
/// The outputs after those of the [`Voice`]: the wheel for the pitch, the pressure on the keys, and the controllers.
const MORE: usize = 2 + FIRST.len();

impl KindOf for MidiCv {
    fn kind(&self) -> Kind {
        let out = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Cv);
        let mut ports = vec![port("midi", "MIDI", Direction::In, Signal::Midi), out("pitch", "1V/Oct"), out("gate", "Gate"), out("velocity", "Velocity"), out("mod", "Mod"), out("bend", "Bend"), out("pressure", "Pressure")];
        ports.extend((1..=FIRST.len()).map(|i| out(&format!("control{i}"), &format!("CC {}", ["A", "B", "C", "D"][i - 1]))));
        ports.push(port("notes", "MIDI", Direction::Out, Signal::Midi));
        let mut params = vec![glide(), lowest(linear("channel", "Channel", Unit::None, (0.0, 16.0), 0.0), "All")];
        params.extend(FIRST.iter().enumerate().map(|(i, number)| linear(&format!("number{}", i + 1), &format!("CC {}", ["A", "B", "C", "D"][i]), Unit::None, (0.0, 127.0), *number)));
        module("midi-cv", "MIDI to CV", ports, params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2 + 4 + MORE, |rate, _| Box::new(Apart::new(rate)))
    }
}

struct Apart {
    rate: f32,
    voice: Voice,
    channel: u8,
    /// Where each is and where it goes.
    more: [(f32, f32); MORE],
    /// The last value of every controller, so that another number has its own at once.
    controls: [f32; 128],
    /// The controller that was moved last, and how often any was.
    moved: (f32, u32),
    says: [f32; 4],
}

impl Apart {
    fn new(rate: f32) -> Self {
        Self { rate, voice: Voice::new(rate), channel: 0, more: [(0.0, 0.0); MORE], controls: [0.0; 128], moved: (-1.0, 0), says: [0.0; 4] }
    }
    fn hear(&mut self, [status, first, second]: [u8; 3]) {
        let share = |value: u8| f32::from(value & 127) / 127.0;
        match status & 0xF0 {
            0xA0 => self.more[1].1 = share(second),
            0xD0 => self.more[1].1 = share(first),
            0xE0 => self.more[0].1 = ((i32::from(second & 127) << 7 | i32::from(first & 127)) - 8192) as f32 / 8192.0 * SWING,
            // From 120 on they are no knobs.
            0xB0 if first < 120 => {
                self.controls[usize::from(first)] = share(second);
                self.moved = (f32::from(first), (self.moved.1 + 1) % 100_000);
            }
            _ => {}
        }
    }
}

impl Processor for Apart {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let glide = values[GLIDE].to;
        let channel = values[CHANNEL].to.round().clamp(0.0, 16.0) as u8;
        if channel != self.channel {
            self.channel = channel;
            self.voice = Voice::new(self.rate);
        }
        let smooth = 1.0 - (-1.0 / (SMOOTH_SECONDS * self.rate)).exp();
        let mut at = 0;
        // Between two messages, and after the last.
        for message in inputs.midi(0).iter().map(Some).chain([None]) {
            let next = message.map_or(frames, |m| (m.at as usize).clamp(at, frames));
            for i in 0..FIRST.len() {
                self.more[2 + i].1 = self.controls[values[NUMBER + i].to.round().clamp(0.0, 127.0) as usize];
            }
            let says = &mut self.says;
            self.voice.sound(glide, next - at, |i, all| {
                all.into_iter().enumerate().for_each(|(output, value)| outputs.get(output, 0)[at + i] = value);
                *says = all;
            });
            for (i, (is, goal)) in self.more.iter_mut().enumerate() {
                for to in &mut outputs.get(4 + i, 0)[at..next] {
                    *is += (*goal - *is) * smooth;
                    *to = *is;
                }
            }
            at = next;
            if let Some(message) = message {
                outputs.send(0, *message);
                if channel == 0 || message.bytes[0] >= 0xF0 || message.bytes[0] & 15 == channel - 1 {
                    self.hear(message.bytes);
                    self.voice.hear(message.bytes, glide > 0.0);
                }
            }
        }
    }
    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
    /// The controller that was moved last or -1, how often one was, and every output as it is now.
    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(self.moved.0);
        to[1].store(self.moved.1 as f32);
        let all = self.says.into_iter().chain(self.more.iter().map(|(is, _)| *is));
        to[2..].iter().zip(all).for_each(|(to, value)| to.store(value));
    }
}
