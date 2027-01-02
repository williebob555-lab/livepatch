//! From the patch to what the graph computes and which devices it needs.

use crate::document::{find_param, path};
use crate::blocks::{clock::CLOCK, display::DISPLAY, keypad::KEYPAD, logic::LOGIC, midi_out::MIDI_OUT, sampler::SAMPLER, sequencer::SEQUENCER};
use crate::names::Names;
use crate::samples::Held;
use crate::blocks::panner::{PANNER, Plan};
use crate::blocks::roll::Paper;
use crate::blocks::speakers::SPEAKERS;
use crate::kinds::{APP_IN, APP_OUT, GROUP, HARDWARE_IN, HARDWARE_OUT, Kinds, group_jack};
use crate::midi::{APPS, APPS_PORT, NOBODY, KEYBOARD, KEYBOARD_PORTS, MIDI_IN, MIDI_JACK, keyboard_of, port_of};
use lp_graph::{Edge, Effect, End, Io, Node, Processor, Sway, Values, What, Wiring};
use lp_protocol::*;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

/// A channel that leads nowhere, for one of a cable that is not plugged in on the device.
pub const NOWHERE: usize = usize::MAX;

/// Channels that a block shares with the world outside of the patch.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Endpoint {
    /// A device of our own, which other apps see. `Input`: they play into it.
    /// `name` is for apps, see [`Names`]. People see the title.
    Own { direction: DeviceDirection, name: String, channels: usize },
    /// `device` is empty for the system's default. Channels count from 0.
    Hardware { direction: DeviceDirection, device: String, channels: Vec<usize> },
    /// The sockets of an app that has some of its own, such as a DAW with ASIO.
    /// `Input`: what the app plays. Channels count from 0.
    App { direction: DeviceDirection, app: String, channels: Vec<usize> },
}

impl Endpoint {
    pub fn direction(&self) -> DeviceDirection {
        match self {
            Self::Own { direction, .. } | Self::Hardware { direction, .. } | Self::App { direction, .. } => *direction,
        }
    }
    pub fn channels(&self) -> usize {
        match self {
            Self::Own { channels, .. } => *channels,
            Self::Hardware { channels, .. } | Self::App { channels, .. } => channels.len(),
        }
    }
}

/// The effects in use. Each block and module keeps its own as long as it is there.
#[derive(Clone)]
pub struct Effects {
    used: HashMap<String, Arc<dyn Effect>>,
    through: Arc<dyn Effect>,
    through_midi: Arc<dyn Effect>,
}

impl Default for Effects {
    fn default() -> Self {
        Self { used: HashMap::new(), through: Arc::new(Through { midi: false }), through_midi: Arc::new(Through { midi: true }) }
    }
}

impl Effects {
    /// What the sampler with this id has in it.
    pub fn held(&self, patch: &Patch, id: &str, block: &Block) -> Option<&Held> {
        self.used.get(&main_node(patch, id, block))?.holds()?.downcast_ref()
    }
    /// The same for a Piano Roll.
    pub fn paper(&self, patch: &Patch, id: &str, block: &Block) -> Option<&Paper> {
        self.used.get(&main_node(patch, id, block))?.holds()?.downcast_ref()
    }
}

#[derive(Default)]
pub struct Compiled {
    pub wiring: Wiring,
    /// Which node of the wiring stands for which endpoint.
    pub endpoints: BTreeMap<String, (BlockId, Endpoint)>,
    /// What people see as the name of our own devices, by the same nodes.
    pub titles: BTreeMap<String, String>,
    /// Endpoints that are linked to another one without us in between, by their nodes.
    pub direct: BTreeMap<String, Endpoint>,
    /// The keyboard at each MIDI port of ours, empty for any.
    pub keyboards: Vec<String>,
    /// Has to run also when no app plays or records, because sound goes from
    /// hardware or a synth to hardware.
    pub awake: bool,
    /// Has to run while somebody has a window open, because there is something to see in it.
    pub shows: bool,
}

