//! A curve drawn by hand, that goes round as an LFO or runs once as an envelope.

use super::modular::{Gate, Pulse, SWING, VOLT, module, port, telling};
use super::{is_on, linear, log, lowest, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Curves;

/// The curve is straight between these. The interface draws it in the same way (`modulation.ts`).
pub const POINTS: usize = 64;
const TIMES: (f64, f64) = (0.005, 60.0);
/// Ticks of a clock for one round.
const LENGTHS: (f64, f64) = (1.0, 64.0);
/// A clock and a trigger this close to each other are meant together.
const TOGETHER: f32 = 0.002;

const TIME: usize = 0;
const LENGTH: usize = 1;
const STEPS: usize = 2;
const LOOP: usize = 3;
const POINT: usize = 4;

/// Something to see and hear before anybody has drawn: a slow rise with a second, smaller hump.
fn first(i: usize) -> f64 {
    let t = i as f64 / POINTS as f64 * std::f64::consts::TAU;
    let v = (3.3 * (t - 0.7).sin() + 1.5 * (2.0 * t + 0.6).sin() + 0.5 * (3.0 * t).cos()).clamp(-5.0, 5.0);
    (v * 10.0).round() / 10.0
}

impl KindOf for Curves {
    fn kind(&self) -> Kind {
        let mut params = vec![
            log("time", "Time", Unit::Seconds, TIMES, 2.0),
            linear("length", "Length", Unit::None, LENGTHS, 16.0),
            lowest(linear("steps", "Steps", Unit::None, (1.0, 32.0), 1.0), "Smooth"),
            Param { default: 1.0, ..switch("loop", "Loop") },
        ];
        params.extend((0..POINTS).map(|i| linear(&format!("point{}", i + 1), &format!("Point {}", i + 1), Unit::None, (-5.0, 5.0), first(i))));
        module("curves", "Curves", vec![
            port("clock", "Clock", Direction::In, Signal::Cv),
            port("trigger", "Trig", Direction::In, Signal::Cv),
            port("out", "±5 V", Direction::Out, Signal::Cv),
            port("up", "0–10 V", Direction::Out, Signal::Cv),
            port("end", "End", Direction::Out, Signal::Cv),
        ], params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 2, |rate, _| Box::new(Drawn::new(rate)))
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Drawn {
    rate: f32,
    clock: Gate,
    trigger: Gate,
    /// How far through the curve it is, from 0 to 1. `None` while it waits.
    at: Option<f64>,
    /// With a clock: how many ticks this round has had, how long ago the last tick or trigger was, and how long one takes.
    ticks: u32,
    age: f32,
    since_tick: f32,
    tick: Option<f32>,
    since_trigger: f32,
    volts: f32,
    end: Pulse,
}

impl Drawn {
    fn new(rate: f32) -> Self {
        Self { rate, clock: Gate::default(), trigger: Gate::default(), at: None, ticks: 0, age: f32::INFINITY, since_tick: f32::INFINITY, tick: None, since_trigger: f32::INFINITY, volts: 0.0, end: Pulse::default() }
    }
}

/// The curve here, in volts. In a round its end leads to its beginning, and otherwise it stays as it ends.
fn curve(at: f64, steps: usize, round: bool, values: &Values) -> f32 {
    let at = if steps > 1 { ((at * steps as f64).floor() + 0.5) / steps as f64 } else { at };
    let place = at * POINTS as f64;
    let i = (place as usize).min(POINTS - 1);
    let next = if i + 1 < POINTS { i + 1 } else if round { 0 } else { i };
    let (from, to) = (values[POINT + i].to, values[POINT + next].to);
    from + (to - from) * (place - i as f64) as f32
}

impl Processor for Drawn {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let clocked = inputs.is_wired(0);
        let round = is_on(values[LOOP]);
        let length = values[LENGTH].to.round().max(1.0) as u32;
        let steps = values[STEPS].to.round() as usize;
        if !clocked {
            (self.tick, self.age, self.since_tick) = (None, f32::INFINITY, f32::INFINITY);
        }
        for i in 0..frames {
            let own = values[TIME].at(i, frames) * self.rate;
            let ticks = self.clock.opens(inputs.get(0, 0)[i]);
            let starts = self.trigger.opens(inputs.get(1, 0)[i]);
            self.since_trigger += 1.0;
            if ticks && clocked {
                // After a pause the last tempo still holds.
                if self.since_tick < 4.0 * self.rate {
                    self.tick = Some(self.since_tick);
                }
                if self.since_trigger > TOGETHER * self.rate {
                    self.ticks += 1;
                }
                (self.age, self.since_tick) = (0.0, 0.0);
            }
            if starts {
                self.since_trigger = 0.0;
                self.ticks = 0;
                self.at = Some(0.0);
                // A tick right before this one still counts for it.
                if self.age > TOGETHER * self.rate {
                    self.age = 0.0;
                }
            } else if self.at.is_none() && round {
                self.at = Some(0.0);
                self.ticks = 0;
            }
            if let Some(was) = self.at {
                let mut now = was;
                if clocked {
                    // Between two ticks it goes on at the pace of the last, and waits for one that is late.
                    let tick = self.tick.unwrap_or(own / length as f32).max(1.0);
                    now = (f64::from(self.ticks) + f64::from((self.age / tick).min(1.0))) / f64::from(length);
                } else if !starts {
                    now += 1.0 / f64::from(own);
                }
                if now >= 1.0 && (!clocked || self.ticks >= length || !round) {
                    self.end.begin(self.rate);
                    self.ticks = self.ticks.saturating_sub(length);
                    self.at = round.then(|| now.fract());
                } else {
                    self.at = Some(now.min(0.999_999));
                }
            }
            // At rest it is where it ends.
            self.volts = curve(self.at.unwrap_or(1.0), steps, round, values);
            self.age += 1.0;
            self.since_tick += 1.0;
            outputs.get(0, 0)[i] = self.volts * VOLT;
            outputs.get(1, 0)[i] = self.volts * VOLT + SWING;
            outputs.get(2, 0)[i] = self.end.step();
        }
    }

    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }

    fn trace(&self, to: &[AtomicF32]) {
        to[0].store(self.at.map_or(-1.0, |at| at as f32));
        to[1].store(self.volts);
    }
}
