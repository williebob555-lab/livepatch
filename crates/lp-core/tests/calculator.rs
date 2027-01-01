//! Logic, the Keypad and the Display, and the calculator that is made of them, with every sum pressed on its keys.

use lp_core::compile::{Effects, Endpoint, compile, readings};
use lp_core::document::fit;
use lp_core::kinds::Kinds;
use lp_core::midi::port_of;
use lp_core::names::Names;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::{Value, json};
use std::collections::HashMap;

const FRAMES: usize = 64;
const RATE: u32 = 48_000;
const PLUS: u8 = 10;
const MINUS: u8 = 11;
const EQUALS: u8 = 12;
const CLEAR: u8 = 13;

struct Bench {
    graph: Graph,
    renderer: Renderer,
    nodes: HashMap<String, String>,
}

impl Bench {
    fn new(blocks: Value, cables: Value) -> Self {
        let kinds = Kinds::standard();
        let patch: Patch = serde_json::from_value(json!({ "format": "livepatch", "version": 2, "blocks": blocks, "cables": cables })).unwrap();
        let (patch, lost) = fit(patch, &kinds).unwrap();
        assert!(lost.is_empty(), "{lost:?}");
        let (mut graph, renderer) = Graph::new(RATE);
        let compiled = compile(&patch, &kinds, &Names::default(), &mut Effects::default(), |_, _: &Endpoint| None);
        assert!(compiled.shows && !compiled.awake, "it runs while it is looked at, and sleeps without a window");
        assert!(graph.set(compiled.wiring).unwrap().values().all(|wire| !wire.lags), "nothing goes round in it");
        graph.set_metering(true);
        let nodes = readings(&patch, &kinds).into_iter().map(|(reading, node)| (reading.block, node)).collect();
        let mut bench = Self { graph, renderer, nodes };
        bench.run(0.05);
        bench
    }
    fn run(&mut self, seconds: f64) {
        for _ in 0..(seconds * RATE as f64) as usize / FRAMES {
            self.graph.poll();
            // SAFETY: there are no channels.
            unsafe { self.renderer.process(FRAMES, RATE, &[], &[]) };
        }
    }
    /// As quick as a click can be: both ends in one cycle.
    fn press(&mut self, key: u8) {
        self.graph.play(port_of("keys"), [0x90, key, 100]);
        self.graph.play(port_of("keys"), [0x80, key, 0]);
    }
    fn reads(&self, block: &str) -> i32 {
        self.graph.reading(&self.nodes[block]) as i32
    }
    /// What stands on a row of displays. A dark one is a space.
    fn says(&self, displays: &[&str]) -> String {
        displays.iter().map(|d| match self.reads(d) {
            16 => '-',
            17 => '+',
            n @ 0..16 => char::from_digit(n as u32, 16).unwrap(),
            _ => ' ',
        }).collect()
    }
}

#[test]
fn every_sum_is_right() {
    let preset: Value = serde_json::from_str(include_str!("../../../packages/bench/presets/calculator.json")).unwrap();
    let mut bench = Bench::new(preset["blocks"].clone(), preset["cables"].clone());
    let all = ["showA", "showSign", "showB", "showTens", "showOnes"];
    assert_eq!(bench.says(&all), "0    ");
    for a in 0..10u8 {
        for b in 0..10u8 {
            for (key, sign) in [(PLUS, '+'), (MINUS, '-')] {
                for key in [a, key, b] {
                    bench.press(key);
                    bench.run(0.03);
                }
                assert_eq!(bench.says(&all), format!("{a}{sign}{b}  "), "before =");
                bench.press(EQUALS);
                bench.run(0.03);
                let result = if key == PLUS { i32::from(a + b) } else { i32::from(a) - i32::from(b) };
                assert_eq!(bench.says(&all), format!("{a}{sign}{b}{result:>2}"));
            }
        }
    }
    // All at once: none is lost, and each waits for the one before.
    for key in [CLEAR, 8, PLUS, 8, EQUALS] {
        bench.press(key);
    }
    bench.run(0.15);
    assert_eq!(bench.says(&all), "8+816");
    bench.press(3);
    bench.run(0.03);
    assert_eq!(bench.says(&all), "3    ", "a digit after = begins anew");
    bench.press(CLEAR);
    bench.run(0.03);
    assert_eq!(bench.says(&all), "0    ");
}

#[test]
fn each_gate_has_its_table() {
    // By type: what comes out for 00, 10, 01 and 11 in A and B.
    for (kind, table) in [[0, 0, 0, 1], [0, 1, 1, 1], [0, 1, 1, 0], [1, 1, 1, 0], [1, 0, 0, 0], [1, 0, 0, 1], [1, 0, 1, 0]].into_iter().enumerate() {
        for (at, out) in table.into_iter().enumerate() {
            // Math with only an offset is a voltage.
            let volts = |high: bool| json!({ "kind": "math", "name": "V", "params": { "offset": if high { 2.0 } else { 0.5 } } });
            let blocks = json!({ "a": volts(at & 1 == 1), "b": volts(at & 2 == 2), "gate": { "kind": "logic", "name": "L", "params": { "type": kind } } });
            let jack = |block: &str, port: &str| json!({ "block": block, "port": port });
            let bench = Bench::new(blocks, json!({
                "a": { "from": jack("a", "sum"), "to": jack("gate", "a") },
                "b": { "from": jack("b", "sum"), "to": jack("gate", "b") },
            }));
            assert_eq!(bench.reads("gate"), (at + 4 * out) as i32, "type {kind}");
        }
    }
}

#[test]
fn a_held_key_stays_down() {
    let mut bench = Bench::new(json!({ "keys": { "kind": "keypad", "name": "K" } }), json!({}));
    bench.graph.play(port_of("keys"), [0x90, 7, 100]);
    bench.run(0.5);
    assert_eq!(bench.reads("keys"), 7);
    // The next finger takes over, and the first may go.
    bench.graph.play(port_of("keys"), [0x90, PLUS, 100]);
    bench.graph.play(port_of("keys"), [0x80, 7, 0]);
    bench.run(0.5);
    assert_eq!(bench.reads("keys"), i32::from(PLUS));
    bench.graph.play(port_of("keys"), [0x80, PLUS, 0]);
    bench.run(0.1);
    assert_eq!(bench.reads("keys"), -1);
}
