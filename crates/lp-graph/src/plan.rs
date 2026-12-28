//! What the audio thread works through. Built on the control thread, and freed there.

use crate::params::{AtomicF32, Range, Shared};
use crate::processor::{Place, Processor, Value};
use std::sync::Arc;

pub struct Plan {
    pub serial: u64,
    /// In the order of computing.
    pub nodes: Vec<PlanNode>,
    pub edges: Vec<PlanEdge>,
    pub taps: Vec<PlanTap>,
    pub memory: Vec<f32>,
    /// (place here, place in the plan before) of everything that stays.
    pub kept_nodes: Vec<(usize, usize)>,
    pub kept_edges: Vec<(usize, usize)>,
}

pub struct PlanNode {
    pub work: Work,
    pub inputs: Vec<Place>,
    pub outputs: Vec<Place>,
    /// For each input, its cables in [`Plan::edges`].
    pub input_edges: Vec<std::ops::Range<usize>>,
    pub params: Vec<PlanParam>,
    /// The same parameters as the effect sees them.
    pub values: Vec<Value>,
    pub reading: Arc<AtomicF32>,
}

pub enum Work {
    /// From this channel of the cycle's inputs on.
    /// `open` fades in what a device plays once it is connected.
    Capture { first: usize, open: f32 },
    /// `open` as above, for a device that is connected while there is sound.
    Playback { first: usize, open: f32 },
    Effect {
        /// `None` only after its state has moved on into a newer plan.
        processor: Option<Box<dyn Processor>>,
        /// 0: resting because it is neutral, 1: working. `None`: has not begun.
        engaged: Option<f32>,
    },
}

pub struct PlanParam {
    pub shared: Arc<Shared>,
    pub range: Range,
    pub travel: f32,
    /// With CV.
    pub moved: f32,
    pub edges: std::ops::Range<usize>,
}

pub struct PlanEdge {
    pub from: Place,
    pub gain: f32,
    pub gain_to: f32,
    pub amount: Option<Amount>,
    pub meter: Arc<[AtomicF32]>,
}

/// Where a level is measured.
pub struct PlanTap {
    pub from: Place,
    pub meter: Arc<[AtomicF32]>,
}

pub struct Amount {
    pub target: Arc<AtomicF32>,
    pub now: f32,
}
