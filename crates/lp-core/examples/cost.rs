//! What a mixer costs, and a calculator made of single gates: `cargo run --release -p lp-core --example cost`.
//! In percent of one processor core, at 96 kHz with 256 samples at a time.

use lp_core::names::Names;
use lp_core::compile::{Effects, Endpoint, compile};
use lp_core::kinds::Kinds;
use lp_graph::Graph;
use lp_protocol::Patch;
use serde_json::{Map, Value, json};
use std::time::Instant;

const RATE: u32 = 96_000;
const FRAMES: usize = 256;

fn main() {
    let kinds = Kinds::standard();
    println!("{:>8} {:>5}  modules", "channels", "mixes");
    for (channels, mixes) in [(24, 4), (64, 12)] {
        for modules in [&[][..], &["eq"], &["compressor"], &["noise-gate"], &["noise-gate", "eq", "compressor"]] {
            println!("{channels:>8} {mixes:>5}  {:<28} {:5.2} %", modules.join(" "), cost(&kinds, channels, mixes, modules));
        }
    }
    for (kind, params) in [("parametric-eq", json!((1..=8).flat_map(|i| [(format!("band{i}"), 1.0), (format!("gain{i}"), 3.0)]).collect::<std::collections::BTreeMap<_, _>>())), ("maths", json!({ "cycle1": 1.0 })), ("sto", json!({})), ("ripples", json!({})), ("pamela", json!({})), ("follower", json!({})), ("tracker", json!({})), ("beat", json!({})), ("wavefolder", json!({})), ("vowel", json!({})), ("shifter", json!({})), ("comb", json!({})), ("sampler", json!({ "record": 1.0 })), ("clouds", json!({ "density": 100.0, "size": 1.0, "texture": 100.0 }))]
        .into_iter()
        .chain((0..16).map(|model| ("plaits", json!({ "model": model }))))
    {
        let blocks = json!({ "x": { "kind": kind, "name": "X", "params": params }, "n": { "kind": "noise", "name": "N" }, "out": { "kind": "hardware-out", "name": "Out", "config": { "channels": [1] } } });
        let port = match kind { "maths" => "sum", "sto" => "shaped", "ripples" => "low", "pamela" => "out1", "beat" => "clock", "clouds" => "outLeft", _ => "out" };
        let into = match kind { "ripples" => "in1", "clouds" => "left", "maths" => "in1", "sto" => "linear", "pamela" => "cv1", "plaits" => "fm", _ => "in" };
        let cables = json!({ "a": { "from": { "block": "x", "port": port }, "to": { "block": "out", "port": "in" } }, "b": { "from": { "block": "n", "port": "white" }, "to": { "block": "x", "port": into } } });
        println!("{kind} {params}: {:.2} %", run(&kinds, &blocks, &cables, 0, 2, false));
    }
    let gates: Value = serde_json::from_str(include_str!("../../../packages/bench/presets/calculator.json")).unwrap();
    for (seen, text) in [(false, "the window is closed"), (true, "and its lamps are looked at")] {
        println!("a calculator of {} blocks, {text}: {:.2} %", gates["blocks"].as_object().unwrap().len(), run(&kinds, &gates["blocks"], &gates["cables"], 0, 0, seen));
    }
}

fn cost(kinds: &Kinds, channels: usize, mixes: usize, modules: &[&str]) -> f64 {
    let list = |letter: &str, count: usize| (0..count).map(|i| json!({ "id": format!("{letter}{i}") })).collect::<Vec<_>>();
    let ids = |modules: &[&str]| modules.iter().map(|m| json!({ "id": m, "kind": m })).collect::<Vec<_>>();
    let (mut params, mut blocks, mut cables) = (Map::new(), Map::new(), Map::new());
    for i in 0..channels {
        for module in modules {
            for (param, value) in match *module {
                "eq" => vec![("low", 3.0), ("lowCut", 80.0), ("mid", -4.0)],
                "compressor" => vec![("threshold", -30.0)],
                _ => vec![("threshold", -40.0)],
            } {
                params.insert(format!("strip.s{i}/mod.{module}/{param}"), json!(value));
            }
        }
        blocks.insert(format!("in{i}"), json!({ "kind": "hardware-in", "name": "In", "config": { "channels": [i + 1] } }));
        let cable = json!({ "from": { "block": format!("in{i}"), "port": "out" }, "to": { "block": "desk", "port": format!("strip.s{i}/in") } });
        cables.insert(format!("in{i}"), cable);
    }
    for i in 0..mixes {
        blocks.insert(format!("out{i}"), json!({ "kind": "hardware-out", "name": "Out", "config": { "channels": [2 * i + 1, 2 * i + 2] } }));
        let cable = json!({ "from": { "block": "desk", "port": format!("mix.m{i}/out") }, "to": { "block": format!("out{i}"), "port": "in" } });
        cables.insert(format!("out{i}"), cable);
    }
    blocks.insert("desk".into(), json!({
        "kind": "mixer", "name": "Desk", "params": params, "modules": ids(modules),
        "strips": list("s", channels), "mixes": list("m", mixes),
    }));
    run(kinds, &Value::Object(blocks), &Value::Object(cables), channels, mixes, false)
}

fn run(kinds: &Kinds, blocks: &Value, cables: &Value, channels: usize, mixes: usize, seen: bool) -> f64 {
    let patch: Patch =
        serde_json::from_value(json!({ "format": "livepatch", "version": 1, "blocks": blocks, "cables": cables })).unwrap();
    let (mut graph, mut renderer) = Graph::new(RATE);
    let compiled = compile(&patch, kinds, &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
        Endpoint::Hardware { channels, .. } => Some(channels[0]),
        Endpoint::Own { .. } | Endpoint::App { .. } => None,
    });
    graph.set(compiled.wiring).unwrap();
    graph.set_metering(seen);
    let mut random = 1u32;
    let mut noise = || {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (random >> 8) as f32 / (1 << 23) as f32 - 1.0
    };
    let input: Vec<f32> = (0..FRAMES).map(|_| noise() * 0.3).collect();
    let inputs = vec![input.as_ptr(); channels];
    let mut output = vec![[0.0f32; FRAMES]; 2 * mixes];
    let outputs: Vec<_> = output.iter_mut().map(|o| o.as_mut_ptr()).collect();
    let mut play = |cycles: usize| {
        let start = Instant::now();
        for _ in 0..cycles {
            graph.poll();
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { renderer.process(FRAMES, RATE, &inputs, &outputs) };
        }
        start.elapsed().as_secs_f64()
    };
    play(200);
    let cycles = 400;
    100.0 * play(cycles) * RATE as f64 / (cycles * FRAMES) as f64
}
