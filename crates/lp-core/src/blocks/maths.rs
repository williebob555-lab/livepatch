//! After Make Noise's Maths: two slopes that rise and fall, two voltages, and what all four add up to.
//!
//! Each outer channel has one voltage that runs after what goes in, as fast as
//! Rise and Fall allow. A trigger sends it to the top and back down. The curve feeds
//! the voltage back into its own speed, as in the module, but it is evened out so that
//! the times on the knobs hold for every curve.

use super::modular::{Gate, VOLT, effect, module, port};
use super::{is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Inputs, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Maths;

/// Seconds from 0 to 10 volts. CV reaches farther, down to a cycle of 0.7 milliseconds and up to one of 25 minutes.
const TIMES: (f64, f64) = (0.0005, 60.0);
const REACH: (f32, f32) = (0.000_35, 750.0);
/// Where a slope turns round: after a trigger, and while it goes round by itself.
const TOP: f32 = 10.0 * VOLT;
const ROUND: f32 = 8.0 * VOLT;
/// How strongly a curve at its end bends: the fastest is e to this times as fast as the slowest.
const BEND: f32 = 5.0;
/// What is in the sockets of channels 2 and 3 while nothing is plugged in.
const OFFSETS: (f32, f32) = (10.0 * VOLT, 5.0 * VOLT);
/// No amplifier goes beyond its supply.
const MOST: f32 = 12.0 * VOLT;

/// The parameters of a slope, from the first of each.
const RISE: usize = 0;
const FALL: usize = 1;
const CURVE: usize = 2;
const CYCLE: usize = 3;
const EACH: usize = 4;
const AMOUNT: usize = 2 * EACH;
/// The sockets of a slope, in the same way.
const SIGNAL: usize = 0;
const TRIGGER: usize = 1;
const RISE_CV: usize = 2;
const BOTH_CV: usize = 3;
const FALL_CV: usize = 4;
const CYCLE_CV: usize = 5;
const SOCKETS: usize = 6;

impl KindOf for Maths {
    fn kind(&self) -> Kind {
        let cv = Signal::Cv;
        let mut ports = vec![];
        let mut params = vec![];
        for n in [1, 4] {
            let put = |id: &str, title: &str| port(&format!("{id}{n}"), title, Direction::In, cv);
            ports.extend([put("in", "In"), put("trigger", "Trig"), put("riseCv", "Rise"), put("bothCv", "Both"), put("fallCv", "Fall"), put("cycleCv", "Cycle")]);
            params.extend([
                log(&format!("rise{n}"), "Rise", Unit::Seconds, TIMES, 0.1),
                log(&format!("fall{n}"), "Fall", Unit::Seconds, TIMES, 0.4),
                linear(&format!("curve{n}"), "Curve", Unit::Percent, (-100.0, 100.0), 0.0),
                switch(&format!("cycle{n}"), "Cycle"),
            ]);
        }
        ports.extend([port("in2", "2", Direction::In, cv), port("in3", "3", Direction::In, cv)]);
        // At rest the two voltages in the middle would push everything that is added up.
        params.extend((1..=4).map(|n| linear(&format!("amount{n}"), &n.to_string(), Unit::Percent, (-100.0, 100.0), if n == 1 || n == 4 { 100.0 } else { 0.0 })));
        ports.extend([("unity1", "1"), ("eor", "EOR"), ("out1", "1"), ("out2", "2"), ("out3", "3"), ("out4", "4"), ("or", "OR"), ("sum", "SUM"), ("inv", "INV"), ("unity4", "4"), ("eoc", "EOC")].map(|(id, title)| port(id, title, Direction::Out, cv)));
        module("maths", "Maths", ports, params)
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        effect(self.kind(), false, false, |rate, _| Box::new(Computing { rate, slopes: Default::default(), sum: 0.0 }))
    }
    fn sounds_alone(&self) -> bool {
        true
    }
    fn shows(&self) -> bool {
        true
    }
}

#[derive(Default, Clone, Copy, PartialEq)]
enum Way {
    /// After what goes in.
    #[default]
    Follows,
    Up(f32),
    Down,
}

#[derive(Default)]
struct Slope {
    trigger: Gate,
    cycle: Gate,
    way: Way,
    now: f32,
    cycles: bool,
}

struct Computing {
    rate: f32,
    slopes: [Slope; 2],
    sum: f32,
}

fn clean(x: f32) -> f32 {
    if x.is_finite() { x } else { 0.0 }
}

/// How fast it goes at this height, against a straight line that takes as long all in all.
fn bent(height: f32, k: f32) -> f32 {
    if k.abs() < 0.01 {
        return 1.0;
    }
    (k * height).exp() * (1.0 - (-k).exp()) / k
}

impl Slope {
    fn step(&mut self, inputs: &Inputs, values: &Values, channel: usize, i: usize, frames: usize, rate: f32) -> f32 {
        let volts = |socket: usize| clean(inputs.get(channel * SOCKETS + socket, 0)[i]) / VOLT;
        let value = |param: usize| values[channel * EACH + param].at(i, frames);
        self.cycle.opens(volts(CYCLE_CV) * VOLT);
        self.cycles = is_on(values[channel * EACH + CYCLE]) || self.cycle.high;
        let signal = volts(SIGNAL) * VOLT;
        if self.trigger.opens(volts(TRIGGER) * VOLT) {
            self.way = Way::Up(TOP);
        }
        if self.way == Way::Follows && self.cycles && self.now <= signal.max(0.0) + 1e-6 {
            self.way = Way::Up(ROUND);
        }
        // While it goes round, what is plugged in lifts the floor.
        let aim = match self.way {
            Way::Up(top) => top,
            _ => signal,
        };
        let up = aim > self.now;
        let (time, cv) = if up { (value(RISE), volts(RISE_CV)) } else { (value(FALL), volts(FALL_CV)) };
        let long = (time * (cv - volts(BOTH_CV)).clamp(-20.0, 20.0).exp2()).clamp(REACH.0, REACH.1);
        let speed = bent((self.now / TOP).abs().min(1.0), value(CURVE) / 100.0 * BEND);
        // The top of a round is lower than that of a trigger, and the time on the knob holds for both.
        let far = if self.cycles { ROUND } else { TOP };
        let step = far / (long * rate) * speed;
        self.now = if up { (self.now + step).min(aim) } else { (self.now - step).max(aim) };
        if self.now == aim {
            self.way = match self.way {
                Way::Up(_) => Way::Down,
                _ => Way::Follows,
            };
        }
        self.now
    }
}

impl Processor for Computing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let free = [2, 3, 4, 5].map(|out| !outputs.is_wired(out));
        let offsets = [(2 * SOCKETS, OFFSETS.0), (2 * SOCKETS + 1, OFFSETS.1)];
        for i in 0..frames {
            let first = self.slopes[0].step(&inputs, values, 0, i, frames, self.rate);
            let last = self.slopes[1].step(&inputs, values, 1, i, frames, self.rate);
            let [second, third] = offsets.map(|(socket, rest)| if inputs.is_wired(socket) { clean(inputs.get(socket, 0)[i]) } else { rest });
            let (mut sum, mut highest) = (0.0, 0.0f32);
            for (n, voltage) in [first, second, third, last].into_iter().enumerate() {
                let out = voltage * values[AMOUNT + n].at(i, frames) / 100.0;
                outputs.get(2 + n, 0)[i] = out;
                // A plug takes a channel out of what is added up.
                if free[n] {
                    sum += out;
                    highest = highest.max(out);
                }
            }
            let sum = sum.clamp(-MOST, MOST);
            self.sum = sum;
            outputs.get(0, 0)[i] = first;
            outputs.get(1, 0)[i] = f32::from(self.slopes[0].way == Way::Down);
            outputs.get(6, 0)[i] = highest.min(MOST);
            outputs.get(7, 0)[i] = sum;
            outputs.get(8, 0)[i] = -sum;
            outputs.get(9, 0)[i] = last;
            outputs.get(10, 0)[i] = f32::from(self.slopes[1].way != Way::Down);
        }
    }

    /// Its lamps, as bits: both Cycle, EOR, EOC, the two slopes, and the sum below and above 0.
    fn reading(&self) -> f32 {
        let [a, b] = &self.slopes;
        let lamps = [a.cycles, b.cycles, a.way == Way::Down, b.way != Way::Down, a.now > VOLT, b.now > VOLT, self.sum < -VOLT / 2.0, self.sum > VOLT / 2.0];
        lamps.iter().enumerate().map(|(k, on)| u32::from(*on) << k).sum::<u32>() as f32
    }

    fn reset(&mut self) {
        (self.slopes, self.sum) = Default::default();
    }
}
