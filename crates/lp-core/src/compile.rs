//! From the patch to what the graph computes and which devices it needs.

use crate::document::{find_param, path};
use crate::kinds::{APP_IN, APP_OUT, HARDWARE_IN, HARDWARE_OUT, Kinds};
use lp_graph::{Edge, Effect, End, Io, Node, Processor, Values, What, Wiring};
use lp_protocol::{Block, BlockId, DeviceDirection, Direction, Param, Patch, Port, Target};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

/// Channels that a block shares with the world outside of the patch.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Endpoint {
    /// A device of our own, which other apps see. `Input`: they play into it.
    Own { direction: DeviceDirection, name: String, channels: usize },
    /// `device` is empty for the system's default. Channels count from 0.
    Hardware { direction: DeviceDirection, device: String, channels: Vec<usize> },
}

impl Endpoint {
    pub fn direction(&self) -> DeviceDirection {
        match self {
            Self::Own { direction, .. } | Self::Hardware { direction, .. } => *direction,
        }
    }
    pub fn channels(&self) -> usize {
        match self {
            Self::Own { channels, .. } => *channels,
            Self::Hardware { channels, .. } => channels.len(),
        }
    }
}

/// The effects in use. Each block and module keeps its own as long as it is there.
#[derive(Clone)]
pub struct Effects {
    used: HashMap<(String, usize), Arc<dyn Effect>>,
    through: Arc<dyn Effect>,
}

impl Default for Effects {
    fn default() -> Self {
        Self { used: HashMap::new(), through: Arc::new(Through) }
    }
}

#[derive(Default)]
pub struct Compiled {
    pub wiring: Wiring,
    /// Which node of the wiring stands for which endpoint.
    pub endpoints: BTreeMap<String, (BlockId, Endpoint)>,
    /// Has to run also when no app plays or records, because sound goes from
    /// hardware to hardware.
    pub awake: bool,
}

/// Every kind and path in the patch has been checked when it was edited.
/// `place` gives an endpoint its first channel, or none if there is no room.
pub fn compile(
    patch: &Patch,
    kinds: &Kinds,
    effects: &mut Effects,
    mut place: impl FnMut(&str, &Endpoint) -> Option<usize>,
) -> Compiled {
    let mut wiring = Wiring::default();
    let mut endpoints = BTreeMap::new();
    let mut nodes_of: HashMap<&str, String> = HashMap::new();
    let mut in_use: BTreeSet<(String, usize)> = BTreeSet::new();
    let own = own_names(patch);
    let through = effects.through.clone();
    for (id, block) in &patch.blocks {
        if let Some(endpoint) = endpoint(block, own.get(id)) {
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
                endpoints.insert(node, (id.clone(), endpoint));
            }
            continue;
        }
        let (Some(kind), Some(code)) = (kinds.get(&block.kind), kinds.effect(&block.kind)) else { continue };
        let mut effect = |node: &str, strips: usize, code: &dyn crate::kinds::KindOf| {
            let key = (node.to_string(), strips);
            in_use.insert(key.clone());
            effects.used.entry(key).or_insert_with(|| code.effect(strips)).clone()
        };
        let mut params: Vec<f32> = kind.params.iter().map(|p| travel(block, &p.id, p)).collect();
        nodes_of.insert(id, id.clone());
        for (index, strip) in block.strips.iter().enumerate() {
            let Some(strip_kind) = &kind.strip else { break };
            let at = format!("strip.{}", strip.id);
            params.extend(strip_kind.params.iter().map(|p| travel(block, &format!("{at}/{}", p.id), p)));
            // Cables end at a node of the strip's own, then come the modules.
            let mut last = format!("{id}/{at}");
            wiring.nodes.insert(last.clone(), Node { what: What::Effect(through.clone()), params: vec![] });
            for module in &block.modules {
                let Some(code) = kinds.effect(&module.kind) else { continue };
                let at = format!("{at}/mod.{}", module.id);
                let node = format!("{id}/{at}");
                let kind = code.kind();
                let params = kind.params.iter().map(|p| travel(block, &format!("{at}/{}", p.id), p)).collect();
                wiring.nodes.insert(node.clone(), Node { what: What::Effect(effect(&node, 0, code)), params });
                wiring.edges.insert(format!("into {node}"), edge(&last, 0, &node, 0));
                last = node;
            }
            let input = inputs(&kind.ports) + index * inputs(&strip_kind.ports);
            wiring.edges.insert(format!("out of {id}/{at}"), edge(&last, 0, id, input));
        }
        let what = What::Effect(effect(id, block.strips.len(), code));
        wiring.nodes.insert(id.clone(), Node { what, params });
    }
    for (id, cable) in &patch.cables {
        let (Some(from), Some(to)) =
            (nodes_of.get(cable.from.block.as_str()), nodes_of.get(cable.to.block()))
        else {
            continue;
        };
        let Some(output) = port(patch, kinds, &cable.from.block, &cable.from.port) else { continue };
        let to = match &cable.to {
            Target::Jack(jack) => {
                let place = path(&jack.port);
                let Some(input) = port(patch, kinds, &jack.block, &jack.port) else { continue };
                match place.strip {
                    Some(strip) if is_first(patch, kinds, &jack.block, place.name) => {
                        End::Input(format!("{to}/strip.{strip}"), 0)
                    }
                    _ => End::Input(to.clone(), input),
                }
            }
            Target::Param { block, param } => {
                let Some((node, param)) = param_place(patch, kinds, block, param) else { continue };
                End::Param { node, param, amount: cable.amount.unwrap_or(1.0) as f32 }
            }
        };
        wiring.edges.insert(cable_edge(id), Edge { from: (from.clone(), output), to });
    }
    effects.used.retain(|key, _| in_use.contains(key));
    let awake = awake(&wiring, &endpoints);
    Compiled { wiring, endpoints, awake }
}

