//! The mixer as it sounds, through the patch, the wiring and the graph.

use lp_core::names::Names;
use lp_core::compile::{Effects, Endpoint, compile, param_place, tap, travel};
use lp_core::document::{apply, fit, find_param};
use lp_core::kinds::Kinds;
use lp_core::scenes::recall;
use lp_graph::{Graph, Renderer};
use lp_protocol::*;
use serde_json::json;

const RATE: u32 = 96_000;
const FRAMES: usize = 128;
/// Two strips `a` (mono, 0.5) and `b` (stereo, 0.25 and -0.125), one mix more
/// than there are speakers in most rooms.
const A: f32 = 0.5;
const B: [f32; 2] = [0.25, -0.125];

struct Desk {
    kinds: Kinds,
    patch: Patch,
    effects: Effects,
    graph: Graph,
    renderer: Renderer,
    /// The last sample of each output.
    last: [f32; 6],
    /// The largest step between two samples since it was asked for.
    step: f32,
    /// The loudest sample of each output since the last call of `run`.
    peak: [f32; 6],
}

impl Desk {
    fn new() -> Self {
        let (graph, renderer) = Graph::new(RATE);
        let mut desk = Self {
            kinds: Kinds::standard(),
            patch: Patch::default(),
            effects: Effects::default(),
            graph,
            renderer,
            last: [0.0; 6],
            step: 0.0,
            peak: [0.0; 6],
        };
        let end = |kind: &str, channels: &[usize]| json!({ "kind": kind, "name": kind, "config": { "channels": channels } });
        let mut blocks = json!({
            "1": end("hardware-in", &[1]),
            "2": end("hardware-in", &[2, 3]),
            "cv": end("hardware-in", &[4]),
            "desk": {
                "kind": "mixer",
                "name": "Mixer",
                "strips": [{ "id": "a" }, { "id": "b" }],
                "mixes": [{ "id": "m1" }, { "id": "m2" }, { "id": "m3" }],
                "params": { "mix.m1/solo": 1.0 },
            },
        });
        let mut cables = json!({
            "a": { "from": { "block": "1", "port": "out" }, "to": { "block": "desk", "port": "strip.a/in" } },
            "b": { "from": { "block": "2", "port": "out" }, "to": { "block": "desk", "port": "strip.b/in" } },
        });
        for mix in 1..=3 {
            let out = format!("out{mix}");
            blocks[&out] = end("hardware-out", &[mix * 2 - 1, mix * 2]);
            cables[&out] = json!({
                "from": { "block": "desk", "port": format!("mix.m{mix}/out") },
                "to": { "block": out, "port": "in" },
            });
        }
        let patch = json!({ "format": "livepatch", "version": 1, "blocks": blocks, "cables": cables });
        desk.patch = serde_json::from_value(patch).unwrap();
        assert!(fit(desk.patch.clone(), &desk.kinds).unwrap().1.is_empty());
        desk.wire();
        desk.settle();
        desk
    }

    fn wire(&mut self) -> lp_graph::Layout {
        let compiled = compile(&self.patch, &self.kinds, &Names::default(), &mut self.effects, |_, endpoint| match endpoint {
            Endpoint::Hardware { channels, .. } => Some(channels[0]),
            Endpoint::Own { .. } | Endpoint::App { .. } => None,
        });
        self.graph.set(compiled.wiring).unwrap()
    }

    fn edit(&mut self, edits: &[Edit]) -> Vec<Edit> {
        let undo = apply(&mut self.patch, &self.kinds, edits).unwrap();
        self.wire();
        undo
    }

    /// As the service does it: past the wiring, right to the audio thread.
    fn turn(&mut self, param: &str, value: f64) {
        apply(&mut self.patch, &self.kinds, &[set(param, value)]).unwrap();
        let block = &self.patch.blocks["desk"];
        let (node, index) = param_place(&self.patch, &self.kinds, "desk", param).unwrap();
        self.graph.set_param(&node, index, travel(block, param, find_param(&self.kinds, block, param).unwrap()));
    }

    fn run(&mut self, cycles: usize, cv: f32) {
        self.peak = [0.0; 6];
        for _ in 0..cycles {
            self.graph.poll();
            let inputs = [A, B[0], B[1], cv].map(|level| [level; FRAMES]);
            let mut outputs = [[0.0f32; FRAMES]; 6];
            let from = inputs.each_ref().map(|c| c.as_ptr());
            let to = outputs.each_mut().map(|c| c.as_mut_ptr());
            // SAFETY: all of them are `FRAMES` long, and apart from each other.
            unsafe { self.renderer.process(FRAMES, RATE, &from, &to) };
            for (channel, samples) in outputs.iter().enumerate() {
                for &sample in samples {
                    self.step = self.step.max((sample - self.last[channel]).abs());
                    self.peak[channel] = self.peak[channel].max(sample.abs());
                    self.last[channel] = sample;
                }
            }
        }
    }

