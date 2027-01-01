//! Edits and what becomes of them, without PipeWire. The kinds in here are only
//! for these tests, and no blocks of LivePatch.

use lp_core::names::Names;
use lp_core::compile::{Compiled, Effects, compile};
use lp_core::document::{apply, fit};
use lp_core::kinds::{KindOf, Kinds};
use lp_graph::{Effect, End, Graph, Io, Processor, Values, What};
use lp_protocol::*;
use serde_json::json;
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
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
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
    fn effect(&self, strips: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        let mut params = vec![param("master")];
        for _ in strips {
            params.extend([param("level"), param("pan")]);
        }
        Arc::new(Silent { params, inputs: strips.len(), outputs: 1 })
    }
}

/// Notes and CV in, sound and notes out.
struct Synth;

impl KindOf for Synth {
    fn kind(&self) -> Kind {
        let port = |id: &str, direction, signal| Port { signal, ..port(id, direction) };
        Kind {
            id: "synth".into(),
            title: "Synth".into(),
            ports: vec![
                port("notes", Direction::In, Signal::Midi),
                port("pitch", Direction::In, Signal::Cv),
                port("thru", Direction::Out, Signal::Midi),
                port("out", Direction::Out, Signal::Audio),
            ],
            ..Pedal.kind()
        }
    }
    fn effect(&self, _: &[Strip], _: &[Mix]) -> Arc<dyn Effect> {
        Arc::new(Silent { params: self.kind().params, inputs: 1, outputs: 1 })
    }
}

fn kinds() -> Kinds {
    Kinds::new(vec![Box::new(Pedal), Box::new(Desk), Box::new(Synth)])
}

fn block(kind: &str, name: &str) -> Block {
    serde_json::from_value(json!({ "kind": kind, "name": name })).unwrap()
}

fn add(id: &str, kind: &str, name: &str) -> Edit {
    Edit::AddBlock { id: id.into(), block: block(kind, name) }
}

fn jack(block: &str, port: &str) -> Jack {
    Jack { block: block.into(), port: port.into() }
}

fn cable(id: &str, from: Jack, to: Target) -> Edit {
    let cable = json!({ "from": from, "to": to });
    Edit::AddCable { id: id.into(), cable: serde_json::from_value(cable).unwrap() }
}

