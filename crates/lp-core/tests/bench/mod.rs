//! Modules that are patched together and played, and ways to measure what comes out.
#![allow(dead_code, reason = "not every test needs all of it")]

use lp_core::compile::{Effects, Endpoint, compile, travel};
use lp_core::document::{find_param, fit};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Midi, Renderer};
use lp_protocol::*;
use serde_json::{Value, json};

pub const FRAMES: usize = 64;
pub const RATE: u32 = 48_000;

/// A patch whose cables are `from.port > to.port`, with `~3` for a wireless module on channel 3. What goes into `out.1`, `out.2`… is recorded.
pub struct Bench {
    pub graph: Graph,
    pub renderer: Renderer,
    pub effects: Effects,
    pub patch: Patch,
    outs: usize,
    /// What went out through a MIDI Out, with the sample since the beginning.
    pub left: Vec<(usize, [u8; 3])>,
    at: usize,
}

impl Bench {
    pub fn new(blocks: Value, cables: &[&str]) -> Self {
        let kinds = Kinds::standard();
        let mut patch = json!({ "format": "livepatch", "version": 2, "blocks": blocks, "cables": {} });
        let mut outs = 0;
        for (i, cable) in cables.iter().enumerate() {
            let (from, to) = cable.split_once(" > ").unwrap();
            let jack = |text: &str| {
                let (block, port) = text.split_once('.').unwrap();
                json!({ "block": block, "port": port })
            };
            let loose = json!({ "loose": { "x": 0, "y": 0 } });
            if let Some((channel, from, to)) = to.strip_prefix('~').map(|c| (c, jack(from), loose.clone())).or_else(|| from.strip_prefix('~').map(|c| (c, loose.clone(), jack(to)))) {
                patch["cables"][i.to_string()] = json!({ "from": from, "to": to, "wireless": channel.parse::<u32>().unwrap() });
                continue;
            }
            let to = if to.starts_with("out") {
                outs += 1;
                let id = format!("out{outs}");
                patch["blocks"][&id] = json!({ "kind": "hardware-out", "name": id, "config": { "channels": [outs] } });
                json!({ "block": id, "port": "in" })
            } else {
                jack(to)
            };
            patch["cables"][i.to_string()] = json!({ "from": jack(from), "to": to });
        }
        let patch: Patch = serde_json::from_value(patch).unwrap();
        let (patch, lost) = fit(patch, &kinds).unwrap();
        assert!(lost.is_empty(), "{lost:?}");
        let (mut graph, renderer) = Graph::new(RATE);
        let mut effects = Effects::default();
        let wiring = compile(&patch, &kinds, &Names::default(), &mut effects, |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        })
        .wiring;
        for (id, block) in &patch.blocks {
            for (param, value) in &block.params {
                assert_eq!(travel(block, param, find_param(&kinds, block, param).unwrap()), find_param(&kinds, block, param).unwrap().to_travel(*value) as f32, "{id}");
            }
        }
        graph.set(wiring).unwrap();
        Self { graph, renderer, outs, effects, patch, left: Vec::new(), at: 0 }
    }

    pub fn send(&mut self, bytes: [u8; 3]) {
        self.renderer.midi_arrives(0, Midi { at: 0, bytes });
    }

    /// The same from an app, for a Clock.
    pub fn app_sends(&mut self, bytes: [u8; 3]) {
        self.renderer.midi_arrives(lp_core::midi::APPS_PORT, Midi { at: 0, bytes });
    }
    /// What has gone out since the last time.
    pub fn sent(&mut self) -> Vec<(usize, [u8; 3])> {
        std::mem::take(&mut self.left)
    }

    pub fn play(&mut self, seconds: f64) -> Vec<Vec<f32>> {
        let mut played = vec![Vec::<f32>::new(); self.outs];
        for _ in 0..(seconds * RATE as f64) as usize / FRAMES {
            self.graph.poll();
            let mut out = vec![[0.0f32; FRAMES]; self.outs];
            let to: Vec<_> = out.iter_mut().map(|c| c.as_mut_ptr()).collect();
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { self.renderer.process(FRAMES, RATE, &[], &to) };
            self.left.extend(self.renderer.midi_leaves().iter().map(|(_, m)| (self.at + m.at as usize, m.bytes)));
            self.at += FRAMES;
            played.iter_mut().zip(&out).for_each(|(all, new)| all.extend(new));
        }
        assert!(played.iter().flatten().all(|s| s.is_finite()));
        played
    }
}

pub fn peak(sound: &[f32]) -> f32 {
    sound.iter().fold(0.0, |peak, s| peak.max(s.abs()))
}

/// From the first to the last time that it goes up through 0.
pub fn hertz(sound: &[f32]) -> f64 {
    let ups: Vec<f64> = (1..sound.len()).filter(|&i| sound[i - 1] < 0.0 && sound[i] >= 0.0).map(|i| i as f64 - (sound[i] / (sound[i] - sound[i - 1])) as f64).collect();
    (ups.len() - 1) as f64 * RATE as f64 / (ups[ups.len() - 1] - ups[0])
}

/// How loud one frequency is.
pub fn tone(sound: &[f32], hertz: f64) -> f64 {
    let (mut re, mut im, mut all) = (0.0, 0.0, 0.0);
    for (i, s) in sound.iter().enumerate() {
        let share = i as f64 / sound.len() as f64;
        let window = 0.42 - 0.5 * (std::f64::consts::TAU * share).cos() + 0.08 * (2.0 * std::f64::consts::TAU * share).cos();
        let a = std::f64::consts::TAU * hertz * i as f64 / RATE as f64;
        (re, im, all) = (re + *s as f64 * window * a.cos(), im + *s as f64 * window * a.sin(), all + window);
    }
    2.0 * (re * re + im * im).sqrt() / all
}

pub fn near(is: f64, wanted: f64, within: f64) {
    assert!((is - wanted).abs() <= within, "{is} is not {wanted}");
}
