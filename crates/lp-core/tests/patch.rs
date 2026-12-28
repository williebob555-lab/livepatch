//! Edits and what becomes of them, without PipeWire. The kinds in here are only
//! for these tests, and no blocks of LivePatch.

use lp_core::compile::{Compiled, Effects, compile};
use lp_core::document::{apply, fit};
use lp_core::kinds::{KindOf, Kinds};
use lp_graph::{Effect, End, Graph, Io, Processor, Values, What};
use lp_protocol::*;
use std::sync::Arc;

struct Silent {
    params: Vec<Param>,
    inputs: usize,
    outputs: usize,
}

impl Effect for Silent {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        self.inputs
    }
    fn outputs(&self) -> usize {
        self.outputs
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Nothing)
    }
}

struct Nothing;

impl Processor for Nothing {
    fn process(&mut self, _: &mut Io, _: &Values) {}
}

fn param(id: &str) -> Param {
    Param { id: id.into(), title: id.into(), unit: Unit::Ratio, min: 0.0, max: 2.0, default: 1.0, curve: Curve::Linear, lowest: None }
}

fn port(id: &str, direction: Direction) -> Port {
    Port { id: id.into(), title: String::new(), direction, signal: Signal::Audio }
}

struct Pedal;

impl KindOf for Pedal {
    fn kind(&self) -> Kind {
        Kind {
            id: "pedal".into(),
            title: "Pedal".into(),
            ports: vec![port("in", Direction::In), port("out", Direction::Out)],
            params: vec![param("low"), param("high")],
            names_device: false,
            as_block: true,
            as_module: true,
            strip: None,
            mix: None,
        }
    }
    fn effect(&self, _: usize, _: usize) -> Arc<dyn Effect> {
        Arc::new(Silent { params: self.kind().params, inputs: 1, outputs: 1 })
    }
}

struct Desk;

impl KindOf for Desk {
    fn kind(&self) -> Kind {
        Kind {
            id: "desk".into(),
            title: "Desk".into(),
            ports: vec![port("out", Direction::Out)],
            params: vec![param("master")],
            names_device: false,
            as_block: true,
            as_module: false,
            strip: Some(StripKind { ports: vec![port("in", Direction::In)], params: vec![param("level"), param("pan")] }),
            mix: None,
        }
    }
    fn effect(&self, strips: usize, _: usize) -> Arc<dyn Effect> {
        let mut params = vec![param("master")];
        for _ in 0..strips {
            params.extend([param("level"), param("pan")]);
        }
        Arc::new(Silent { params, inputs: strips, outputs: 1 })
    }
}

fn kinds() -> Kinds {
    Kinds::new(vec![Box::new(Pedal), Box::new(Desk)])
}

fn block(kind: &str, name: &str) -> Block {
    serde_json::from_value(serde_json::json!({ "kind": kind, "name": name })).unwrap()
}

fn add(id: &str, kind: &str, name: &str) -> Edit {
    Edit::AddBlock { id: id.into(), block: block(kind, name) }
}

fn jack(block: &str, port: &str) -> Jack {
    Jack { block: block.into(), port: port.into() }
}

fn cable(id: &str, from: Jack, to: Target) -> Edit {
    let cable = serde_json::json!({ "from": from, "to": to });
    Edit::AddCable { id: id.into(), cable: serde_json::from_value(cable).unwrap() }
}

fn strip(id: &str) -> Edit {
    let strip = Strip { id: id.into(), name: id.into() };
    Edit::AddStrip { id: "desk".into(), strip, index: 99 }
}

fn module(id: &str, index: usize) -> Edit {
    let module = Module { id: id.into(), kind: "pedal".into() };
    Edit::AddModule { id: "desk".into(), module, index }
}

fn turn(param: &str, value: f64) -> Edit {
    Edit::SetParam { id: "desk".into(), param: param.into(), value: Some(value) }
}