/// Every kind and path in the patch has been checked when it was edited.
/// `place` gives an endpoint its first channel, or none if there is no room.
pub fn compile(
    patch: &Patch,
    kinds: &Kinds,
    names: &Names,
    effects: &mut Effects,
    mut place: impl FnMut(&str, &Endpoint) -> Option<usize>,
) -> Compiled {
    let mut wiring = Wiring::default();
    let mut endpoints = BTreeMap::new();
    let mut titles = BTreeMap::new();
    // For each strip of a block, the node that its sound leaves its modules from.
    let mut behind_modules = HashMap::new();
    let mut nodes_of: HashMap<&str, String> = HashMap::new();
    let mut in_use: BTreeSet<String> = BTreeSet::new();
    let mut keyboards: Vec<String> = Vec::new();
    let mut sources = BTreeSet::new();
    // Notes go to an instrument also when nothing sounds here.
    let mut notes = BTreeSet::new();
    let mut shows = false;
    let own = own_names(patch);
    let through = effects.through.clone();
    for (id, block) in &patch.blocks {
        let title = own.get(id);
        if let Some(endpoint) = endpoint(block, title.map(|title| names.of(&block.kind, title))) {
            // Another device is another node, so that the graph fades between them.
            let node = format!("{id} {endpoint:?}");
            if let Some(first) = place(&node, &endpoint) {
                let channels = endpoint.channels();
                let what = match endpoint.direction() {
                    DeviceDirection::Input => What::Capture { first, channels },
                    DeviceDirection::Output => What::Playback { first, channels },
                };
                wiring.nodes.insert(node.clone(), Node { what, params: vec![] });
                nodes_of.insert(id, node.clone());
                titles.extend(title.map(|title| (node.clone(), title.clone())));
                endpoints.insert(node, (id.clone(), endpoint));
            }
            continue;
        }
        if let Some((_, signal)) = group_jack(&block.kind) {
            let through = if signal == Signal::Midi { &effects.through_midi } else { &through };
            let node = main_node(patch, id, block);
            wiring.nodes.insert(node.clone(), Node { what: What::Effect(through.clone()), params: vec![] });
            nodes_of.insert(id, node);
            continue;
        }
        let (Some(kind), Some(code)) = (kinds.get(&block.kind), kinds.effect(&block.kind)) else { continue };
        let mut effect = |node: &str, new: &dyn Fn() -> Arc<dyn Effect>| {
            in_use.insert(node.to_string());
            effects.used.entry(node.to_string()).or_insert_with(new).clone()
        };
        let main = main_node(patch, id, block);
        let entry = code.entry();
        nodes_of.insert(id, main.clone());
        shows |= code.shows();
        if code.sounds_alone() {
            sources.insert(main.clone());
        }
        if block.kind == MIDI_OUT {
            let port = format!("{id} port");
            wiring.nodes.insert(port.clone(), Node { what: What::MidiOut { port: port_of(id) }, params: vec![] });
            wiring.edges.insert(format!("port of {id}"), Edge { from: (main.clone(), 0), to: End::Midi(port.clone(), 0), may_lag: false });
            notes.insert(main.clone());
        }
        let mut listens = |port: usize, from: String| {
            wiring.nodes.insert(from.clone(), Node { what: What::MidiIn { port }, params: vec![] });
            wiring.edges.insert(format!("keys of {id}"), Edge { from: (from, 0), to: End::Midi(main.clone(), 0), may_lag: false });
        };
        if [KEYBOARD, KEYPAD, SAMPLER].contains(&block.kind.as_str()) {
            listens(port_of(id), format!("{id} keys"));
        }
        let cabled = |c: &Cable| matches!(&c.to, Target::Jack(jack) if jack.block == *id && jack.port == MIDI_JACK) && c.from.jack().is_some();
        // A clock follows an app, as long as nobody chose anything else.
        let wanted = if block.kind == CLOCK && !block.config.contains_key("keyboard") { APPS } else { keyboard_of(block) };
        if ![MIDI_IN, CLOCK].contains(&block.kind.as_str()) || wanted == NOBODY || patch.cables.values().any(cabled) {
        } else if wanted == APPS {
            listens(APPS_PORT, format!("{id} apps"));
        } else {
            let port = keyboards.iter().position(|k| k == wanted).unwrap_or(keyboards.len());
            if port < KEYBOARD_PORTS {
                if port == keyboards.len() {
                    keyboards.push(wanted.into());
                }
                listens(port, format!("{id} keyboard {port}"));
            }
        }
        for (index, strip) in block.strips.iter().enumerate() {
            let Some(strip_kind) = &kind.strip else { break };
            let at = format!("strip.{}", strip.id);
            // Cables end at a node of the strip's own, then come the modules.
            let mut last = strip_node(id, block, &strip.id);
            let first = match &entry {
                Some(entry) => Node {
                    params: entry.params().iter().map(|p| travel(block, &format!("{at}/{}", p.id), p)).collect(),
                    what: What::Effect(effect(&last, &|| entry.clone())),
                },
                None => Node { what: What::Effect(through.clone()), params: vec![] },
            };
            wiring.nodes.insert(last.clone(), first);
            for module in &block.modules {
                let Some(code) = kinds.effect(&module.kind) else { continue };
                let at = format!("{at}/mod.{}", module.id);
                let node = module_node(id, &strip.id, module);
                let kind = code.kind();
                let params = kind.params.iter().map(|p| travel(block, &format!("{at}/{}", p.id), p)).collect();
                wiring.nodes.insert(node.clone(), Node { what: What::Effect(effect(&node, &|| code.effect(&[], &[]))), params });
                wiring.edges.insert(format!("into {node}"), edge(&last, 0, &node, 0));
                last = node;
            }
            behind_modules.insert((id.as_str(), strip.id.as_str()), last.clone());
            let input = inputs(&kind.ports) + index * inputs(&strip_kind.ports);
            wiring.taps.insert(tap(id, &at), (last.clone(), 0));
            wiring.edges.insert(format!("out of {id}/{at}"), edge(&last, 0, &main, input));
        }
        for mix in &block.mixes {
            let at = format!("mix.{}", mix.id);
            let first = kind.mix.as_ref().and_then(|m| m.ports.iter().find(|p| p.direction == Direction::Out));
            if let Some((output, _)) = first.and_then(|p| port(patch, kinds, id, &format!("{at}/{}", p.id))) {
                wiring.taps.insert(tap(id, &at), (main.clone(), output));
            }
        }
        let params = main_params(kind, block, entry.as_deref());
        let params = params.iter().map(|(text, spec)| travel(block, text, spec)).collect();
        let what = What::Effect(effect(&main, &|| code.effect(&block.strips, speakers_for(patch, id, block))));
        wiring.nodes.insert(main, Node { what, params });
    }
    // Each wireless channel with a sender and a receiver is a node: all of the
    // former go into it, and all of the latter get what comes out.
    let on_air = |sends: bool| -> BTreeSet<u32> {
        let at = patch.cables.values().filter(|c| if sends { c.from.jack().is_some() } else { c.to.block().is_some() });
        at.filter_map(|c| c.wireless).collect()
    };
    let air: BTreeSet<u32> = on_air(true).intersection(&on_air(false)).copied().collect();
    for channel in &air {
        let what = What::Effect(through.clone());
        wiring.nodes.insert(air_node(*channel), Node { what, params: vec![] });
    }
    for (id, cable) in &patch.cables {
        let heard = cable.wireless.filter(|channel| air.contains(channel)).map(air_node);
        if let (Some(air), Target::Jack(_) | Target::Param { .. }) = (&heard, &cable.to) {
            if let Some(to) = end(patch, kinds, &nodes_of, cable) {
                wiring.edges.insert(cable_edge(id), Edge { from: (air.clone(), 0), to, may_lag: true });
            }
            continue;
        }
        let Some(jack) = cable.from.jack().map(|jack| inner(patch, jack)) else { continue };
        let Some(from) = nodes_of.get(jack.0) else { continue };
        let Some((output, signal)) = port(patch, kinds, jack.0, jack.1) else { continue };
        let of_strip = path(jack.1).strip.and_then(|strip| behind_modules.get(&(jack.0, strip)));
        let from = (of_strip.unwrap_or(from).clone(), output);
        let to = match &cable.to {
            Target::Loose(_) => match heard {
                Some(air) if signal != Signal::Midi => End::Input(air, 0),
                _ => {
                    // It leads nowhere, but shows what is in it.
                    if signal != Signal::Midi {
                        wiring.taps.insert(cable_edge(id), from);
                    }
                    continue;
                }
            },
            _ => {
                let Some(to) = end(patch, kinds, &nodes_of, cable) else { continue };
                to
            }
        };
        wiring.edges.insert(cable_edge(id), Edge { from, to, may_lag: true });
    }
    effects.used.retain(|key, _| in_use.contains(key));
    follow_rooms(patch, kinds, effects);
    let awake = awake(&wiring, &endpoints, &sources) || wiring.edges.values().any(|edge| notes.contains(edge.to.node()));
    let direct = direct(patch, &wiring, &endpoints);
    Compiled { wiring, endpoints, titles, direct, keyboards, awake, shows }
}

