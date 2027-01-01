//! Echoes, as from a tape: turning the time bends their pitch and never clicks. With a clock plugged in, the time is a
//! note of it.

use super::modular::{Gate, port};
use super::{both, is_on, linear, log, lowest, pedal, rests_at, shares};
use crate::kinds::KindOf;
use lp_graph::{CHUNK, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::f32::consts::{FRAC_PI_2, TAU};
use std::sync::Arc;

pub struct Delay;

const TIMES: (f64, f64) = (0.01, 2.0);
/// The longest echo, in seconds. Only a slow clock makes one longer than the knob does.
const LONGEST: f32 = 4.0;
/// Notes that the echoes can come in, in beats: from a 32nd to a whole one, with triplets and dotted ones between. The
/// names are in `gear.ts`.
pub const NOTES: [f32; 14] = [0.125, 1.0 / 6.0, 0.25, 1.0 / 3.0, 0.375, 0.5, 2.0 / 3.0, 0.75, 1.0, 4.0 / 3.0, 1.5, 2.0, 3.0, 4.0];
const EIGHTH: f64 = 5.0;
/// Pulses in a beat. As many as from the Sequencer and the Beat.
const PULSES: (f64, f64) = (1.0, 24.0);
const SIXTEENTHS: f64 = 4.0;
/// A pulse this many times later than usual comes after a pause, and says nothing of the tempo.
const LATE: f32 = 2.5;
const TONES: (f64, f64) = (400.0, 20_000.0);
/// The tape runs at most this much faster or slower while the time changes.
const HURRY: f32 = 0.7;
/// How fast the time follows the knob, in seconds.
const FOLLOW: f32 = 0.08;
/// The two ways a worn tape sways: how often in a second, and how far, in seconds.
const WOW: (f32, f32) = (0.6, 0.003);
const FLUTTER: (f32, f32) = (6.3, 0.0002);
/// What stays in the echoes has no direct current: below this, in hertz, it fades away.
const GROUND: f32 = 10.0;

const TIME: usize = 0;
const REPEATS: usize = 1;
const TONE: usize = 2;
const WOBBLE: usize = 3;
const MIX: usize = 4;
const NOTE: usize = 5;
const CLOCK_IN: usize = 6;
const ON: usize = 7;

impl KindOf for Delay {
    fn kind(&self) -> Kind {
        let mut kind = pedal("delay", "Delay", vec![
            log("time", "Time", Unit::Seconds, TIMES, 0.35),
            linear("repeats", "Repeats", Unit::Percent, (0.0, 100.0), 40.0),
            log("tone", "Tone", Unit::Hertz, TONES, 6000.0),
            lowest(linear("wobble", "Wobble", Unit::Percent, (0.0, 100.0), 0.0), "Off"),
            lowest(linear("mix", "Mix", Unit::Percent, (0.0, 100.0), 25.0), "Dry"),
            linear("note", "Note", Unit::None, (0.0, NOTES.len() as f64 - 1.0), EIGHTH),
            linear("pulses", "Clock in", Unit::None, PULSES, SIXTEENTHS),
        ]);
        kind.ports.insert(1, port("clock", "Clock", Direction::In, Signal::Cv));
        kind
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        super::modular::effect(self.kind(), false, true, |rate, inputs| Box::new(Tape::new(rate, inputs[0])))
    }
}

struct Tape {
    rate: f32,
    clock: Clock,
    lines: Vec<Line>,
    /// Frames in each line, a power of two.
    long: usize,
    at: usize,
    /// How much of the line was written since it began. What is older counts as silence, so that forgetting takes no time.
    filled: usize,
    /// In frames. Below 0 it has not begun.
    time: f32,
    wow: f32,
    flutter: f32,
}

/// Hears how long a beat is. All times are in frames.
struct Clock {
    gate: Gate,
    /// When the last pulses came, counted from the newest one, which is the first. A beat and its start fit in.
    ago: [f32; PULSES.1 as usize + 1],
    heard: usize,
    /// Since the newest pulse.
    age: f32,
    beat: Option<f32>,
}

impl Clock {
    fn new() -> Self {
        Self { gate: Gate::default(), ago: [0.0; PULSES.1 as usize + 1], heard: 0, age: 0.0, beat: None }
    }
    fn hears(&mut self, cv: f32, pulses: usize) {
        self.age += 1.0;
        if !self.gate.opens(cv) {
            return;
        }
        let before = pulses.min(self.heard.saturating_sub(1));
        if before > 0 && self.age > LATE * self.ago[before] / before as f32 {
            self.heard = 0;
        }
        for k in (1..self.ago.len()).rev() {
            self.ago[k] = self.ago[k - 1] + self.age;
        }
        self.age = 0.0;
        self.heard = (self.heard + 1).min(self.ago.len());
        // Over a whole beat, so that a clock with swing is as even as another.
        let over = pulses.min(self.heard - 1);
        if over > 0 {
            let beat = self.ago[over] * pulses as f32 / over as f32;
            // Pulses come at whole frames. That alone must not bend the sound.
            if self.beat.is_none_or(|was| (beat - was).abs() > 1.5 * pulses as f32 / over as f32) {
                self.beat = Some(beat);
            }
        }
    }
    /// What it has heard no longer belongs to what comes. The tempo stays.
    fn pause(&mut self) {
        (self.heard, self.age, self.gate) = (0, 0.0, Gate::default());
    }
}

struct Line {
    tape: Vec<f32>,
    /// The tone, and the part of the sound that does not move.
    dull: f32,
    ground: f32,
}

impl Tape {
    fn new(rate: f32, channels: usize) -> Self {
        let long = (((LONGEST + 2.0 * (WOW.1 + FLUTTER.1)) * rate) as usize + CHUNK + 8).next_power_of_two();
        let lines = (0..channels).map(|_| Line { tape: super::memory(long, 0.0), dull: 0.0, ground: 0.0 }).collect();
        Self { rate, clock: Clock::new(), lines, long, at: 0, filled: 0, time: -1.0, wow: 0.0, flutter: 0.0 }
    }
}

/// Unchanged up to full level, and never more than twice that, so that endless repeats can pile up without harm.
fn bend(x: f32) -> f32 {
    if x.abs() <= 1.0 { x } else { x.signum() * (1.0 + (x.abs() - 1.0).tanh()) }
}

/// Halves a time until it is short enough, so that it stays in the rhythm.
fn fitting(mut time: f32, most: f32) -> f32 {
    while time > most {
        time /= 2.0;
    }
    time
}

impl Processor for Tape {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let mask = self.long - 1;
        let follow = 1.0 - (-1.0 / (FOLLOW * self.rate)).exp();
        let ground = 1.0 - (-TAU * GROUND / self.rate).exp();
        let dull = both(values[TONE], |hertz| 1.0 - (-TAU * hertz / self.rate).exp());
        let (dry, wet) = shares(values[MIX]);
        let mut times = [0.0f32; CHUNK];
        let (inputs, mut outputs) = io.split();
        let clocked = inputs.is_wired(1);
        if !clocked {
            self.clock = Clock::new();
        }
        let note = NOTES[(values[NOTE].to.round().max(0.0) as usize).min(NOTES.len() - 1)];
        let pulses = (values[CLOCK_IN].to.round() as usize).clamp(1, PULSES.1 as usize);
        for (i, time) in times[..frames].iter_mut().enumerate() {
            if clocked {
                self.clock.hears(inputs.get(1, 0)[i], pulses);
            }
            let wanted = match self.clock.beat {
                Some(beat) => fitting(beat * note, LONGEST * self.rate).max(TIMES.0 as f32 * self.rate),
                // Until it has heard two pulses.
                None => values[TIME].at(i, frames) * self.rate,
            };
            if self.time < 0.0 {
                self.time = wanted;
            }
            self.time += ((wanted - self.time) * follow).clamp(-HURRY, HURRY);
            *time = self.time;
        }
        let (wow, flutter) = (WOW.0 / self.rate, FLUTTER.0 / self.rate);
        for (channel, line) in self.lines.iter_mut().enumerate() {
            let input = inputs.get(0, channel);
            // The other side sways at another moment, which makes the echoes wide.
            let aside = channel as f32 * FRAC_PI_2;
            for (i, to) in outputs.get(0, channel).iter_mut().enumerate() {
                let worn = values[WOBBLE].at(i, frames) / 100.0;
                let mut back = times[i];
                if worn > 0.0 {
                    let sway = |(_, far): (f32, f32), phase: f32| far * (1.0 + (TAU * phase + aside).sin());
                    back += worn * self.rate * (sway(WOW, self.wow + i as f32 * wow) + sway(FLUTTER, self.flutter + i as f32 * flutter));
                }
                let whole = back as usize;
                let at = |k: usize| if k <= self.filled + i { line.tape[(self.at + i).wrapping_sub(k) & mask] } else { 0.0 };
                // `whole` is at least 1, because the shortest time is many frames.
                let echo = super::between([at(whole - 1), at(whole), at(whole + 1), at(whole + 2)], back - whole as f32);
                line.dull += (echo - line.dull) * dull.at(i, frames);
                line.ground += (line.dull - line.ground) * ground;
                let echo = line.dull - line.ground;
                let sound = if input[i].is_finite() { input[i] } else { 0.0 };
                line.tape[(self.at + i) & mask] = bend(sound + echo * values[REPEATS].at(i, frames) / 100.0);
                *to = sound * dry.at(i, frames) + echo * wet.at(i, frames);
            }
        }
        self.at = (self.at + frames) & mask;
        self.filled = (self.filled + frames).min(self.long - CHUNK);
        self.wow = (self.wow + frames as f32 * wow).fract();
        self.flutter = (self.flutter + frames as f32 * flutter).fract();
    }

    fn is_neutral(&self, values: &Values) -> bool {
        rests_at(values[MIX], 0.0)
    }

    fn is_off(&self, values: &Values) -> bool {
        !is_on(values[ON])
    }

    fn reset(&mut self) {
        (self.filled, self.time) = (0, -1.0);
        self.clock.pause();
        for line in &mut self.lines {
            (line.dull, line.ground) = (0.0, 0.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The beat after pulses this far apart.
    fn beat(clock: &mut Clock, pulses: usize, apart: &[usize]) -> f32 {
        for &frames in apart {
            (0..frames).for_each(|i| clock.hears(if i < 10 { 1.0 } else { 0.0 }, pulses));
        }
        clock.beat.unwrap()
    }

    #[test]
    fn a_beat_is_heard_from_any_even_clock() {
        for pulses in [1, 2, 4, 24] {
            assert_eq!(beat(&mut Clock::new(), pulses, &[24_000 / pulses; 30]), 24_000.0);
        }
        // Swing, and pulses that come a frame early or late, leave it as it is.
        let mut clock = Clock::new();
        beat(&mut clock, 4, &[9000, 3000, 9000, 3000, 9000]);
        for _ in 0..8 {
            assert_eq!(beat(&mut clock, 4, &[3000]), 24_000.0);
            assert_eq!(beat(&mut clock, 4, &[9000]), 24_000.0);
        }
        let mut clock = Clock::new();
        let first = beat(&mut clock, 24, &[1000; 30]);
        assert_eq!(beat(&mut clock, 24, &[1001, 1000, 999, 1000, 1000, 1001, 999, 1000, 1000]), first);
    }

    #[test]
    fn a_pause_is_no_slow_beat_and_a_slow_beat_is_heard() {
        let mut clock = Clock::new();
        beat(&mut clock, 4, &[6000; 8]);
        assert_eq!(beat(&mut clock, 4, &[100_000, 10]), 24_000.0);
        let mut clock = Clock::new();
        beat(&mut clock, 4, &[6000; 8]);
        assert_eq!(beat(&mut clock, 4, &[30_000; 8]), 120_000.0);
    }
}
