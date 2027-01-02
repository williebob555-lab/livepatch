//! Plays the keys that are held one after another.

use super::modular::{Gate, module, port, telling};
use super::noise::Dice;
use super::notes::{Sent, Told, told};
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Outputs, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Arp;

/// So many keys can be held.
const KEYS: usize = 16;
/// Steps that the picture has room for.
const SHOWN: usize = 32;
/// Keys that go down together are one chord, in seconds: it waits so long for the others.
const TOGETHER: f32 = 0.012;

const MODE: usize = 0;
const OCTAVES: usize = 1;
const LENGTH: usize = 2;
const TEMPO: usize = 3;
const HOLD: usize = 4;

const DOWN: usize = 1;
const BOTH: usize = 2;
const PLAYED: usize = 3;
const RANDOM: usize = 4;
const CHORD: usize = 5;

impl KindOf for Arp {
    fn kind(&self) -> Kind {
        module(
            "arp",
            "Arpeggiator",
            vec![port("midi", "MIDI", Direction::In, Signal::Midi), port("clock", "Clock", Direction::In, Signal::Cv), port("notes", "MIDI", Direction::Out, Signal::Midi)],
            vec![
                linear("order", "Order", Unit::None, (0.0, 5.0), 0.0),
                linear("octaves", "Octaves", Unit::None, (1.0, 4.0), 2.0),
                linear("gate", "Gate", Unit::Percent, (5.0, 100.0), 50.0),
                log("tempo", "Tempo", Unit::None, (20.0, 300.0), 120.0),
                switch("hold", "Hold"),
            ],
        )
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 3 + SHOWN, |rate, _| Box::new(Climbing::new(rate)))
    }
}

#[derive(Clone, Copy, Default)]
struct Key {
    channel: u8,
    note: u8,
    velocity: u8,
    down: bool,
}

struct Climbing {
    rate: f32,
    /// In the order in which they were played.
    keys: [Key; KEYS],
    count: usize,
    clock: Gate,
    /// The next step, and the place of the one that sounds.
    step: usize,
    place: Option<usize>,
    /// How long this step has gone on and will, in samples.
    age: f32,
    length: f32,
    /// What sounds, so many of them.
    sounding: [(u8, u8); KEYS],
    sounds: usize,
    sent: Sent,
    dice: Dice,
    order: usize,
    octaves: usize,
}

impl Climbing {
    fn new(rate: f32) -> Self {
        Self {
            rate,
            keys: [Key::default(); KEYS],
            count: 0,
            clock: Gate::default(),
            step: 0,
            place: None,
            age: 0.0,
            length: 0.0,
            sounding: [(0, 0); KEYS],
            sounds: 0,
            sent: Sent::default(),
            dice: Dice::default(),
            order: 0,
            octaves: 1,
        }
    }

    fn quiet(&mut self, outputs: &mut Outputs, at: u32) {
        for &(channel, note) in &self.sounding[..std::mem::take(&mut self.sounds)] {
            self.sent.off(outputs, at, channel, note);
        }
    }

    fn press(&mut self, key: Key, holds: bool) {
        // With Hold, a new chord takes the place of the one that was let go.
        if holds && self.keys[..self.count].iter().all(|k| !k.down) {
            self.count = 0;
        }
        if self.count == 0 {
            (self.step, self.place, self.age) = (0, None, 0.0);
        }
        if let Some(known) = self.keys[..self.count].iter_mut().find(|k| k.note == key.note) {
            *known = key;
        } else if self.count < KEYS {
            self.keys[self.count] = key;
            self.count += 1;
        }
    }

    fn release(&mut self, gone: impl Fn(&Key) -> bool, holds: bool) {
        self.keys[..self.count].iter_mut().filter(|k| gone(k)).for_each(|k| k.down = false);
        if !holds {
            self.forget();
        }
    }

    /// Takes out what no finger is on.
    fn forget(&mut self) {
        let mut kept = 0;
        for i in 0..self.count {
            if self.keys[i].down {
                self.keys[kept] = self.keys[i];
                kept += 1;
            }
        }
        self.count = kept;
    }

    /// How many steps there are until it begins again.
    fn round(&self) -> usize {
        let all = self.count * self.octaves;
        match self.order {
            CHORD => self.octaves,
            BOTH if all > 2 => 2 * all - 2,
            _ => all,
        }
    }