/// Where a single cable leads right from hardware to an app's sockets, or from
/// those to hardware, and `direct` is set on the app's block. The graph shows what
/// is in that cable, but the sound does not wait for it: with an app that gets
/// sound from us and also gives us some, one of the two ways takes a cycle longer.
fn direct(patch: &Patch, wiring: &Wiring, endpoints: &BTreeMap<String, (BlockId, Endpoint)>) -> BTreeMap<String, Endpoint> {
    let wanted = |id: &BlockId| patch.blocks[id].config.get("direct").and_then(|v| v.as_bool()) == Some(true);
    let mut all = BTreeMap::new();
    for (node, (to_id, to)) in endpoints {
        let mut into = wiring.edges.values().filter(|edge| edge.to.node() == node);
        let (Some(edge), None) = (into.next(), into.next()) else { continue };
        let Some((from_id, from)) = endpoints.get(&edge.from.0) else { continue };
        let app = match (from, to) {
            (Endpoint::Hardware { .. }, Endpoint::App { .. }) => to_id,
            (Endpoint::App { .. }, Endpoint::Hardware { .. }) => from_id,
            _ => continue,
        };
        if wanted(app) && (from.channels() == to.channels() || from.channels() == 1) {
            all.insert(node.clone(), from.clone());
        }
    }
    all
}

