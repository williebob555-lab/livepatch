use assert_no_alloc::{AllocDisabler, assert_no_alloc};
use lp_graph::{CHUNK, Edge, Effect, End, Graph, GraphError, Io, Node, Processor, Renderer, Values, What, Wiring};
use lp_protocol::{Curve, Param, Unit};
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
            assert_no_alloc(|| unsafe { self.renderer.process(FRAMES, RATE, &inputs, &outputs) });
            for (played, output) in played.iter_mut().zip(&self.output) {
                played.extend_from_slice(output);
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
    Edge { from: (from.into(), 0), to: End::Input(to.into(), 0) }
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
fn cv_moves_a_parameter_and_shows_it() {
    let mut bench = Bench::new(2);
    let mut patch = wiring(
        &[("in", capture(0, 1)), ("cv", capture(1, 1)), ("fx", What::Effect(gain())), ("out", playback(0, 1))],
        &[("in", "fx"), ("fx", "out")],
    );
    let end = |amount| End::Param { node: "fx".into(), param: 0, amount };
    patch.edges.insert("mod".into(), Edge { from: ("cv".into(), 0), to: end(1.0) });
    bench.graph.set(patch).unwrap();
    // The knob stands at half travel, and CV of 0.5 opens it all the way.
    assert!((bench.last()[0] - 0.5).abs() < 1e-4);
    assert!((bench.graph.shown("fx", 0) - 1.0).abs() < 1e-4);
    bench.graph.set_amount("mod", -0.5);
    assert!((bench.last()[0] - 0.125).abs() < 1e-4);
}

#[test]
fn a_circle_is_refused_and_changes_nothing() {
    let mut bench = Bench::new(1);
    let (a, b) = (gain(), gain());
    bench.graph.set(wiring(&[("in", capture(0, 1)), ("out", playback(0, 1))], &[("in", "out")])).unwrap();
    bench.run(20);
    let nodes = [("a", What::Effect(a)), ("b", What::Effect(b))];
    let refused = bench.graph.set(wiring(&nodes, &[("a", "b"), ("b", "a")]));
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
    for round in 0..3000 {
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
                let to = End::Param { node: name.clone(), param: 0, amount: -0.5 };
                next.edges.insert(format!("cv {name}"), Edge { from: ("in2".into(), 0), to });
                travel = (travel - 0.75 * 0.5f32).max(0.0);
            }
            expected = expected.map(|level: f32| level * 2.0 * travel);
            from = name;
        }
        next.edges.insert("last".into(), edge(&from, "out"));
        bench.graph.set(next).unwrap();
        for (channel, played) in bench.run(if round % 20 == 0 { 60 } else { roll(6) }).iter().enumerate() {
            for &sample in played {
                let step = (sample - before[channel]).abs();
                assert!(step <= STEP * 2.0, "round {round}, channel {channel}: a step of {step}");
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
