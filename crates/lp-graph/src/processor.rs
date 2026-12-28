use lp_protocol::Param;

/// A kind of effect, or anything else that computes sound or CV.
pub trait Effect: Send + Sync {
    fn params(&self) -> &[Param];
    fn inputs(&self) -> usize;
    fn outputs(&self) -> usize;
    /// Channels of an output, given those of every input. An input without a
    /// cable has one.
    fn width(&self, _output: usize, inputs: &[usize]) -> usize {
        inputs.first().copied().unwrap_or(1)
    }
    /// Called off the audio thread. All memory is taken here.
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor>;
}

pub trait Processor: Send {
    /// At most [`crate::CHUNK`] frames. Never allocates, locks or waits.
    fn process(&mut self, io: &mut Io, values: &Values);

    /// True when the first output is the same as the first input at these
    /// values. The graph then stops calling `process` until that changes, and
    /// calls `reset` before it starts again.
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

/// The samples of one chunk. What an output holds before it is written is undefined.
pub struct Io<'a> {
    pub(crate) memory: *mut f32,
    pub(crate) inputs: &'a [Place],
    pub(crate) outputs: &'a [Place],
    pub(crate) frames: usize,
}

impl Io<'_> {
    pub fn frames(&self) -> usize {
        self.frames
    }

    pub fn split(&mut self) -> (Inputs<'_>, Outputs<'_>) {
        (
            Inputs { memory: self.memory, places: self.inputs, frames: self.frames },
            Outputs { memory: self.memory, places: self.outputs, frames: self.frames },
        )
    }
}

pub struct Inputs<'a> {
    memory: *mut f32,
    places: &'a [Place],
    frames: usize,
}

impl Inputs<'_> {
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
    frames: usize,
}

impl Outputs<'_> {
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
