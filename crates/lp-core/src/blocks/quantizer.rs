//! Brings any voltage to the nearest note of a scale.
//!
//! The scale is twelve switches, counted from its root. So turning the root moves all of it, also by CV.

use super::midi_in::glide;
use super::modular::{Gate, Pulse, VOLT, module, port, telling};
use super::sample_hold::Way;
use super::{is_on, linear, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Quantizer;

const NOTES: usize = 12;
/// A minor pentatonic scale, in which any two notes sound well together.
const FIRST: [usize; 5] = [0, 3, 5, 7, 10];
const OCTAVES: (f64, f64) = (-4.0, 4.0);
/// In semitones: a voltage right between two notes must not make it go back and forth.
const STICKS: f32 = 0.15;
/// For the picture: how often in a second it looks, and how long it remembers.
const LOOKS: f32 = 24.0;
const PAST: usize = 64;

const ROOT: usize = 0;
const AMOUNT: usize = 1;
const OCTAVE: usize = 2;
const GLIDE: usize = 3;
const TONE: usize = 4;

impl KindOf for Quantizer {
    fn kind(&self) -> Kind {
        let mut params = vec![
            linear("root", "Root", Unit::None, (0.0, NOTES as f64 - 1.0), 0.0),
            linear("amount", "Range", Unit::Percent, (0.0, 100.0), 100.0),
            linear("octave", "Octave", Unit::None, OCTAVES, 0.0),
            glide(),
        ];
        params.extend((0..NOTES).map(|i| Param { default: if FIRST.contains(&i) { 1.0 } else { 0.0 }, ..switch(&format!("tone{}", i + 1), &format!("Tone {}", i + 1)) }));
        module("quantizer", "Quantizer", vec![
            port("in", "In", Direction::In, Signal::Cv),
            port("trigger", "Trig", Direction::In, Signal::Cv),
            port("out", "1V/Oct", Direction::Out, Signal::Cv),
            port("changed", "New", Direction::Out, Signal::Cv),
        ], params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2 + 2 * PAST, |rate, _| {
            Box::new(Snapping { rate, trigger: Gate::default(), note: None, heard: 0.0, way: Way::default(), changed: Pulse::default(), rests: 0.0, past: [[0.0; 2]; PAST], count: 0 })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Snapping {
    rate: f32,
    trigger: Gate,
    /// In semitones from middle C. Without a scale it is any number.
    note: Option<f32>,
    heard: f32,
    way: Way,
    changed: Pulse,
    /// Frames until it looks again, and what it saw: what came in and the note, in semitones. The newest is the last.
    rests: f32,
    past: [[f32; 2]; PAST],
    count: u32,
}

/// The note that is nearest to this. `scale` has a bit for each semitone from C.
fn nearest(semitones: f32, scale: u16, was: Option<f32>) -> f32 {
    let has = |note: f32| scale >> (note as i32).rem_euclid(NOTES as i32) & 1 == 1;
    let middle = semitones.round();
    let far = |note: f32| (note - semitones).abs();
    let mut best = f32::INFINITY;
    for k in 0..=NOTES / 2 {
        for note in [middle - k as f32, middle + k as f32] {
            if has(note) && far(note) < far(best) {
                best = note;
            }
        }
    }
    match was {
        Some(was) if was.fract() == 0.0 && has(was) && far(was) < far(best) + STICKS => was,
        _ => best,
    }
}

impl Processor for Snapping {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let root = values[ROOT].to.round() as usize % NOTES;
        let scale = (0..NOTES).filter(|k| is_on(values[TONE + k])).fold(0u16, |all, k| all | 1 << ((k + root) % NOTES));
        let amount = values[AMOUNT].to / 100.0;
        let up = values[OCTAVE].to.round() * VOLT;
        let waits = inputs.is_wired(1);
        for i in 0..frames {
            let semitones = inputs.get(0, 0)[i] * amount * (NOTES as f32 / VOLT);
            self.heard = if semitones.is_finite() { semitones } else { 0.0 };
            let asked = self.trigger.opens(inputs.get(1, 0)[i]);
            if !waits || asked {
                let note = if scale == 0 { self.heard } else { nearest(self.heard, scale, self.note) };
                if self.note != Some(note) {
                    self.note = Some(note);
                    // What is no note goes on all the time.
                    if scale != 0 {
                        self.changed.begin(self.rate);
                    }
                }
            }
            let to = self.note.unwrap_or(0.0) / NOTES as f32 * VOLT + up;
            if to != self.way.aim() {
                self.way.go(to, values[GLIDE].to, self.rate);
            }
            outputs.get(0, 0)[i] = self.way.step();
            outputs.get(1, 0)[i] = self.changed.step();
        }
        self.rests -= frames as f32;
        if self.rests <= 0.0 {
            self.rests += self.rate / LOOKS;
            self.past.rotate_left(1);
            self.past[PAST - 1] = [self.heard, self.note.unwrap_or(0.0)];
            self.count = (self.count + 1) % 1_000_000;
        }
    }

    /// Which of the twelve it plays, from C.
    fn reading(&self) -> f32 {
        self.note.map_or(-1.0, |note| note.round().rem_euclid(NOTES as f32))
    }

    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(self.count as f32);
        to[1].store(self.note.unwrap_or(0.0));
        to[2..].iter().zip(self.past.iter().flatten()).for_each(|(to, past)| to.store(*past));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_finds_the_nearest() {
        let major = 0b1010_1011_0101;
        assert_eq!(nearest(1.4, major, None), 2.0);
        assert_eq!(nearest(-1.2, major, None), -1.0);
        assert_eq!(nearest(-13.6, major, None), -13.0);
        assert_eq!(nearest(5.9, 1, None), 0.0, "from one octave to the next");
        assert_eq!(nearest(6.1, 1, None), 12.0);
        assert_eq!(nearest(6.05, 1, Some(0.0)), 0.0, "it sticks a little");
        assert_eq!(nearest(6.2, 1, Some(0.0)), 12.0);
        assert_eq!(nearest(1.0, major, Some(1.0)), 0.0, "but not to what the scale has no more");
    }
}
