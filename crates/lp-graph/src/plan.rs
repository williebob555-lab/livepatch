//! What the audio thread works through. Built on the control thread, and freed there.

use crate::graph::Sway;
use crate::params::{AtomicF32, Range, Shared, SharedSway, Swing, Way};
use crate::processor::{Midi, Place, Processor, Value};
use std::sync::Arc;

pub struct Plan {
    pub serial: u64,
    /// In the order of computing.
    pub nodes: Vec<PlanNode>,
    pub edges: Vec<PlanEdge>,
    pub taps: Vec<PlanTap>,
    pub memory: Vec<f32>,
    /// What each MIDI jack holds. Of every node, first the inputs, then the outputs.
    pub midi: Vec<Vec<Midi>>,
    /// Those in `edges` that close a loop.
    pub late: Vec<usize>,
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
    /// For each output, whether a cable is in it.
    pub output_wired: Vec<bool>,
    pub params: Vec<PlanParam>,
    /// The same parameters as the effect sees them.
    pub values: Vec<Value>,
    pub reading: Arc<AtomicF32>,
    /// Empty for most.
    pub trace: Arc<[AtomicF32]>,
    pub midi: PlanMidi,
}

/// All places are in [`Plan::midi`].
pub struct PlanMidi {
    pub inputs: std::ops::Range<usize>,
    pub outputs: std::ops::Range<usize>,
    /// From an output to an input.
    pub edges: Vec<(usize, usize, Arc<Swing>)>,
    /// Inputs that have lost a cable. Notes that it held have to end.
    pub release: Vec<usize>,
}

pub enum Work {
    /// From this channel of the cycle's inputs on.
    /// `open` fades in what a device plays once it is connected.
    Capture { first: usize, open: f32 },
    /// `open` as above, for a device that is connected while there is sound.
    Playback { first: usize, open: f32 },
    MidiIn { port: usize },
    MidiOut { port: usize },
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
    pub way: Way,
    /// With CV.
    pub moved: f32,
    pub edges: std::ops::Range<usize>,
}

pub struct PlanEdge {
    /// For one that closes a loop, where `late` puts what comes out of it.
    pub from: Place,
    pub late: Option<Late>,
    pub gain: f32,
    pub gain_to: f32,
    pub amount: Option<Amount>,
    pub meter: Arc<[AtomicF32]>,
    pub swing: Arc<Swing>,
}

/// Where a level is measured.
pub struct PlanTap {
    pub from: Place,
    pub meter: Arc<[AtomicF32]>,
}

pub struct Amount {
    pub target: Arc<SharedSway>,
    pub now: Sway,
}

/// A cable that is a little behind.
pub struct Late {
    pub from: Place,
    /// Twice [`LOOP_DELAY`] for each channel, since a chunk is written before
    /// the last one is read to its end.
    pub ring: Vec<f32>,
    pub at: usize,
    /// Frames until something comes out at the other end. The fade waits for it.
    pub empty: usize,
}
