//! What the modules of the synthesizer have in common.
//!
//! **Volts.** Modules agree on one scale, that of Eurorack: a sample of 1 is ten
//! volts. Pitch is one volt per octave, and 0 is middle C. A gate is high above
//! one volt. What swings around 0 (an oscillator, an LFO) goes from -5 to 5
//! volts, and an envelope from 0 to 10. So any output makes sense in any input,
//! and an oscillator is as loud as other sound on the bench.

use lp_graph::{Effect, Processor};
use lp_protocol::*;
use std::sync::Arc;

/// One volt.
pub const VOLT: f32 = 0.1;
/// Up to here from 0, for what swings around it.
pub const SWING: f32 = 5.0 * VOLT;
/// At 0 volts.
pub const MIDDLE_C: f64 = 261.625_565;
/// How far a CV jack with an amount of its own reaches at full amount.
pub const OCTAVES: f32 = 10.0;

pub fn port(id: &str, title: &str, direction: Direction, signal: Signal) -> Port {
    Port { id: id.into(), title: title.into(), direction, signal }
}

/// A block that is no module of a mixer. Audio jacks and CV jacks are counted together.
pub fn module(id: &str, title: &str, ports: Vec<Port>, params: Vec<Param>) -> Kind {
    Kind {
        id: id.into(),
        title: title.into(),
        ports,
        params,
        names_device: false,
        as_block: true,
        as_module: false,
        strip: None,
        mix: None,
    }
}

/// The frequency ratio of a pitch or modulation CV.
pub fn ratio(cv: f32) -> f32 {
    (cv * OCTAVES).exp2()
}

/// Tells the moment when a gate opens or shuts. It shuts a little lower than it opens.
#[derive(Default)]
pub struct Gate {
    pub high: bool,
}

impl Gate {
    /// True at the sample where it opens.
    pub fn opens(&mut self, cv: f32) -> bool {
        let was = self.high;
        self.high = cv > if was { 0.6 * VOLT } else { VOLT };
        self.high && !was
    }
}

/// A short pulse, for what starts something else.
#[derive(Default)]
pub struct Pulse(f32);

impl Pulse {
    const SECONDS: f32 = 0.005;
    pub fn begin(&mut self, rate: f32) {
        self.0 = Self::SECONDS * rate;
    }
    /// The next sample of it.
    pub fn step(&mut self) -> f32 {
        let high = self.0 > 0.0;
        self.0 -= f32::from(high);
        f32::from(high)
    }
}

/// `midi`: it hears MIDI, with or without a jack for it. `follows`: every output
/// has the channels of the first input. Otherwise it has one.
pub fn effect(kind: Kind, midi: bool, follows: bool, build: fn(f32, &[usize]) -> Box<dyn Processor>) -> Arc<dyn Effect> {
    patchable(kind, midi, follows, 0, build)
}

/// The same, with this many numbers that [`Processor::trace`] tells the interface.
pub fn telling(kind: Kind, told: usize, build: fn(f32, &[usize]) -> Box<dyn Processor>) -> Arc<dyn Effect> {
    patchable(kind, false, false, told, build)
}

fn patchable(kind: Kind, midi: bool, follows: bool, told: usize, build: fn(f32, &[usize]) -> Box<dyn Processor>) -> Arc<dyn Effect> {
    let count = |direction, midi| kind.ports.iter().filter(|p| p.direction == direction && (p.signal == Signal::Midi) == midi).count();
    Arc::new(Patchable {
        inputs: count(Direction::In, false),
        outputs: count(Direction::Out, false),
        midi_inputs: count(Direction::In, true).max(usize::from(midi)),
        midi_outputs: count(Direction::Out, true),
        params: kind.params,
        follows,
        told,
        build,
    })
}

struct Patchable {
    params: Vec<Param>,
    inputs: usize,
    outputs: usize,
    midi_inputs: usize,
    midi_outputs: usize,
    follows: bool,
    told: usize,
    build: fn(f32, &[usize]) -> Box<dyn Processor>,
}

impl Effect for Patchable {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        self.inputs
    }
    fn outputs(&self) -> usize {
        self.outputs
    }
    fn midi_inputs(&self) -> usize {
        self.midi_inputs
    }
    fn midi_outputs(&self) -> usize {
        self.midi_outputs
    }
    fn width(&self, _: usize, inputs: &[usize]) -> usize {
        if self.follows { inputs.first().copied().unwrap_or(1) } else { 1 }
    }
    fn trace(&self) -> usize {
        self.told
    }
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor> {
        (self.build)(rate, inputs)
    }
}
