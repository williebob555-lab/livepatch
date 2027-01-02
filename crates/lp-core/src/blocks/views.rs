//! What the blocks have in common that only show something: the sound goes through them as it is, and they work only
//! while a window asks for their picture.

use lp_graph::{CHUNK, Effect, Inputs, Outputs, Processor};
use lp_protocol::*;
use std::cell::Cell;
use std::sync::Arc;

/// Whether somebody looks. Each look lasts half a second, which is longer than any cycle.
pub struct Watch {
    lasts: u32,
    left: Cell<u32>,
}

impl Watch {
    pub fn new(rate: f32) -> Self {
        Self { lasts: (rate / CHUNK as f32 / 2.0) as u32, left: Cell::new(0) }
    }
    pub fn look(&self) {
        self.left.set(self.lasts);
    }
    pub fn is_on(&self) -> bool {
        self.left.get() > 0
    }
    /// Asked once in each chunk.
    pub fn looks(&self) -> bool {
        let left = self.left.get();
        self.left.set(left.saturating_sub(1));
        left > 0
    }
}

/// The first input goes to the output.
pub fn pass(inputs: &Inputs, outputs: &mut Outputs) {
    for channel in 0..outputs.channels(0) {
        outputs.get(0, channel).copy_from_slice(inputs.get(0, channel));
    }
}

/// One output, as wide as the first input. `told` is how many numbers the picture is made of.
pub fn view(kind: Kind, told: usize, build: fn(f32, &[usize]) -> Box<dyn Processor>) -> Arc<dyn Effect> {
    let inputs = kind.ports.iter().filter(|p| p.direction == Direction::In).count();
    Arc::new(View { params: kind.params, inputs, told, build })
}

struct View {
    params: Vec<Param>,
    inputs: usize,
    told: usize,
    build: fn(f32, &[usize]) -> Box<dyn Processor>,
}

impl Effect for View {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        self.inputs
    }
    fn outputs(&self) -> usize {
        1
    }
    fn trace(&self) -> usize {
        self.told
    }
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor> {
        (self.build)(rate, inputs)
    }
}