fn strip(id: &str) -> Edit {
    let strip = Strip { id: id.into(), name: id.into(), routes: Default::default() };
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
    compile(patch, &kinds(), &Names::default(), &mut Effects::default(), |_, endpoint| {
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
        Edit::SetConfig { id: "mic".into(), key: "channels".into(), value: json!([3]) },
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
        (Edit::AddStrip { id: "mic".into(), strip: Strip { id: "a".into(), name: "a".into(), routes: Default::default() }, index: 0 }, ProblemCode::Invalid),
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
    let Compiled { wiring, endpoints, awake, .. } = compiled(&patch);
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
fn a_loop_is_told() {
    let kinds = kinds();
    let mut patch = Patch::default();
    let through = |id, from: &str, to: &str| cable(id, jack(from, "out"), Target::Jack(jack(to, "in")));
    apply(&mut patch, &kinds, &[add("x", "pedal", "X"), add("y", "pedal", "Y"), through("1", "x", "y"), through("2", "y", "x")]).unwrap();
    let layout = Graph::new(48_000).0.set(compiled(&patch).wiring).unwrap();
    assert_eq!(layout.values().filter(|wire| wire.lags).count(), 1);
}

fn within(id: &str, group: Option<&str>) -> Edit {
    Edit::SetWithin { id: id.into(), within: group.map(Into::into) }
}

/// Sound from an app through a group with a pedal, in a group, to the speakers.
fn nested() -> Vec<Edit> {
    let into = |id, from: Jack, to: Jack| cable(id, from, Target::Jack(to));
    vec![
        add("app", "app-in", "App"),
        add("out", "hardware-out", "Out"),
        add("outer", "group", "Outer"),
        add("inner", "group", "Inner"),
        add("i1", "group-in", "Sound"),
        add("o1", "group-out", "Sound"),
        add("i2", "group-in", "Sound"),
        add("o2", "group-out", "Sound"),
        add("pedal", "pedal", "Pedal"),
        within("inner", Some("outer")),
        within("i1", Some("outer")),
        within("o1", Some("outer")),
        within("i2", Some("inner")),
        within("o2", Some("inner")),
        within("pedal", Some("inner")),
        into("1", jack("app", "out"), jack("outer", "i1")),
        into("2", jack("i1", "out"), jack("inner", "i2")),
        into("3", jack("i2", "out"), jack("pedal", "in")),
        into("4", jack("pedal", "out"), jack("o2", "in")),
        into("5", jack("inner", "o2"), jack("o1", "in")),
        into("6", jack("outer", "o1"), jack("out", "in")),
        // From outside right to a knob inside.
        cable("7", jack("app", "out"), Target::Param { block: "pedal".into(), param: "low".into() }),
    ]
}

#[test]
fn a_group_is_wired_right_through() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &nested()).unwrap();
    let mut wiring = compiled(&patch).wiring;
    assert_eq!(wiring.nodes.len(), 2 + 4 + 1, "a group itself is nothing");
    let mut at = wiring.nodes.keys().find(|n| n.starts_with("app ")).unwrap().clone();
    let mut way = Vec::new();
    while let Some((name, edge)) = wiring.edges.iter().find(|(_, e)| e.from.0 == at && matches!(e.to, End::Input(..))) {
        way.push(name.clone());
        at = edge.to.node().into();
    }
    assert_eq!(way.len(), 6, "{way:?}");
    assert!(at.starts_with("out "));
    let End::Param { node, .. } = &wiring.edges["cable 7"].to else { panic!() };
    assert_eq!(node, "pedal pedal");
    wiring.edges.remove("cable 7");
    Graph::new(48_000).0.set(wiring).unwrap();
}

#[test]
fn groups_can_be_taken_apart_and_put_back() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &nested()).unwrap();
    let bind = |id: &str, block: &str| {
        let control = Control { device: String::new(), channel: 1, sends: ControlSends::Controller { number: 7 } };
        let binding = Binding { control, block: block.into(), param: "low".into(), lowest: Some(2.0), highest: Some(0.5), flips: false };
        Edit::AddBinding { id: id.into(), binding }
    };
    let lying = json!({ "from": { "loose": { "x": 1, "y": 2 }, "within": "inner" }, "to": { "loose": { "x": 3, "y": 4 } } });
    let lying = Edit::AddCable { id: "lying".into(), cable: serde_json::from_value(lying).unwrap() };
    apply(&mut patch, &kinds, &[bind("knob", "pedal"), lying]).unwrap();
    let before = patch.clone();
    for (edit, blocks, cables) in [
        (Edit::RemoveBlock { id: "outer".into() }, 2, 0),
        // What is left is the cable into the outer group, and the one out of it.
        (Edit::RemoveBlock { id: "inner".into() }, 5, 2),
        (Edit::RemoveBlock { id: "i1".into() }, 8, 6),
        (within("i2", Some("outer")), 9, 7),
        (within("i2", None), 9, 7),
        (within("pedal", None), 9, 8),
        (within("inner", None), 9, 8),
    ] {
        let undo = apply(&mut patch, &kinds, std::slice::from_ref(&edit)).unwrap();
        assert_eq!((patch.blocks.len(), patch.cables.len()), (blocks, cables), "{edit:?}");
        assert_eq!(patch.bindings.len(), usize::from(patch.blocks.contains_key("pedal")));
        assert_eq!(fit(patch.clone(), &kinds).unwrap(), (patch.clone(), vec![]), "{edit:?}");
        Graph::new(48_000).0.set(compiled(&patch).wiring).unwrap();
        apply(&mut patch, &kinds, &undo).unwrap();
        assert_eq!(patch, before, "{edit:?}");
    }
    for edit in [
        within("outer", Some("outer")),
        within("outer", Some("inner")),
        within("app", Some("pedal")),
        within("app", Some("nothing")),
        cable("8", jack("app", "out"), Target::Jack(jack("outer", "i2"))),
        cable("8", jack("app", "out"), Target::Jack(jack("outer", "pedal"))),
        cable("8", jack("app", "out"), Target::Jack(jack("outer", "o1"))),
        bind("knob2", "outer"),
    ] {
        apply(&mut patch, &kinds, std::slice::from_ref(&edit)).unwrap_err();
        assert_eq!(patch, before, "{edit:?}");
    }
    // By hand in the file: a group in itself, and one that is not there.
    patch.blocks.get_mut("outer").unwrap().within = Some("inner".into());
    patch.blocks.get_mut("app").unwrap().within = Some("nothing".into());
    let (patch, told) = fit(patch, &kinds).unwrap();
    assert_eq!(patch.blocks.len(), 9, "{told:?}");
    assert_eq!(patch.blocks["app"].within, None);
    assert!(told.len() >= 2, "{told:?}");
}

