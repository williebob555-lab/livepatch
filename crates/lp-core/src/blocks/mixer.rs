//! The mixer: channel strips on one side, mixes on the other, and a level for
//! every strip in every mix.
//!
//! What is shared by all mixes (gain, pan, mute, solo) and what each mix has for
//! itself (level, mute) follows the console that is being designed. To
//! give every mix its own pan, move that parameter from `strip` to `sends`.

use super::{amplitude, both, is_on, jack, linear, lowest, rests_at, switch};
use crate::kinds::KindOf;
use lp_graph::{Effect, Io, Processor, Value, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Mixer;

/// A level all the way down is silence, not -90 dB.
const SILENT: f64 = -90.0;
const FADE_SECONDS: f32 = lp_graph::FADE_SECONDS;

/// A fader: 0 dB at three quarters of the way, and fine steps around it.
fn level() -> Param {
    let max = 10.0;
    let exponent = (-SILENT / (max - SILENT)).ln() / 0.75f64.ln();
    let level = linear("level", "Level", Unit::Decibels, (SILENT, max), 0.0);
    lowest(Param { curve: Curve::Power { exponent }, ..level }, "−∞")
}

fn gain() -> Param {
    linear("gain", "Gain", Unit::Decibels, (-24.0, 24.0), 0.0)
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
                // Out: behind the modules, in front of everything that the mixes do.
                ports: vec![jack("in", Direction::In), jack("out", Direction::Out)],
                params: vec![
                    gain(),
                    linear("pan", "Pan", Unit::Percent, (-100.0, 100.0), 0.0),
                    switch("mute", "Mute"),
                    switch("solo", "Solo"),
                ],
            }),
            mix: Some(MixKind {
                ports: vec![jack("out", Direction::Out)],
                // Whether a solo changes what this mix plays.
                params: vec![level(), switch("solo", "Follows solo")],
                // Muted in this mix only.
                sends: vec![level(), switch("mute", "Mute")],
            }),
        }
    }

    fn effect(&self, strips: &[Strip], mixes: &[Mix]) -> Arc<dyn Effect> {
        let Kind { strip: Some(strip), mix: Some(mix), .. } = self.kind() else { unreachable!() };
        let routes = strips.iter().map(|s| mixes.iter().map(|m| s.routes.get(&m.id).cloned()).collect()).collect();
        let widths: Vec<usize> = mixes.iter().map(|m| m.channels as usize).collect();
        let (strips, mixes) = (strips.len(), mixes.len());
        let mut params = Vec::new();
        for _ in 0..strips {
            params.extend(strip.params.iter().filter(|p| p.id != "gain").cloned());
            (0..mixes).for_each(|_| params.extend(mix.sends.iter().cloned()));
        }
        (0..mixes).for_each(|_| params.extend(mix.params.iter().cloned()));
        Arc::new(Desk { params, strips, widths, routes })
    }

    fn entry(&self) -> Option<Arc<dyn Effect>> {
        Some(Arc::new(Gain([gain()])))
    }
}

fn level_of(decibels: f32) -> f32 {
    if decibels <= SILENT as f32 { 0.0 } else { amplitude(decibels) }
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
        rests_at(values[0], 0.0)
    }
}

struct Desk {
    params: Vec<Param>,
    strips: usize,
    /// Channels of each mix.
    widths: Vec<usize>,
    /// For each strip and each mix, what was chosen in place of the usual way.
    routes: Vec<Vec<Option<Vec<u32>>>>,
}

/// One channel of a strip on its way to one channel of a mix.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Lane {
    from: usize,
    to: usize,
    /// Which side of the pan it is on.
    side: Option<usize>,
    gain: f32,
}

