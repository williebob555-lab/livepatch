//! The mixer: channel strips on one side, mixes on the other, and a level for
//! every strip in every mix.
//!
//! What is shared by all mixes (gain, pan, mute, solo) and what each mix has for
//! itself (level) follows the console that is being designed with Wilson. To
//! give every mix its own pan, move that parameter from `strip` to `sends`.

use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Value, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Mixer;

/// A level all the way down is silence, not -90 dB.
const SILENT: f64 = -90.0;
const FADE_SECONDS: f32 = lp_graph::FADE_SECONDS;

fn switch(id: &str, title: &str) -> Param {
    param(id, title, Unit::Switch, (0.0, 1.0), Curve::Linear)
}

fn param(id: &str, title: &str, unit: Unit, (min, max): (f64, f64), curve: Curve) -> Param {
    Param { id: id.into(), title: title.into(), unit, min, max, default: 0.0, curve }
}

/// A fader: 0 dB at three quarters of the way, and fine steps around it.
fn level() -> Param {
    let max = 10.0;
    let exponent = (-SILENT / (max - SILENT)).ln() / 0.75f64.ln();
    param("level", "Level", Unit::Decibels, (SILENT, max), Curve::Power { exponent })
}

fn gain() -> Param {
    param("gain", "Gain", Unit::Decibels, (-24.0, 24.0), Curve::Linear)
}

fn jack(id: &str, direction: Direction) -> Port {
    Port { id: id.into(), title: String::new(), direction, signal: Signal::Audio }
}

impl KindOf for Mixer {
    fn kind(&self) -> Kind {
        Kind {
            id: "mixer".into(),
            title: "Mixer".into(),
            ports: vec![],
            params: vec![],
            names_device: false,
            as_block: true,
            as_module: false,
            strip: Some(StripKind {
                ports: vec![jack("in", Direction::In)],
                params: vec![
                    gain(),
                    param("pan", "Pan", Unit::Percent, (-100.0, 100.0), Curve::Linear),
                    switch("mute", "Mute"),
                    switch("solo", "Solo"),
                ],
            }),
            mix: Some(MixKind {
                ports: vec![jack("out", Direction::Out)],
                // Whether a solo changes what this mix plays.
                params: vec![level(), switch("solo", "Follows solo")],
                sends: vec![level()],
            }),
        }
    }

    fn effect(&self, strips: usize, mixes: usize) -> Arc<dyn Effect> {
        let Kind { strip: Some(strip), mix: Some(mix), .. } = self.kind() else { unreachable!() };
        let mut params = Vec::new();
        for _ in 0..strips {
            params.extend(strip.params.iter().filter(|p| p.id != "gain").cloned());
            (0..mixes).for_each(|_| params.extend(mix.sends.iter().cloned()));
        }
        (0..mixes).for_each(|_| params.extend(mix.params.iter().cloned()));
        Arc::new(Desk { params, strips, mixes })
    }

    fn entry(&self) -> Option<Arc<dyn Effect>> {
        Some(Arc::new(Gain([gain()])))
    }
}

fn amplitude(decibels: f32) -> f32 {
    if decibels <= SILENT as f32 { 0.0 } else { 10f32.powf(decibels / 20.0) }
}

fn both(value: Value, f: impl Fn(f32) -> f32) -> Value {
    let from = f(value.from);
    Value { from, to: if value.to == value.from { from } else { f(value.to) } }
}

fn is_on(value: Value) -> bool {
    value.to >= 0.5
}

/// Left and right. The same as in Ableton Live: nothing changes in the middle,
/// and to the sides the loudness stays the same, so the one side gets 3 dB more.
fn pan(percent: f32) -> [f32; 2] {
    if percent == 0.0 {
        return [1.0, 1.0];
    }
    let angle = (percent / 100.0 + 1.0) * std::f32::consts::FRAC_PI_4;
    [angle.cos().max(0.0), angle.sin()].map(|side| side * std::f32::consts::SQRT_2)
}

