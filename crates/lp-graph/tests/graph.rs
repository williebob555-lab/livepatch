use assert_no_alloc::{AllocDisabler, assert_no_alloc};
use lp_graph::{CHUNK, Edge, Effect, End, Graph, GraphError, Io, LOOP_CEILING, LOOP_DELAY, Midi, Node, Processor, Renderer, Sway, Values, What, Wiring};
use lp_protocol::{Curve, OneWay, Param, Unit};
use std::ptr::{null, null_mut};
use std::sync::Arc;

#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const RATE: u32 = 96_000;
const FRAMES: usize = 128;

/// Only for these tests. Not a block.
struct Gain([Param; 1]);

fn gain() -> Arc<dyn Effect> {
    Arc::new(Gain([Param {
        id: "gain".into(),
        title: "Gain".into(),
        unit: Unit::Ratio,
        min: 0.0,
        max: 2.0,
        default: 1.0,
        curve: Curve::Linear,
        lowest: None,
    }]))
}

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
        Box::new(Gain1)
    }
}

struct Gain1;

impl Processor for Gain1 {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        for channel in 0..outputs.channels(0) {
            let to = outputs.get(0, channel);
            for (i, (to, from)) in to.iter_mut().zip(inputs.get(0, channel)).enumerate() {
                *to = from * values[0].at(i, frames);
            }
        }
    }
    fn is_neutral(&self, values: &Values) -> bool {
        values[0].from == 1.0 && values[0].to == 1.0
    }
}

struct Bench {
    graph: Graph,
    renderer: Renderer,
    input: Vec<Vec<f32>>,
    output: Vec<Vec<f32>>,
    /// Whether PipeWire has linked the devices.
    linked: (bool, bool),
}

impl Bench {
    /// Every input channel is a constant: 1.0, 2.0, 3.0 and so on, over 4.
    fn new(channels: usize) -> Self {
        let (graph, renderer) = Graph::new(RATE);
        Self {
            graph,
            renderer,
            input: (0..channels).map(|c| vec![(c + 1) as f32 / 4.0; FRAMES]).collect(),
            output: vec![vec![0.0; FRAMES]; channels],
            linked: (true, true),
        }
    }

    /// Runs cycles as the two threads would, and returns what each output played.
    fn run(&mut self, cycles: usize) -> Vec<Vec<f32>> {
        let mut played = vec![Vec::new(); self.output.len()];
        for _ in 0..cycles {
            self.graph.poll();
            let (input, output) = self.linked;
            let inputs: Vec<_> = self.input.iter().map(|c| if input { c.as_ptr() } else { null() }).collect();
            let outputs: Vec<_> =
                self.output.iter_mut().map(|c| if output { c.as_mut_ptr() } else { null_mut() }).collect();
            let frames = self.input[0].len();
            assert_no_alloc(|| unsafe { self.renderer.process(frames, RATE, &inputs, &outputs) });
            for (played, output) in played.iter_mut().zip(&self.output) {
                played.extend_from_slice(&output[..frames]);
            }
        }
        played
    }

    fn last(&mut self) -> Vec<f32> {
        self.run(60).iter().map(|c| *c.last().unwrap()).collect()
    }
}

fn node(what: What) -> Node {
    let params = match &what {
        What::Effect(effect) => effect.params().iter().map(|p| p.to_travel(p.default) as f32).collect(),
        _ => vec![],
    };
    Node { what, params }
}

fn wiring(nodes: &[(&str, What)], edges: &[(&str, &str)]) -> Wiring {
    Wiring {
        nodes: nodes.iter().map(|(name, what)| (name.to_string(), node(what.clone()))).collect(),
        edges: edges.iter().map(|(from, to)| (format!("{from}-{to}"), edge(from, to))).collect(),
        taps: Default::default(),
    }
}

fn edge(from: &str, to: &str) -> Edge {
    Edge { from: (from.into(), 0), to: End::Input(to.into(), 0), may_lag: true }
}