/// What a cable is called in the wiring.
pub fn cable_edge(cable: &str) -> String {
    format!("cable {cable}")
}

/// The node and the place of a parameter in the wiring.
pub fn param_place(patch: &Patch, kinds: &Kinds, id: &str, text: &str) -> Option<(String, usize)> {
    let block = patch.blocks.get(id)?;
    find_param(kinds, block, text)?;
    let place = path(text);
    let kind = kinds.get(&block.kind)?;
    let of = |params: &[Param]| params.iter().position(|p| p.id == place.name);
    Some(match (place.strip, place.module) {
        (Some(strip), Some(module)) => {
            let kind = &block.modules.iter().find(|m| m.id == module)?.kind;
            (format!("{id}/strip.{strip}/mod.{module}"), of(&kinds.get(kind)?.params)?)
        }
        (Some(strip), None) => {
            let index = block.strips.iter().position(|s| s.id == strip)?;
            let params = &kind.strip.as_ref()?.params;
            (id.into(), kind.params.len() + index * params.len() + of(params)?)
        }
        _ => (id.into(), of(&kind.params)?),
    })
}

/// How far a parameter is turned.
pub fn travel(block: &Block, text: &str, spec: &Param) -> f32 {
    spec.to_travel(block.params.get(text).copied().unwrap_or(spec.default)) as f32
}

fn edge(from: &str, output: usize, to: &str, input: usize) -> Edge {
    Edge { from: (from.into(), output), to: End::Input(to.into(), input) }
}

fn inputs(ports: &[Port]) -> usize {
    ports.iter().filter(|p| p.direction == Direction::In).count()
}

/// Counted among the inputs or among the outputs of the block's node.
fn port(patch: &Patch, kinds: &Kinds, id: &str, text: &str) -> Option<usize> {
    let block = patch.blocks.get(id)?;
    let kind = kinds.get(&block.kind)?;
    let place = path(text);
    let count = |ports: &[Port], direction| ports.iter().filter(|p| p.direction == direction).count();
    let find = |ports: &[Port]| {
        let port = ports.iter().find(|p| p.id == place.name)?;
        let index = ports.iter().filter(|p| p.direction == port.direction).position(|p| p.id == port.id)?;
        Some((port.direction, index))
    };
    match place.strip {
        None => find(&kind.ports).map(|(_, index)| index),
        Some(strip) => {
            let strip = block.strips.iter().position(|s| s.id == strip)?;
            let ports = &kind.strip.as_ref()?.ports;
            let (direction, index) = find(ports)?;
            Some(count(&kind.ports, direction) + strip * count(ports, direction) + index)
        }
    }
}

