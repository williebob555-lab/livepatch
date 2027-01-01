//! Sends notes out of LivePatch: to an instrument with a MIDI input, and to apps.
//! The wiring puts a port of [`crate::seq`] behind it.

use super::linear;
use super::lowest;
use super::modular::{module, port};
use super::notes::{SHOWN, Sent, Told, told};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Midi, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct MidiOut;

pub const MIDI_OUT: &str = "midi-out";
/// The setting with what it sends to. Without it that is the port for apps.
pub const INSTRUMENT: &str = "instrument";

impl KindOf for MidiOut {
    fn kind(&self) -> Kind {
        module(MIDI_OUT, "MIDI Out", vec![port("midi", "MIDI", Direction::In, Signal::Midi)], vec![lowest(linear("channel", "Channel", Unit::None, (0.0, 16.0), 0.0), "As played")])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Sending(self.kind().params))
    }
}

struct Sending(Vec<Param>);

impl Effect for Sending {
    fn params(&self) -> &[Param] {
        &self.0
    }
    fn inputs(&self) -> usize {
        0
    }
    fn outputs(&self) -> usize {
        0
    }
    fn midi_inputs(&self) -> usize {
        1
    }
    /// It has no jack, and leads to the port.
    fn midi_outputs(&self) -> usize {
        1
    }
    fn width(&self, _: usize, _: &[usize]) -> usize {
        1
    }
    fn trace(&self) -> usize {
        1 + 2 * SHOWN
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Sends::default())
    }
}

#[derive(Default)]
struct Sends {
    sent: Sent,
    channel: u8,
    /// How many messages have gone out, for its light.
    count: u32,
}

impl Processor for Sends {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let (inputs, mut outputs) = io.split();
        let channel = values[0].to.round().clamp(0.0, 16.0) as u8;
        if channel != self.channel {
            self.sent.quiet(&mut outputs, 0);
            self.channel = channel;
        }
        let place = |played: u8| if channel == 0 { played } else { channel - 1 };
        for &Midi { at, bytes } in inputs.midi(0) {
            self.count = (self.count + 1) % 100_000;
            match told(bytes) {
                Told::On { channel, note, velocity } => self.sent.on(&mut outputs, at, place(channel), note, velocity),
                Told::Off { channel, note } => self.sent.off(&mut outputs, at, place(channel), note),
                Told::Quiet => {
                    self.sent.quiet(&mut outputs, at);
                    outputs.send(0, Midi { at, bytes: [0xB0 | place(bytes[0] & 15), bytes[1], bytes[2]] });
                }
                Told::Other if bytes[0] >= 0xF0 => outputs.send(0, Midi { at, bytes }),
                Told::Other => outputs.send(0, Midi { at, bytes: [bytes[0] & 0xF0 | place(bytes[0] & 15), bytes[1], bytes[2]] }),
            }
        }
    }
    fn reset(&mut self) {
        *self = Self::default();
    }
    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(self.count as f32);
        self.sent.show(&to[1..]);
    }
}