/// How a strip with `channels` gets into a mix that is `width` wide. Pan works
/// between two channels, and does nothing with more or fewer.
fn lanes(channels: usize, width: usize, route: Option<&[u32]>) -> Vec<Lane> {
    let lane = |from, to| Lane { from, to, side: None, gain: 1.0 };
    let mut lanes: Vec<Lane> = match route {
        // As with a cable from many channels into one.
        None if width == 1 => (0..channels).map(|c| Lane { gain: 1.0 / channels as f32, ..lane(c, 0) }).collect(),
        None if channels == 1 => vec![lane(0, 0), lane(0, 1)],
        None => (0..channels.min(width)).map(|c| lane(c, c)).collect(),
        Some(to) => {
            let from = |place| if channels == 1 { 0 } else { place };
            let to = to.iter().enumerate().map(|(place, &to)| (from(place), to as usize));
            to.filter(|&(from, to)| from < channels && (1..=width).contains(&to)).map(|(f, t)| lane(f, t - 1)).collect()
        }
    };
    if let [left, right] = &mut lanes[..]
        && left.to != right.to {
            (left.side, right.side) = (Some(0), Some(1));
        }
    lanes
}

/// Places in the parameters, which are in the order of [`Mixer::effect`].
const PAN: usize = 0;
const MUTE: usize = 1;
const SOLO: usize = 2;
const OF_STRIP: usize = 3;
const SEND_LEVEL: usize = 0;
const SEND_MUTE: usize = 1;
const OF_SEND: usize = 2;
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
        self.widths.len()
    }
    fn width(&self, output: usize, _: &[usize]) -> usize {
        self.widths[output]
    }
    fn build(&self, rate: f32, inputs: &[usize]) -> Box<dyn Processor> {
        let mixes = self.widths.len();
        let lanes = |strip: usize, mix: usize| lanes(inputs[strip], self.widths[mix], self.routes[strip][mix].as_deref());
        Box::new(Mixing {
            strips: self.strips,
            mixes,
            lanes: (0..self.strips).flat_map(|strip| (0..mixes).map(move |mix| lanes(strip, mix))).collect(),
            step: 1.0 / (FADE_SECONDS * rate),
            heard: vec![0.0; self.strips * mixes],
            begun: false,
        })
    }
}

struct Mixing {
    strips: usize,
    mixes: usize,
    /// For each strip and each mix, as `heard`.
    lanes: Vec<Vec<Lane>>,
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
        let of_strip = OF_STRIP + self.mixes * OF_SEND;
        let (strips, mixes) = values.split_at(self.strips * of_strip);
        let any_solo = (0..self.strips).any(|s| is_on(strips[s * of_strip + SOLO]));
        for mix in 0..self.mixes {
            let own = &mixes[mix * OF_MIX..][..OF_MIX];
            let master = both(own[MIX_LEVEL], level_of);
            let solo_counts = any_solo && is_on(own[FOLLOWS_SOLO]);
            for channel in 0..outputs.channels(mix) {
                outputs.get(mix, channel).fill(0.0);
            }
            for strip in 0..self.strips {
                let own = &strips[strip * of_strip..][..of_strip];
                let heard = &mut self.heard[strip * self.mixes + mix];
                let send = &own[OF_STRIP + mix * OF_SEND..][..OF_SEND];
                let wanted = !is_on(own[MUTE]) && !is_on(send[SEND_MUTE]) && (!solo_counts || is_on(own[SOLO]));
                let target = if wanted { 1.0 } else { 0.0 };
                let from = if self.begun { *heard } else { target };
                let most = self.step * frames as f32;
                *heard = from + (target - from).clamp(-most, most);
                let level = both(send[SEND_LEVEL], level_of);
                let (start, end) = (level.from * master.from * from, level.to * master.to * *heard);
                if start == 0.0 && end == 0.0 {
                    continue;
                }
                let (pan_from, pan_to) = (pan(own[PAN].from), pan(own[PAN].to));
                for lane in &self.lanes[strip * self.mixes + mix] {
                    let gain = match lane.side {
                        Some(side) => Value { from: start * pan_from[side], to: end * pan_to[side] },
                        None => Value { from: start * lane.gain, to: end * lane.gain },
                    };
                    let from = inputs.get(strip, lane.from);
                    let to = outputs.get(mix, lane.to);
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