/// Whether a port of a strip is the one in front of the modules.
fn is_first(patch: &Patch, kinds: &Kinds, id: &str, name: &str) -> bool {
    let strip = patch.blocks.get(id).and_then(|b| kinds.get(&b.kind)).and_then(|k| k.strip.as_ref());
    strip.and_then(|s| s.ports.iter().find(|p| p.direction == Direction::In)).is_some_and(|p| p.id == name)
}

pub fn is_endpoint(block: &Block) -> bool {
    [APP_IN, APP_OUT, HARDWARE_IN, HARDWARE_OUT].contains(&block.kind.as_str())
}

fn endpoint(block: &Block, own_name: Option<&String>) -> Option<Endpoint> {
    let direction = match block.kind.as_str() {
        APP_IN | HARDWARE_IN => DeviceDirection::Input,
        APP_OUT | HARDWARE_OUT => DeviceDirection::Output,
        _ => return None,
    };
    let config = |key: &str| block.config.get(key);
    Some(match own_name {
        Some(name) => {
            let channels = config("channels").and_then(|v| v.as_u64()).unwrap_or(2);
            Endpoint::Own { direction, name: name.clone(), channels: channels.clamp(1, 8) as usize }
        }
        None => {
            // People count channels from 1, as they are printed on the device.
            let channels = config("channels").and_then(|v| v.as_array()).map_or(vec![0, 1], |list| {
                let list = list.iter().filter_map(|v| v.as_u64()).filter(|c| *c > 0);
                list.map(|c| c as usize - 1).take(lp_graph::MAX_CHANNELS).collect()
            });
            if channels.is_empty() {
                return None;
            }
            let device = config("device").and_then(|v| v.as_str()).unwrap_or_default().into();
            Endpoint::Hardware { direction, device, channels }
        }
    })
}

/// What other apps see. The name of the block, and a number behind it if
/// another one in the same list is called that already.
fn own_names(patch: &Patch) -> HashMap<&String, String> {
    let mut names = HashMap::new();
    let mut taken = BTreeSet::new();
    for (id, block) in &patch.blocks {
        if block.kind != APP_IN && block.kind != APP_OUT {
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

/// Whether hardware that nobody else listens to is heard on other hardware.
fn awake(wiring: &Wiring, endpoints: &BTreeMap<String, (BlockId, Endpoint)>) -> bool {
    let hardware = |node: &str, wanted: DeviceDirection| match endpoints.get(node) {
        Some((_, Endpoint::Hardware { direction, .. })) => *direction == wanted,
        _ => false,
    };
    let mut before = BTreeSet::new();
    let mut next: Vec<&str> =
        endpoints.keys().map(String::as_str).filter(|node| hardware(node, DeviceDirection::Output)).collect();
    while let Some(node) = next.pop() {
        for edge in wiring.edges.values() {
            let (End::Input(to, _) | End::Param { node: to, .. }) = &edge.to;
            if to == node && before.insert(edge.from.0.as_str()) {
                next.push(&edge.from.0);
            }
        }
    }
    before.into_iter().any(|node| hardware(node, DeviceDirection::Input))
}

/// Where the cables of a strip end. Always neutral, so it only passes on.
struct Through;

impl Effect for Through {
    fn params(&self) -> &[Param] {
        &[]
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        1
    }
    fn build(&self, _: f32, _: &[usize]) -> Box<dyn Processor> {
        Box::new(Self)
    }
}

impl Processor for Through {
    fn process(&mut self, _: &mut Io, _: &Values) {}
    fn is_neutral(&self, _: &Values) -> bool {
        true
    }
}
