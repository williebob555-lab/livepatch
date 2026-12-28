use crate::params::{AtomicF32, Range, Shared};
use crate::plan::{Amount, Plan, PlanEdge, PlanNode, PlanParam, PlanTap, Work};
use crate::processor::{Effect, Place, Value};
use crate::render::{self, Renderer};
use crate::{CHUNK, MAX_CHANNELS};
use rtrb::{Consumer, RingBuffer};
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
    Effect(Arc<dyn Effect>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Edge {
    pub from: (String, usize),
    pub to: End,
}

#[derive(Debug, Clone, PartialEq)]
pub enum End {
    Input(String, usize),
    /// CV of 1 moves the parameter by `amount` of its travel.
    Param { node: String, param: usize, amount: f32 },
}

impl End {
    fn node(&self) -> &str {
        match self {
            Self::Input(node, _) | Self::Param { node, .. } => node,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GraphError {
    #[error("the signal would run in a circle through {0}")]
    Loop(String),
    #[error("nothing is called {0}")]
    Unknown(String),
}

/// Channels of every edge and tap, by its name.
pub type Layout = BTreeMap<String, usize>;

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
    params: HashMap<String, Vec<Arc<Shared>>>,
    amounts: HashMap<String, Arc<AtomicF32>>,
    meters: HashMap<String, Arc<[AtomicF32]>>,
    readings: HashMap<String, Arc<AtomicF32>>,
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
}

impl Graph {
    pub fn new(rate: u32) -> (Self, Renderer) {
        // It is emptied before the next plan is sent, so one would be enough.
        let (used_there, used) = RingBuffer::new(4);
        let shared = Arc::new(render::Shared::default());
        shared.rate.store(rate, Relaxed);
        let empty = Box::new(Plan {
            serial: 0,
            nodes: Vec::new(),
            edges: Vec::new(),
            taps: Vec::new(),
            memory: Vec::new(),
            kept_nodes: Vec::new(),
            kept_edges: Vec::new(),
        });
        let renderer = Renderer { plan: empty, used: used_there, shared: shared.clone() };
        let graph = Self {
            rate,
            wanted: None,
            now: Resolved::default(),
            taken: Resolved::default(),
            serial: 0,
            shared,
            used,
            params: HashMap::new(),
            amounts: HashMap::new(),
            meters: HashMap::new(),
            readings: HashMap::new(),
            seen: (0, Instant::now()),
            wiring: Wiring::default(),
        };
        (graph, renderer)
    }

    /// Checks the wiring and makes it the one to have. Nothing changes if it is refused.
    /// Returns the channels of every edge and tap.
    pub fn set(&mut self, wiring: Wiring) -> Result<Layout, GraphError> {
        let resolved = resolve(&wiring, self.rate)?;
        for node in resolved.nodes.values() {
            self.readings.entry(node.name.clone()).or_insert_with(|| Arc::new(AtomicF32::new(f32::NAN)));
            let shared = self.params.entry(node.name.clone()).or_default();
            if shared.len() != node.params.len() {
                *shared = node
                    .params
                    .iter()
                    .map(|&t| Arc::new(Shared { target: AtomicF32::new(t), shown: AtomicF32::new(t) }))
                    .collect();
            }
            for (shared, &travel) in shared.iter().zip(&node.params) {
                shared.target.store(travel);
            }
        }
        for edge in resolved.edges.values() {
            if let End::Param { amount, .. } = edge.to {
                self.amounts.entry(edge.name.clone()).or_default().store(amount);
            }
        }
        let edges = resolved.edges.values().map(|e| (e.name.clone(), e.channels));
        let taps = resolved.taps.iter().map(|(name, (node, port))| (name.clone(), resolved.nodes[node].outputs[*port]));
        let layout: Layout = edges.chain(taps).collect();
        for (name, &channels) in &layout {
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
        if let Some(node) = self.wiring.nodes.get_mut(node)
            && let Some(place) = node.params.get_mut(param) {
                *place = travel;
            }
        if let Some(shared) = self.params.get(node).and_then(|p| p.get(param)) {
            shared.target.store(travel);
        }
    }

    pub fn set_amount(&mut self, edge: &str, travel: f32) {
        if let Some(End::Param { amount, .. }) = self.wiring.edges.get_mut(edge).map(|e| &mut e.to) {
            *amount = travel;
        }
        if let Some(amount) = self.amounts.get(edge) {
            amount.store(travel);
        }
    }

    pub fn set_metering(&self, on: bool) {
        self.shared.metering.store(on, Relaxed);
    }

    /// Highest level since the last call, per channel.
    pub fn take_peaks(&self, name: &str) -> impl Iterator<Item = f32> + '_ {
        self.meters.get(name).into_iter().flat_map(|m| m.iter().map(AtomicF32::take))
    }

    /// What an effect says of its work, or NaN while it rests.
    pub fn reading(&self, node: &str) -> f32 {
        self.readings.get(node).map_or(f32::NAN, |r| r.load())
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
        let mut names: BTreeSet<_> = self.now.edges.values().map(|e| e.name.clone()).collect();
        self.amounts.retain(|name, _| names.contains(name));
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
        let mut plan = Plan {
            serial: self.serial,
            nodes: Vec::with_capacity(order.len()),
            edges: Vec::with_capacity(next.edges.len()),
            taps: Vec::new(),
            memory: Vec::new(),
            kept_nodes: Vec::new(),
            kept_edges: Vec::new(),
        };
        let mut into: HashMap<&str, Vec<(&String, &ResolvedEdge)>> = HashMap::new();
        for (id, edge) in &next.edges {
            into.entry(edge.to.node()).or_default().push((id, edge));
        }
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
                    let fades = is_playback || (stays.is_some() && !next.fading.contains(*id));
                    let gain_to = if leaves && fades { 0.0 } else { 1.0 };
                    if let Some(&old) = was.edges.get(edge_id.as_str()) {
                        plan.kept_edges.push((plan.edges.len(), old));
                    }
                    plan.edges.push(PlanEdge {
                        from: places[edge.from.0.as_str()].1[edge.from.1],
                        gain: if fades { 0.0 } else { 1.0 },
                        gain_to,
                        amount: match &edge.to {
                            End::Input(..) => None,
                            End::Param { .. } => self.amounts.get(&edge.name).map(|target| Amount {
                                target: target.clone(),
                                now: target.load(),
                            }),
                        },
                        meter: self.meters.get(&edge.name).cloned().unwrap_or_else(|| Arc::new([])),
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
                let travel = shared.target.load();
                params.push(PlanParam { shared, range, travel, moved: travel, edges });
            }
            let work = match &node.what {
                What::Capture { first, .. } => Work::Capture { first: *first, open: 0.0 },
                What::Playback { first, .. } => Work::Playback { first: *first, open: 0.0 },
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
            plan.nodes.push(PlanNode { work, inputs, outputs, input_edges, params, values, reading: self.readings[&node.name].clone() });
        }
        for (name, (node, output)) in &next.taps {
            if let Some(meter) = self.meters.get(name) {
                plan.taps.push(PlanTap { from: places[node.as_str()].1[*output], meter: meter.clone() });
            }
        }
        plan.memory = vec![0.0; size];
        plan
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
    let edges = resolved.edges.values().map(|e| (e.from.0.as_str(), e.to.node()));
    sort(resolved.nodes.keys().map(String::as_str), edges)
}

/// Sources first. The same nodes and edges always give the same order.
fn sort<'a>(
    nodes: impl Iterator<Item = &'a str>,
    edges: impl Iterator<Item = (&'a str, &'a str)>,
) -> Result<Vec<&'a str>, GraphError> {
    let mut waits: BTreeMap<&str, usize> = nodes.map(|n| (n, 0)).collect();
    let mut after: HashMap<&str, Vec<&str>> = HashMap::new();
    for (from, to) in edges {
        *waits.get_mut(to).ok_or_else(|| GraphError::Unknown(to.into()))? += 1;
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
    match waits.keys().next() {
        None => Ok(sorted),
        Some(id) => Err(GraphError::Loop((*id).into())),
    }
}

fn resolve(wiring: &Wiring, rate: u32) -> Result<Resolved, GraphError> {
    for edge in wiring.edges.values() {
        for name in [edge.from.0.as_str(), edge.to.node()] {
            if !wiring.nodes.contains_key(name) {
                return Err(GraphError::Unknown(name.into()));
            }
        }
    }
    let order = sort(
        wiring.nodes.keys().map(String::as_str),
        wiring.edges.values().map(|e| (e.from.0.as_str(), e.to.node())),
    )?;
    let mut resolved = Resolved::default();
    let mut ids: HashMap<&str, String> = HashMap::new();
    for name in order {
        let node = &wiring.nodes[name];
        let arriving = |input: usize| {
            wiring.edges.values().filter_map(move |e| match &e.to {
                End::Input(to, i) if to == name && *i == input => Some(&e.from),
                _ => None,
            })
        };
        let widest = |input: usize| {
            arriving(input).map(|(from, port)| resolved.nodes[&ids[from.as_str()]].outputs[*port]).max().unwrap_or(1)
        };
        let (id, inputs, outputs) = match &node.what {
            What::Capture { first, channels } => (format!("{name} capture {first}"), vec![], vec![*channels]),
            What::Playback { first, channels } => (format!("{name} playback {first}"), vec![*channels], vec![]),
            What::Effect(effect) => {
                let inputs: Vec<usize> = (0..effect.inputs()).map(widest).collect();
                let outputs = (0..effect.outputs())
                    .map(|o| effect.width(o, &inputs).clamp(1, MAX_CHANNELS))
                    .collect();
                (format!("{name} {:p} {rate}", Arc::as_ptr(effect)), inputs, outputs)
            }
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
            End::Param { node, param, amount } => {
                End::Param { node: ids[node.as_str()].clone(), param: *param, amount: *amount }
            }
        };
        let place = match &to {
            End::Input(node, input) => format!("{node} {input}"),
            End::Param { node, param, .. } => format!("{node} param {param}"),
        };
        let channels = resolved.nodes[&from.0].outputs[from.1];
        resolved.edges.insert(
            format!("{name}: {} {} to {place}", from.0, from.1),
            ResolvedEdge { name: name.clone(), from, to, channels },
        );
    }
    Ok(resolved)
}