#[test]
fn a_cable_can_lie_there_and_be_plugged_in_again() {
    let kinds = kinds();
    let mut patch = Patch::default();
    apply(&mut patch, &kinds, &studio()).unwrap();
    let limits = |lowest, highest| Edit::SetLimits { id: "cv".into(), lowest, highest, only: Some(OneWay::Up) };
    apply(&mut patch, &kinds, &[limits(Some(0.5), Some(1.5))]).unwrap();
    let before = patch.clone();
    for wrong in [limits(Some(1.5), Some(0.5)), limits(None, Some(2.5)), limits(Some(f64::NAN), None)] {
        assert_eq!(apply(&mut patch, &kinds, &[wrong]).unwrap_err().code, ProblemCode::Invalid);
    }
    let floor = Loose { loose: Point { x: 10.0, y: 20.0 }, within: None };
    let from = before.cables["cv"].from.clone();
    let drop = Edit::Replug { id: "cv".into(), from, to: Target::Loose(floor.clone()) };
    let undo = apply(&mut patch, &kinds, &[drop]).unwrap();
    let wiring = compiled(&patch).wiring;
    assert!(!wiring.edges.contains_key("cable cv"));
    let layout = Graph::new(48_000).0.set(wiring).unwrap();
    assert_eq!(layout["cable cv"].channels, 2, "it still shows what is in it");
    assert_eq!(fit(patch.clone(), &kinds).unwrap(), (patch.clone(), vec![]));
    let off = Edit::Replug { id: "cv".into(), from: Source::Loose(floor), to: before.cables["cv"].to.clone() };
    let undo_off = apply(&mut patch, &kinds, &[off]).unwrap();
    assert!(!compiled(&patch).wiring.edges.contains_key("cable cv"));
    apply(&mut patch, &kinds, &undo_off).unwrap();
    apply(&mut patch, &kinds, &undo).unwrap();
    assert_eq!(patch, before);
    let wiring = compiled(&patch).wiring;
    let End::Param { sway, .. } = &wiring.edges["cable cv"].to else { panic!() };
    assert_eq!((sway.amount, sway.lowest, sway.highest, sway.only), (1.0, 0.25, 0.75, Some(OneWay::Up)), "in travel");
    // The way back from a file goes through text.
    let text = serde_json::to_string(&patch).unwrap();
    assert_eq!(serde_json::from_str::<Patch>(&text).unwrap(), patch);
}

#[test]
fn midi_goes_only_into_midi() {
    let kinds = kinds();
    let mut patch = Patch::default();
    let into = |id, from: Jack, to: Jack| cable(id, from, Target::Jack(to));
    apply(&mut patch, &kinds, &[
        add("a", "synth", "A"),
        add("b", "synth", "B"),
        add("group", "group", "Group"),
        add("jack", "group-midi-in", "Notes"),
        within("jack", Some("group")),
        within("b", Some("group")),
        into("1", jack("a", "thru"), jack("group", "jack")),
        into("2", jack("jack", "out"), jack("b", "notes")),
        into("3", jack("a", "out"), jack("b", "pitch")),
    ]).unwrap();
    for wrong in [
        into("4", jack("a", "out"), jack("b", "notes")),
        into("4", jack("a", "thru"), jack("b", "pitch")),
        into("4", jack("a", "out"), jack("group", "jack")),
        cable("4", jack("a", "thru"), Target::Param { block: "b".into(), param: "low".into() }),
    ] {
        assert_eq!(apply(&mut patch, &kinds, &[wrong]).unwrap_err().code, ProblemCode::Invalid);
    }
    let wiring = compiled(&patch).wiring;
    // Counted by themselves, so both are the first of their sort.
    assert_eq!(wiring.edges["cable 1"].to, End::Midi("jack group-midi-in".into(), 0));
    assert_eq!(wiring.edges["cable 2"].to, End::Midi("b synth".into(), 0));
    assert_eq!(wiring.edges["cable 3"].from, ("a synth".into(), 0));
    assert_eq!(wiring.edges["cable 3"].to, End::Input("b synth".into(), 0));
}

