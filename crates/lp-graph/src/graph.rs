use crate::params::{AtomicF32, Range, Shared, SharedSway, Swing, Target, Way};
use crate::plan::{Amount, Late, Plan, PlanEdge, PlanMidi, PlanNode, PlanParam, PlanTap, Work};
use crate::processor::{Effect, MOST_MIDI, Midi, Place, Value};
use crate::render::{self, Renderer};
use crate::{CHUNK, LOOP_DELAY, MAX_CHANNELS};
use lp_protocol::OneWay;
use rtrb::{Consumer, Producer, RingBuffer};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;
use std::sync::atomic::Ordering::*;
use std::time::{Duration, Instant};

/// What is computed and how it is connected. Names are free, and what keeps its
/// name keeps its state.
#[derive(Clone, Default)]
pub struct Wiring {
    pub nodes: BTreeMap<String, Node>,
    pub edges: BTreeMap<String, Edge>,
    /// Outputs whose level is measured without a cable. The names must differ
    /// from those of the edges.
    pub taps: BTreeMap<String, (String, usize)>,
}

#[derive(Clone)]
pub struct Node {
    pub what: What,
    /// Travel from 0 to 1, in the order of the effect's parameters.
    pub params: Vec<f32>,
}

#[derive(Clone)]
pub enum What {
    /// Channels of the cycle's input, from `first` on. One output.
    Capture { first: usize, channels: usize },
    /// Channels of the cycle's output, from `first` on. One input.
    Playback { first: usize, channels: usize },
    /// What [`Renderer::midi_arrives`] is given for this port. One MIDI output.
    MidiIn { port: usize },
    /// What [`Renderer::midi_leaves`] has for this port. One MIDI input.
    MidiOut { port: usize },
    Effect(Arc<dyn Effect>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Edge {
    pub from: (String, usize),
    pub to: End,
    /// Where edges go round in a circle, one of these is made to arrive later.
    pub may_lag: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum End {
    Input(String, usize),
    /// A MIDI input. The edge comes from a MIDI output, and never lags.
    Midi(String, usize),
    Param { node: String, param: usize, sway: Sway },
}

/// How CV moves a parameter, in travel. CV of 1 moves it by `amount`, but this
/// cable alone moves it no lower and no higher than the limits.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sway {
    pub amount: f32,
    pub lowest: f32,
    pub highest: f32,
    /// Only to this side of where the knob is now. This counts before the limits.
    pub only: Option<OneWay>,
}

impl Sway {
    /// Without limits.
    pub fn by(amount: f32) -> Self {
        Self { amount, lowest: f32::NEG_INFINITY, highest: f32::INFINITY, only: None }
    }

    /// Where this cable alone has a parameter that is set to `travel`.
    pub fn moves(&self, travel: f32, cv: f32) -> f32 {
        let to = (travel + cv * self.amount).max(self.lowest).min(self.highest);
        match self.only {
            None => to,
            Some(OneWay::Up) => to.max(travel),
            Some(OneWay::Down) => to.min(travel),
        }
    }
}

impl End {
    pub fn node(&self) -> &str {
        match self {
            Self::Input(node, _) | Self::Midi(node, _) | Self::Param { node, .. } => node,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GraphError {
    #[error("messages would run in a circle through {0}")]
    Loop(String),
    #[error("nothing is called {0}")]
    Unknown(String),
}

/// Every edge and tap, by its name.
pub type Layout = BTreeMap<String, Wire>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wire {
    /// 0 for MIDI.
    pub channels: usize,
    /// It closes a circle and arrives [`crate::LOOP_DELAY`] frames later.
    pub lags: bool,
}

/// After this long without a cycle, the audio thread is not running.
const STALLED: Duration = Duration::from_millis(60);

/// Belongs to the control thread.
pub struct Graph {
    rate: u32,
    wanted: Option<Resolved>,
    /// What was sent last.
    now: Resolved,
    /// What the audio thread has for sure. The next plan starts from here.
    taken: Resolved,
    serial: u64,
    shared: Arc<render::Shared>,
    used: Consumer<Box<Plan>>,
    played: Producer<(usize, Midi)>,
    params: HashMap<String, Vec<Arc<Shared>>>,
    amounts: HashMap<String, Arc<SharedSway>>,
    meters: HashMap<String, Arc<[AtomicF32]>>,
    swings: HashMap<String, Arc<Swing>>,
    readings: HashMap<String, Arc<AtomicF32>>,
    traces: HashMap<String, Arc<[AtomicF32]>>,
    seen: (u64, Instant),
    wiring: Wiring,
}

/// Wiring with the channels worked out. The identity of a node includes them
/// and the rate: an effect that has to become wider is a new one, and the graph
/// fades from the old one to it.
#[derive(Clone, Default)]
struct Resolved {
    nodes: BTreeMap<String, ResolvedNode>,
    edges: BTreeMap<String, ResolvedEdge>,
    taps: BTreeMap<String, (String, usize)>,
    /// Edges on their way out.
    leaving: BTreeSet<String>,
    /// Nodes on their way out, with the edges that end at them.
    fading: BTreeSet<String>,
}

impl Resolved {
    /// What is left when the fades have ended.
    fn without_the_gone(&self) -> Self {
        let mut rest = self.clone();
        for edge in std::mem::take(&mut rest.leaving) {
            rest.edges.remove(&edge);
        }
        for node in std::mem::take(&mut rest.fading) {
            rest.nodes.remove(&node);
        }
        rest.taps.retain(|_, (node, _)| rest.nodes.contains_key(node));
        rest
    }

    /// Whether it is the same, with nothing on its way out.
    fn is_just(&self, other: &Self) -> bool {
        self.leaving.is_empty()
            && self.fading.is_empty()
            && self.taps == other.taps
            && self.nodes.keys().eq(other.nodes.keys())
            && self.edges.keys().eq(other.edges.keys())
    }
}

#[derive(Clone)]
struct ResolvedNode {
    name: String,
    what: What,
    params: Vec<f32>,
    inputs: Vec<usize>,
    outputs: Vec<usize>,
}

#[derive(Clone)]
struct ResolvedEdge {
    name: String,
    from: (String, usize),
    to: End,
    channels: usize,
    lags: bool,
}

impl Graph {
    pub fn new(rate: u32) -> (Self, Renderer) {
        // It is emptied before the next plan is sent, so one would be enough.
        let (used_there, used) = RingBuffer::new(4);
        let (played, played_there) = RingBuffer::new(MOST_MIDI);
        let shared = Arc::new(render::Shared::default());
        shared.rate.store(rate, Relaxed);
        let empty = Box::new(Plan {
            serial: 0,
            nodes: Vec::new(),
            edges: Vec::new(),
            taps: Vec::new(),
            memory: Vec::new(),
            midi: Vec::new(),
            late: Vec::new(),
            kept_nodes: Vec::new(),
            kept_edges: Vec::new(),
        });
        let renderer = Renderer {
            plan: empty,
            used: used_there,
            shared: shared.clone(),
            played: played_there,
            arrived: Vec::with_capacity(4 * MOST_MIDI),
            leaving: Vec::with_capacity(4 * MOST_MIDI),
        };
        let graph = Self {
            rate,
            wanted: None,
            now: Resolved::default(),
            taken: Resolved::default(),
            serial: 0,
            shared,
            used,
            played,
            params: HashMap::new(),
            amounts: HashMap::new(),
            meters: HashMap::new(),
            swings: HashMap::new(),
            readings: HashMap::new(),
            traces: HashMap::new(),
            seen: (0, Instant::now()),
            wiring: Wiring::default(),
        };
        (graph, renderer)
    }

    /// Checks the wiring and makes it the one to have. Nothing changes if it is refused.
    pub fn set(&mut self, wiring: Wiring) -> Result<Layout, GraphError> {
        let resolved = resolve(&wiring, self.rate)?;
        for node in resolved.nodes.values() {
            self.readings.entry(node.name.clone()).or_insert_with(|| Arc::new(AtomicF32::new(f32::NAN)));
            let numbers = if let What::Effect(effect) = &node.what { effect.trace() } else { 0 };
            let trace = self.traces.entry(node.name.clone()).or_insert_with(|| Arc::new([]));
            if trace.len() != numbers {
                *trace = (0..numbers).map(|_| AtomicF32::default()).collect();
            }
            let shared = self.params.entry(node.name.clone()).or_default();
            if shared.len() != node.params.len() {
                *shared = node
                    .params
                    .iter()
                    .map(|&t| Arc::new(Shared { target: Target::new(t), shown: AtomicF32::new(t) }))
                    .collect();
            }
            for (shared, &travel) in shared.iter().zip(&node.params) {
                // One that is on a slow way there goes on with it.
                if shared.target.load().0 != travel {
                    shared.target.store(travel, 0.0);
                }
            }
        }
        for edge in resolved.edges.values() {
            if let End::Param { sway, .. } = edge.to {
                self.amounts.entry(edge.name.clone()).or_insert_with(|| Arc::new(SharedSway::new(sway))).store(sway);
            }
        }
        for edge in resolved.edges.values() {
            self.swings.entry(edge.name.clone()).or_default();
        }
        let edges = resolved.edges.values().map(|e| (e.name.clone(), Wire { channels: e.channels, lags: e.lags }));
        let taps = resolved.taps.iter().map(|(name, (node, port))| {
            (name.clone(), Wire { channels: resolved.nodes[node].outputs[*port], lags: false })
        });
        let layout: Layout = edges.chain(taps).collect();
        for (name, &Wire { channels, .. }) in &layout {
            let meter = self.meters.entry(name.clone()).or_insert_with(|| Arc::new([]));
            if meter.len() != channels {
                *meter = (0..channels).map(|_| AtomicF32::default()).collect();
            }
        }
        self.wiring = wiring;
        self.wanted = Some(resolved);
        self.poll();
        Ok(layout)
    }

    /// A knob is turned. Takes effect at once, without a new plan.
    pub fn set_param(&mut self, node: &str, param: usize, travel: f32) {
        self.move_param(node, param, travel, 0.0);
    }

    /// As [`Graph::set_param`], but the knob takes its time. Turning it again
    /// meanwhile takes it over from where it is.
    pub fn move_param(&mut self, node: &str, param: usize, travel: f32, seconds: f32) {
        if let Some(node) = self.wiring.nodes.get_mut(node)
            && let Some(place) = node.params.get_mut(param) {
                *place = travel;
            }
        if let Some(shared) = self.params.get(node).and_then(|p| p.get(param)) {
            shared.target.store(travel, seconds);
        }
    }

    /// A MIDI message for the start of the next cycle, as if it arrived at this
    /// port. False when it is lost, because nothing has computed for too long.
    pub fn play(&mut self, port: usize, bytes: [u8; 3]) -> bool {
        self.played.push((port, Midi { at: 0, bytes })).is_ok()
    }

    pub fn set_sway(&mut self, edge: &str, new: Sway) {
        if let Some(End::Param { sway, .. }) = self.wiring.edges.get_mut(edge).map(|e| &mut e.to) {
            *sway = new;
        }
        if let Some(amount) = self.amounts.get(edge) {
            amount.store(new);
        }
    }

    pub fn set_metering(&self, on: bool) {
        self.shared.metering.store(on, Relaxed);
    }

    /// Highest level since the last call, per channel.
    pub fn take_peaks(&self, name: &str) -> impl Iterator<Item = f32> + '_ {
        self.meters.get(name).into_iter().flat_map(|m| m.iter().map(AtomicF32::take))
    }

    /// The lowest and the highest sample of an edge since the last call, or `None` while nothing was computed.
    pub fn take_swing(&self, edge: &str) -> Option<(f32, f32)> {
        self.swings.get(edge)?.take()
    }

    /// What an effect says of its work, or NaN while it rests.
    pub fn reading(&self, node: &str) -> f32 {
        self.readings.get(node).map_or(f32::NAN, |r| r.load())
    }

    /// The picture that an effect has of what it holds. Empty for most.
    pub fn trace(&self, node: &str) -> impl Iterator<Item = f32> + '_ {
        self.traces.get(node).into_iter().flat_map(|t| t.iter().map(AtomicF32::load))
    }

    /// Where a parameter stands, with CV.
    pub fn shown(&self, node: &str, param: usize) -> f32 {
        self.params.get(node).and_then(|p| p.get(param)).map_or(0.0, |p| p.shown.load())
    }

    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// Takes the next step of a change that is under way. Call it every few
    /// milliseconds while it returns true, and now and then otherwise.
    pub fn poll(&mut self) -> bool {
        while self.used.pop().is_ok() {}
        let cycles = self.shared.cycles.load(Acquire);
        if cycles != self.seen.0 {
            self.seen = (cycles, Instant::now());
        }
        let rate = self.shared.rate.load(Relaxed);
        if rate != self.rate && rate > 0 {
            self.rate = rate;
            // It was accepted before, and the rate decides nothing about that.
            self.wanted = resolve(&self.wiring, rate).ok();
        }
        if self.is_stalled() {
            // Nobody hears it, so there is nothing to fade.
            let next = self.wanted.take().unwrap_or_else(|| self.now.without_the_gone());
            if !self.now.is_just(&next) {
                self.send(next);
                self.forget_the_gone();
            }
            return false;
        }
        if self.shared.settled.load(Acquire) < self.serial {
            return true;
        }
        if let Some(wanted) = self.wanted.take() {
            if self.now.is_just(&wanted) {
                return false;
            }
            let mut both = self.now.without_the_gone();
            both.leaving = both.edges.keys().filter(|k| !wanted.edges.contains_key(*k)).cloned().collect();
            both.fading = both.nodes.keys().filter(|k| !wanted.nodes.contains_key(*k)).cloned().collect();
            let fading_out_first = both.clone();
            both.nodes.extend(wanted.nodes.clone());
            both.edges.extend(wanted.edges.clone());
            both.taps = wanted.taps.clone();
            if order(&both).is_ok() {
                // Old and new sound at the same time, one fading into the other.
                self.send(both);
            } else {
                // Together they would run in a circle, as when two effects
                // change places. The old way has to be gone first.
                self.send(fading_out_first);
                self.wanted = Some(wanted);
            }
            return true;
        }
        if !self.now.leaving.is_empty() || !self.now.fading.is_empty() {
            self.send(self.now.without_the_gone());
            self.forget_the_gone();
        }
        false
    }

    /// Whether the audio thread is not running. It is given time for a few
    /// cycles, however long they are.
    fn is_stalled(&self) -> bool {
        let frames = self.shared.frames.load(Relaxed) as f32;
        self.seen.1.elapsed() > STALLED + Duration::from_secs_f32(3.0 * frames / self.rate as f32)
    }

    fn forget_the_gone(&mut self) {
        let names: BTreeSet<_> = self.now.nodes.values().map(|n| n.name.clone()).collect();
        self.params.retain(|name, _| names.contains(name));
        self.readings.retain(|name, _| names.contains(name));
        self.traces.retain(|name, _| names.contains(name));
        let mut names: BTreeSet<_> = self.now.edges.values().map(|e| e.name.clone()).collect();
        self.amounts.retain(|name, _| names.contains(name));
        self.swings.retain(|name, _| names.contains(name));
        names.extend(self.now.taps.keys().cloned());
        self.meters.retain(|name, _| names.contains(name));
    }

    /// Gives the audio thread something else to do. If it has not even taken
    /// what it got the last time, it gets this in place of that.
    fn send(&mut self, next: Resolved) {
        if self.shared.exchange(None).is_none() {
            self.taken = std::mem::take(&mut self.now);
        }
        self.serial += 1;
        let plan = self.build(&next);
        self.now = next;
        self.shared.exchange(Some(Box::new(plan)));
    }

    fn build(&self, next: &Resolved) -> Plan {
        let order = order(next).unwrap_or_default();
        let was = order_of(&self.taken);
        let mut size = 0;
        let mut place = |width: usize| {
            let at = size;
            size += width * CHUNK;
            Place { at, width }
        };
        let places: HashMap<&str, (Vec<Place>, Vec<Place>)> = order
            .iter()
            .map(|id| {
                let node = &next.nodes[*id];
                let inputs = node.inputs.iter().map(|&w| place(w)).collect();
                (*id, (inputs, node.outputs.iter().map(|&w| place(w)).collect()))
            })
            .collect();
        let landings: HashMap<&str, Place> =
            next.edges.iter().filter(|(_, e)| e.lags).map(|(id, e)| (id.as_str(), place(e.channels))).collect();
        // The MIDI jacks of each node, inputs before outputs.
        let mut jacks = 0;
        let jacks_of: HashMap<&str, usize> = order
            .iter()
            .map(|id| {
                let first = jacks;
                let (inputs, outputs) = next.nodes[*id].what.midi();
                jacks += inputs + outputs;
                (*id, first)
            })
            .collect();
        let mut plan = Plan {
            serial: self.serial,
            nodes: Vec::with_capacity(order.len()),
            edges: Vec::with_capacity(next.edges.len()),
            taps: Vec::new(),
            memory: Vec::new(),
            midi: (0..jacks).map(|_| Vec::with_capacity(MOST_MIDI)).collect(),
            late: Vec::new(),
            kept_nodes: Vec::new(),
            kept_edges: Vec::new(),
        };
        let mut into: HashMap<&str, Vec<(&String, &ResolvedEdge)>> = HashMap::new();
        for (id, edge) in &next.edges {
            into.entry(edge.to.node()).or_default().push((id, edge));
        }
        // A cable that is fading out is already pulled.
        let leaving: BTreeSet<(&str, usize)> = next.edges.iter().filter(|(id, e)| !next.leaving.contains(*id) && !matches!(e.to, End::Midi(..))).map(|(_, e)| (e.from.0.as_str(), e.from.1)).collect();
        for id in &order {
            let node = &next.nodes[*id];
            let stays = was.nodes.get(*id);
            let is_playback = matches!(node.what, What::Playback { .. });
            let empty = Vec::new();
            let arriving = into.get(*id).unwrap_or(&empty);
            let add = |plan: &mut Plan, wanted: &dyn Fn(&End) -> bool| {
                let start = plan.edges.len();
                for (edge_id, edge) in arriving.iter().filter(|(_, e)| wanted(&e.to)) {
                    let leaves = next.leaving.contains(*edge_id);
                    // Only what already sounds, or ends at a device, needs a
                    // fade. In front of an effect that is itself faded in or
                    // out it would be a second one on top.
                    let landing = landings.get(edge_id.as_str());
                    // What closes a loop begins later than all the others.
                    let fades = is_playback || landing.is_some() || (stays.is_some() && !next.fading.contains(*id));
                    let gain_to = if leaves && fades { 0.0 } else { 1.0 };
                    if let Some(&old) = was.edges.get(edge_id.as_str()) {
                        plan.kept_edges.push((plan.edges.len(), old));
                    }
                    let source = places[edge.from.0.as_str()].1[edge.from.1];
                    if landing.is_some() {
                        plan.late.push(plan.edges.len());
                    }
                    plan.edges.push(PlanEdge {
                        from: landing.copied().unwrap_or(source),
                        late: landing.map(|_| Late {
                            from: source,
                            ring: vec![0.0; source.width * 2 * LOOP_DELAY],
                            at: 0,
                            empty: LOOP_DELAY,
                        }),
                        gain: if fades { 0.0 } else { 1.0 },
                        gain_to,
                        amount: match &edge.to {
                            End::Input(..) | End::Midi(..) => None,
                            End::Param { .. } => self.amounts.get(&edge.name).map(|target| Amount {
                                target: target.clone(),
                                now: target.load(),
                            }),
                        },
                        meter: self.meters.get(&edge.name).cloned().unwrap_or_else(|| Arc::new([])),
                        swing: self.swings.get(&edge.name).cloned().unwrap_or_default(),
                    });
                }
                start..plan.edges.len()
            };
            let input_edges = (0..node.inputs.len())
                .map(|input| add(&mut plan, &|to| matches!(to, End::Input(_, i) if *i == input)))
                .collect();
            let ranges: Vec<Range> = match &node.what {
                What::Effect(effect) => effect.params().iter().map(Range::from).collect(),
                _ => Vec::new(),
            };
            let mut params = Vec::with_capacity(ranges.len());
            for (index, range) in ranges.into_iter().enumerate() {
                let edges = add(&mut plan, &|to| matches!(to, End::Param { param, .. } if *param == index));
                let shared = self.params[&node.name][index].clone();
                let to = shared.target.load();
                let way = Way::at_its_end(to);
                params.push(PlanParam { shared, range, travel: to.0, way, moved: to.0, edges });
            }
            let work = match &node.what {
                What::Capture { first, .. } => Work::Capture { first: *first, open: 0.0 },
                What::Playback { first, .. } => Work::Playback { first: *first, open: 0.0 },
                What::MidiIn { port } => Work::MidiIn { port: *port },
                What::MidiOut { port } => Work::MidiOut { port: *port },
                // What stays brings its own state along.
                What::Effect(_) if stays.is_some() => Work::Effect { processor: None, engaged: None },
                What::Effect(effect) => Work::Effect {
                    processor: Some(effect.build(self.rate as f32, &node.inputs)),
                    engaged: None,
                },
            };
            if let Some(&old) = stays {
                plan.kept_nodes.push((plan.nodes.len(), old));
            }
            let (inputs, outputs) = places[*id].clone();
            let values = params
                .iter()
                .map(|p| Value { from: p.range.value(p.travel), to: p.range.value(p.travel) })
                .collect();
            let midi = self.midi(next, id, arriving, stays.is_some(), &jacks_of);
            let reading = self.readings[&node.name].clone();
            let trace = self.traces[&node.name].clone();
            let output_wired = (0..node.outputs.len()).map(|output| leaving.contains(&(*id, output))).collect();
            plan.nodes.push(PlanNode { work, inputs, outputs, input_edges, output_wired, params, values, reading, trace, midi });
        }
        for (name, (node, output)) in &next.taps {
            if let Some(meter) = self.meters.get(name) {
                plan.taps.push(PlanTap { from: places[node.as_str()].1[*output], meter: meter.clone() });
            }
        }
        plan.memory = vec![0.0; size];
        plan
    }

    fn midi(
        &self,
        next: &Resolved,
        id: &str,
        arriving: &[(&String, &ResolvedEdge)],
        stays: bool,
        jacks_of: &HashMap<&str, usize>,
    ) -> PlanMidi {
        let first = jacks_of[id];
        let (inputs, outputs) = next.nodes[id].what.midi();
        let edges = arriving.iter().filter_map(|(_, edge)| {
            let End::Midi(_, input) = edge.to else { return None };
            let from = edge.from.0.as_str();
            let swing = self.swings.get(&edge.name).cloned().unwrap_or_default();
            Some((jacks_of[from] + next.nodes[from].what.midi().0 + edge.from.1, first + input, swing))
        });
        let lost = self.taken.edges.iter().filter_map(|(name, edge)| match &edge.to {
            End::Midi(node, input) if node == id && !next.edges.contains_key(name) => Some(first + input),
            _ => None,
        });
        let release: BTreeSet<usize> = if stays { lost.collect() } else { BTreeSet::new() };
        PlanMidi {
            inputs: first..first + inputs,
            outputs: first + inputs..first + inputs + outputs,
            edges: edges.collect(),
            release: release.into_iter().collect(),
        }
    }
}

impl What {
    /// How many MIDI inputs and outputs.
    fn midi(&self) -> (usize, usize) {
        match self {
            Self::Effect(effect) => (effect.midi_inputs(), effect.midi_outputs()),
            Self::MidiIn { .. } => (0, 1),
            Self::MidiOut { .. } => (1, 0),
            Self::Capture { .. } | Self::Playback { .. } => (0, 0),
        }
    }
}

struct Places<'a> {
    nodes: HashMap<&'a str, usize>,
    edges: HashMap<&'a str, usize>,
}

/// Where everything is in the plan that was built from this.
fn order_of(resolved: &Resolved) -> Places<'_> {
    let order = order(resolved).unwrap_or_default();
    let mut edges = HashMap::new();
    for id in &order {
        let node = &resolved.nodes[*id];
        let arriving = || resolved.edges.iter().filter(|(_, e)| e.to.node() == *id);
        for input in 0..node.inputs.len() {
            for (edge, _) in arriving().filter(|(_, e)| matches!(e.to, End::Input(_, i) if i == input)) {
                edges.insert(edge.as_str(), edges.len());
            }
        }
        for index in 0..node.params.len() {
            for (edge, _) in
                arriving().filter(|(_, e)| matches!(e.to, End::Param { param, .. } if param == index))
            {
                edges.insert(edge.as_str(), edges.len());
            }
        }
    }
    Places { nodes: order.iter().enumerate().map(|(i, id)| (*id, i)).collect(), edges }
}

fn order(resolved: &Resolved) -> Result<Vec<&str>, GraphError> {
    let edges = resolved.edges.values().filter(|e| !e.lags).map(|e| (e.from.0.as_str(), e.to.node()));
    sort(resolved.nodes.keys().map(String::as_str), edges).map_err(|rest| GraphError::Loop(rest[0].into()))
}

/// Sources first. The same nodes and edges always give the same order. If there
/// is a circle, returns what is in it or behind it.
fn sort<'a>(
    nodes: impl Iterator<Item = &'a str>,
    edges: impl Iterator<Item = (&'a str, &'a str)>,
) -> Result<Vec<&'a str>, Vec<&'a str>> {
    let mut waits: BTreeMap<&str, usize> = nodes.map(|n| (n, 0)).collect();
    let mut after: HashMap<&str, Vec<&str>> = HashMap::new();
    for (from, to) in edges {
        *waits.entry(to).or_default() += 1;
        after.entry(from).or_default().push(to);
    }
    let mut ready: BTreeSet<&str> = waits.iter().filter(|(_, n)| **n == 0).map(|(id, _)| *id).collect();
    let mut sorted = Vec::with_capacity(waits.len());
    while let Some(id) = ready.pop_first() {
        sorted.push(id);
        waits.remove(id);
        for to in after.remove(id).unwrap_or_default() {
            if let Some(count) = waits.get_mut(to) {
                *count -= 1;
                if *count == 0 {
                    ready.insert(to);
                }
            }
        }
    }
    if waits.is_empty() { Ok(sorted) } else { Err(waits.into_keys().collect()) }
}

