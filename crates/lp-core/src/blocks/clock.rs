//! One clock for everything: its own tempo, or that of a MIDI clock or of pulses,
//! given out as both.
//!
//! It counts as MIDI does, in 24 ticks a beat. A clock from outside says where it is
//! at each of its pulses. Between two of them it goes on as fast as before, but
//! never past the next one, so nothing is counted twice when the tempo moves.

use super::modular::{Gate, Pulse, module, port, telling};
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Midi, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Clock;

pub const CLOCK: &str = "clock";
/// Ticks of a MIDI clock in a beat.
const BEAT: f64 = 24.0;
/// What its output can give in a beat.
const RATES: [f64; 5] = [1.0, 2.0, 4.0, 8.0, 24.0];
/// A start goes ahead of the first tick, because instruments need a moment for it.
const AHEAD: f64 = 0.001;
/// After so many of its own periods without a pulse, or so many seconds, it has stopped.
const PERIODS: f64 = 2.5;
const LONGEST: f64 = 2.5;
/// How much of a new period counts. The tempo on the screen would jump otherwise.
const SHARE: f64 = 0.12;

const TEMPO: usize = 0;
const RUN: usize = 1;
const RATE: usize = 2;
const PULSES: usize = 3;

impl KindOf for Clock {
    fn kind(&self) -> Kind {
        let cv = |id: &str, title: &str, direction| port(id, title, direction, Signal::Cv);
        module(
            CLOCK,
            "Clock",
            vec![
                port("midi", "MIDI", Direction::In, Signal::Midi),
                cv("clock", "Clock", Direction::In),
                port("notes", "MIDI", Direction::Out, Signal::Midi),
                cv("clockOut", "Clock", Direction::Out),
                cv("reset", "Reset", Direction::Out),
                cv("gate", "Run", Direction::Out),
            ],
            vec![
                log("tempo", "Tempo", Unit::None, (20.0, 300.0), 120.0),
                Param { default: 1.0, ..switch("run", "Run") },
                linear("clocks", "Clock", Unit::None, (0.0, 4.0), 2.0),
                linear("pulses", "Pulses", Unit::None, (1.0, 24.0), 4.0),
            ],
        )
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        telling(self.kind(), 4, |rate, _| Box::new(Beating::new(f64::from(rate))))
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Source {
    Own,
    Midi,
    Pulses,
}

struct Beating {
    rate: f64,
    source: Source,
    runs: bool,
    /// Where it is, in ticks since the start, and the last one that was given out.
    at: f64,
    given: i64,
    /// Samples for a tick.
    period: f64,
    /// Of a clock from outside: the tick of its last pulse, or none since the start, how long ago that was, and whether there was one at all.
    mark: Option<i64>,
    age: f64,
    heard: bool,
    /// It has said when it starts or stops, so that its ticks alone don't start anything.
    says: bool,
    was_on: bool,
    gate: Gate,
    clock: Pulse,
    reset: Pulse,
}

impl Beating {
    fn new(rate: f64) -> Self {
        Self {
            rate,
            source: Source::Own,
            runs: false,
            at: 0.0,
            given: -1,
            period: rate * 60.0 / 120.0 / BEAT,
            mark: None,
            age: 0.0,
            heard: false,
            says: false,
            was_on: false,
            gate: Gate::default(),
            clock: Pulse::default(),
            reset: Pulse::default(),
        }
    }

    fn tells(outputs: &mut lp_graph::Outputs, at: usize, status: u8) {
        outputs.send(0, Midi { at: at as u32, bytes: [status, 0, 0] });
    }

    /// From the beginning, or from this tick.
    fn start(&mut self, outputs: &mut lp_graph::Outputs, i: usize, tick: i64) {
        (self.runs, self.given, self.mark) = (true, tick - 1, None);
        self.at = tick as f64 - if self.source == Source::Own { AHEAD * self.rate / self.period } else { 1.0 };
        Self::tells(outputs, i, if tick == 0 { 0xFA } else { 0xFB });
        if tick == 0 {
            self.reset.begin(self.rate as f32);
        }
    }

    fn stop(&mut self, outputs: &mut lp_graph::Outputs, i: usize) {
        if std::mem::take(&mut self.runs) {
            Self::tells(outputs, i, 0xFC);
        }
    }

    /// A pulse from outside, which is worth this many ticks.
    fn pulse(&mut self, ticks: i64) {
        if self.heard && self.age < LONGEST * self.rate {
            let new = self.age / ticks as f64;
            // Another tempo at once, and the small errors of a clock slowly.
            self.period = if (new / self.period - 1.0).abs() > 0.15 { new } else { self.period + (new - self.period) * SHARE };
        }
        (self.heard, self.age) = (true, 0.0);
        if self.runs {
            let mark = self.mark.map_or(self.given + 1, |mark| mark + ticks);
            (self.mark, self.at) = (Some(mark), mark as f64);
        }
    }
}

impl Processor for Beating {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let on = is_on(values[RUN]);
        let each = BEAT / RATES[(values[RATE].to.round() as usize).min(RATES.len() - 1)];
        let pulses = f64::from(values[PULSES].to.round().clamp(1.0, 24.0));
        let worth = (BEAT / pulses).round().max(1.0) as i64;
        let wired = inputs.is_wired(0);
        if wired != (self.source == Source::Pulses) {
            self.stop(&mut outputs, 0);
            (self.source, self.heard, self.says) = (if wired { Source::Pulses } else { Source::Own }, false, false);
        }
        // The key takes over from a clock that is silent.
        if on && !self.was_on && self.source == Source::Midi && (!self.heard || self.age > LONGEST / 5.0 * self.rate) {
            (self.source, self.says) = (Source::Own, false);
        }
        self.was_on = on;
        let mut messages = inputs.midi(0).iter().peekable();
        for i in 0..frames {
            while let Some(message) = messages.next_if(|m| m.at as usize <= i || i + 1 == frames) {
                if wired {
                    continue;
                }
                let [status, low, high] = message.bytes;
                if matches!(status, 0xF8 | 0xFA | 0xFB) && self.source == Source::Own {
                    self.stop(&mut outputs, i);
                    (self.source, self.heard, self.mark, self.given) = (Source::Midi, false, None, -1);
                }
                match status {
                    0xF8 => {
                        if !self.runs && !self.says && on {
                            self.start(&mut outputs, i, 0);
                        }
                        self.pulse(1);
                    }
                    0xFA | 0xFB if on => {
                        self.says = true;
                        self.stop(&mut outputs, i);
                        let from = if status == 0xFA { 0 } else { self.given + 1 };
                        self.start(&mut outputs, i, from);
                    }
                    0xFC if self.source == Source::Midi => {
                        self.says = true;
                        self.stop(&mut outputs, i);
                    }
                    // The place in the song, in sixteenths.
                    0xF2 if self.source == Source::Midi && !self.runs => self.given = (i64::from(high & 127) << 7 | i64::from(low & 127)) * 6 - 1,
                    _ => {}
                }
            }
            if self.gate.opens(inputs.get(0, 0)[i]) && wired {
                if !self.runs && on {
                    self.start(&mut outputs, i, 0);
                }
                self.pulse(worth);
            }
            match self.source {
                Source::Own => {
                    self.period = self.rate * 60.0 / BEAT / f64::from(values[TEMPO].at(i, frames));
                    if on != self.runs {
                        if on { self.start(&mut outputs, i, 0) } else { self.stop(&mut outputs, i) }
                    }
                    self.at += 1.0 / self.period;
                }
                outside => {
                    self.age += 1.0;
                    let ticks = if outside == Source::Midi { 1 } else { worth };
                    let late = self.age > (PERIODS * self.period * ticks as f64).max(0.1 * self.rate);
                    if !on {
                        self.stop(&mut outputs, i);
                    } else if self.runs && self.mark.is_some() && late {
                        self.stop(&mut outputs, i);
                        self.says = false;
                    }
                    if let Some(mark) = self.mark.filter(|_| self.runs) {
                        self.at = (self.at + 1.0 / self.period).min((mark + ticks) as f64 - 1e-6);
                    }
                }
            }
            let mut clock = self.clock.step();
            if self.runs && self.at.floor() as i64 > self.given {
                // The place after a jump is the one that counts.
                while (self.given as f64) < self.at.floor() {
                    self.given += 1;
                    Self::tells(&mut outputs, i, 0xF8);
                    if self.given as f64 % each == 0.0 {
                        // Shorter than half of its period, however fast it is.
                        self.clock.begin((self.rate as f32).min((self.period * each * 0.5 / 0.005) as f32));
                        clock = self.clock.step();
                    }
                }
            }
            outputs.get(0, 0)[i] = clock;
            outputs.get(1, 0)[i] = self.reset.step();
            outputs.get(2, 0)[i] = f32::from(self.runs);
        }
    }
    fn reset(&mut self) {
        *self = Self::new(self.rate);
    }
    /// Its tempo, the beat in a bar of four, whether it runs, and what it follows: 0 itself, 1 MIDI, 2 pulses.
    fn trace(&self, to: &[AtomicF32]) {
        let outside = self.source != Source::Own;
        to[0].store(if outside && !self.heard { 0.0 } else { (self.rate * 60.0 / BEAT / self.period) as f32 });
        to[1].store((self.at.max(0.0) / BEAT % 4.0) as f32);
        to[2].store(f32::from(self.runs));
        to[3].store(self.source as u8 as f32);
    }
}