/// Two inputs into a desk with two strips and one module, out to an app.
fn studio() -> Vec<Edit> {
    vec![
        add("mic", "hardware-in", "Mic"),
        add("game", "app-in", "Game"),
        add("desk", "desk", "Desk"),
        add("discord", "app-out", "Discord Mic"),
        strip("a"),
        strip("b"),
        module("eq", 0),
        turn("strip.b/mod.eq/low", 1.5),
        turn("strip.a/pan", 0.5),
        cable("1", jack("mic", "out"), Target::Jack(jack("desk", "strip.a/in"))),
        cable("2", jack("game", "out"), Target::Jack(jack("desk", "strip.b/in"))),
        cable("3", jack("desk", "out"), Target::Jack(jack("discord", "in"))),
        cable("cv", jack("mic", "out"), Target::Param { block: "desk".into(), param: "strip.b/mod.eq/high".into() }),
    ]
}

fn compiled(patch: &Patch) -> Compiled {
    let mut next = 0;
    compile(patch, &kinds(), &mut Effects::default(), |_, endpoint| {
        next += endpoint.channels();
        Some(next - endpoint.channels())
    })
}

#[test]
fn everything_can_be_taken_back() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &studio()).unwrap();
    let before = patch.clone();
    let removals = [
        Edit::RemoveStrip { id: "desk".into(), strip: "b".into() },
        Edit::RemoveModule { id: "desk".into(), module: "eq".into() },
        Edit::RemoveBlock { id: "desk".into() },
        Edit::RemoveBlock { id: "mic".into() },
        Edit::MoveStrip { id: "desk".into(), strip: "a".into(), index: 1 },
        Edit::RenameBlock { id: "game".into(), name: "Music".into() },
        turn("strip.a/pan", 1.25),
        turn("strip.a/level", 1.25),
        Edit::SetAmount { id: "cv".into(), amount: Some(-0.5) },
        Edit::SetConfig { id: "mic".into(), key: "channels".into(), value: serde_json::json!([3]) },
    ];
    for edit in &removals {
        let undo = apply(&mut patch, &kinds, std::slice::from_ref(edit)).unwrap();
        assert_ne!(patch, before, "{edit:?}");
        assert!(fit(patch.clone(), &kinds).unwrap().1.is_empty());
        apply(&mut patch, &kinds, &undo).unwrap();
        assert_eq!(patch, before, "{edit:?}");
    }
    let undo = apply(&mut patch, &kinds, &removals[3..]).unwrap_err();
    // The desk is still there, so only the edits that name the mic can fail.
    assert_eq!(undo.code, ProblemCode::NotFound);
    assert_eq!(patch, before, "all or nothing");
}

#[test]
fn a_mistake_is_refused() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &studio()).unwrap();
    let into = |to: Jack| cable("new", jack("mic", "out"), Target::Jack(to));
    for (edit, code) in [
        (add("mic", "desk", "Other"), ProblemCode::AlreadyExists),
        (add("new", "flanger", "Other"), ProblemCode::NotFound),
        (add("new", "desk", " "), ProblemCode::Invalid),
        (turn("strip.a/level", 2.5), ProblemCode::Invalid),
        (turn("strip.a/level", f64::NAN), ProblemCode::Invalid),
        (turn("strip.c/level", 1.0), ProblemCode::NotFound),
        (into(jack("desk", "out")), ProblemCode::Invalid),
        (into(jack("desk", "strip.c/in")), ProblemCode::NotFound),
        (into(jack("desk", "strip.a/in")), ProblemCode::AlreadyExists),
        (strip("a"), ProblemCode::AlreadyExists),
        (strip("a/b"), ProblemCode::Invalid),
        (Edit::AddStrip { id: "mic".into(), strip: Strip { id: "a".into(), name: "a".into() }, index: 0 }, ProblemCode::Invalid),
    ] {
        let before = patch.clone();
        assert_eq!(apply(&mut patch, &kinds, std::slice::from_ref(&edit)).unwrap_err().code, code, "{edit:?}");
        assert_eq!(patch, before);
    }
}