    /// The key at a place of the climb, and how many octaves it is moved.
    fn at(&self, place: usize) -> (Key, u8) {
        let mut keys = self.keys;
        let keys = &mut keys[..self.count];
        if self.order != PLAYED {
            keys.sort_unstable_by_key(|k| k.note);
        }
        let all = self.count * self.octaves;
        let place = match self.order {
            DOWN => all - 1 - place % all,
            BOTH if place >= all => 2 * all - 2 - place,
            _ => place % all,
        };
        (keys[place % self.count], (place / self.count) as u8)
    }

    fn take(&mut self, outputs: &mut Outputs, at: u32) {
        self.quiet(outputs, at);
        let round = self.round();
        if round == 0 {
            return;
        }
        let place = match self.order {
            RANDOM => {
                let thrown = ((self.dice.roll() * 0.5 + 0.5) * round as f32) as usize % round;
                // Not the same twice.
                if round > 2 && self.place == Some(thrown) { (thrown + 1) % round } else { thrown }
            }
            _ => self.step % round,
        };
        self.step = (self.step + 1) % round;
        self.place = Some(place);
        if self.order == CHORD {
            for i in 0..self.count {
                self.sound(outputs, at, self.keys[i], place as u8);
            }
        } else {
            let (key, octave) = self.at(place);
            self.sound(outputs, at, key, octave);
        }
    }

    fn sound(&mut self, outputs: &mut Outputs, at: u32, key: Key, octave: u8) {
        let note = key.note + 12 * octave;
        if note < 128 {
            self.sent.on(outputs, at, key.channel, note, key.velocity);
            self.sounding[self.sounds] = (key.channel, note);
            self.sounds += 1;
        }
    }
}

impl Processor for Climbing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let holds = is_on(values[HOLD]);
        self.order = values[MODE].to.round().clamp(0.0, 5.0) as usize;
        self.octaves = values[OCTAVES].to.round().clamp(1.0, 4.0) as usize;
        let part = values[LENGTH].to / 100.0;
        let outside = inputs.is_wired(0);
        if !holds {
            self.forget();
        }
        let mut messages = inputs.midi(0).iter().peekable();
        for i in 0..frames {
            let at = i as u32;
            while let Some(message) = messages.next_if(|m| m.at as usize <= i || i + 1 == frames) {
                match told(message.bytes) {
                    Told::On { channel, note, velocity } => self.press(Key { channel, note, velocity, down: true }, holds),
                    Told::Off { channel, note } => self.release(|k| k.channel == channel && k.note == note, holds),
                    Told::Quiet => self.release(|_| true, holds),
                    // A clock in between is not for what plays the notes.
                    Told::Other if message.bytes[0] >= 0xF0 => {}
                    Told::Other => outputs.send(0, *message),
                }
            }
            let own = self.rate * 60.0 / 4.0 / values[TEMPO].at(i, frames);
            if !outside || self.length == 0.0 {
                self.length = own;
            }
            let ticks = self.clock.opens(inputs.get(0, 0)[i]);
            let due = if outside {
                if ticks && self.place.is_some() && self.age < 4.0 * self.rate {
                    self.length = self.age;
                }
                ticks
            } else if self.place.is_some() {
                self.age >= self.length
            } else {
                self.count > 0 && self.age >= TOGETHER * self.rate
            };
            if self.count == 0 {
                self.quiet(&mut outputs, at);
                self.place = None;
                self.age = 0.0;
                continue;
            }
            if due {
                let over = if outside || self.place.is_none() { 0.0 } else { (self.age - self.length).min(1.0) };
                self.take(&mut outputs, at);
                self.age = over;
            } else if part < 0.995 && self.sounds > 0 && self.age >= self.length * part {
                self.quiet(&mut outputs, at);
            }
            self.age += 1.0;
        }
    }
    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
    /// The place of the step that sounds or -1, whether it sounds, how many steps there are, and the note of each.
    fn trace(&self, to: &[AtomicF32]) {
        let round = self.round();
        to[0].store(self.place.filter(|_| round > 0).map_or(-1.0, |p| p as f32));
        to[1].store(f32::from(self.sounds > 0));
        to[2].store(round as f32);
        for (place, to) in to[3..].iter().enumerate() {
            to.store(if place >= round || self.count == 0 {
                -1.0
            } else if self.order == CHORD {
                f32::from(self.keys[0].note) + 12.0 * place as f32
            } else {
                let (key, octave) = self.at(place);
                f32::from(key.note) + 12.0 * f32::from(octave)
            });
        }
    }
}
