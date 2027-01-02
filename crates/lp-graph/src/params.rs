use crate::graph::Sway;
use lp_protocol::{Curve, OneWay, Param};
use std::sync::atomic::{AtomicU8, AtomicU32, AtomicU64, Ordering::Relaxed};

#[derive(Debug, Default)]
pub struct AtomicF32(AtomicU32);

impl AtomicF32 {
    pub fn new(value: f32) -> Self {
        Self(AtomicU32::new(value.to_bits()))
    }
    pub fn load(&self) -> f32 {
        f32::from_bits(self.0.load(Relaxed))
    }
    pub fn store(&self, value: f32) {
        self.0.store(value.to_bits(), Relaxed);
    }
    pub fn take(&self) -> f32 {
        f32::from_bits(self.0.swap(0, Relaxed))
    }
}

/// The lowest and the highest sample of a cable since somebody asked, with their signs: a peak does not say
/// whether CV is above or below 0. What goes through a MIDI cable counts as 1.
#[derive(Debug)]
pub struct Swing {
    low: AtomicF32,
    high: AtomicF32,
}

impl Default for Swing {
    fn default() -> Self {
        Self { low: AtomicF32::new(f32::INFINITY), high: AtomicF32::new(f32::NEG_INFINITY) }
    }
}

impl Swing {
    pub fn add(&self, low: f32, high: f32) {
        if low < self.low.load() {
            self.low.store(low);
        }
        if high > self.high.load() {
            self.high.store(high);
        }
    }
    /// `None` while nothing was computed.
    pub fn take(&self) -> Option<(f32, f32)> {
        let low = f32::from_bits(self.low.0.swap(f32::INFINITY.to_bits(), Relaxed));
        let high = f32::from_bits(self.high.0.swap(f32::NEG_INFINITY.to_bits(), Relaxed));
        (low <= high).then_some((low, high))
    }
}

/// Where a parameter goes, and how many seconds it would take from one end to the
/// other. With 0 it goes there as fast as it can without a click. Both are in one number, so that the audio
/// thread never sees one without the other.
#[derive(Debug)]
pub struct Target(AtomicU64);

impl Target {
    pub fn new(travel: f32) -> Self {
        Self(AtomicU64::new(travel.to_bits().into()))
    }
    pub fn load(&self) -> (f32, f32) {
        let both = self.0.load(Relaxed);
        (f32::from_bits(both as u32), f32::from_bits((both >> 32) as u32))
    }
    pub fn store(&self, travel: f32, seconds: f32) {
        self.0.store(u64::from(seconds.to_bits()) << 32 | u64::from(travel.to_bits()), Relaxed);
    }
}

/// A slow way to a target, from where the parameter was: it starts and ends gently.
#[derive(Debug, Clone, Copy)]
pub struct Way {
    from: f32,
    pub to: (f32, f32),
    /// Seconds that this way takes.
    whole: f32,
    passed: f32,
}

impl Way {
    pub fn at_its_end(to: (f32, f32)) -> Self {
        Self { from: to.0, to, whole: 0.0, passed: f32::INFINITY }
    }
    pub fn begin(from: f32, to: (f32, f32)) -> Self {
        // As a motor with a top speed: a short way is over sooner.
        Self { from, to, whole: to.1 * (0.25 + 0.75 * (to.0 - from).abs()), passed: 0.0 }
    }
    /// Where the parameter is after another `seconds`, or `None` when the way is over.
    pub fn after(&mut self, seconds: f32) -> Option<f32> {
        self.passed += seconds;
        let to = self.to.0;
        let part = self.passed / self.whole;
        // Also for a way of no length.
        (part < 1.0).then_some(self.from + (to - self.from) * part * part * (3.0 - 2.0 * part))
    }
}

/// What both threads know of a parameter, as travel from 0 to 1.
#[derive(Debug)]
pub struct Shared {
    pub target: Target,
    /// With CV, for the interface.
    pub shown: AtomicF32,
}

/// What both threads know of a CV cable.
#[derive(Debug)]
pub struct SharedSway {
    amount: AtomicF32,
    lowest: AtomicF32,
    highest: AtomicF32,
    only: AtomicU8,
}

fn code(only: Option<OneWay>) -> u8 {
    match only {
        None => 0,
        Some(OneWay::Up) => 1,
        Some(OneWay::Down) => 2,
    }
}

impl SharedSway {
    pub fn new(sway: Sway) -> Self {
        let Sway { amount, lowest, highest, only } = sway;
        Self { amount: AtomicF32::new(amount), lowest: AtomicF32::new(lowest), highest: AtomicF32::new(highest), only: AtomicU8::new(code(only)) }
    }
    pub fn load(&self) -> Sway {
        let only = match self.only.load(Relaxed) {
            1 => Some(OneWay::Up),
            2 => Some(OneWay::Down),
            _ => None,
        };
        Sway { amount: self.amount.load(), lowest: self.lowest.load(), highest: self.highest.load(), only }
    }
    pub fn store(&self, sway: Sway) {
        self.amount.store(sway.amount);
        self.lowest.store(sway.lowest);
        self.highest.store(sway.highest);
        self.only.store(code(sway.only), Relaxed);
    }
}

/// A parameter's range, small enough for the audio thread.
#[derive(Debug, Clone, Copy)]
pub struct Range {
    min: f32,
    span: f32,
    curve: Shape,
}

#[derive(Debug, Clone, Copy)]
enum Shape {
    Linear,
    Log(f32),
    Power(f32),
}

impl From<&Param> for Range {
    fn from(param: &Param) -> Self {
        Self {
            min: param.min as f32,
            span: (param.max - param.min) as f32,
            curve: match param.curve {
                Curve::Linear => Shape::Linear,
                Curve::Log => Shape::Log((param.max / param.min).ln() as f32),
                Curve::Power { exponent } => Shape::Power(exponent as f32),
            },
        }
    }
}

impl Range {
    pub fn value(&self, travel: f32) -> f32 {
        match self.curve {
            Shape::Linear => self.min + travel * self.span,
            Shape::Log(ratio) => self.min * (travel * ratio).exp(),
            Shape::Power(exponent) => self.min + travel.powf(exponent) * self.span,
        }
    }
}