/// Where a cable ends in the wiring, unless its end is loose.
fn end(patch: &Patch, kinds: &Kinds, nodes_of: &HashMap<&str, String>, cable: &Cable) -> Option<End> {
    match &cable.to {
        Target::Jack(jack) => input(patch, kinds, nodes_of, jack),
        Target::Param { block, param } => {
            let (node, index) = param_place(patch, kinds, block, param)?;
            Some(End::Param { node, param: index, sway: sway(patch, kinds, cable) })
        }
        Target::Loose(_) => None,
    }
}

/// Where a cable into this jack ends in the wiring.
fn input(patch: &Patch, kinds: &Kinds, nodes_of: &HashMap<&str, String>, jack: &Jack) -> Option<End> {
    let (block, text) = inner(patch, jack);
    let place = path(text);
    let to = nodes_of.get(block)?;
    Some(match (port(patch, kinds, block, text)?, place.strip) {
        ((input, Signal::Midi), _) => End::Midi(to.clone(), input),
        (_, Some(strip)) if is_first(patch, kinds, block, place.name) => {
            End::Input(strip_node(block, &patch.blocks[block], strip), 0)
        }
        ((input, _), _) => End::Input(to.clone(), input),
    })
}

/// The block and port that a jack really is. That of a group is a block in it.
fn inner<'a>(patch: &Patch, jack: &'a Jack) -> (&'a str, &'a str) {
    match patch.blocks.get(&jack.block) {
        Some(block) if block.kind == GROUP => {
            let kind = patch.blocks.get(&jack.port).map_or("", |b| &b.kind);
            let inside = group_jack(kind).is_some_and(|(direction, _)| direction == Direction::In);
            // The side that is not in the group. It has no port of its own, and
            // is the same place in the wiring.
            (&jack.port, if inside { "in" } else { "out" })
        }
        _ => (&jack.block, &jack.port),
    }
}

/// How far CV of 1 (10 V) would move a switch: a little over half of its travel for each volt.
const SWITCHED: f32 = 5.05;

