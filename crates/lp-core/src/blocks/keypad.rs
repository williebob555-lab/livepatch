//! The keys of a calculator, pressed with the mouse or with the computer's keys.
//!
//! As with the Keyboard they arrive from [`crate::midi::port_of`], as notes: 0 to
//! 9 are the digits, and then come the others. Each press counts, however quick:
//! they wait for each other, and between two of them everything is low.

use super::modular::{effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Keypad;

pub const KEYPAD: &str = "keypad";

const DIGITS: u8 = 10;
/// The keys after the digits, in their order.
const OTHERS: [(&str, &str); 4] = [("plus", "+"), ("minus", "−"), ("equals", "="), ("clear", "C")];
/// The digit in binary. It stays after the key is let go, and is 0 from the
/// moment that one of the others is pressed.
const BITS: [(&str, &str); 4] = [("bit1", "1"), ("bit2", "2"), ("bit4", "4"), ("bit8", "8")];
/// A press is at least this long, and the next comes this much after it.
const LEAST_SECONDS: f32 = 0.02;
const GAP_SECONDS: f32 = 0.002;
const MOST_WAITING: usize = 16;

impl KindOf for Keypad {
    fn kind(&self) -> Kind {
        let out = |id: &str, title: &str| port(id, title, Direction::Out, Signal::Cv);
        let bits = BITS.iter().map(|(id, title)| out(id, title));
        let others = OTHERS.iter().map(|(id, title)| out(id, title));
        module(KEYPAD, "Keypad", bits.chain([out("digit", "Digit")]).chain(others).collect(), vec![])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), true, false, |rate, _| Box::new(Pad { rate, waiting: [0; MOST_WAITING], count: 0, held: None, down: None, age: 0.0, digit: 0 }))
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Pad {
    rate: f32,
    waiting: [u8; MOST_WAITING],
    count: usize,
    /// The key under the finger.
    held: Option<u8>,
    /// The key that is heard.
    down: Option<u8>,
    /// Samples since that began, or since the last one ended.
    age: f32,
    digit: u8,
}

impl Pad {
    fn step(&mut self, frames: f32) {
        self.age += frames;
        if let Some(key) = self.down {
            if self.age >= LEAST_SECONDS * self.rate && (self.count > 0 || self.held != Some(key)) {
                self.down = None;
                self.age = 0.0;
            }
        } else if self.count > 0 && self.age >= GAP_SECONDS * self.rate {
            let key = self.waiting[0];
            self.waiting.copy_within(1..self.count, 0);
            self.count -= 1;
            self.down = Some(key);
            self.age = 0.0;
            self.digit = if key < DIGITS { key } else { 0 };
        }
    }
}

impl Processor for Pad {
    fn process(&mut self, io: &mut Io, _: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        for message in inputs.midi(0) {
            let [status, key, velocity] = message.bytes;
            match status & 0xF0 {
                0x90 if velocity > 0 && usize::from(key) < usize::from(DIGITS) + OTHERS.len() => {
                    self.held = Some(key);
                    if self.count < MOST_WAITING {
                        self.waiting[self.count] = key;
                        self.count += 1;
                    }
                }
                0x80 | 0x90 if self.held == Some(key) => self.held = None,
                0xB0 if key == 123 => self.held = None,
                _ => {}
            }
        }
        // Like the messages, all of this happens at the start of a chunk.
        self.step(frames as f32);
        let mut is = |output: usize, high: bool| outputs.get(output, 0).fill(f32::from(high));
        for bit in 0..BITS.len() {
            is(bit, self.digit >> bit & 1 == 1);
        }
        is(BITS.len(), self.down.is_some_and(|key| key < DIGITS));
        for other in 0..OTHERS.len() {
            is(BITS.len() + 1 + other, self.down == Some(DIGITS + other as u8));
        }
    }

    /// The key that is heard.
    fn reading(&self) -> f32 {
        self.down.map_or(-1.0, f32::from)
    }
}