    fn settle(&mut self) {
        self.run(200, 0.0);
    }

    fn is(&mut self, expected: [f32; 6]) {
        self.settle();
        for (is, should) in self.last.iter().zip(expected) {
            assert!((is - should).abs() < 1e-4, "{:?}, not {expected:?}", self.last);
        }
    }
}

fn set(param: &str, value: f64) -> Edit {
    Edit::SetParam { id: "desk".into(), param: param.into(), value: Some(value) }
}

/// A strip or a mix with nothing but an id.
fn new<T: serde::de::DeserializeOwned>(id: &str) -> T {
    serde_json::from_value(json!({ "id": id })).unwrap()
}

const BOTH: [f32; 2] = [A + B[0], A + B[1]];

#[test]
fn a_new_mixer_changes_nothing() {
    Desk::new().is([BOTH[0], BOTH[1], BOTH[0], BOTH[1], BOTH[0], BOTH[1]]);
}

#[test]
fn every_mix_has_its_own_levels() {
    let mut desk = Desk::new();
    desk.turn("strip.a/mix.m2/level", -90.0);
    desk.turn("strip.b/mix.m1/level", -20.0);
    desk.turn("mix.m3/level", 6.0);
    let louder = 10f32.powf(0.3);
    desk.is([A + B[0] / 10.0, A + B[1] / 10.0, B[0], B[1], BOTH[0] * louder, BOTH[1] * louder]);
    // Really nothing, not just very little.
    desk.turn("mix.m2/level", -90.0);
    desk.settle();
    assert_eq!(desk.last[2..4], [0.0, 0.0]);
}

#[test]
fn gain_pan_and_mute_count_for_every_mix() {
    let mut desk = Desk::new();
    desk.turn("strip.b/mute", 1.0);
    desk.turn("strip.a/gain", 20.0);
    desk.is([5.0; 6]);
    desk.turn("strip.a/pan", -100.0);
    let left = 5.0 * 2f32.sqrt();
    desk.is([left, 0.0, left, 0.0, left, 0.0]);
    desk.turn("strip.a/pan", 50.0);
    desk.settle();
    let power = desk.last[0].powi(2) + desk.last[1].powi(2);
    assert!((power - 50.0).abs() < 1e-2, "as loud as in the middle: {power}");
    assert!(desk.last[1] > desk.last[0]);
}

#[test]
fn any_channel_goes_to_any_channel_of_a_mix() {
    let mut desk = Desk::new();
    let id = || "desk".to_string();
    let route = |strip: &str, to: Option<&[u32]>| Edit::RouteStrip {
        id: id(),
        strip: strip.into(),
        mix: "m1".into(),
        to: to.map(<[u32]>::to_vec),
    };
    let channels = |channels| Edit::SetMixChannels { id: id(), mix: "m1".into(), channels };
    let before = desk.patch.clone();
    let mut undo = Vec::new();
    let mut edit = |desk: &mut Desk, edits: &[Edit]| {
        let mut back = desk.edit(edits);
        back.append(&mut undo);
        undo = back;
    };
    // All six outputs are one wide mix.
    edit(&mut desk, &[
        Edit::RemoveBlock { id: "out2".into() },
        Edit::RemoveBlock { id: "out3".into() },
        Edit::SetConfig { id: "out1".into(), key: "channels".into(), value: json!([1, 2, 3, 4, 5, 6]) },
        channels(6),
    ]);
    desk.is([BOTH[0], BOTH[1], 0.0, 0.0, 0.0, 0.0]);
    edit(&mut desk, &[route("a", Some(&[6])), route("b", Some(&[4, 3]))]);
    desk.is([0.0, 0.0, B[1], B[0], 0.0, A]);
    edit(&mut desk, &[route("a", Some(&[1, 3, 5])), route("b", Some(&[0, 6]))]);
    desk.is([A, 0.0, A, 0.0, A, B[1]]);
    // Between two channels there is pan, also when they are not the first ones.
    edit(&mut desk, &[route("a", Some(&[4, 5])), set("strip.a/pan", 100.0)]);
    desk.is([0.0, 0.0, 0.0, 0.0, A * 2f32.sqrt(), B[1]]);
    // Channels that are gone are silent, and one channel is the average.
    edit(&mut desk, &[set("strip.a/pan", 0.0), channels(4)]);
    desk.is([0.0, 0.0, 0.0, A, 0.0, 0.0]);
    edit(&mut desk, &[route("a", None), route("b", None), channels(1)]);
    desk.is([A + (B[0] + B[1]) / 2.0; 6]);
    desk.edit(&undo);
    assert_eq!(desk.patch, before);
}