/// How the CV of a cable moves the parameter at its end.
pub fn sway(patch: &Patch, kinds: &Kinds, cable: &Cable) -> Sway {
    let mut amount = cable.amount.unwrap_or(1.0) as f32;
    let spec = match &cable.to {
        Target::Param { block, param } => patch.blocks.get(block).and_then(|b| find_param(kinds, b, param)),
        _ => None,
    };
    let limit = |value: Option<f64>, none: f32| match (spec, value) {
        (Some(spec), Some(value)) => spec.to_travel(value) as f32,
        _ => none,
    };
    // A switch turns at half of its travel. Any amount gets it there with 1 V, as for a gate.
    if spec.is_some_and(|spec| spec.unit == Unit::Switch) && amount != 0.0 {
        amount = SWITCHED.copysign(amount);
    }
    let only = cable.only.filter(|_| spec.is_none_or(|spec| spec.unit != Unit::Switch));
    let free = Sway::by(amount);
    Sway { amount, lowest: limit(cable.lowest, free.lowest), highest: limit(cable.highest, free.highest), only }
}

/// What a cable is called in the wiring.
pub fn cable_edge(cable: &str) -> String {
    format!("cable {cable}")
}

/// What a wireless channel is called in the wiring. No block's node is called
/// like this, because no kind is a number.
fn air_node(channel: u32) -> String {
    format!("wireless {channel}")
}

/// What the level of a strip or a mix is called in the wiring.
pub fn tap(block: &str, path: &str) -> String {
    format!("level {block}/{path}")
}

/// The kinds besides those with a place in a mixer that say something about
/// their work.
const SAYS: [&str; 12] = [KEYBOARD, SEQUENCER, LOGIC, KEYPAD, DISPLAY, "maths", "plaits", "clouds", "pamela", "follower", "beat", "quantizer"];

/// Every effect that can say something about its work, with its node.
pub fn readings(patch: &Patch, kinds: &Kinds) -> Vec<(Reading, String)> {
    let mut all = Vec::new();
    for (id, block) in &patch.blocks {
        if kinds.get(&block.kind).is_some_and(|k| k.as_module || SAYS.contains(&k.id.as_str())) {
            all.push((Reading { block: id.clone(), path: String::new() }, main_node(patch, id, block)));
        }
        for strip in &block.strips {
            for module in &block.modules {
                let path = format!("strip.{}/mod.{}", strip.id, module.id);
                all.push((Reading { block: id.clone(), path }, module_node(id, &strip.id, module)));
            }
        }
    }
    all
}

/// Every block that has a picture of what it holds, with its node.
pub fn traces(patch: &Patch, kinds: &Kinds) -> Vec<(Trace, String)> {
    let of = |id: &str, block: &Block| kinds.effect(&block.kind).map_or(0, |code| code.effect(&block.strips, speakers_for(patch, id, block)).trace());
    let all = patch.blocks.iter().map(|(id, block)| (Trace { block: id.clone(), count: of(id, block) as u32 }, main_node(patch, id, block)));
    all.filter(|(trace, _)| trace.count > 0).collect()
}

/// The kind is part of every name. Another patch can have something else under
/// the same id, and it must not go on with the effect that was there.
fn strip_node(id: &str, block: &Block, strip: &str) -> String {
    format!("{id}/strip.{strip} {}", block.kind)
}

fn module_node(id: &str, strip: &str, module: &Module) -> String {
    format!("{id}/strip.{strip}/mod.{} {}", module.id, module.kind)
}

/// The node that computes a block, apart from what its strips have of their own.
///
/// Strips and mixes are part of the name. With another strip, or in another
/// order, it is another node with parameters of its own, and the graph fades
/// between the two. A muted microphone then stays muted all the way. The same
/// goes for the channels of a mix, and for where a strip goes in it.
fn main_node(patch: &Patch, id: &str, block: &Block) -> String {
    let kind = &block.kind;
    // With another keyboard it begins anew, so that no key of the one before stays down.
    if [MIDI_IN, CLOCK].contains(&kind.as_str()) {
        return format!("{id} {kind} {}", keyboard_of(block));
    }
    // With other speakers it has another number of channels.
    if let Some((room, speakers)) = room_of(patch, id, block) {
        let speakers: Vec<_> = speakers.mixes.iter().map(|m| m.id.as_str()).collect();
        return format!("{id} {kind} {room} [{}]", speakers.join(" "));
    }
    if block.strips.is_empty() && block.mixes.is_empty() {
        return format!("{id} {kind}");
    }
    let strip = |s: &Strip| if s.routes.is_empty() { s.id.clone() } else { format!("{}{:?}", s.id, s.routes) };
    let mix = |m: &Mix| if m.channels == 2 { m.id.clone() } else { format!("{}:{}", m.id, m.channels) };
    let strips: Vec<_> = block.strips.iter().map(strip).collect();
    let mixes: Vec<_> = block.mixes.iter().map(mix).collect();
    format!("{id} {kind} [{}][{}]", strips.join(" "), mixes.join(" "))
}

