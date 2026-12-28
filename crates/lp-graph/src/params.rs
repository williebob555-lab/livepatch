use crate::graph::Sway;
use lp_protocol::{Curve, Param};
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};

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

/// What both threads know of a parameter, as travel from 0 to 1.
#[derive(Debug)]
pub struct Shared {
    pub target: AtomicF32,
    /// With CV, for the interface.
    pub shown: AtomicF32,
}

/// What both threads know of a CV cable.
#[derive(Debug)]
pub struct SharedSway {
    amount: AtomicF32,
    lowest: AtomicF32,
    highest: AtomicF32,
}

impl SharedSway {
    pub fn new(sway: Sway) -> Self {
        let Sway { amount, lowest, highest } = sway;
        Self { amount: AtomicF32::new(amount), lowest: AtomicF32::new(lowest), highest: AtomicF32::new(highest) }
    }
    pub fn load(&self) -> Sway {
        Sway { amount: self.amount.load(), lowest: self.lowest.load(), highest: self.highest.load() }
    }
    pub fn store(&self, sway: Sway) {
        self.amount.store(sway.amount);
        self.lowest.store(sway.lowest);
        self.highest.store(sway.highest);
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
