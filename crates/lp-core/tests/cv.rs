//! CV into parameters: over a cable, over a wireless channel, and into switches.

use lp_core::compile::{Effects, compile, param_place};
use lp_core::document::{apply, fit};
use lp_core::kinds::Kinds;
use lp_core::names::Names;
use lp_graph::{Graph, Midi, Renderer};
use lp_protocol::*;
use serde_json::{Value, json};

const FRAMES: usize = 64;
const RATE: u32 = 48_000;

struct Bench {
    patch: Patch,
    kinds: Kinds,
    graph: Graph,
    renderer: Renderer,
}

impl Bench {
    /// An LFO at 2 Hz, a keyboard, and things for them to move. All of it reaches an output, or it would not be computed.
    fn new(cables: Value) -> Self {
        let kinds = Kinds::standard();
        let mut patch = json!({ "format": "livepatch", "version": 2, "blocks": {
            "lfo": { "kind": "lfo", "name": "LFO", "params": { "rate": 2.0 } },
            "keys": { "kind": "midi-in", "name": "MIDI In" },
            "vca": { "kind": "vca", "name": "VCA", "params": { "level": 50.0 } },
            "desk": { "kind": "mixer", "name": "Mixer", "strips": [{ "id": "a" }], "mixes": [{ "id": "m", "name": "Main" }], "modules": [{ "id": "e", "kind": "eq" }] },
            "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1, 2] } },
        }, "cables": {
            "1": { "from": { "block": "vca", "port": "out" }, "to": { "block": "desk", "port": "strip.a/in" } },
            "2": { "from": { "block": "desk", "port": "mix.m/out" }, "to": { "block": "out", "port": "in" } },
        } });
        for (id, cable) in cables.as_object().unwrap() {
            patch["cables"][id] = cable.clone();
        }
        let (patch, lost) = fit(serde_json::from_value(patch).unwrap(), &kinds).unwrap();
        assert!(lost.is_empty(), "{lost:?}");
        let (mut graph, renderer) = Graph::new(RATE);
        graph.set(compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, _| Some(0)).wiring).unwrap();
        Self { patch, kinds, graph, renderer }
    }

    /// The least and the most that a parameter gets to in this time, as travel.
    fn span(&mut self, block: &str, param: &str, seconds: f32) -> (f32, f32) {
        let (node, index) = param_place(&self.patch, &self.kinds, block, param).unwrap();
        let mut span = (f32::INFINITY, f32::NEG_INFINITY);
        for _ in 0..(seconds * RATE as f32) as usize / FRAMES {
            self.graph.poll();
            let mut out = [[0.0f32; FRAMES]; 2];
            let to: Vec<_> = out.iter_mut().map(|c| c.as_mut_ptr()).collect();
            // SAFETY: both are `FRAMES` long, and apart from each other.
            unsafe { self.renderer.process(FRAMES, RATE, &[], &to) };
            let now = self.graph.shown(&node, index);
            span = (span.0.min(now), span.1.max(now));
        }
        span
    }
}

fn near((low, high): (f32, f32), wanted: (f32, f32)) {
    assert!((low - wanted.0).abs() < 0.02 && (high - wanted.1).abs() < 0.02, "{low} to {high}, not {wanted:?}");
}
const LFO: &str = "sine";
fn from(block: &str, port: &str, to: Value, amount: f64) -> Value {
    json!({ "from": { "block": block, "port": port }, "to": to, "amount": amount })
}

#[test]
fn an_lfo_moves_any_parameter_by_its_amount() {
    let mut bench = Bench::new(json!({
        "a": from("lfo", LFO, json!({ "block": "vca", "param": "level" }), 0.5),
        "b": from("lfo", LFO, json!({ "block": "desk", "param": "strip.a/mod.e/low" }), 1.0),
        "c": from("lfo", LFO, json!({ "block": "desk", "param": "strip.a/pan" }), -0.2),
    }));
    bench.span("vca", "level", 0.2);
    // An LFO swings by 5 V to both sides, half of the way of full CV.
    near(bench.span("vca", "level", 0.6), (0.25, 0.75));
    near(bench.span("desk", "strip.a/mod.e/low", 0.6), (0.0, 1.0));
    near(bench.span("desk", "strip.a/pan", 0.6), (0.4, 0.6));
}

#[test]
fn a_wireless_module_moves_it_the_same_way() {
    let air = |cable: Value| {
        let mut cable = cable;
        cable["wireless"] = json!(3);
        cable
    };
    let loose = json!({ "loose": { "x": 0.0, "y": 0.0 } });
    let mut bench = Bench::new(json!({
        "a": air(json!({ "from": { "block": "lfo", "port": LFO }, "to": loose })),
        "b": air(json!({ "from": loose, "to": { "block": "vca", "param": "level" }, "amount": 0.5 })),
    }));
    bench.span("vca", "level", 0.2);
    near(bench.span("vca", "level", 0.6), (0.25, 0.75));
    // With one end in a jack and the other at a parameter it would be a cable.
    let edit: Edit = serde_json::from_value(json!({ "edit": "addCable", "id": "c", "cable": air(from("lfo", LFO, json!({ "block": "vca", "param": "amount" }), 1.0)) })).unwrap();
    assert!(apply(&mut bench.patch, &bench.kinds, &[edit]).is_err());
}

#[test]
fn a_gate_turns_a_switch_at_any_amount() {
    let gate = |param: &str, amount: f64| from("keys", "gate", json!({ "block": "desk", "param": param }), amount);
    let mut bench = Bench::new(json!({ "a": gate("strip.a/mute", 0.1), "b": gate("strip.a/mod.e/on", -0.1) }));
    near(bench.span("desk", "strip.a/mute", 0.1), (0.0, 0.0));
    near(bench.span("desk", "strip.a/mod.e/on", 0.1), (1.0, 1.0));
    bench.renderer.midi_arrives(0, Midi { at: 0, bytes: [0x90, 60, 100] });
    bench.span("desk", "strip.a/mute", 0.1);
    assert!(bench.span("desk", "strip.a/mute", 0.05).0 >= 0.5);
    assert!(bench.span("desk", "strip.a/mod.e/on", 0.05).1 < 0.5);
}
