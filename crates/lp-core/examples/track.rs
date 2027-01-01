//! Plays recordings to the Pitch Tracker and prints what it says every millisecond, to judge it by real strings:
//! `cargo run --release -p lp-core --example track -- rate params.json file.f32...` (one channel of raw 32-bit floats).
//! Each line is the hertz by its Pitch jack, its gate and its level. An empty line ends a file.

use lp_core::compile::{Effects, Endpoint, compile};
use lp_core::{kinds::Kinds, names::Names};
use lp_graph::Graph;
use lp_protocol::Patch;
use serde_json::{Value, json};
use std::io::Write;

const FRAMES: usize = 32;

fn main() {
    let mut args = std::env::args().skip(1);
    let rate: u32 = args.next().and_then(|a| a.parse().ok()).expect("a rate");
    let params: Value = serde_json::from_str(&args.next().expect("params")).expect("params as JSON");
    let out = |channel: u32| json!({ "kind": "hardware-out", "name": "Out", "config": { "channels": [channel] } });
    let cable = |port: &str, to: &str| json!({ "from": { "block": "t", "port": port }, "to": { "block": to, "port": "in" } });
    let patch: Patch = serde_json::from_value(json!({
        "format": "livepatch", "version": 2,
        "blocks": {
            "in": { "kind": "hardware-in", "name": "In", "config": { "channels": [1] } },
            "t": { "kind": "tracker", "name": "Tracker", "params": params }, "a": out(1), "b": out(2), "c": out(3),
        },
        "cables": {
            "0": { "from": { "block": "in", "port": "out" }, "to": { "block": "t", "port": "in" } },
            "1": cable("pitch", "a"), "2": cable("gate", "b"), "3": cable("level", "c"),
        },
    }))
    .unwrap();
    let mut to = std::io::BufWriter::new(std::io::stdout().lock());
    for file in args {
        let (mut graph, mut renderer) = Graph::new(rate);
        let compiled = compile(&patch, &Kinds::standard(), &Names::default(), &mut Effects::default(), |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            _ => None,
        });
        graph.set(compiled.wiring).unwrap();
        let sound: Vec<f32> = std::fs::read(&file).unwrap().as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        let mut next = 0;
        for (k, part) in sound.as_chunks::<FRAMES>().0.iter().enumerate() {
            graph.poll();
            let mut all = [[0.0f32; FRAMES]; 3];
            let places = all.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { renderer.process(FRAMES, rate, &[part.as_ptr()], &places) };
            for i in 0..FRAMES {
                if k * FRAMES + i == next {
                    writeln!(to, "{:.3} {:.0} {:.3}", 261.625_58 * (10.0 * all[0][i]).exp2(), all[1][i], all[2][i]).unwrap();
                    next += rate as usize / 1000;
                }
            }
        }
        writeln!(to).unwrap();
    }
}
