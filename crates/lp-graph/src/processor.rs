use crate::params::AtomicF32;
use lp_protocol::Param;

/// A kind of effect, or anything else that computes sound or CV.
pub trait Effect: Send + Sync {
    fn params(&self) -> &[Param];
    fn inputs(&self) -> usize;
    fn outputs(&self) -> usize;
    /// Jacks for MIDI. They count apart from those for sound and CV.
    fn midi_inputs(&self) -> usize {
        0
    }
    fn midi_outputs(&self) -> usize {
        0
    }
    /// Channels of an output, given those of every input. An input without a
    /// cable has one.
    fn width(&self, _output: usize, inputs: &[usize]) -> usize {
        inputs.first().copied().unwrap_or(1)
    }
    /// Channels of an input, given those that are plugged in. With another
    /// number of them it is built anew and has forgotten everything.
    fn takes(&self, _input: usize, plugged: usize) -> usize {
        plugged
    }
    /// How many numbers [`Processor::trace`] writes.
    fn trace(&self) -> usize {
        0
    }
    /// Something of its own that the program around the graph looks after, such as a recording.
    fn holds(&self) -> Option<&dyn std::any::Any> {
        None
    }
    /// Called off the audio thread. All memory is taken here.
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor>;
}

pub trait Processor: Send {
    /// At most [`crate::CHUNK`] frames. Never allocates, locks or waits.
    fn process(&mut self, io: &mut Io, values: &Values);

    /// True when the first output is the same as the first input at these
    /// values, MIDI passes unchanged too, and every other output is silent. The graph then stops calling
    /// `process` until that changes, and calls `reset` before it starts again.
    fn is_neutral(&self, _values: &Values) -> bool {
        false
    }

    /// True while it is switched off. It then rests also under CV.
    fn is_off(&self, _values: &Values) -> bool {
        false
    }

    /// What there is to show of its work besides the sound.
    fn reading(&self) -> f32 {
        0.0
    }

    /// A picture of what it holds, for the interface. Called once in a cycle
    /// while somebody looks, also while it rests.
    fn trace(&self, _to: &[AtomicF32]) {}

    /// Forget the past.
    fn reset(&mut self) {}
}

/// A parameter during one chunk, in its own unit.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Value {
    pub from: f32,
    pub to: f32,
}

impl Value {
    /// For frame `i` of `frames`.
    pub fn at(&self, i: usize, frames: usize) -> f32 {
        self.from + (self.to - self.from) * ((i + 1) as f32 / frames as f32)
    }
}

/// In the order of [`Effect::params`].
pub type Values = [Value];

#[derive(Debug, Clone, Copy)]
pub(crate) struct Place {
    /// First sample in the plan's memory. Channels follow each other, each
    /// [`crate::CHUNK`] long.
    pub at: usize,
    pub width: usize,
}

/// A MIDI message of up to three bytes. Shorter ones end in zeros.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Midi {
    /// The frame in this chunk, or in the cycle where it enters or leaves the graph.
    pub at: u32,
    pub bytes: [u8; 3],
}

/// Messages that fit through a jack in one chunk. More are lost.
pub const MOST_MIDI: usize = 256;

/// The samples and messages of one chunk. What an output for sound holds before
/// it is written is undefined. One for MIDI is empty.
pub struct Io<'a> {
    pub(crate) memory: *mut f32,
    pub(crate) inputs: &'a [Place],
    /// The cables of each input.
    pub(crate) cables: &'a [std::ops::Range<usize>],
    pub(crate) outputs: &'a [Place],
    /// Whether a cable is in each output.
    pub(crate) wired: &'a [bool],
    pub(crate) frames: usize,
    pub(crate) midi_in: &'a [Vec<Midi>],
    pub(crate) midi_out: &'a mut [Vec<Midi>],
}

impl Io<'_> {
    pub fn frames(&self) -> usize {
        self.frames
    }

    pub fn split(&mut self) -> (Inputs<'_>, Outputs<'_>) {
        (
            Inputs { memory: self.memory, places: self.inputs, cables: self.cables, frames: self.frames, midi: self.midi_in },
            Outputs { memory: self.memory, places: self.outputs, wired: self.wired, frames: self.frames, midi: self.midi_out },
        )
    }
}

pub struct Inputs<'a> {
    memory: *mut f32,
    places: &'a [Place],
    cables: &'a [std::ops::Range<usize>],
    frames: usize,
    midi: &'a [Vec<Midi>],
}

impl Inputs<'_> {
    /// In the order of time.
    pub fn midi(&self, input: usize) -> &[Midi] {
        &self.midi[input]
    }

    /// Whether a cable is in it. Without one it is silent.
    pub fn is_wired(&self, input: usize) -> bool {
        !self.cables[input].is_empty()
    }

    pub fn channels(&self, input: usize) -> usize {
        self.places[input].width
    }

    pub fn get(&self, input: usize, channel: usize) -> &[f32] {
        let place = self.places[input];
        assert!(channel < place.width);
        // SAFETY: the plan gave every port memory of its own, and `Io` is the
        // only way to it while a node is being computed.
        unsafe {
            std::slice::from_raw_parts(self.memory.add(place.at + channel * crate::CHUNK), self.frames)
        }
    }
}

pub struct Outputs<'a> {
    memory: *mut f32,
    places: &'a [Place],
    wired: &'a [bool],
    frames: usize,
    midi: &'a mut [Vec<Midi>],
}

impl Outputs<'_> {
    /// Whether a cable is in it, as for a jack that gives way to what is plugged in.
    pub fn is_wired(&self, output: usize) -> bool {
        self.wired[output]
    }

    pub fn send(&mut self, output: usize, message: Midi) {
        push(&mut self.midi[output], message);
    }

    pub fn channels(&self, output: usize) -> usize {
        self.places[output].width
    }

    pub fn get(&mut self, output: usize, channel: usize) -> &mut [f32] {
        let place = self.places[output];
        assert!(channel < place.width);
        // SAFETY: as in `Inputs::get`, and `&mut self` allows one at a time.
        unsafe {
            std::slice::from_raw_parts_mut(
                self.memory.add(place.at + channel * crate::CHUNK),
                self.frames,
            )
        }
    }
}

/// Puts it where its time is, behind what is already there for that frame.
/// Never allocates.
pub(crate) fn push(to: &mut Vec<Midi>, message: Midi) {
    if to.len() < to.capacity() {
        let place = to.iter().rposition(|m| m.at <= message.at).map_or(0, |last| last + 1);
        to.insert(place, message);
    }
}