fn capture(first: usize, channels: usize) -> What {
    What::Capture { first, channels }
}
fn playback(first: usize, channels: usize) -> What {
    What::Playback { first, channels }
}

/// A fade over 5 ms may move this much per sample at most, for a signal of 1.
const STEP: f32 = 1.5 / (0.005 * RATE as f32);

fn assert_smooth(played: &[f32], size: f32, what: &str) {
    for (i, pair) in played.windows(2).enumerate() {
        let step = (pair[1] - pair[0]).abs();
        assert!(step <= STEP * size, "{what}: a step of {step} at {i}, from {} to {}", pair[0], pair[1]);
    }
}

#[test]
fn every_channel_arrives_where_it_belongs() {
    let mut bench = Bench::new(24);
    bench.graph.set(wiring(&[("in", capture(0, 24)), ("out", playback(0, 24))], &[("in", "out")])).unwrap();
    assert_eq!(bench.last(), (1..=24).map(|c| c as f32 / 4.0).collect::<Vec<_>>());
}

#[test]
fn widths_adapt() {
    let mut bench = Bench::new(4);
    let mut to = |from: usize, channels: usize| {
        bench.graph.set(wiring(&[("in", capture(0, from)), ("out", playback(0, channels))], &[("in", "out")])).unwrap();
        bench.last()
    };
    assert_eq!(to(1, 3), [0.25, 0.25, 0.25, 0.0], "one goes to all");
    assert_eq!(to(2, 1), [0.375, 0.0, 0.0, 0.0], "all into one is the average");
    assert_eq!(to(2, 4), [0.25, 0.5, 0.0, 0.0], "otherwise channel to channel");
    assert_eq!(to(4, 2), [0.25, 0.5, 0.0, 0.0]);
}

#[test]
fn cables_into_one_jack_are_mixed() {
    let mut bench = Bench::new(2);
    let nodes = [("a", capture(0, 1)), ("b", capture(1, 1)), ("out", playback(0, 1))];
    bench.graph.set(wiring(&nodes, &[("a", "out"), ("b", "out")])).unwrap();
    assert_eq!(bench.last()[0], 0.75);
}

#[test]
fn plugging_and_unplugging_fades() {
    let mut bench = Bench::new(1);
    let nodes = [("in", capture(0, 1)), ("out", playback(0, 1))];
    bench.graph.set(wiring(&nodes, &[])).unwrap();
    bench.run(20);
    bench.graph.set(wiring(&nodes, &[("in", "out")])).unwrap();
    let mut played = bench.run(20).remove(0);
    assert_eq!(*played.last().unwrap(), 0.25);
    bench.graph.set(wiring(&nodes, &[])).unwrap();
    played.extend(bench.run(20).remove(0));
    assert_eq!(*played.last().unwrap(), 0.0);
    assert_smooth(&played, 0.25, "cable");
    bench.graph.set(wiring(&nodes, &[("in", "out")])).unwrap();
    bench.run(20);
    bench.graph.set(Wiring::default()).unwrap();
    let played = bench.run(20).remove(0);
    assert_eq!(*played.last().unwrap(), 0.0);
    assert_smooth(&played, 0.25, "removed blocks");
}

