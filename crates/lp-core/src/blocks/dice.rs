//! A die that gives another voltage at each trigger. It can go through its last throws again, and change only some of them.

use super::midi_in::glide;
use super::modular::{Gate, VOLT, module, port, telling};
use super::noise::Dice as Random;
use super::sample_hold::Way;
use super::{is_on, linear, lowest, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Dice;

/// With one side more than the most, it stops at any voltage.
const SIDES: (f64, f64) = (2.0, 21.0);
const VOLTS: (f64, f64) = (-5.0, 5.0);
/// The longest row of throws that it can go through again.
const LONGEST: usize = 16;

const SIDES_AT: usize = 0;
const LOW: usize = 1;
const HIGH: usize = 2;
const LOOP: usize = 3;
const CHANGE: usize = 4;
const GLIDE: usize = 5;
const ROLL: usize = 6;

impl KindOf for Dice {
    fn kind(&self) -> Kind {
        module("dice", "Dice", vec![
            port("trigger", "Roll", Direction::In, Signal::Cv),
            port("out", "Out", Direction::Out, Signal::Cv),
        ], vec![
            linear("sides", "Sides", Unit::None, SIDES, 6.0),
            linear("low", "Low", Unit::None, VOLTS, VOLTS.0),
            linear("high", "High", Unit::None, VOLTS, VOLTS.1),
            lowest(linear("loop", "Loop", Unit::None, (1.0, LONGEST as f64), 1.0), "Off"),
            linear("change", "Change", Unit::Percent, (0.0, 100.0), 10.0),
            glide(),
            // Rolls whenever it changes.
            switch("roll", "Roll"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 1 + LONGEST, |rate, _| Box::new(Rolling::new(rate)))
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Rolling {
    rate: f32,
    gate: Gate,
    random: Random,
    roll: Option<bool>,
    count: u32,
    /// The last throws from 0 to 1, the newest first. So the sides and the voltages can change, and the row stays.
    past: [f32; LONGEST],
    way: Way,
}

impl Rolling {
    fn new(rate: f32) -> Self {
        let mut random = Random::default();
        let past = std::array::from_fn(|_| throw(&mut random));
        Self { rate, gate: Gate::default(), random, roll: None, count: 0, past, way: Way::default() }
    }
}

/// From 0 up to 1, but never 1.
fn throw(random: &mut Random) -> f32 {
    ((random.roll() + 1.0) / 2.0).clamp(0.0, 0.999_999)
}

/// The voltage of a throw. The sides lie evenly between both ends, which are two of them.
fn volts(thrown: f32, values: &Values) -> f32 {
    let sides = values[SIDES_AT].to.round();
    let share = if sides >= SIDES.1 as f32 { thrown } else { (thrown * sides).floor() / (sides - 1.0) };
    (values[LOW].to + (values[HIGH].to - values[LOW].to) * share) * VOLT
}

impl Processor for Rolling {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let now = is_on(values[ROLL]);
        let mut by_hand = self.roll.is_some_and(|was| was != now);
        self.roll = Some(now);
        let row = (values[LOOP].to.round() as usize).clamp(1, LONGEST);
        let mut aim = volts(self.past[0], values);
        for i in 0..frames {
            if self.gate.opens(inputs.get(0, 0)[i]) || by_hand {
                by_hand = false;
                let anew = row == 1 || (self.random.roll() + 1.0) * 50.0 < values[CHANGE].to;
                let next = if anew { throw(&mut self.random) } else { self.past[row - 1] };
                self.past.rotate_right(1);
                self.past[0] = next;
                self.count = (self.count + 1) % 1_000_000;
                aim = volts(next, values);
            }
            if aim != self.way.aim() {
                self.way.go(aim, values[GLIDE].to, self.rate);
            }
            outputs.get(0, 0)[i] = self.way.step();
        }
    }

    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(self.count as f32);
        to[1..].iter().zip(self.past).for_each(|(to, past)| to.store(past));
    }
}