#[test]
fn solo_counts_only_where_it_is_wanted() {
    let mut desk = Desk::new();
    desk.turn("strip.b/solo", 1.0);
    desk.is([B[0], B[1], BOTH[0], BOTH[1], BOTH[0], BOTH[1]]);
    desk.turn("mix.m3/solo", 1.0);
    desk.is([B[0], B[1], BOTH[0], BOTH[1], B[0], B[1]]);
    desk.turn("strip.b/mute", 1.0);
    desk.is([0.0, 0.0, A, A, 0.0, 0.0]);
}

#[test]
fn cv_moves_levels_and_flips_switches() {
    let mut desk = Desk::new();
    let cable = |to: &str| {
        let cable = json!({ "from": { "block": "cv", "port": "out" }, "to": { "block": "desk", "param": to } });
        Edit::AddCable { id: to.replace(['/', '.'], "-"), cable: serde_json::from_value(cable).unwrap() }
    };
    desk.edit(&[cable("strip.a/mute"), cable("strip.b/mix.m1/level")]);
    // A switch turns at 1 V, which is 0.1.
    desk.run(200, 0.08);
    assert!((desk.last[2] - BOTH[0]).abs() < 1e-4, "not muted yet, and not half: {:?}", desk.last);
    desk.run(200, 0.4);
    assert!((desk.last[2] - B[0]).abs() < 1e-4, "{:?}", desk.last);
    assert!((desk.last[0] - B[0] * 10f32.sqrt()).abs() < 1e-4, "all the way up: {:?}", desk.last);
}

#[test]
fn a_muted_strip_stays_silent_while_the_desk_changes() {
    let mut desk = Desk::new();
    // Only `a` is loud, so that whatever is heard is a leak.
    desk.turn("strip.a/mute", 1.0);
    desk.turn("strip.b/gain", -24.0);
    for mix in 1..=3 {
        desk.turn(&format!("strip.b/mix.m{mix}/level"), -90.0);
    }
    desk.settle();
    assert_eq!(desk.last, [0.0; 6]);
    let desk_id = || "desk".to_string();
    let changes = [
        Edit::MoveStrip { id: desk_id(), strip: "a".into(), index: 1 },
        Edit::AddStrip { id: desk_id(), strip: new("c"), index: 0 },
        Edit::MoveMix { id: desk_id(), mix: "m3".into(), index: 0 },
        Edit::RemoveMix { id: desk_id(), mix: "m1".into() },
        Edit::RemoveStrip { id: desk_id(), strip: "b".into() },
        Edit::RenameMix { id: desk_id(), mix: "m2".into(), name: "Discord".into() },
    ];
    let mut undo = Vec::new();
    for edit in &changes {
        undo.push(desk.edit(std::slice::from_ref(edit)));
        desk.run(40, 0.0);
        assert_eq!(desk.peak, [0.0; 6], "{edit:?}");
    }
    for (undo, edit) in undo.iter().rev().zip(changes.iter().rev()) {
        desk.edit(undo);
        desk.run(40, 0.0);
        assert_eq!(desk.peak, [0.0; 6], "taking back {edit:?}");
    }
    desk.turn("strip.a/mute", 0.0);
    desk.is([A; 6]);
}