#[test]
fn a_patch_from_before_still_fits() {
    let old = json!({
        "format": "livepatch", "version": 1,
        "blocks": {
            "app": { "kind": "app-in", "name": "Music" },
            "desk": { "kind": "mixer", "name": "Desk", "strips": [{ "id": "a" }], "mixes": [{ "id": "m", "name": "Main" }] },
        },
        "cables": { "1": { "from": { "block": "app", "port": "out" }, "to": { "block": "desk", "port": "strip.a/in" } } },
    });
    let (patch, told) = fit(serde_json::from_value(old).unwrap(), &Kinds::standard()).unwrap();
    assert!(told.is_empty(), "{told:?}");
    assert_eq!(patch.blocks["desk"].mixes[0].channels, 2);
    assert_eq!(patch.version, Patch::VERSION);
    assert_eq!(patch.cables.len(), 1);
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
    assert_eq!(names, ["music", "music", "music 2"]);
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

/// One end of a cable that goes past us, as the core would connect it.
fn past(patch: &Patch) -> Vec<lp_core::compile::Endpoint> {
    compiled(patch).direct.into_values().collect()
}

#[test]
fn a_block_can_be_an_app_and_go_straight_to_hardware() {
    use lp_core::compile::Endpoint;
    let kinds = kinds();
    let mut patch = Patch::default();
    let set = |id: &str, key: &str, value| Edit::SetConfig { id: id.into(), key: key.into(), value };
    let through = |id, from: &str, to: &str| cable(id, jack(from, "out"), Target::Jack(jack(to, "in")));
    apply(&mut patch, &kinds, &[
        add("in", "hardware-in", "In"),
        add("to", "app-out", "To Live"),
        add("pedal", "pedal", "Pedal"),
        set("to", "app", json!("Live")),
        set("to", "appChannels", json!([3, 4])),
        through("1", "in", "to"),
    ]).unwrap();
    let ends: Vec<_> = compiled(&patch).endpoints.into_values().map(|(_, end)| end).collect();
    let app = Endpoint::App { direction: DeviceDirection::Output, app: "Live".into(), channels: vec![2, 3] };
    assert!(ends.contains(&app), "{ends:?}");
    assert!(!ends.iter().any(|end| matches!(end, Endpoint::Own { .. })), "no device of ours is made for it");
    assert!(past(&patch).is_empty(), "through us, unless it is asked for");

    apply(&mut patch, &kinds, &[set("to", "direct", json!(true))]).unwrap();
    assert!(matches!(past(&patch)[..], [Endpoint::Hardware { direction: DeviceDirection::Input, .. }]));
    // Anything in between or beside it needs us.
    apply(&mut patch, &kinds, &[through("2", "pedal", "to")]).unwrap();
    assert!(past(&patch).is_empty(), "two cables are mixed here");
    apply(&mut patch, &kinds, &[Edit::RemoveCable { id: "1".into() }, through("3", "in", "pedal")]).unwrap();
    assert!(past(&patch).is_empty(), "a pedal sounds here");
    // Without the app it is a device again.
    apply(&mut patch, &kinds, &[set("to", "app", json!(null))]).unwrap();
    assert!(compiled(&patch).endpoints.into_values().any(|(_, end)| matches!(end, Endpoint::Own { .. })));
}

#[test]
fn a_renamed_device_stays_the_same_to_apps() {
    let app = |name: &str| serde_json::from_value(serde_json::json!({ "kind": "app-in", "name": name })).unwrap();
    let patch = |blocks: &[(&str, &str)]| Patch {
        blocks: blocks.iter().map(|(id, name)| (id.to_string(), app(name))).collect(),
        ..Default::default()
    };
    let first = patch(&[("a", "Audio In"), ("b", "Chat")]);
    let renamed = patch(&[("a", "Music"), ("b", "Chat")]);
    let names = Names::default().follow(&first, &renamed);
    assert_eq!(names.of("app-in", "Music"), "audio in");
    assert_eq!(names.of("app-in", "Chat"), "chat");
    // A new one with the old name is another device.
    assert_eq!(names.of("app-in", "Audio In"), "audio in-2");
    assert_eq!(names.of("app-out", "Audio In"), "audio in");
    // Two that change their names with each other.
    let swapped = names.follow(&renamed, &patch(&[("a", "Chat"), ("b", "Music")]));
    assert_eq!((swapped.of("app-in", "Chat"), swapped.of("app-in", "Music")), ("audio in".into(), "chat".into()));
    // And back: nothing is left to remember.
    let back = names.follow(&renamed, &first);
    assert_eq!(back, Names::default());
}
