//! One digit made of seven segments, from a number in binary.

use super::modular::{Gate, effect, module, port};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Display;

pub const DISPLAY: &str = "display";

/// The number, the signs that take its place, and whether it is lit. In the order of the jacks.
const MINUS: usize = 4;
const PLUS: usize = 5;
const LIT: usize = 6;
const JACKS: usize = 7;
/// What it says while it shows a sign. Up to 15 it is the number.
const SHOWS_MINUS: f32 = 16.0;
const SHOWS_PLUS: f32 = 17.0;
const DARK: f32 = -1.0;

impl KindOf for Display {
    fn kind(&self) -> Kind {
        let into = |id: &str, title: &str| port(id, title, Direction::In, Signal::Cv);
        module(DISPLAY, "Display", vec![
            into("bit1", "1"),
            into("bit2", "2"),
            into("bit4", "4"),
            into("bit8", "8"),
            into("minus", "−"),
            into("plus", "+"),
            into("lit", "Light"),
        ], vec![])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |_, _| Box::new(Showing { jacks: Default::default(), shows: DARK }))
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Showing {
    jacks: [Gate; JACKS],
    shows: f32,
}

impl Processor for Showing {
    /// No eye sees more than the end of each chunk.
    fn process(&mut self, io: &mut Io, _: &Values) {
        let last = io.frames() - 1;
        let (inputs, _) = io.split();
        for (jack, gate) in self.jacks.iter_mut().enumerate() {
            gate.opens(inputs.get(jack, 0)[last]);
        }
        let high = |jack: usize| self.jacks[jack].high;
        self.shows = if inputs.is_wired(LIT) && !high(LIT) {
            DARK
        } else if high(MINUS) {
            SHOWS_MINUS
        } else if high(PLUS) {
            SHOWS_PLUS
        } else if (0..MINUS).any(|bit| inputs.is_wired(bit)) {
            (0..MINUS).map(|bit| f32::from(u8::from(high(bit)) << bit)).sum()
        } else {
            DARK
        };
    }

    fn reading(&self) -> f32 {
        self.shows
    }
}