#[test]
fn every_strip_gets_the_module() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &studio()).unwrap();
    apply(&mut patch, &kinds, &[module("comp", 0)]).unwrap();
    let Compiled { wiring, endpoints, awake } = compiled(&patch);
    // 3 ends, the desk, and for each strip its start and two modules.
    assert_eq!(wiring.nodes.len(), 3 + 1 + 2 * 3);
    assert_eq!(endpoints.len(), 3);
    assert!(!awake, "nothing goes to a speaker");
    // From the jack through the modules in their order into the strip's input.
    for (strip, input) in [("a", 0), ("b", 1)] {
        let mut at = format!("desk/strip.{strip} desk");
        for next in [format!("desk/strip.{strip}/mod.comp pedal"), format!("desk/strip.{strip}/mod.eq pedal")] {
            assert!(wiring.edges.values().any(|e| e.from.0 == at && e.to == End::Input(next.clone(), 0)), "{next}");
            at = next;
        }
        assert!(wiring.edges.values().any(|e| e.from.0 == at && e.to == End::Input("desk desk [a b][]".into(), input)));
    }
    assert_eq!(wiring.nodes["desk/strip.b/mod.eq pedal"].params, [0.75, 0.5]);
    assert_eq!(wiring.nodes["desk/strip.a/mod.eq pedal"].params, [0.5, 0.5]);
    assert_eq!(wiring.nodes["desk desk [a b][]"].params, [0.5, 0.5, 0.25, 0.5, 0.5]);
    let End::Param { node, param, .. } = &wiring.edges["cable cv"].to else { panic!() };
    assert_eq!((node.as_str(), *param), ("desk/strip.b/mod.eq pedal", 1));
    Graph::new(48_000).0.set(wiring).unwrap();
}

#[test]
fn a_loop_is_found() {
    let kinds = kinds();
    let mut patch = Patch::default();
    let through = |id, from: &str, to: &str| cable(id, jack(from, "out"), Target::Jack(jack(to, "in")));
    apply(&mut patch, &kinds, &[add("x", "pedal", "X"), add("y", "pedal", "Y"), through("1", "x", "y"), through("2", "y", "x")]).unwrap();
    assert!(Graph::new(48_000).0.set(compiled(&patch).wiring).is_err());
}

#[test]
fn devices_are_called_like_their_blocks() {
    let kinds = kinds();
    let mut patch = Patch::default();
    let edits = [add("1", "app-in", "Music"), add("2", "app-in", "music "), add("3", "app-out", "Music")];
    apply(&mut patch, &kinds, &edits).unwrap();
    let mut names: Vec<_> = compiled(&patch)
        .endpoints
        .into_values()
        .map(|(_, endpoint)| match endpoint {
            lp_core::compile::Endpoint::Own { name, .. } => name,
            other => panic!("{other:?}"),
        })
        .collect();
    names.sort();
    assert_eq!(names, ["Music", "Music", "music 2"]);
}

#[test]
fn hardware_to_hardware_runs_by_itself() {
    let kinds = kinds();
    let mut patch = Patch::default();
    let through = |id, from: &str, to: &str| cable(id, jack(from, "out"), Target::Jack(jack(to, "in")));
    apply(&mut patch, &kinds, &[
        add("in", "hardware-in", "In"),
        add("app", "app-in", "App"),
        add("pedal", "pedal", "Pedal"),
        add("out", "hardware-out", "Out"),
        through("1", "app", "pedal"),
        through("2", "pedal", "out"),
    ]).unwrap();
    assert!(!compiled(&patch).awake, "an app wakes it up");
    apply(&mut patch, &kinds, &[through("3", "in", "pedal")]).unwrap();
    let compiled = compiled(&patch);
    assert!(compiled.awake);
    assert!(compiled.wiring.nodes.values().any(|n| matches!(n.what, What::Playback { channels: 2, .. })));
}