/// The Speakers that a Panner plays on: those that its cable leads to, or else the first ones.
pub fn room_of<'a>(patch: &'a Patch, id: &str, block: &Block) -> Option<(&'a BlockId, &'a Block)> {
    if block.kind != PANNER {
        return None;
    }
    let speakers = |id: &BlockId| patch.blocks.get_key_value(id).filter(|(_, block)| block.kind == SPEAKERS);
    let mut out = patch.cables.values().filter(|c| c.from.jack().is_some_and(|jack| jack.block == id));
    out.find_map(|c| speakers(&c.to.block()?.into())).or_else(|| patch.blocks.iter().find(|(_, block)| block.kind == SPEAKERS))
}

/// The mixes that the code of a block is for: its own, or the speakers that it plays on.
fn speakers_for<'a>(patch: &'a Patch, id: &str, block: &'a Block) -> &'a [Mix] {
    room_of(patch, id, block).map_or(&block.mixes, |(_, room)| &room.mixes)
}

/// Tells every Panner where its speakers are.
pub fn follow_rooms(patch: &Patch, kinds: &Kinds, effects: &Effects) {
    for (id, block) in patch.blocks.iter().filter(|(_, block)| block.kind == PANNER) {
        let Some((_, room)) = room_of(patch, id, block) else { continue };
        let plan = effects.used.get(&main_node(patch, id, block)).and_then(|effect| effect.holds()?.downcast_ref::<Plan>());
        let Some(plan) = plan else { continue };
        let value = |path: &str| {
            let value = room.params.get(path).copied().or_else(|| find_param(kinds, room, path).map(|p| p.default));
            value.unwrap_or_default() as f32
        };
        for (to, name) in plan.room.iter().zip(["width", "depth", "height", "ear"]) {
            to.store(value(name));
        }
        for (to, mix) in plan.speakers.iter().zip(&room.mixes) {
            for (to, name) in to.iter().zip(["x", "y", "z", "sub"]) {
                to.store(value(&format!("mix.{}/{name}", mix.id)));
            }
        }
    }
}

/// The path of every parameter of a block's main node, in the order of
/// [`crate::kinds::KindOf::effect`].
fn main_params<'a>(kind: &'a Kind, block: &Block, entry: Option<&dyn Effect>) -> Vec<(String, &'a Param)> {
    let at_entry = |p: &Param| entry.is_some_and(|e| e.params().iter().any(|q| q.id == p.id));
    let mut all: Vec<_> = kind.params.iter().map(|p| (p.id.clone(), p)).collect();
    for strip in &block.strips {
        let own = kind.strip.iter().flat_map(|s| &s.params).filter(|p| !at_entry(p));
        all.extend(own.map(|p| (format!("strip.{}/{}", strip.id, p.id), p)));
        for mix in &block.mixes {
            let sends = kind.mix.iter().flat_map(|m| &m.sends);
            all.extend(sends.map(|p| (format!("strip.{}/mix.{}/{}", strip.id, mix.id, p.id), p)));
        }
    }
    for mix in &block.mixes {
        let own = kind.mix.iter().flat_map(|m| &m.params);
        all.extend(own.map(|p| (format!("mix.{}/{}", mix.id, p.id), p)));
    }
    all
}

