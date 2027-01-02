//! Notes from a keyboard, as CV for one voice.
//!
//! The newest key that is still down is the one that sounds. With nothing in its
//! MIDI jack, the wiring connects that to the keyboard that is chosen. All that it
//! hears also leaves it as MIDI, so that chords stay whole.

use super::modular::{VOLT, effect, module, port};
use super::{linear, lowest};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct MidiIn;

/// Semitones at either end of the pitch strip, which is what keyboards expect.
const BEND: f32 = 2.0;
/// The gate shuts for so long when a key is pressed while another is still
/// down, so that an envelope begins again.
const AGAIN_SECONDS: f32 = 0.001;
/// Modulation comes in 128 steps, which are smoothed.
const SMOOTH_SECONDS: f32 = 0.005;
const MIDDLE: u8 = 60;

impl KindOf for MidiIn {
    fn kind(&self) -> Kind {
        let out = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Cv);
        module("midi-in", "MIDI In", vec![port("midi", "MIDI", Direction::In, Signal::Midi), out("pitch", "1V/Oct"), out("gate", "Gate"), out("velocity", "Velocity"), out("mod", "Mod"), port("notes", "MIDI", Direction::Out, Signal::Midi)], vec![
            glide(),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), true, false, |rate, _| Box::new(Voice::new(rate)))
    }
}

/// How long the pitch takes from one key to the next.
pub fn glide() -> Param {
    lowest(linear("glide", "Glide", Unit::Seconds, (0.0, 1.0), 0.0), "Off")
}

/// One voice that is played with MIDI.
pub struct Voice {
    rate: f32,
    /// The keys that are down with their velocity, the newest last.
    down: [(u8, u8); 128],
    count: usize,
    /// The pedal holds what was let go.
    pedal: bool,
    held: bool,
    pitch: f32,
    goal: f32,
    velocity: f32,
    bend: (f32, f32),
    wheel: (f32, f32),
    /// Samples until the gate opens again.
    shut: u32,
    /// The gate was open at the last sample. One note can end in the same moment as the next begins.
    open: bool,
}

impl Voice {
    pub fn new(rate: f32) -> Self {
        Self { rate, down: [(0, 0); 128], count: 0, pedal: false, held: false, pitch: 0.0, goal: 0.0, velocity: 0.0, bend: (0.0, 0.0), wheel: (0.0, 0.0), shut: 0, open: false }
    }

    fn lift(&mut self, key: u8) {
        let Some(at) = self.down[..self.count].iter().position(|(k, _)| *k == key) else { return };
        self.down.copy_within(at + 1..self.count, at);
        self.count -= 1;
    }

    /// The newest key sounds.
    fn aim(&mut self, fresh: bool) {
        if self.count == 0 {
            return;
        }
        let (key, velocity) = self.down[self.count - 1];
        self.goal = (f32::from(key) - f32::from(MIDDLE)) / 12.0 * VOLT;
        if fresh {
            self.velocity = f32::from(velocity) / 127.0;
        }
    }

    pub fn hear(&mut self, [status, first, second]: [u8; 3], glides: bool) {
        // Also from a sender that breaks the rules: `down` has room for 128 keys.
        let (first, second) = (first & 0x7F, second & 0x7F);
        match status & 0xF0 {
            0x90 if second > 0 => {
                let sounds = self.open || self.count > 0 || self.held;
                self.lift(first);
                self.down[self.count] = (first, second);
                self.count += 1;
                self.aim(true);
                if sounds {
                    self.shut = (AGAIN_SECONDS * self.rate) as u32;
                } else if !glides {
                    self.pitch = self.goal;
                }
                self.held = self.pedal;
            }
            0x80 | 0x90 => {
                let sounded = self.count > 0 && self.down[self.count - 1].0 == first;
                self.lift(first);
                if sounded && !self.pedal {
                    self.aim(false);
                }
            }
            0xB0 => match first {
                1 => self.wheel.1 = f32::from(second) / 127.0,
                64 => {
                    self.pedal = second >= 64;
                    self.held = self.pedal && (self.held || self.count > 0);
                    if !self.pedal {
                        self.aim(false);
                    }
                }
                120 | 123 => {
                    self.count = 0;
                    self.held = false;
                }
                _ => {}
            },
            0xE0 => {
                let bend = (i32::from(second) << 7 | i32::from(first)) - 8192;
                self.bend.1 = bend as f32 / 8192.0 * BEND / 12.0 * VOLT;
            }
            _ => {}
        }
    }
}

impl Voice {
    /// The next samples of pitch, gate, velocity and modulation.
    pub fn sound(&mut self, glide: f32, frames: usize, mut to: impl FnMut(usize, [f32; 4])) {
        // It has gone all but a hundredth of the way in the time on the knob.
        let way = if glide > 0.0 { 1.0 - (0.01f32.ln() / (glide * self.rate)).exp() } else { 1.0 };
        let smooth = 1.0 - (-1.0 / (SMOOTH_SECONDS * self.rate)).exp();
        for i in 0..frames {
            self.pitch += (self.goal - self.pitch) * way;
            self.bend.0 += (self.bend.1 - self.bend.0) * smooth;
            self.wheel.0 += (self.wheel.1 - self.wheel.0) * smooth;
            let open = (self.count > 0 || self.held) && self.shut == 0;
            self.shut = self.shut.saturating_sub(1);
            self.open = open;
            to(i, [self.pitch + self.bend.0, if open { 1.0 } else { 0.0 }, self.velocity, self.wheel.0]);
        }
    }
}

impl Processor for Voice {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let glide = values[0].to;
        let mut at = 0;
        // Between two messages, and after the last.
        for message in inputs.midi(0).iter().map(Some).chain([None]) {
            let next = message.map_or(frames, |m| (m.at as usize).clamp(at, frames));
            self.sound(glide, next - at, |i, all| {
                all.into_iter().enumerate().for_each(|(output, value)| outputs.get(output, 0)[at + i] = value);
            });
            at = next;
            if let Some(message) = message {
                self.hear(message.bytes, glide > 0.0);
                outputs.send(0, *message);
            }
        }
    }

    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
}