#[test]
fn nothing_clicks_and_nothing_dips() {
    let mut desk = Desk::new();
    desk.step = 0.0;
    let desk_id = || "desk".to_string();
    let order: [&[Edit]; 4] = [
        &[Edit::MoveStrip { id: desk_id(), strip: "a".into(), index: 1 }],
        &[Edit::AddStrip { id: desk_id(), strip: new("c"), index: 0 }],
        &[Edit::AddMix { id: desk_id(), mix: new("m4"), index: 0 }],
        &[Edit::RemoveStrip { id: desk_id(), strip: "c".into() }],
    ];
    for edits in order {
        desk.edit(edits);
        desk.run(40, 0.0);
        assert!(desk.step < 1e-4, "{edits:?} is heard: {}", desk.step);
    }
    for (param, value) in [
        ("strip.a/mute", 1.0),
        ("strip.a/mute", 0.0),
        ("strip.b/solo", 1.0),
        ("strip.b/solo", 0.0),
        ("strip.a/pan", 100.0),
        ("strip.a/mix.m1/level", -90.0),
        ("mix.m1/level", -90.0),
        ("strip.a/gain", -24.0),
    ] {
        desk.step = 0.0;
        desk.turn(param, value);
        desk.settle();
        // A fade of 5 ms from 0.75 to nothing goes in steps of 0.0016.
        assert!(desk.step > 0.0 && desk.step < 0.004, "{param} to {value}: a step of {}", desk.step);
    }
}

#[test]
fn levels_are_there_without_a_cable() {
    let mut desk = Desk::new();
    desk.edit(&[Edit::RemoveCable { id: "out1".into() }]);
    let layout = desk.wire();
    assert_eq!((layout[&tap("desk", "strip.a")].channels, layout[&tap("desk", "strip.b")].channels), (1, 2));
    desk.graph.set_metering(true);
    desk.turn("strip.a/mute", 1.0);
    desk.turn("strip.b/gain", 6.0);
    desk.settle();
    for path in ["strip.a", "strip.b", "mix.m1"] {
        desk.graph.take_peaks(&tap("desk", path)).for_each(drop);
    }
    desk.run(4, 0.0);
    let peaks = |path| desk.graph.take_peaks(&tap("desk", path)).collect::<Vec<_>>();
    let gain = 10f32.powf(0.3);
    let near = |is: Vec<f32>, should: &[f32]| {
        assert_eq!(is.len(), should.len());
        assert!(is.iter().zip(should).all(|(is, should)| (is - should).abs() < 1e-4), "{is:?}, not {should:?}");
    };
    near(peaks("strip.a"), &[A]);
    near(peaks("strip.b"), &[B[0] * gain, -B[1] * gain]);
    near(peaks("mix.m1"), &[B[0] * gain, -B[1] * gain]);
}

#[test]
fn a_strip_can_be_muted_in_one_mix() {
    let mut desk = Desk::new();
    desk.settle();
    let before = desk.last;
    desk.step = 0.0;
    desk.turn("strip.b/mix.m2/mute", 1.0);
    desk.is([before[0], before[1], A, A, before[4], before[5]]);
    assert!(desk.step > 0.0 && desk.step < 0.004, "a step of {}", desk.step);
    desk.turn("strip.b/mix.m2/mute", 0.0);
    desk.is(before);
}

#[test]
fn a_strip_has_an_output_of_its_own() {
    let mut desk = Desk::new();
    let cable: Cable = serde_json::from_value(json!({
        "from": { "block": "desk", "port": "strip.b/out" }, "to": { "block": "out3", "port": "in" },
    }))
    .unwrap();
    desk.edit(&[Edit::RemoveCable { id: "out3".into() }, Edit::AddCable { id: "direct".into(), cable }]);
    // Gain counts. What the mixes do does not.
    desk.turn("strip.b/gain", 6.0);
    for (param, value) in [("strip.b/mute", 1.0), ("strip.b/pan", 50.0), ("strip.b/mix.m1/level", -20.0), ("strip.a/solo", 1.0)] {
        desk.turn(param, value);
    }
    desk.settle();
    let gain = 10f32.powf(0.3);
    assert!((desk.last[4] - B[0] * gain).abs() < 1e-4 && (desk.last[5] - B[1] * gain).abs() < 1e-4, "{:?}", desk.last);
    assert!((desk.last[0] - A).abs() < 1e-4 && (desk.last[1] - A).abs() < 1e-4, "{:?}", desk.last);
}

#[test]
fn removing_a_mix_can_be_taken_back() {
    let mut desk = Desk::new();
    desk.turn("strip.a/mix.m1/level", -12.0);
    desk.turn("mix.m1/level", 3.0);
    let before = desk.patch.clone();
    let undo = desk.edit(&[Edit::RemoveMix { id: "desk".into(), mix: "m1".into() }]);
    assert!(!desk.patch.cables.contains_key("out1"));
    assert!(desk.patch.blocks["desk"].params.is_empty());
    assert!(fit(desk.patch.clone(), &desk.kinds).unwrap().1.is_empty());
    desk.edit(&undo);
    assert_eq!(desk.patch, before);
}