/// The node and the place of a parameter in the wiring.
pub fn param_place(patch: &Patch, kinds: &Kinds, id: &str, text: &str) -> Option<(String, usize)> {
    let block = patch.blocks.get(id)?;
    find_param(kinds, block, text)?;
    let place = path(text);
    let kind = kinds.get(&block.kind)?;
    let of = |params: &[Param]| params.iter().position(|p| p.id == place.name);
    if let (Some(strip), Some(module)) = (place.strip, place.module) {
        let module = block.modules.iter().find(|m| m.id == module)?;
        return Some((module_node(id, strip, module), of(&kinds.get(&module.kind)?.params)?));
    }
    let entry = kinds.effect(&block.kind).and_then(|code| code.entry());
    if let (Some(strip), None, Some(index)) = (place.strip, place.mix, entry.as_ref().and_then(|e| of(e.params()))) {
        return Some((strip_node(id, block, strip), index));
    }
    let index = main_params(kind, block, entry.as_deref()).iter().position(|(path, _)| path == text)?;
    Some((main_node(patch, id, block), index))
}

/// How far a parameter is turned.
pub fn travel(block: &Block, text: &str, spec: &Param) -> f32 {
    spec.to_travel(block.params.get(text).copied().unwrap_or(spec.default)) as f32
}

fn edge(from: &str, output: usize, to: &str, input: usize) -> Edge {
    Edge { from: (from.into(), output), to: End::Input(to.into(), input), may_lag: false }
}

/// For sound and CV.
fn inputs(ports: &[Port]) -> usize {
    ports.iter().filter(|p| p.direction == Direction::In && p.signal != Signal::Midi).count()
}

/// Counted among the inputs or among the outputs of the block's node, with
/// those for MIDI apart from the others.
fn port(patch: &Patch, kinds: &Kinds, id: &str, text: &str) -> Option<(usize, Signal)> {
    let block = patch.blocks.get(id)?;
    if let Some((_, signal)) = group_jack(&block.kind) {
        return Some((0, signal));
    }
    let kind = kinds.get(&block.kind)?;
    let place = path(text);
    let alike = |a: &Port, b: &Port| {
        a.direction == b.direction && (a.signal == Signal::Midi) == (b.signal == Signal::Midi)
    };
    let count = |ports: &[Port], like: &Port| ports.iter().filter(|p| alike(p, like)).count();
    let find = |ports: &[Port]| {
        let port = ports.iter().find(|p| p.id == place.name)?;
        let index = ports.iter().filter(|p| alike(p, port)).position(|p| p.id == port.id)?;
        Some((port.clone(), index))
    };
    let no_ports = Vec::new();
    let of_strip = kind.strip.as_ref().map_or(&no_ports, |s| &s.ports);
    let of_mix = kind.mix.as_ref().map_or(&no_ports, |m| &m.ports);
    if let Some(strip) = place.strip {
        let strip = block.strips.iter().position(|s| s.id == strip)?;
        let (port, index) = find(of_strip)?;
        if port.direction == Direction::Out {
            return Some((index, port.signal));
        }
        return Some((count(&kind.ports, &port) + strip * count(of_strip, &port) + index, port.signal));
    }
    if let Some(mix) = place.mix {
        let mix = block.mixes.iter().position(|m| m.id == mix)?;
        let (port, index) = find(of_mix)?;
        let of_strips = if port.direction == Direction::In { block.strips.len() * count(of_strip, &port) } else { 0 };
        let before = count(&kind.ports, &port) + of_strips;
        return Some((before + mix * count(of_mix, &port) + index, port.signal));
    }
    find(&kind.ports).map(|(port, index)| (index, port.signal))
}

/// Whether a port of a strip is the one in front of the modules.
fn is_first(patch: &Patch, kinds: &Kinds, id: &str, name: &str) -> bool {
    let strip = patch.blocks.get(id).and_then(|b| kinds.get(&b.kind)).and_then(|k| k.strip.as_ref());
    strip.and_then(|s| s.ports.iter().find(|p| p.direction == Direction::In)).is_some_and(|p| p.id == name)
}

pub fn is_endpoint(block: &Block) -> bool {
    [APP_IN, APP_OUT, HARDWARE_IN, HARDWARE_OUT].contains(&block.kind.as_str())
}