#[test]
fn a_device_that_arrives_fades_in() {
    for linked in [(false, true), (true, false)] {
        let mut bench = Bench::new(1);
        bench.graph.set(wiring(&[("in", capture(0, 1)), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
        bench.linked = linked;
        assert_eq!(bench.last()[0], 0.0);
        bench.linked = (true, true);
        let played = bench.run(20).remove(0);
        assert_eq!(*played.last().unwrap(), 0.25);
        assert_smooth(&played, 0.25, "device");
        assert!(played[0] < 0.01);
    }
}

/// The case that matters for a console: dropping an untouched module into a
/// strip that is on the air.
#[test]
fn a_neutral_effect_comes_and_goes_unheard() {
    let mut bench = Bench::new(2);
    let effect = gain();
    let straight = wiring(&[("in", capture(0, 2)), ("out", playback(0, 2))], &[("in", "out")]);
    let through = wiring(
        &[("in", capture(0, 2)), ("fx", What::Effect(effect)), ("out", playback(0, 2))],
        &[("in", "fx"), ("fx", "out")],
    );
    bench.graph.set(straight.clone()).unwrap();
    bench.run(20);
    for next in [through.clone(), straight, through] {
        bench.graph.set(next).unwrap();
        for (channel, played) in bench.run(20).iter().enumerate() {
            let level = bench.input[channel][0];
            assert!(played.iter().all(|s| (s - level).abs() < 1e-6), "channel {channel} moved");
        }
    }
}

#[test]
fn effects_change_places_without_a_click() {
    let mut bench = Bench::new(1);
    let (a, b) = (gain(), gain());
    let nodes = [("in", capture(0, 1)), ("a", What::Effect(a)), ("b", What::Effect(b)), ("out", playback(0, 1))];
    let set = |bench: &mut Bench, edges: &[(&str, &str)]| {
        let mut wiring = wiring(&nodes, edges);
        wiring.nodes.get_mut("a").unwrap().params[0] = 0.25;
        bench.graph.set(wiring).unwrap();
    };
    set(&mut bench, &[("in", "a"), ("a", "b"), ("b", "out")]);
    assert_eq!(bench.last()[0], 0.125);
    set(&mut bench, &[("in", "b"), ("b", "a"), ("a", "out")]);
    let played = bench.run(60).remove(0);
    assert_smooth(&played, 0.5, "change of places");
    assert_eq!(*played.last().unwrap(), 0.125);
}

#[test]
fn a_knob_glides_and_the_effect_rests_again() {
    let mut bench = Bench::new(1);
    bench
        .graph
        .set(wiring(
            &[("in", capture(0, 1)), ("fx", What::Effect(gain())), ("out", playback(0, 1))],
            &[("in", "fx"), ("fx", "out")],
        ))
        .unwrap();
    bench.run(20);
    let mut played = Vec::new();
    for travel in [0.0, 1.0, 0.5] {
        bench.graph.set_param("fx", 0, travel);
        played.extend(bench.run(100).remove(0));
        assert!((played.last().unwrap() - 0.25 * 2.0 * travel).abs() < 1e-6);
    }
    assert_smooth(&played, 0.6, "knob");
}

#[test]
fn a_knob_takes_its_time_and_can_be_taken_over() {
    let mut bench = Bench::new(1);
    let patch = wiring(
        &[("in", capture(0, 1)), ("fx", What::Effect(gain())), ("out", playback(0, 1))],
        &[("in", "fx"), ("fx", "out")],
    );
    bench.graph.set(patch.clone()).unwrap();
    bench.graph.set_param("fx", 0, 0.0);
    bench.run(100);
    let cycle = bench.run(1)[0].len() as f32 / bench.graph.rate() as f32;
    let whole = 100.0 * cycle;
    let at = |u: f32| 0.5 * u * u * (3.0 - 2.0 * u);
    bench.graph.move_param("fx", 0, 1.0, whole);
    let mut played = bench.run(25).remove(0);
    assert!((played.last().unwrap() - at(0.25)).abs() < 1e-3, "{:?} {}", played.last(), at(0.25));
    // A change somewhere else does not hurry it.
    let mut other = patch;
    other.nodes.get_mut("fx").unwrap().params = vec![1.0];
    other.edges.insert("more".into(), edge("in", "out"));
    bench.graph.set(other.clone()).unwrap();
    bench.graph.poll();
    other.edges.remove("more");
    bench.graph.set(other).unwrap();
    played.extend(bench.run(25).remove(0));
    assert!((bench.graph.shown("fx", 0) - 0.5).abs() < 0.02, "{}", bench.graph.shown("fx", 0));
    // Somebody holds it, and it stays there.
    bench.graph.set_param("fx", 0, 0.5);
    let held = bench.run(100).remove(0);
    assert!((held.last().unwrap() - 0.25).abs() < 1e-4);
    bench.graph.move_param("fx", 0, 0.0, 1.6 * whole);
    assert!(bench.run(50)[0].last().unwrap() > &0.1);
    assert!(bench.run(60)[0].last().unwrap().abs() < 1e-6);
}

#[test]
fn cv_moves_a_parameter_and_shows_it() {
    let mut bench = Bench::new(2);
    let mut patch = wiring(
        &[("in", capture(0, 1)), ("cv", capture(1, 1)), ("fx", What::Effect(gain())), ("out", playback(0, 1))],
        &[("in", "fx"), ("fx", "out")],
    );
    let end = |amount| End::Param { node: "fx".into(), param: 0, sway: Sway::by(amount) };
    patch.edges.insert("mod".into(), Edge { from: ("cv".into(), 0), to: end(1.0), may_lag: true });
    bench.graph.set(patch).unwrap();
    // The knob stands at half travel, and CV of 0.5 opens it all the way.
    assert!((bench.last()[0] - 0.5).abs() < 1e-4);
    assert!((bench.graph.shown("fx", 0) - 1.0).abs() < 1e-4);
    bench.graph.set_sway("mod", Sway::by(-0.5));
    assert!((bench.last()[0] - 0.125).abs() < 1e-4);
    // With limits it stops at them.
    bench.graph.set_sway("mod", Sway { amount: 1.0, lowest: 0.25, highest: 0.75, only: None });
    assert!((bench.last()[0] - 0.375).abs() < 1e-4);
    bench.graph.set_sway("mod", Sway { amount: -1.0, lowest: 0.25, highest: 0.75, only: None });
    assert!((bench.last()[0] - 0.125).abs() < 1e-4);
    // Also the knob itself, as long as the cable is in.
    bench.graph.set_sway("mod", Sway::by(0.0));
    bench.graph.set_param("fx", 0, 1.0);
    assert!((bench.last()[0] - 0.5).abs() < 1e-4);
    bench.graph.set_sway("mod", Sway { amount: 0.0, lowest: 0.25, highest: 0.75, only: None });
    assert!((bench.last()[0] - 0.375).abs() < 1e-4);
    // Only to one side of the knob, wherever that is turned.
    let only = |amount, only| Sway { only: Some(only), ..Sway::by(amount) };
    for knob in [0.5, 0.25] {
        bench.graph.set_param("fx", 0, knob);
        for (amount, way, moved) in [(0.5, OneWay::Up, 0.25), (-0.5, OneWay::Up, 0.0), (0.5, OneWay::Down, 0.0), (-0.5, OneWay::Down, -0.25)] {
            bench.graph.set_sway("mod", only(amount, way));
            let out = bench.last()[0];
            assert!((out - (knob + moved) * 0.5).abs() < 1e-4, "{knob} {amount} {way:?}: {out}");
        }
    }
    // A limit on the other side of the knob does not pull it over there.
    bench.graph.set_sway("mod", Sway { highest: 0.1, ..only(0.5, OneWay::Up) });
    assert!((bench.last()[0] - 0.125).abs() < 1e-4);
}

/// An echo: the input, and what comes back through `back` at half the level.
fn echo(nodes: &[(&str, What)]) -> Wiring {
    let mut echo = wiring(nodes, &[("in", "sum"), ("sum", "out"), ("sum", "back"), ("back", "sum")]);
    echo.nodes.get_mut("back").unwrap().params = vec![0.25];
    echo
}

#[test]
fn a_loop_comes_back_after_32_frames_whatever_the_buffer_is() {
    let nodes = [("in", capture(0, 2)), ("out", playback(0, 2)), ("sum", What::Effect(gain())), ("back", What::Effect(gain()))];
    for frames in [32, 48, 100, FRAMES] {
        let mut bench = Bench::new(2);
        bench.input = vec![vec![0.0; frames]; 2];
        let layout = bench.graph.set(echo(&nodes)).unwrap();
        let late: Vec<_> = layout.iter().filter(|(_, wire)| wire.lags).map(|(name, _)| name.as_str()).collect();
        assert_eq!(late, ["back-sum"], "the way to the output is not late");
        assert_eq!(layout["back-sum"].channels, 2, "stereo all the way round");
        bench.run(40);
        bench.input[1][5] = 1.0;
        let mut played = bench.run(1).remove(1);
        bench.input[1][5] = 0.0;
        played.extend(bench.run(10).remove(1));
        for (i, sample) in played.iter().enumerate().take(5 * LOOP_DELAY) {
            let round = (i as i32 - 5) / LOOP_DELAY as i32;
            let wanted = if i >= 5 && (i - 5) % LOOP_DELAY == 0 { 0.5f32.powi(round) } else { 0.0 };
            assert!((sample - wanted).abs() < 1e-6, "{frames} frames, sample {i}: {sample}, not {wanted}");
        }
    }
}

#[test]
fn a_loop_that_feeds_itself_stays_finite_and_recovers() {
    let nodes = [("in", capture(0, 1)), ("out", playback(0, 1)), ("sum", What::Effect(gain())), ("back", What::Effect(gain()))];
    let mut bench = Bench::new(1);
    let mut howl = echo(&nodes);
    howl.nodes.get_mut("back").unwrap().params = vec![1.0];
    bench.graph.set(howl).unwrap();
    bench.input[0][7] = f32::NAN;
    let loudest = |played: Vec<Vec<f32>>| played[0].iter().fold(0.0f32, |most, s| most.max(s.abs()));
    let most = loudest(bench.run(400));
    assert!(most > 1.0 && most <= LOOP_CEILING + 0.25, "{most}");
    bench.input[0].fill(0.0);
    bench.graph.set_param("back", 0, 0.0);
    bench.run(60);
    assert_eq!(loudest(bench.run(10)), 0.0);
}

#[test]
fn closing_and_opening_a_loop_does_not_click() {
    let nodes = [("in", capture(0, 1)), ("out", playback(0, 1)), ("sum", What::Effect(gain())), ("back", What::Effect(gain()))];
    let mut bench = Bench::new(1);
    let closed = echo(&nodes);
    let mut open = closed.clone();
    open.edges.remove("back-sum");
    // The same loop taken apart in another place.
    let mut other = closed.clone();
    other.edges.remove("sum-back");
    bench.graph.set(open.clone()).unwrap();
    bench.run(20);
    let mut played = Vec::new();
    for next in [&closed, &open, &closed, &other, &closed, &open] {
        bench.graph.set(next.clone()).unwrap();
        played.extend(bench.run(40).remove(0));
    }
    assert_smooth(&played, 0.5, "loop");
    assert!((played.last().unwrap() - 0.25).abs() < 1e-5);
}

/// Passes MIDI on, one note higher. Only for these tests.
struct Up;

impl Effect for Up {
    fn params(&self) -> &[Param] {
        &[]
    }
    fn inputs(&self) -> usize {
        0
    }
    fn outputs(&self) -> usize {
        0
    }
    fn midi_inputs(&self) -> usize {
        1
    }
    fn midi_outputs(&self) -> usize {
        1
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(GoingUp)
    }
}

struct GoingUp;

impl Processor for GoingUp {
    fn process(&mut self, io: &mut Io, _: &Values) {
        let (inputs, mut outputs) = io.split();
        for message in inputs.midi(0) {
            let [status, key, velocity] = message.bytes;
            let up = if status < 0xA0 { 1 } else { 0 };
            outputs.send(0, Midi { at: message.at, bytes: [status, key + up, velocity] });
        }
    }
}

fn midi(nodes: &[(&str, What)], edges: &[(&str, &str)]) -> Wiring {
    let mut wiring = wiring(nodes, edges);
    for edge in wiring.edges.values_mut() {
        edge.to = End::Midi(edge.to.node().into(), 0);
    }
    wiring
}

fn note(at: u32, key: u8, velocity: u8) -> Midi {
    Midi { at, bytes: [0x90, key, velocity] }
}

#[test]
fn notes_keep_their_frame_and_their_order() {
    let mut bench = Bench::new(1);
    let nodes = [
        ("keys", What::MidiIn { port: 0 }),
        ("pads", What::MidiIn { port: 3 }),
        ("up", What::Effect(Arc::new(Up))),
        ("out", What::MidiOut { port: 1 }),
    ];
    bench.graph.set(midi(&nodes, &[("keys", "up"), ("up", "out"), ("pads", "out")])).unwrap();
    bench.run(20);
    // A chord of ten, off and on again in the same frame, and the last frame.
    let mut keys: Vec<_> = (0..10).map(|key| note(33, 60 + key, 100)).collect();
    keys.extend([note(40, 60, 0), note(40, 60, 90), note(FRAMES as u32 - 1, 72, 1)]);
    keys.iter().for_each(|&message| bench.renderer.midi_arrives(0, message));
    bench.renderer.midi_arrives(3, note(39, 10, 1));
    bench.renderer.midi_arrives(2, note(39, 99, 1));
    bench.run(1);
    let mut wanted: Vec<_> = keys.iter().map(|m| (1, note(m.at, m.bytes[1] + 1, m.bytes[2]))).collect();
    wanted.insert(10, (1, note(39, 10, 1)));
    assert_eq!(bench.renderer.midi_leaves(), wanted, "in the same cycle, so without delay");
    bench.run(1);
    assert!(bench.renderer.midi_leaves().is_empty());
}

#[test]
fn a_note_ends_when_its_cable_is_pulled() {
    let nodes = [("keys", What::MidiIn { port: 0 }), ("out", What::MidiOut { port: 0 })];
    // Also when nothing runs while it is pulled.
    for wait in [0, 100] {
        let mut bench = Bench::new(1);
        bench.graph.set(midi(&nodes, &[("keys", "out")])).unwrap();
        bench.run(20);
        bench.renderer.midi_arrives(0, note(0, 60, 100));
        bench.run(1);
        std::thread::sleep(std::time::Duration::from_millis(wait));
        bench.graph.set(midi(&nodes, &[])).unwrap();
        let mut sent = Vec::new();
        for _ in 0..20 {
            bench.run(1);
            sent.extend(bench.renderer.midi_leaves().iter().map(|(_, m)| m.bytes));
        }
        assert_eq!(sent.len(), 32, "once for every channel");
        assert_eq!(sent[..2], [[0xB0, 64, 0], [0xB0, 123, 0]]);
    }
}

#[test]
fn a_circle_of_messages_is_refused_and_changes_nothing() {
    let mut bench = Bench::new(1);
    bench.graph.set(wiring(&[("in", capture(0, 1)), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
    bench.run(20);
    let nodes = [("a", What::Effect(Arc::new(Up) as Arc<dyn Effect>)), ("b", What::Effect(Arc::new(Up)))];
    let refused = bench.graph.set(midi(&nodes, &[("a", "b"), ("b", "a")]));
    assert!(matches!(refused, Err(GraphError::Loop(_))));
    assert_eq!(bench.last()[0], 0.25);
}

#[test]
fn a_broken_sample_becomes_silence() {
    let mut bench = Bench::new(1);
    bench.input[0][3] = f32::NAN;
    bench.input[0][4] = f32::INFINITY;
    bench.graph.set(wiring(&[("in", capture(0, 1)), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
    assert!(bench.run(20)[0].iter().all(|s| s.is_finite()));
}

#[test]
fn levels_are_measured_when_asked_for() {
    let mut bench = Bench::new(2);
    bench.graph.set(wiring(&[("in", capture(0, 2)), ("out", playback(0, 2))], &[("in", "out")])).unwrap();
    bench.run(5);
    assert_eq!(bench.graph.take_peaks("in-out").collect::<Vec<_>>(), [0.0, 0.0]);
    bench.graph.set_metering(true);
    bench.run(5);
    assert_eq!(bench.graph.take_peaks("in-out").collect::<Vec<_>>(), [0.25, 0.5]);
    // With the sign, and nothing until there is something new.
    assert_eq!(bench.graph.take_swing("in-out"), Some((0.25, 0.5)));
    assert_eq!(bench.graph.take_swing("in-out"), None);
    bench.input[0].fill(-0.75);
    bench.run(1);
    assert_eq!(bench.graph.take_swing("in-out"), Some((-0.75, 0.5)));
}

/// Edits while nothing runs must neither pile up nor get lost.
#[test]
fn it_catches_up_after_standing_still() {
    let mut bench = Bench::new(2);
    bench.run(1);
    for i in 0..40 {
        let from = capture(i % 2, 1);
        bench.graph.set(wiring(&[("in", from), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3));
        bench.graph.poll();
    }
    assert_eq!(bench.last()[0], 0.5);
}

/// It asks for no attention while nothing runs, or an idle core would not rest.
#[test]
fn it_rests_while_nothing_runs() {
    let mut bench = Bench::new(2);
    bench.run(1);
    bench.graph.poll();
    std::thread::sleep(std::time::Duration::from_millis(100));
    for i in 0..40 {
        let from = capture(i % 2, 1);
        bench.graph.set(wiring(&[("in", from), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
        assert!(!bench.graph.poll());
    }
    let played = bench.run(20);
    assert_eq!(*played[0].last().unwrap(), 0.5);
    // The device and the cable fade in at the same time.
    assert_smooth(&played[0], 1.0, "the start");
}

/// The two threads for real, and the one with the sound stops now and then.
#[test]
fn threads_do_not_get_in_each_others_way() {
    let Bench { mut graph, mut renderer, .. } = Bench::new(1);
    let (tell, told) = std::sync::mpsc::channel::<()>();
    let sound = std::thread::spawn(move || {
        let input = [0.5f32; FRAMES];
        let mut last = 0.0;
        for cycle in 0u64.. {
            let mut output = [0.0f32; FRAMES];
            unsafe { renderer.process(FRAMES, RATE, &[input.as_ptr()], &[output.as_mut_ptr()]) };
            last = output[FRAMES - 1];
            if cycle % 3000 == 2999 {
                std::thread::sleep(std::time::Duration::from_millis(90));
            }
            if told.try_recv().is_ok() {
                break;
            }
        }
        last
    });
    let effects: Vec<_> = (0..4).map(|_| gain()).collect();
    let end = std::time::Instant::now() + std::time::Duration::from_secs(2);
    let mut count = 0usize;
    let mut set = |graph: &mut Graph, length: usize| {
        let mut next = wiring(&[("in", capture(0, 1)), ("out", playback(0, 1))], &[]);
        let mut from = "in".to_string();
        for i in 0..length {
            let name = format!("fx{}", (i + count) % 4);
            next.nodes.insert(name.clone(), node(What::Effect(effects[(i + count) % 4].clone())));
            next.edges.insert(format!("into {name}"), edge(&from, &name));
            from = name;
        }
        next.edges.insert("last".into(), edge(&from, "out"));
        graph.set(next).unwrap();
        count += 1;
    };
    let mut length = 0;
    while std::time::Instant::now() < end {
        length = (length * 7 + 3) % 5;
        set(&mut graph, length);
        for _ in 0..length * 3 {
            graph.poll();
            std::thread::yield_now();
        }
    }
    set(&mut graph, 2);
    for _ in 0..300 {
        graph.poll();
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    tell.send(()).unwrap();
    assert_eq!(sound.join().unwrap(), 0.5);
}

/// Thousands of changes at random moments, with a constant going in.
/// What comes out has to stay smooth, and in the end it has to be right.
#[test]
fn no_change_ever_clicks() {
    shake(3000, false);
}

/// The same with loops that come, go and change on the way.
#[test]
fn no_change_ever_clicks_in_a_loop() {
    shake(3000, true);
}

fn shake(rounds: usize, loops: bool) {
    let mut random = 0x2545_f491_4f6c_dd1du64;
    let mut roll = move |below: usize| {
        random ^= random << 13;
        random ^= random >> 7;
        random ^= random << 17;
        (random >> 33) as usize % below
    };
    let effects: Vec<_> = (0..5).map(|_| gain()).collect();
    let mut bench = Bench::new(4);
    let mut before = [0.0; 4];
    let back = gain();
    for round in 0..rounds {
        let mut next = wiring(&[("in", capture(0, 2)), ("in2", capture(2, 1)), ("out", playback(0, 2))], &[]);
        // A chain of some of the effects in any order, and perhaps CV on one.
        let mut chain: Vec<usize> = (0..effects.len()).filter(|_| roll(2) == 0).collect();
        for i in (1..chain.len()).rev() {
            chain.swap(i, roll(i + 1));
        }
        let start = roll(2);
        let mut expected = if start == 0 { [0.25, 0.5] } else { [0.75, 0.75] };
        let mut from = ["in", "in2"][start].to_string();
        for &i in &chain {
            let name = format!("fx{i}");
            let mut fx = node(What::Effect(effects[i].clone()));
            let mut travel = [0.0, 0.25, 0.5][roll(3)];
            fx.params[0] = travel;
            next.nodes.insert(name.clone(), fx);
            next.edges.insert(format!("into {name}"), edge(&from, &name));
            if roll(4) == 0 {
                let to = End::Param { node: name.clone(), param: 0, sway: Sway::by(-0.5) };
                next.edges.insert(format!("cv {name}"), Edge { from: ("in2".into(), 0), to, may_lag: true });
                travel = (travel - 0.75 * 0.5f32).max(0.0);
            }
            expected = expected.map(|level: f32| level * 2.0 * travel);
            from = name;
        }
        if let (true, Some(first)) = (loops && roll(3) > 0, chain.first()) {
            // Half of what comes out goes in again: s = g (x + s / 2).
            next.nodes.insert("back".into(), Node { what: What::Effect(back.clone()), params: vec![0.25] });
            next.edges.insert("round".into(), edge(&from, "back"));
            next.edges.insert("again".into(), edge("back", &format!("fx{first}")));
            let x = if start == 0 { [0.25, 0.5] } else { [0.75, 0.75] };
            for (out, x) in expected.iter_mut().zip(x) {
                *out /= 1.0 - *out / x / 2.0;
            }
        }
        next.edges.insert("last".into(), edge(&from, "out"));
        bench.graph.set(next).unwrap();
        for (channel, played) in bench.run(if round % 20 == 0 { 60 } else { roll(6) }).iter().enumerate() {
            for &sample in played {
                let step = (sample - before[channel]).abs();
                assert!(step <= STEP * if loops { 4.0 } else { 2.0 }, "round {round}, channel {channel}: a step of {step}");
                before[channel] = sample;
            }
            if round % 20 == 0 && channel < 2 {
                let (is, should) = (before[channel], expected[channel]);
                assert!((is - should).abs() < 1e-3, "round {round}, channel {channel}: {is}, not {should}");
            }
        }
    }
    const { assert!(FRAMES.is_multiple_of(CHUNK)) };
}
