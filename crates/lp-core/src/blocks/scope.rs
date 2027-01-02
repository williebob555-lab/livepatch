//! An oscilloscope for two signals, sound or CV. What goes into A also comes out.
//!
//! The picture has columns, each with the lowest and the highest sample that fell into it, so nothing short is missed
//! however slow it goes. A quick one begins where A rises through the trigger level, and so stands still. Slow ones have
//! no beginning: they move through like paper.

use super::modular::{VOLT, module, port};
use super::views::{Watch, pass, view};
use super::{between, is_on, linear, log, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, Effect, Io, Processor, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Scope;

const COLUMNS: usize = 256;
const TIMES: (f64, f64) = (0.002, 10.0);
/// From here on the picture moves through.
const SLOW_SECONDS: f32 = 0.1;
/// In volts, from the middle to an edge.
const RANGES: (f64, f64) = (0.05, 10.0);
/// Without a crossing for this long it begins anywhere.
const WAITS_SECONDS: f32 = 0.06;
/// As a share of the height of the wave: this far below the level it has to be before it counts again.
const BELOW: f32 = 0.05;
/// A frequency is told only when waves were as long as each other, to this share, for this time.
const ALIKE: f32 = 0.04;
const COUNTS_SECONDS: f32 = 0.12;
/// Both over the same line, one above the other, or one against the other.
const LAYOUTS: f64 = 3.0;

const TIME: usize = 0;
const TRIGGER: usize = 3;
const LAYOUT: usize = 4;
const HOLD: usize = 5;
const PARAMS: usize = 6;
/// Where the parameters stand with their CV, the frequency of A or 0, whether there is a second signal, and for each
/// column the lowest and highest of A and of B. One against the other, it is a moment of each, both twice.
const TOLD: usize = PARAMS + 2 + 4 * COLUMNS;

type Column = [f32; 4];
const EMPTY: Column = [f32::INFINITY, f32::NEG_INFINITY, f32::INFINITY, f32::NEG_INFINITY];

impl KindOf for Scope {
    fn kind(&self) -> Kind {
        let sound = |id: &str, title: &str, direction| port(id, title, direction, Signal::Audio);
        let range = |id: &str, title: &str| log(id, title, Unit::None, RANGES, 5.0);
        module("scope", "Scope", vec![sound("a", "A", Direction::In), sound("b", "B", Direction::In), sound("out", "Out", Direction::Out)], vec![
            log("time", "Time", Unit::Seconds, TIMES, 0.02),
            range("rangeA", "A"),
            range("rangeB", "B"),
            linear("trigger", "Trigger", Unit::None, (-5.0, 5.0), 0.0),
            linear("layout", "View", Unit::None, (0.0, LAYOUTS - 1.0), 0.0),
            switch("hold", "Hold"),
        ])
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        view(self.kind(), TOLD, |rate, _| {
            Box::new(Beam {
                rate,
                watch: Watch::new(rate),
                told: [0.0; PARAMS],
                second: false,
                past: [[0.0; 4]; 2],
                making: EMPTY,
                next: 0.0,
                columns: [[0.0; 4]; COLUMNS],
                count: COLUMNS,
                shown: [[0.0; 4]; COLUMNS],
                start: 0,
                waited: 0,
                armed: false,
                span: [0.0; 2],
                period: Period::default(),
                hertz: 0.0,
            })
        })
    }
    fn shows(&self) -> bool {
        true
    }
}

/// How long the waves of A were, until there are enough of them.
#[derive(Default)]
struct Period {
    /// Samples since the last crossing.
    since: f32,
    sum: f32,
    least: f32,
    most: f32,
    count: u32,
}

struct Beam {
    rate: f32,
    watch: Watch,
    told: [f32; PARAMS],
    second: bool,
    /// The last four samples of A and of B. The picture is between the second and the third.
    past: [[f32; 4]; 2],
    making: Column,
    /// How far it is to the next column, in samples.
    next: f32,
    columns: [Column; COLUMNS],
    /// How many are made. With all of them it waits for the next crossing.
    count: usize,
    shown: [Column; COLUMNS],
    /// The oldest of those, when they move through.
    start: usize,
    waited: usize,
    armed: bool,
    /// The lowest and highest of A lately.
    span: [f32; 2],
    period: Period,
    hertz: f32,
}

impl Beam {
    /// Where between the last two samples A rose through the level, if it did.
    fn crosses(&mut self, level: f32) -> Option<f32> {
        let [_, from, to, _] = self.past[0];
        let keep = 1.0 - 2.0 / self.rate;
        let middle = (self.span[0] + self.span[1]) / 2.0;
        self.span = [to.min(middle + (self.span[0] - middle) * keep), to.max(middle + (self.span[1] - middle) * keep)];
        if from < level - (self.span[1] - self.span[0]) * BELOW {
            self.armed = true;
        }
        if !self.armed || to < level {
            return None;
        }
        self.armed = false;
        Some(if to > from { ((level - from) / (to - from)).clamp(0.0, 1.0) } else { 0.0 })
    }

    fn measure(&mut self, crossing: Option<f32>) {
        let p = &mut self.period;
        p.since += 1.0;
        let Some(at) = crossing else {
            // Nothing crosses any more.
            if p.since > self.rate {
                (self.hertz, *p) = (0.0, Period { since: p.since, ..Period::default() });
            }
            return;
        };
        // `since` counts up to the end of this step, and the crossing was before that.
        let long = p.since - (1.0 - at);
        p.since = 1.0 - at;
        if long > self.rate {
            return;
        }
        if p.count == 0 {
            (p.least, p.most) = (long, long);
        }
        (p.least, p.most) = (p.least.min(long), p.most.max(long));
        p.sum += long;
        p.count += 1;
        if p.sum >= COUNTS_SECONDS * self.rate && p.count >= 2 {
            let usual = p.sum / p.count as f32;
            self.hertz = if p.most - p.least <= (usual * ALIKE).max(1.0) { self.rate / usual } else { 0.0 };
            *p = Period { since: p.since, ..Period::default() };
        }
    }

    fn put(&mut self, column: Column, slow: bool) {
        if slow {
            self.shown[self.start] = column;
            self.start = (self.start + 1) % COLUMNS;
        } else if self.count < COLUMNS {
            self.columns[self.count] = column;
            self.count += 1;
            if self.count == COLUMNS {
                (self.shown, self.start, self.waited) = (self.columns, 0, 0);
            }
        }
    }

    fn step(&mut self, a: f32, b: f32, each: f32, level: f32, slow: bool, against: bool) {
        for (past, now) in self.past.iter_mut().zip([a, b]) {
            past.rotate_left(1);
            past[3] = if now.is_finite() { now } else { 0.0 };
        }
        let crossing = self.crosses(level);
        self.measure(crossing);
        if !slow && self.count == COLUMNS {
            self.waited += 1;
            let Some(at) = crossing.or((self.waited as f32 > WAITS_SECONDS * self.rate).then_some(0.0)) else { return };
            (self.count, self.making) = (0, EMPTY);
            self.next = if each < 1.0 { at } else { each - (1.0 - at) };
        }
        let [a, b] = self.past;
        if each < 1.0 {
            while self.next < 1.0 {
                let (a, b) = (between(a, self.next), between(b, self.next));
                self.put([a, a, b, b], slow);
                self.next += each;
            }
            self.next -= 1.0;
            return;
        }
        let m = &mut self.making;
        *m = [m[0].min(a[2]), m[1].max(a[2]), m[2].min(b[2]), m[3].max(b[2])];
        self.next -= 1.0;
        if self.next <= 0.0 {
            let made = if against { [a[2], a[2], b[2], b[2]] } else { *m };
            self.put(made, slow);
            // A column also has the sample before it, so that a steep wave has no gaps.
            self.making = [a[2], a[2], b[2], b[2]];
            self.next += each;
        }
    }
}

impl Processor for Beam {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        pass(&inputs, &mut outputs);
        if !self.watch.looks() {
            return;
        }
        let was = self.told;
        self.told = std::array::from_fn(|i| values[i].to);
        // A stereo cable alone shows its two sides.
        let sides = !inputs.is_wired(1) && inputs.channels(0) >= 2;
        self.second = sides || inputs.is_wired(1);
        if is_on(values[HOLD]) {
            return;
        }
        let seconds = self.told[TIME];
        let slow = seconds >= SLOW_SECONDS;
        let against = self.told[LAYOUT].round() == 2.0;
        let each = seconds * self.rate / COLUMNS as f32;
        if slow != (was[TIME] >= SLOW_SECONDS) || against != (was[LAYOUT].round() == 2.0) {
            (self.count, self.start, self.making, self.next) = (COLUMNS, 0, EMPTY, each);
            self.shown.fill([0.0; 4]);
        }
        self.next = self.next.min(each.max(1.0));
        let level = self.told[TRIGGER] * VOLT;
        let mixed = |input: usize, i: usize| {
            let channels = inputs.channels(input);
            (0..channels).map(|c| inputs.get(input, c)[i]).sum::<f32>() / channels as f32
        };
        for i in 0..frames {
            let (a, b) = if sides { (inputs.get(0, 0)[i], inputs.get(0, 1)[i]) } else { (mixed(0, i), mixed(1, i)) };
            self.step(a, b, each, level, slow, against);
        }
    }

    fn is_neutral(&self, _: &Values) -> bool {
        !self.watch.is_on()
    }

    fn trace(&self, to: &[AtomicF32]) {
        self.watch.look();
        let (new, old) = self.shown.split_at(self.start);
        let numbers = self.told.iter().copied().chain([self.hertz, f32::from(self.second)]);
        let all = numbers.chain(old.iter().chain(new).flatten().map(|v| v / VOLT));
        to.iter().zip(all).for_each(|(to, v)| to.store(v));
    }

    fn reset(&mut self) {
        // What is held stays, also while nobody looked.
        if self.told[HOLD] < 0.5 {
            self.shown.fill([0.0; 4]);
            (self.start, self.count, self.hertz, self.period) = (0, COLUMNS, 0.0, Period::default());
        }
    }
}