fn endpoint(block: &Block, own_name: Option<String>) -> Option<Endpoint> {
    let direction = match block.kind.as_str() {
        APP_IN | HARDWARE_IN => DeviceDirection::Input,
        APP_OUT | HARDWARE_OUT => DeviceDirection::Output,
        _ => return None,
    };
    let config = |key: &str| block.config.get(key);
    // People count channels from 1, as they are printed on the device.
    let list = |key: &str| {
        config(key).and_then(|v| v.as_array()).map_or(vec![0, 1], |list| {
            let list = list.iter().filter_map(|v| v.as_u64()).filter(|c| *c > 0);
            list.map(|c| c as usize - 1).take(lp_graph::MAX_CHANNELS).collect()
        })
    };
    if let Some(app) = app_of(block) {
        let channels: Vec<usize> = list("appChannels");
        return (!channels.is_empty()).then(|| Endpoint::App { direction, app: app.into(), channels });
    }
    Some(match own_name {
        Some(name) => {
            let channels = config("channels").and_then(|v| v.as_u64()).unwrap_or(2);
            Endpoint::Own { direction, name, channels: channels.clamp(1, 8) as usize }
        }
        None => {
            let places = config("channels").and_then(|v| v.as_array()).map(|list| {
                let places = list.iter().filter_map(|v| v.as_u64()).map(|c| if c == 0 { NOWHERE } else { c as usize - 1 });
                places.take(lp_graph::MAX_CHANNELS).collect::<Vec<_>>()
            });
            let channels = places.unwrap_or(vec![0, 1]);
            if channels.iter().all(|c| *c == NOWHERE) {
                return None;
            }
            let device = config("device").and_then(|v| v.as_str()).unwrap_or_default().into();
            Endpoint::Hardware { direction, device, channels }
        }
    })
}

/// The app that an app block is plugged into, instead of being a device that
/// every app can pick.
fn app_of(block: &Block) -> Option<&str> {
    let app = block.config.get("app").and_then(|v| v.as_str()).filter(|app| !app.is_empty());
    app.filter(|_| block.kind == APP_IN || block.kind == APP_OUT)
}

/// What other apps see. The name of the block, and a number behind it if
/// another one in the same list is called that already.
pub fn own_names(patch: &Patch) -> HashMap<&String, String> {
    let mut names = HashMap::new();
    let mut taken = BTreeSet::new();
    for (id, block) in &patch.blocks {
        if (block.kind != APP_IN && block.kind != APP_OUT) || app_of(block).is_some() {
            continue;
        }
        let name = block.name.trim();
        let mut unique = name.to_string();
        let mut number = 2;
        while !taken.insert((&block.kind, unique.to_lowercase())) {
            unique = format!("{name} {number}");
            number += 1;
        }
        names.insert(id, unique);
    }
    names
}

/// Whether hardware that nobody else listens to, or something that sounds by
/// itself, is heard on hardware.
fn awake(wiring: &Wiring, endpoints: &BTreeMap<String, (BlockId, Endpoint)>, sources: &BTreeSet<String>) -> bool {
    let hardware = |node: &str, wanted: DeviceDirection| match endpoints.get(node) {
        Some((_, Endpoint::Hardware { direction, .. })) => *direction == wanted,
        _ => false,
    };
    let mut before = BTreeSet::new();
    let mut next: Vec<&str> =
        endpoints.keys().map(String::as_str).filter(|node| hardware(node, DeviceDirection::Output)).collect();
    while let Some(node) = next.pop() {
        for edge in wiring.edges.values() {
            if edge.to.node() == node && before.insert(edge.from.0.as_str()) {
                next.push(&edge.from.0);
            }
        }
    }
    before.into_iter().any(|node| hardware(node, DeviceDirection::Input) || sources.contains(node))
}

/// Where the cables of a strip end, and the jacks of a group. Always neutral, so
/// it only passes on.
struct Through {
    midi: bool,
}

impl Effect for Through {
    fn params(&self) -> &[Param] {
        &[]
    }
    fn inputs(&self) -> usize {
        usize::from(!self.midi)
    }
    fn outputs(&self) -> usize {
        usize::from(!self.midi)
    }
    fn midi_inputs(&self) -> usize {
        usize::from(self.midi)
    }
    fn midi_outputs(&self) -> usize {
        usize::from(self.midi)
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Passing)
    }
}

struct Passing;

impl Processor for Passing {
    fn process(&mut self, _: &mut Io, _: &Values) {}
    fn is_neutral(&self, _: &Values) -> bool {
        true
    }
}