/// The desk with scenes on keys 1, 3 and 4.
fn with_scenes(safe: &[&str]) -> Block {
    serde_json::from_value(json!({
        "kind": "mixer", "name": "Desk",
        "strips": [{ "id": "a" }, { "id": "b" }], "mixes": [{ "id": "m1" }],
        "params": { "strip.a/gain": 6.0, "strip.a/solo": 1.0 },
        "config": { "safe": safe, "scenes": [
            { "id": "quiet", "name": "Quiet", "params": {
                "strip.a/mix.m1/level": -20.0, "strip.b/mix.m1/level": -20.0, "strip.a/gain": 0.0,
                "strip.a/solo": 0.0, "mix.m1/solo": 1.0, "strip.gone/gain": 3.0, "strip.b/gain": 9000.0,
                "strip.a/mix.gone/level": 1.0, "strip.a/pan": "left" } },
            null,
            { "id": "loud", "name": "Loud", "params": { "strip.a/mix.m1/level": 5.0 } },
            { "id": "muted", "name": "Muted", "params": { "strip.a/mute": 1.0 } }] }
    }))
    .unwrap()
}

#[test]
fn a_scene_sets_what_is_still_there() {
    let kinds = Kinds::standard();
    let (key, edits) = recall("desk", &with_scenes(&[]), &kinds, "quiet", None).unwrap();
    let most = kinds.get("mixer").unwrap().strip.as_ref().unwrap().params.iter().find(|p| p.id == "gain").unwrap().max;
    assert_eq!(key, 0);
    let expected = [
        Edit::SetParam { id: "desk".into(), param: "strip.a/gain".into(), value: None },
        set("strip.a/mix.m1/level", -20.0),
        set("strip.b/gain", most),
        set("strip.b/mix.m1/level", -20.0),
    ];
    assert_eq!(edits.len(), expected.len(), "{edits:?}");
    expected.iter().for_each(|edit| assert!(edits.contains(edit), "{edit:?} is not in {edits:?}"));
    let (_, edits) = recall("desk", &with_scenes(&["b"]), &kinds, "1", None).unwrap();
    assert_eq!(edits.len(), 2, "{edits:?}");
}

#[test]
fn next_and_previous_skip_empty_keys() {
    let kinds = Kinds::standard();
    let mut block = with_scenes(&[]);
    let mut go = |wanted: &str, last| {
        let (key, edits) = recall("desk", &block, &kinds, wanted, last)?;
        for edit in edits {
            let Edit::SetParam { param, value, .. } = edit else { panic!() };
            match value {
                Some(value) => block.params.insert(param, value),
                None => block.params.remove(&param),
            };
        }
        Ok::<_, Problem>(key)
    };
    assert_eq!(go("next", None).unwrap(), 0);
    assert_eq!(go("next", Some(0)).unwrap(), 2);
    assert_eq!(go("next", Some(2)).unwrap(), 3);
    assert_eq!(go("next", Some(3)).unwrap(), 0);
    assert_eq!(go("previous", Some(0)).unwrap(), 3);
    assert_eq!(go("previous", Some(3)).unwrap(), 2);
    for wanted in ["0", "2", "9", "-1", "", "lost"] {
        assert!(go(wanted, None).is_err(), "{wanted}");
    }
    let empty: Block = serde_json::from_value(json!({ "kind": "mixer", "name": "Desk" })).unwrap();
    assert!(recall("desk", &empty, &kinds, "next", None).is_err());
}

/// A wireless module in a jack, or in none.
fn wireless(id: &str, channel: u32, from: Option<[&str; 2]>, to: Option<[&str; 2]>) -> Edit {
    let end = |jack: Option<[&str; 2]>| match jack {
        Some([block, port]) => json!({ "block": block, "port": port }),
        None => json!({ "loose": { "x": 0, "y": 0 } }),
    };
    let module = json!({ "from": end(from), "to": end(to), "wireless": channel });
    Edit::AddCable { id: id.into(), cable: serde_json::from_value(module).unwrap() }
}

