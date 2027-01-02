//! The blocks that do something with sound. Every range, default and fixed
//! value of a block is at the top of its file.

pub mod chance;
pub mod comb;
pub mod compressor;
pub mod curves;
pub mod dice;
pub mod display;
pub mod delay;
pub mod envelope;
pub mod eq;
pub mod filter;
pub mod gain;
pub mod gate;
pub mod head;
pub mod keyboard;
pub mod keypad;
pub mod lfo;
pub mod logic;
pub mod looper;
pub mod midi_in;
pub mod math;
pub mod mix;
pub mod mixer;
pub mod modular;
pub mod noise;
pub mod oscillator;
pub mod panner;
pub mod parametric;
pub mod arp;
pub mod chord;
pub mod clock;
pub mod cv_midi;
pub mod midi_cv;
pub mod midi_out;
pub mod notes;
pub mod poly;
pub mod quantizer;
pub mod reverb;
pub mod sample_hold;
pub mod roll;
pub mod sampler;
pub mod sequencer;
pub mod shifter;
pub mod tracker;
pub mod tuner;
pub mod vca;
pub mod vowel;
pub mod wavefolder;
pub mod xy;
pub mod beat;
pub mod clouds;
pub mod follower;
pub mod maths;
pub mod pamela;
pub mod plaits;
mod models;
pub mod ripples;
pub mod sto;
pub mod scope;
pub mod speakers;
pub mod spectrum;
pub mod stereo;
pub mod visualizer;
mod views;

use crate::kinds::KindOf;
use lp_graph::{Effect, Processor, Value};
use lp_protocol::*;
use std::sync::Arc;

pub fn all() -> Vec<Box<dyn KindOf>> {
    vec![
        Box::new(mixer::Mixer),
        Box::new(eq::Eq),
        Box::new(parametric::Parametric),
        Box::new(compressor::Compressor),
        Box::new(gate::Gate),
        Box::new(gain::Gain),
        Box::new(midi_in::MidiIn),
        Box::new(keyboard::Keyboard),
        Box::new(midi_cv::MidiCv),
        Box::new(midi_out::MidiOut),
        Box::new(roll::Roll),
        Box::new(cv_midi::CvMidi),
        Box::new(clock::Clock),
        Box::new(arp::Arp),
        Box::new(chord::Chord),
        Box::new(poly::Poly),
        Box::new(oscillator::Oscillator),
        Box::new(filter::Filter),
        Box::new(envelope::Envelope),
        Box::new(vca::Vca),
        Box::new(lfo::Lfo),
        Box::new(sequencer::Sequencer),
        Box::new(noise::Noise),
        Box::new(sample_hold::SampleHold),
        Box::new(math::Math),
        Box::new(curves::Curves),
        Box::new(chance::Chance),
        Box::new(dice::Dice),
        Box::new(quantizer::Quantizer),
        Box::new(xy::Xy),
        Box::new(mix::Mix3),
        Box::new(logic::Logic),
        Box::new(keypad::Keypad),
        Box::new(display::Display),
        Box::new(delay::Delay),
        Box::new(reverb::Reverb),
        Box::new(looper::Looper),
        Box::new(sampler::Sampler),
        Box::new(wavefolder::Wavefolder),
        Box::new(vowel::Vowel),
        Box::new(shifter::Shifter),
        Box::new(comb::Comb),
        Box::new(scope::Scope),
        Box::new(spectrum::Spectrum),
        Box::new(stereo::Stereo),
        Box::new(visualizer::Visualizer),
        Box::new(tuner::Tuner),
        Box::new(speakers::Speakers),
        Box::new(panner::Panner),
        Box::new(tracker::Tracker),
        Box::new(beat::Beat),
        Box::new(clouds::Clouds),
        Box::new(follower::Follower),
        Box::new(maths::Maths),
        Box::new(pamela::Pamela),
        Box::new(plaits::Plaits),
        Box::new(ripples::Ripples),
        Box::new(sto::Sto),
    ]
}

/// An effect with one input and one output, that is a block of its own and a
/// module in a mixer. The parameters are followed by a switch, which is on.
fn effect(id: &str, title: &str, mut params: Vec<Param>) -> Kind {
    params.push(Param { default: 1.0, ..switch("on", "On") });
    Kind {
        id: id.into(),
        title: title.into(),
        ports: vec![jack("in", Direction::In), jack("out", Direction::Out)],
        params,
        names_device: false,
        as_block: true,
        as_module: true,
        strip: None,
        mix: None,
    }
}