/// The order of the nodes, and the names of the edges that have to lag for it.
fn untangle(wiring: &Wiring) -> Result<(Vec<&str>, BTreeSet<&str>), GraphError> {
    let mut late = BTreeSet::new();
    loop {
        let edges = || wiring.edges.iter().filter(|(name, _)| !late.contains(name.as_str()));
        let ends = edges().map(|(_, e)| (e.from.0.as_str(), e.to.node()));
        let rest: BTreeSet<&str> = match sort(wiring.nodes.keys().map(String::as_str), ends) {
            Ok(order) => return Ok((order, late)),
            Err(rest) => rest.into_iter().collect(),
        };
        // Everything in `rest` waits for something in `rest`, so going back
        // from anywhere ends in a circle.
        let mut back: Vec<(&str, &Edge)> = Vec::new();
        let mut at = *rest.first().expect("sort returned something");
        let circle = loop {
            if let Some(start) = back.iter().position(|(_, e)| e.to.node() == at) {
                break back.split_off(start);
            }
            let (name, edge) = edges()
                .find(|(_, e)| e.to.node() == at && rest.contains(e.from.0.as_str()))
                .expect("a node waits for an edge");
            back.push((name, edge));
            at = &edge.from.0;
        };
        // The way from the inputs to the outputs must not be the one that is
        // late. So it is the last edge before the place where the circle is
        // entered. The circle is written down backwards.
        let inside: BTreeSet<&str> = circle.iter().map(|(_, e)| e.to.node()).collect();
        let entered = circle.iter().position(|(_, edge)| {
            edges().any(|(_, e)| e.to.node() == edge.to.node() && !inside.contains(e.from.0.as_str()))
        });
        let from_entry = circle.iter().cycle().skip(entered.unwrap_or(0)).take(circle.len());
        let (name, _) = from_entry
            .into_iter()
            .find(|(_, edge)| edge.may_lag && !matches!(edge.to, End::Midi(..)))
            .ok_or_else(|| GraphError::Loop(at.into()))?;
        late.insert(*name);
    }
}