struct Gain([Param; 1]);

impl Effect for Gain {
    fn params(&self) -> &[Param] {
        &self.0
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        1
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Gaining)
    }
}

struct Gaining;

impl Processor for Gaining {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let gain = both(values[0], amplitude);
        for channel in 0..outputs.channels(0) {
            let to = outputs.get(0, channel);
            for (i, (to, from)) in to.iter_mut().zip(inputs.get(0, channel)).enumerate() {
                *to = from * gain.at(i, frames);
            }
        }
    }
    fn is_neutral(&self, values: &Values) -> bool {
        values[0] == Value { from: 0.0, to: 0.0 }
    }
}

struct Desk {
    params: Vec<Param>,
    strips: usize,
    mixes: usize,
}

/// Places in the parameters, which are in the order of [`Mixer::effect`].
const PAN: usize = 0;
const MUTE: usize = 1;
const SOLO: usize = 2;
const OF_STRIP: usize = 3;
const MIX_LEVEL: usize = 0;
const FOLLOWS_SOLO: usize = 1;
const OF_MIX: usize = 2;

impl Effect for Desk {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        self.strips
    }
    fn outputs(&self) -> usize {
        self.mixes
    }
    /// Whether a mix may have more than two speakers is still open.
    fn width(&self, _: usize, _: &[usize]) -> usize {
        2
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Mixing {
            strips: self.strips,
            mixes: self.mixes,
            step: 1.0 / (FADE_SECONDS * rate),
            heard: vec![0.0; self.strips * self.mixes],
            begun: false,
        })
    }
}

struct Mixing {
    strips: usize,
    mixes: usize,
    /// What a fade moves per sample.
    step: f32,
    /// For each strip and each mix, 0 while mute or solo silences it and 1
    /// otherwise. Kept apart from the levels, so that these switches switch,
    /// also when a slow CV moves them.
    heard: Vec<f32>,
    begun: bool,
}

impl Processor for Mixing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let of_strip = OF_STRIP + self.mixes;
        let (strips, mixes) = values.split_at(self.strips * of_strip);
        let any_solo = (0..self.strips).any(|s| is_on(strips[s * of_strip + SOLO]));
        for mix in 0..self.mixes {
            let own = &mixes[mix * OF_MIX..][..OF_MIX];
            let master = both(own[MIX_LEVEL], amplitude);
            let solo_counts = any_solo && is_on(own[FOLLOWS_SOLO]);
            for side in 0..2 {
                outputs.get(mix, side).fill(0.0);
            }
            for strip in 0..self.strips {
                let own = &strips[strip * of_strip..][..of_strip];
                let heard = &mut self.heard[strip * self.mixes + mix];
                let wanted = !is_on(own[MUTE]) && (!solo_counts || is_on(own[SOLO]));
                let target = if wanted { 1.0 } else { 0.0 };
                let from = if self.begun { *heard } else { target };
                let most = self.step * frames as f32;
                *heard = from + (target - from).clamp(-most, most);
                let level = both(own[OF_STRIP + mix], amplitude);
                let (start, end) = (level.from * master.from * from, level.to * master.to * *heard);
                if start == 0.0 && end == 0.0 {
                    continue;
                }
                let (pan_from, pan_to) = (pan(own[PAN].from), pan(own[PAN].to));
                // A strip with one channel is heard on both sides.
                let last = inputs.channels(strip) - 1;
                for side in 0..2 {
                    let gain = Value { from: start * pan_from[side], to: end * pan_to[side] };
                    let from = inputs.get(strip, side.min(last));
                    let to = outputs.get(mix, side);
                    if gain.from == gain.to {
                        to.iter_mut().zip(from).for_each(|(to, from)| *to += from * gain.to);
                    } else {
                        for (i, (to, from)) in to.iter_mut().zip(from).enumerate() {
                            *to += from * gain.at(i, frames);
                        }
                    }
                }
            }
        }
        self.begun = true;
    }

    fn reset(&mut self) {
        self.begun = false;
    }
}
