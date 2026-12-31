//! Eight steps, each with a note or a rest, and a clock that takes them one by one.

use super::midi_in::glide;
use super::modular::{Gate, VOLT, effect, module, port};
use super::sample_hold::Way;
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Sequencer;

pub const SEQUENCER: &str = "sequencer";
pub const STEPS: usize = 8;
/// Beats a minute. A beat has four steps.
const TEMPO: (f64, f64) = (20.0, 300.0);
/// Two octaves either way from middle C, in semitones.
const NOTES: (f64, f64) = (-24.0, 24.0);
/// Something to hear before anything is set: a minor pentatonic scale up and down, with a rest.
const FIRST: [f64; STEPS] = [0.0, 3.0, 7.0, 10.0, 12.0, 10.0, 7.0, 3.0];

const TEMPO_AT: usize = 0;
const LENGTH: usize = 1;
const GATE: usize = 2;
const GLIDE: usize = 3;
const RUN: usize = 4;
const NOTE: usize = 5;
const ON: usize = NOTE + STEPS;
/// Both jacks can get their pulse from one cable. A reset this soon after a clock still counts for that step.
const TOGETHER: f32 = 0.002;

impl KindOf for Sequencer {
    fn kind(&self) -> Kind {
        let mut params = vec![
            log("tempo", "Tempo", Unit::None, TEMPO, 120.0),
            linear("steps", "Steps", Unit::None, (1.0, STEPS as f64), STEPS as f64),
            linear("gate", "Gate", Unit::Percent, (5.0, 100.0), 50.0),
            glide(),
            Param { default: 1.0, ..switch("run", "Run") },
        ];
        params.extend(FIRST.iter().enumerate().map(|(i, note)| linear(&format!("note{}", i + 1), &format!("Note {}", i + 1), Unit::None, NOTES, *note)));
        params.extend((1..=STEPS).map(|i| Param { default: 1.0, ..switch(&format!("on{i}"), &format!("Step {i}")) }));
        module(SEQUENCER, "Sequencer", vec![
            port("clock", "Clock", Direction::In, Signal::Cv),
            port("reset", "Reset", Direction::In, Signal::Cv),
            port("clockOut", "Clock", Direction::Out, Signal::Cv),
            port("pitch", "1V/Oct", Direction::Out, Signal::Cv),
            port("gate", "Gate", Direction::Out, Signal::Cv),
        ], params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Stepping::new(rate)))
    }
}

struct Stepping {
    rate: f32,
    clock: Gate,
    reset: Gate,
    /// The step that sounds. Nothing has been played before the first.
    step: Option<usize>,
    /// How long this step has gone on and how long it will, in samples. With a
    /// clock from outside that is as long as the one before.
    age: f32,
    length: f32,
    pitch: Way,
}

impl Stepping {
    fn new(rate: f32) -> Self {
        Self { rate, clock: Gate::default(), reset: Gate::default(), step: None, age: 0.0, length: 0.0, pitch: Way::default() }
    }
    fn begin(&mut self, step: usize) {
        self.step = Some(step);
        self.age = 0.0;
    }
}

/// In the scale of the jack.
fn pitch(semitones: f32) -> f32 {
    semitones.round() / 12.0 * VOLT
}

impl Processor for Stepping {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let runs = is_on(values[RUN]);
        let outside = inputs.is_wired(0);
        let steps = (values[LENGTH].to.round() as usize).clamp(1, STEPS);
        for i in 0..frames {
            let own = self.rate * 60.0 / 4.0 / values[TEMPO_AT].at(i, frames);
            if !outside || self.length == 0.0 {
                self.length = own;
            }
            let ticks = self.clock.opens(inputs.get(0, 0)[i]);
            let resets = self.reset.opens(inputs.get(1, 0)[i]);
            let next = self.step.map_or(0, |s| s + 1) % steps;
            if !runs {
                self.step = None;
            } else if outside {
                if ticks {
                    // After a pause the last tempo still holds.
                    if self.step.is_some() && self.age < 4.0 * self.rate {
                        self.length = self.age;
                    }
                    self.begin(if resets { 0 } else { next });
                } else if resets {
                    if self.age < TOGETHER * self.rate {
                        let age = self.age;
                        self.begin(0);
                        self.age = age;
                    } else {
                        self.step = None;
                    }
                }
            } else if resets {
                self.begin(0);
            } else if self.step.is_none() || self.age >= self.length {
                // What is left over goes to the next step, so the tempo is exact.
                let over = if self.step.is_some() { (self.age - self.length).min(1.0) } else { 0.0 };
                self.begin(next);
                self.age = over;
            }
            let (mut gate, mut clock) = (false, outside && self.clock.high);
            if let Some(step) = self.step {
                let sounds = is_on(values[ON + step]);
                if sounds {
                    let note = pitch(values[NOTE + step].to);
                    if note != self.pitch.aim() {
                        self.pitch.go(note, values[GLIDE].to, self.rate);
                    }
                }
                let part = values[GATE].to / 100.0;
                // At the end of its way the gate stays open until a rest.
                gate = sounds && (part >= 0.995 || self.age < self.length * part);
                if !outside {
                    clock = self.age < self.length / 2.0;
                }
            }
            self.age += 1.0;
            outputs.get(0, 0)[i] = f32::from(clock);
            outputs.get(1, 0)[i] = self.pitch.step();
            outputs.get(2, 0)[i] = f32::from(gate);
        }
    }

    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }

    /// The step that it is at, counted from 0.
    fn reading(&self) -> f32 {
        self.step.map_or(-1.0, |s| s as f32)
    }
}