/// Channels of the inputs and outputs of every node.
type Widths<'a> = HashMap<&'a str, (Vec<usize>, Vec<usize>)>;

fn widths<'a>(wiring: &'a Wiring, order: &[&'a str], late: &BTreeSet<&str>) -> Widths<'a> {
    let mut before = Widths::new();
    for _ in 0..=MAX_CHANNELS {
        let mut widths = Widths::new();
        for name in order {
            let widest = |input: usize| {
                let arriving = wiring.edges.iter().filter(|(_, e)| matches!(&e.to, End::Input(to, i) if to == name && *i == input));
                arriving
                    .map(|(edge, e)| {
                        // Around a loop it is as wide as in the round before.
                        let known = if late.contains(edge.as_str()) { &before } else { &widths };
                        known.get(e.from.0.as_str()).map_or(1, |(_, outputs)| outputs[e.from.1])
                    })
                    .max()
                    .unwrap_or(1)
            };
            let of_node = match &wiring.nodes[*name].what {
                What::Capture { channels, .. } => (vec![], vec![*channels]),
                What::Playback { channels, .. } => (vec![*channels], vec![]),
                What::MidiIn { .. } | What::MidiOut { .. } => (vec![], vec![]),
                What::Effect(effect) => {
                    let inputs: Vec<usize> = (0..effect.inputs()).map(|input| effect.takes(input, widest(input)).clamp(1, MAX_CHANNELS)).collect();
                    let width = |o| effect.width(o, &inputs).clamp(1, MAX_CHANNELS);
                    let outputs = (0..effect.outputs()).map(width).collect();
                    (inputs, outputs)
                }
            };
            widths.insert(name, of_node);
        }
        // Only a loop needs another round, and hardly ever more than one.
        if late.is_empty() || widths == before {
            return widths;
        }
        before = widths;
    }
    // Cables fit whatever is at their ends, so this works too.
    before
}

fn resolve(wiring: &Wiring, rate: u32) -> Result<Resolved, GraphError> {
    for edge in wiring.edges.values() {
        for name in [edge.from.0.as_str(), edge.to.node()] {
            if !wiring.nodes.contains_key(name) {
                return Err(GraphError::Unknown(name.into()));
            }
        }
    }
    let (order, late) = untangle(wiring)?;
    let mut widths = widths(wiring, &order, &late);
    let mut resolved = Resolved::default();
    let mut ids: HashMap<&str, String> = HashMap::new();
    for name in order {
        let node = &wiring.nodes[name];
        let (inputs, outputs) = widths.remove(name).unwrap_or_default();
        let id = match &node.what {
            What::Capture { first, .. } => format!("{name} capture {first}"),
            What::Playback { first, .. } => format!("{name} playback {first}"),
            What::MidiIn { port } => format!("{name} midi in {port}"),
            What::MidiOut { port } => format!("{name} midi out {port}"),
            What::Effect(effect) => format!("{name} {:p} {rate}", Arc::as_ptr(effect)),
        };
        let id = format!("{id} {inputs:?}{outputs:?}");
        ids.insert(name, id.clone());
        resolved.nodes.insert(
            id,
            ResolvedNode { name: name.into(), what: node.what.clone(), params: node.params.clone(), inputs, outputs },
        );
    }
    for (name, (node, output)) in &wiring.taps {
        let id = ids.get(node.as_str()).ok_or_else(|| GraphError::Unknown(node.clone()))?;
        resolved.taps.insert(name.clone(), (id.clone(), *output));
    }
    for (name, edge) in &wiring.edges {
        let from = (ids[edge.from.0.as_str()].clone(), edge.from.1);
        let to = match &edge.to {
            End::Input(node, input) => End::Input(ids[node.as_str()].clone(), *input),
            End::Midi(node, input) => End::Midi(ids[node.as_str()].clone(), *input),
            End::Param { node, param, sway } => {
                End::Param { node: ids[node.as_str()].clone(), param: *param, sway: *sway }
            }
        };
        let place = match &to {
            End::Input(node, input) => format!("{node} {input}"),
            End::Midi(node, input) => format!("{node} midi {input}"),
            End::Param { node, param, .. } => format!("{node} param {param}"),
        };
        let lags = late.contains(name.as_str());
        let channels = if matches!(to, End::Midi(..)) { 0 } else { resolved.nodes[&from.0].outputs[from.1] };
        resolved.edges.insert(
            format!("{name}: {} {} to {place}{}", from.0, from.1, if lags { " late" } else { "" }),
            ResolvedEdge { name: name.clone(), from, to, channels, lags },
        );
    }
    Ok(resolved)
}