#[test]
fn wireless_modules_on_one_channel_are_connected() {
    let mut desk = Desk::new();
    let gone = |id: &str| Edit::RemoveCable { id: id.into() };
    let on = |id: &str, channel| Edit::SetWireless { id: id.into(), channel };
    // From the microphone `1` to the strip that its cable went to.
    desk.edit(&[gone("a"), gone("b"), wireless("send", 3, Some(["1", "out"]), None)]);
    desk.is([0.0; 6]);
    assert_eq!(desk.wire()["cable send"].channels, 1, "its level shows although nobody listens");
    desk.edit(&[wireless("get", 3, None, Some(["desk", "strip.a/in"]))]);
    desk.is([A; 6]);
    // Two that send are mixed, and two that receive both get it.
    desk.edit(&[wireless("send2", 3, Some(["2", "out"]), None)]);
    desk.is([BOTH[0], BOTH[1], BOTH[0], BOTH[1], BOTH[0], BOTH[1]]);
    let undo = desk.edit(&[wireless("get2", 3, None, Some(["desk", "strip.b/in"]))]);
    desk.is([BOTH[0] * 2.0, BOTH[1] * 2.0, BOTH[0] * 2.0, BOTH[1] * 2.0, BOTH[0] * 2.0, BOTH[1] * 2.0]);
    desk.edit(&undo);
    // A change of the channel does not click, and can be taken back.
    let before = desk.patch.clone();
    desk.settle();
    desk.step = 0.0;
    let undo = desk.edit(&[on("send", 4)]);
    desk.is([B[0], B[1], B[0], B[1], B[0], B[1]]);
    desk.edit(&[on("get", 4)]);
    desk.is([A; 6]);
    assert!(desk.step < 0.02, "{}", desk.step);
    desk.edit(&[on("get", 3)]);
    desk.edit(&undo);
    assert_eq!(desk.patch, before);
    // Its level is there, and with a cable of its own the jack still sends.
    assert_eq!(desk.wire()["cable get"].channels, 2);
    // Pulled out and plugged into an input it turns into one that receives.
    let away = |jack: &str| Edit::Replug {
        id: "send2".into(),
        from: serde_json::from_value(json!({ "loose": { "x": 0, "y": 0 } })).unwrap(),
        to: serde_json::from_value(json!({ "block": "desk", "port": jack })).unwrap(),
    };
    desk.edit(&[away("strip.b/in")]);
    desk.is([A * 2.0; 6]);
    let (fitting, told) = fit(desk.patch.clone(), &desk.kinds).unwrap();
    assert_eq!((fitting.cables, told), (desk.patch.cables.clone(), vec![]));
    // The block goes, and its module with it.
    desk.edit(&[Edit::RemoveBlock { id: "1".into() }]);
    assert!(!desk.patch.cables.contains_key("send"));
    desk.is([0.0; 6]);
}

#[test]
fn wireless_goes_in_and_out_of_a_custom_block_and_round_in_circles() {
    let mut desk = Desk::new();
    let block = |value| serde_json::from_value::<Block>(value).unwrap();
    let add = |id: &str, block| Edit::AddBlock { id: id.into(), block };
    let gone = |id: &str| Edit::RemoveCable { id: id.into() };
    desk.edit(&[
        gone("a"),
        gone("b"),
        add("box", block(json!({ "kind": "group", "name": "Box" }))),
        add("eq", block(json!({ "kind": "eq", "name": "EQ", "within": "box" }))),
        wireless("1", 1, Some(["1", "out"]), None),
        wireless("2", 1, None, Some(["eq", "in"])),
        wireless("3", 2, Some(["eq", "out"]), None),
        wireless("4", 2, None, Some(["desk", "strip.a/in"])),
    ]);
    desk.is([A; 6]);
    // What a mixer sends to itself is held, as with a cable.
    desk.edit(&[wireless("5", 9, Some(["desk", "mix.m3/out"]), None), wireless("6", 9, None, Some(["desk", "strip.b/in"]))]);
    desk.settle();
    assert!(desk.last.iter().all(|v| v.is_finite() && v.abs() < 50.0), "{:?}", desk.last);
}

#[test]
fn a_wireless_module_has_one_jack_and_a_channel() {
    let mut desk = Desk::new();
    desk.edit(&[wireless("lies", 32, None, None)]);
    let before = desk.patch.clone();
    for edit in [
        wireless("x", 0, None, None),
        wireless("x", 33, None, None),
        wireless("x", 1, Some(["1", "out"]), Some(["desk", "strip.b/in"])),
        wireless("x", 1, Some(["desk", "strip.a/in"]), None),
        Edit::SetWireless { id: "lies".into(), channel: 33 },
        Edit::SetWireless { id: "a".into(), channel: 1 },
    ] {
        apply(&mut desk.patch, &desk.kinds, std::slice::from_ref(&edit)).unwrap_err();
        assert_eq!(desk.patch, before, "{edit:?}");
    }
}