/// An effect that is no module of a mixer: it changes the sound from the start, and there it would do so in every channel.
fn pedal(id: &str, title: &str, params: Vec<Param>) -> Kind {
    Kind { as_module: false, ..effect(id, title, params) }
}

fn jack(id: &str, direction: Direction) -> Port {
    Port { id: id.into(), title: String::new(), direction, signal: Signal::Audio }
}

fn switch(id: &str, title: &str) -> Param {
    linear(id, title, Unit::Switch, (0.0, 1.0), 0.0)
}

fn linear(id: &str, title: &str, unit: Unit, (min, max): (f64, f64), default: f64) -> Param {
    Param { id: id.into(), title: title.into(), unit, min, max, default, curve: Curve::Linear, lowest: None }
}

fn log(id: &str, title: &str, unit: Unit, range: (f64, f64), default: f64) -> Param {
    Param { curve: Curve::Log, ..linear(id, title, unit, range, default) }
}

/// All the way down it is not a number any more, but this.
fn lowest(param: Param, text: &str) -> Param {
    Param { lowest: Some(text.into()), ..param }
}

fn is_on(value: Value) -> bool {
    value.to >= 0.5
}

/// The same all through this chunk.
fn rests_at(value: Value, at: f64) -> bool {
    value.from == at as f32 && value.to == at as f32
}

fn both(value: Value, f: impl Fn(f32) -> f32) -> Value {
    let from = f(value.from);
    Value { from, to: if value.to == value.from { from } else { f(value.to) } }
}

fn amplitude(decibels: f32) -> f32 {
    10f32.powf(decibels / 20.0)
}

/// How much of the dry sound comes out, and how much of what the effect makes of it. In the middle it is all of both.
fn shares(mix: Value) -> (Value, Value) {
    (both(mix, |m| (2.0 - m / 50.0).min(1.0)), both(mix, |m| (m / 50.0).min(1.0)))
}

/// Unchanged up to full level, and never more than twice that, so that what goes round and round can pile up without harm.
fn bend(x: f32) -> f32 {
    if x.abs() <= 1.0 { x } else { x.signum() * (1.0 + (x.abs() - 1.0).tanh()) }
}

/// Between the second and the third of four samples in a row (Hermite).
fn between([a, b, c, d]: [f32; 4], t: f32) -> f32 {
    let slope = (c - a) / 2.0;
    let bow = a - 2.5 * b + 2.0 * c - 0.5 * d;
    let twist = (d - a) / 2.0 + 1.5 * (b - c);
    ((twist * t + bow) * t + slope) * t + b
}

/// Memory that is really there. The system hands it out only when it is first written to, and that would be on the audio thread.
fn memory<T: Copy>(count: usize, empty: T) -> Vec<T> {
    let mut all = Vec::with_capacity(count);
    all.resize_with(count, || std::hint::black_box(empty));
    all
}

/// What is left of a value after one sample if it falls to a third in `seconds`.
fn fall(seconds: f32, rate: f32) -> f32 {
    (-1.0 / (seconds * rate)).exp()
}

/// The loudest of all channels, so that they are turned down together and the
/// sound does not move to the side.
fn loudest(inputs: &lp_graph::Inputs, i: usize) -> f32 {
    (0..inputs.channels(0)).fold(0.0f32, |peak, channel| peak.max(inputs.get(0, channel)[i].abs()))
}

/// The code of an [`effect`]. `build` gets the rate and the number of channels.
/// Jacks that come after its output are for CV and have one channel.
fn one_in_one_out(kind: Kind, build: fn(f32, usize) -> Box<dyn Processor>) -> Arc<dyn Effect> {
    let outputs = kind.ports.iter().filter(|p| p.direction == Direction::Out).count();
    Arc::new(Through { params: kind.params, outputs, build })
}

struct Through {
    params: Vec<Param>,
    outputs: usize,
    build: fn(f32, usize) -> Box<dyn Processor>,
}

impl Effect for Through {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        self.outputs
    }
    fn width(&self, output: usize, inputs: &[usize]) -> usize {
        if output == 0 { inputs[0] } else { 1 }
    }
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor> {
        (self.build)(rate, inputs[0])
    }
}
