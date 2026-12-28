//! The connection to PipeWire: one node with all of LivePatch's channels, the
//! devices that other apps see, and the links between them and the hardware.
//!
//! Everything here runs on the main thread, except [`process`]. PipeWire's
//! callbacks only put an [`Event`] into a queue, so none of them runs into the
//! middle of something else.

use crate::compile::Endpoint;
use lp_graph::Renderer;
use lp_protocol::{Device, DeviceDirection, Settings};
use pipewire as pw;
use pw::link::LinkState;
use pw::properties::PropertiesBox;
use pw::proxy::{ProxyListener, ProxyT};
use pw::registry::GlobalObject;
use pw::types::ObjectType;
use std::cell::UnsafeCell;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::time::{Duration, Instant};

/// How many channels our node has at first in each direction. One that is not
/// connected costs next to nothing. Adding some interrupts the sound for a moment.
const PORTS: usize = 64;
pub const MOST_PORTS: usize = 512;

/// How long a link may take until it can carry sound.
pub const PATIENCE: Duration = Duration::from_secs(1);

/// The node names of our own devices begin with this.
const OWN: &str = "livepatch.";

pub enum Event {
    Global(GlobalObject<PropertiesBox>),
    Gone(u32),
    /// From PipeWire's metadata: the node name of a default device. `chosen`: the
    /// one that somebody picked, which may not be there. Else the one in use.
    Default { direction: DeviceDirection, chosen: bool, name: String },
    /// From PipeWire's settings: the smallest buffer it allows, or the one it is
    /// told to use.
    Quantum { forced: bool, value: u32 },
    /// An object that we made is gone or was refused. The number is ours.
    Lost(u32, Option<String>),
    /// A link that we made can carry sound now.
    Ready(u32),
    Running(bool),
    Failed(String),
    Disconnected(String),
}

/// Puts an event into the queue.
pub type Tell = Rc<dyn Fn(Event)>;

/// Written by the audio thread, read by the main thread.
#[derive(Default)]
pub struct Meter {
    /// Share of the last cycle that was needed, as the bits of an f32.
    load: AtomicU32,
    overloads: AtomicU32,
    skipped: AtomicU32,
    cycles: AtomicU32,
    rate: AtomicU32,
    quantum: AtomicU32,
}

impl Meter {
    pub fn load(&self) -> f32 {
        f32::from_bits(self.load.load(Relaxed))
    }
    pub fn overloads(&self) -> u32 {
        self.overloads.load(Relaxed)
    }
    pub fn skipped(&self) -> u32 {
        self.skipped.load(Relaxed)
    }
    pub fn rate(&self) -> u32 {
        self.rate.load(Relaxed)
    }
    pub fn quantum(&self) -> u32 {
        self.quantum.load(Relaxed)
    }
}

/// What the audio thread works with. Outlives every connection to PipeWire.
struct Engine {
    renderer: Renderer,
    ports_in: Vec<*mut c_void>,
    ports_out: Vec<*mut c_void>,
    inputs: Vec<*const f32>,
    outputs: Vec<*mut f32>,
    meter: Arc<Meter>,
    /// The clock of the cycle before, and where it should be in the next one.
    clock: (u32, u64),
}

/// The graph's side that computes, to be handed to one connection after another.
#[derive(Clone)]
pub struct Sound(Rc<UnsafeCell<Engine>>);

impl Sound {
    pub fn new(renderer: Renderer) -> (Self, Arc<Meter>) {
        let meter = Arc::<Meter>::default();
        let engine = Engine {
            renderer,
            ports_in: Vec::new(),
            ports_out: Vec::new(),
            inputs: Vec::new(),
            outputs: Vec::new(),
            meter: meter.clone(),
            clock: (0, 0),
        };
        (Self(Rc::new(UnsafeCell::new(engine))), meter)
    }
}

/// What the patch asks for.
#[derive(Debug, Clone, PartialEq)]
pub struct Want {
    pub endpoint: Endpoint,
    /// First channel on our node.
    pub first: usize,
}

struct Port {
    node: u32,
    inwards: bool,
    index: u32,
    monitor: bool,
    channel: String,
}

/// An object in PipeWire that exists because of us, and goes when this is dropped.
struct Made<T> {
    number: u32,
    of: Vec<(&'static str, String)>,
    // Before the object that it listens to.
    _listener: ProxyListener,
    object: T,
}

struct Link {
    made: Made<pw::link::Link>,
    since: Instant,
    ready: bool,
    _listener: pw::link::LinkListener,
}

/// Everything in here is gone from PipeWire when this is dropped.
pub struct Audio {
    nodes: BTreeMap<u32, PropertiesBox>,
    ports: BTreeMap<u32, Port>,
    /// The system's default devices, inputs and outputs: in use, and picked.
    now: [String; 2],
    chosen: [String; 2],
    /// The last ones in use that were hardware.
    pub real: [String; 2],
    /// By node name.
    devices: BTreeMap<String, Made<pw::node::Node>>,
    /// By the ports, from and to.
    links: BTreeMap<(u32, u32), Link>,
    next_number: u32,
    /// How often in a row something was refused.
    refusals: u32,
    wants: Vec<Want>,
    /// Runs also when no app plays or records.
    awake: bool,
    settings: Settings,
    /// PipeWire's settings for the whole system, and what we have set there.
    clock: Option<(u32, pw::metadata::MetadataListener, pw::metadata::Metadata)>,
    clock_set: Settings,
    pub least_quantum: u32,
    pub forced_quantum: u32,
    // The rest goes in this order.
    metadata: BTreeMap<u32, (pw::metadata::MetadataListener, pw::metadata::Metadata)>,
    filter: Option<Filter>,
    sound: Sound,
    tell: Tell,
    _registry_listener: pw::registry::Listener,
    registry: pw::registry::RegistryRc,
    _core_listener: pw::core::Listener,
    core: pw::core::CoreRc,
    _context: pw::context::ContextRc,
}

impl Audio {
    pub fn connect(
        main: &pw::main_loop::MainLoopRc,
        sound: Sound,
        settings: Settings,
        real: [String; 2],
        tell: Tell,
    ) -> Result<Self, pw::Error> {
        let mut props = PropertiesBox::new();
        props.insert("application.name", "LivePatch");
        props.insert("application.id", "com.livepatch.core");
        // Older releases ask for realtime only in this configuration. Newer
        // ones do it in the usual one and may not have the file.
        if std::path::Path::new("/usr/share/pipewire/client-rt.conf").exists() {
            props.insert("config.name", "client-rt.conf");
        }
        let context = pw::context::ContextRc::new(main, Some(props))?;
        let core = context.connect_rc(None)?;
        let registry = core.get_registry_rc()?;
        let on_error = tell.clone();
        let core_listener = core
            .add_listener_local()
            .error(move |id, _, result, message| {
                // Errors of single objects arrive at their own listeners.
                if id == pw::core::PW_ID_CORE && result == -EPIPE {
                    on_error(Event::Disconnected(message.into()));
                }
            })
            .register();
        let (on_global, on_gone) = (tell.clone(), tell.clone());
        let registry_listener = registry
            .add_listener_local()
            .global(move |global| match global.type_ {
                ObjectType::Node | ObjectType::Port | ObjectType::Metadata => on_global(Event::Global(global.to_owned())),
                _ => {}
            })
            .global_remove(move |id| on_gone(Event::Gone(id)))
            .register();
        let mut audio = Self {
            nodes: BTreeMap::new(),
            ports: BTreeMap::new(),
            now: Default::default(),
            chosen: Default::default(),
            real,
            devices: BTreeMap::new(),
            links: BTreeMap::new(),
            next_number: 1,
            refusals: 0,
            wants: Vec::new(),
            awake: false,
            settings,
            clock: None,
            clock_set: Settings::default(),
            least_quantum: 0,
            forced_quantum: 0,
            metadata: BTreeMap::new(),
            filter: None,
            sound,
            tell,
            _registry_listener: registry_listener,
            registry,
            _core_listener: core_listener,
            core,
            _context: context,
        };
        audio.open(PORTS, PORTS)?;
        Ok(audio)
    }

    fn open(&mut self, inputs: usize, outputs: usize) -> Result<(), pw::Error> {
        self.links.clear();
        // Before the next one, so that only one of them has the engine.
        self.filter = None;
        self.filter = Some(Filter::open(&self.core, &self.sound, inputs, outputs, &self.node_props(), self.tell.clone())?);
        Ok(())
    }

    fn node_props(&self) -> [(&'static str, String); 2] {
        [
            // PipeWire only looks at `always-process` again when something else
            // changes too. These two are the same to it, as it rounds down to a
            // power of two.
            ("node.latency", if self.awake { "257/48000" } else { "256/48000" }.into()),
            ("node.always-process", self.awake.to_string()),
        ]
    }

    fn update_node(&self) {
        if let Some(filter) = &self.filter {
            filter.update(&self.node_props());
        }
    }

    /// Whether something in the system has changed that may ask for a [`Self::settle`].
    pub fn handle(&mut self, event: Event) -> bool {
        match event {
            Event::Global(global) => return self.global(global),
            Event::Gone(id) => {
                self.metadata.remove(&id);
                self.clock.take_if(|(of, ..)| *of == id);
                return self.nodes.remove(&id).is_some() || self.ports.remove(&id).is_some();
            }
            Event::Default { direction, chosen: true, name } => self.chosen[direction as usize] = name,
            Event::Default { direction, chosen: false, name } => self.now[direction as usize] = name,
            Event::Quantum { forced: true, value } => self.forced_quantum = value,
            Event::Quantum { forced: false, value } => self.least_quantum = value,
            Event::Lost(number, refusal) => {
                self.links.retain(|_, link| link.made.number != number);
                self.devices.retain(|_, made| made.number != number);
                if let Some(why) = refusal {
                    self.refusals += 1;
                    // Once is normal: the device went while we were connecting to it.
                    if self.refusals > 1 {
                        eprintln!("PipeWire refused a connection or a device: {why}");
                    }
                }
            }
            Event::Ready(number) => {
                self.links.values_mut().filter(|l| l.made.number == number).for_each(|l| l.ready = true);
            }
            Event::Running(_) => {}
            Event::Failed(_) | Event::Disconnected(_) => return false,
        }
        true
    }

    fn global(&mut self, global: GlobalObject<PropertiesBox>) -> bool {
        let id = global.id;
        if global.type_ == ObjectType::Metadata {
            let name = global.props.as_ref().and_then(|p| p.get("metadata.name"));
            if !matches!(name, Some("default" | "settings")) {
                return false;
            }
            let Ok(metadata) = self.registry.bind::<pw::metadata::Metadata, _>(&global) else { return false };
            if name == Some("settings") {
                let tell = self.tell.clone();
                let listener = metadata
                    .add_listener_local()
                    .property(move |_, key, _, value| {
                        if let Some(key @ ("clock.min-quantum" | "clock.force-quantum")) = key {
                            let value = value.and_then(|v| v.parse().ok()).unwrap_or(0);
                            tell(Event::Quantum { forced: key == "clock.force-quantum", value });
                        }
                        0
                    })
                    .register();
                self.clock = Some((id, listener, metadata));
                self.clock_set = Settings::default();
                self.set_clock(self.settings);
                return false;
            }
            let tell = self.tell.clone();
            let listener = metadata
                .add_listener_local()
                .property(move |_, key, _, value| {
                    let (direction, chosen) = match key {
                        Some("default.audio.source") => (DeviceDirection::Input, false),
                        Some("default.audio.sink") => (DeviceDirection::Output, false),
                        Some("default.configured.audio.source") => (DeviceDirection::Input, true),
                        Some("default.configured.audio.sink") => (DeviceDirection::Output, true),
                        _ => return 0,
                    };
                    let value: Option<serde_json::Value> = value.and_then(|v| serde_json::from_str(v).ok());
                    let name = value.as_ref().and_then(|v| v.get("name")?.as_str()).unwrap_or_default();
                    tell(Event::Default { direction, chosen, name: name.into() });
                    0
                })
                .register();
            self.metadata.insert(id, (listener, metadata));
            return false;
        }
        let Some(props) = global.props else { return false };
        if global.type_ == ObjectType::Node {
            self.nodes.insert(id, props);
            return true;
        }
        let number = |key| props.get(key).and_then(|v| v.parse().ok());
        let Some(node) = number("node.id") else { return false };
        let port = Port {
            node,
            inwards: props.get("port.direction") == Some("in"),
            index: number("port.id").unwrap_or(0),
            monitor: props.get("port.monitor") == Some("true"),
            channel: props.get("audio.channel").or(props.get("port.name")).unwrap_or_default().into(),
        };
        self.ports.insert(id, port);
        true
    }

    /// Whether links may be removed.
    ///
    /// If one is removed while another one to the same device is still being set
    /// up, that one never carries any sound (seen with PipeWire 1.0.5 and a forced
    /// buffer size). One that takes too long is not waited for.
    pub fn ready(&self) -> bool {
        self.links.values().all(|link| link.ready || link.since.elapsed() >= PATIENCE)
    }

    /// When to try again what was refused.
    pub fn refused(&self) -> bool {
        self.refusals > 0
    }

    pub fn patience(&self) -> Duration {
        Duration::from_millis(100 << self.refusals.min(6))
    }

    // ---- what is there -----------------------------------------------------

    fn prop(&self, node: u32, key: &str) -> &str {
        self.nodes.get(&node).and_then(|p| p.get(key)).unwrap_or_default()
    }

    /// The channels of a node, in order.
    ///
    /// What is played goes into the ports of a sink, and sound comes out of
    /// those of a source. A sink also has outputs, with a copy of what is played
    /// into it. That is what an app-in block wants and never what a microphone
    /// is, so the class of the node decides. `port.monitor` does not: a virtual
    /// source has that on its real outputs.
    fn channels(&self, node: u32, direction: DeviceDirection) -> Vec<u32> {
        let duplex = self.prop(node, "media.class") == "Audio/Duplex";
        let inwards = direction == DeviceDirection::Output;
        let fits = |p: &Port| p.node == node && p.inwards == inwards && !(duplex && p.monitor);
        let mut ports: Vec<_> = self.ports.iter().filter(|(_, p)| fits(p)).collect();
        ports.sort_by_key(|(_, port)| port.index);
        ports.into_iter().map(|(id, _)| *id).collect()
    }

    /// Real devices, never our own.
    fn hardware(&self, direction: DeviceDirection) -> impl Iterator<Item = u32> + '_ {
        self.nodes.iter().filter_map(move |(&id, props)| {
            // An "Internal" one is hidden from the desktop, and yet it is the
            // one with all channels when a card is shown as many small devices.
            let fits = matches!(
                (direction, props.get("media.class")?),
                (DeviceDirection::Output, "Audio/Sink" | "Audio/Sink/Internal")
                    | (DeviceDirection::Input, "Audio/Source" | "Audio/Source/Virtual" | "Audio/Source/Internal")
                    | (_, "Audio/Duplex")
            );
            (fits && !props.get("node.name")?.starts_with(OWN)).then_some(id)
        })
    }

    /// What "the default device" means in a patch.
    ///
    /// Never one of our own: making an app-in the system's default is the way to
    /// send every app through the patch, and what comes out of the patch must
    /// not go back into it. It is then the device that was the default before,
    /// and not whichever PipeWire takes while ours are not there yet.
    fn default(&self, direction: DeviceDirection) -> Option<u32> {
        let name = if self.is_ours(direction) { &self.real } else { &self.now };
        let name = &name[direction as usize];
        if let Some(id) = self.hardware(direction).find(|&id| self.prop(id, "node.name") == name) {
            return Some(id);
        }
        self.hardware(direction)
            .filter(|&id| !self.prop(id, "media.class").ends_with("/Internal"))
            .max_by_key(|&id| self.prop(id, "priority.session").parse().unwrap_or(0))
    }

    /// Whether one of our devices is the system's default, or will be as soon as it is there.
    fn is_ours(&self, direction: DeviceDirection) -> bool {
        [&self.now, &self.chosen].iter().any(|names| names[direction as usize].starts_with(OWN))
    }

    fn find(&self, endpoint: &Endpoint) -> Option<u32> {
        match endpoint {
            // The newest: after a restart the one before may still be listed.
            Endpoint::Own { direction, name, .. } => {
                let name = own_node(*direction, name);
                self.nodes.iter().rev().find(|(_, p)| p.get("node.name") == Some(&name)).map(|(id, _)| *id)
            }
            Endpoint::Hardware { direction, device, .. } if device.is_empty() => self.default(*direction),
            // Silent when it is not there. A mix that is meant for one device
            // must not come out of whichever other one is left.
            Endpoint::Hardware { direction, device, .. } => {
                self.hardware(*direction).find(|&id| self.prop(id, "node.name") == device)
            }
        }
    }

    /// Why a hardware endpoint can not work as it is set, if that is so.
    pub fn complaint(&self, endpoint: &Endpoint) -> Option<String> {
        let Endpoint::Hardware { direction, device, channels } = endpoint else { return None };
        let Some(node) = self.find(endpoint) else {
            return Some(if device.is_empty() {
                "There is no device.".into()
            } else {
                format!("The device \"{device}\" is not connected.")
            });
        };
        let there = self.channels(node, *direction).len();
        // A device that has just arrived shows its channels a moment later.
        let most = channels.iter().max().map_or(0, |c| c + 1);
        (there > 0 && most > there)
            .then(|| format!("The device has {there} channels at this rate, and channel {most} is asked for."))
    }

    pub fn list(&self) -> Vec<Device> {
        let mut list = Vec::new();
        for direction in [DeviceDirection::Input, DeviceDirection::Output] {
            let default = self.default(direction);
            for id in self.hardware(direction) {
                let channels = self.channels(id, direction).iter().map(|p| self.ports[p].channel.clone()).collect();
                let name = ["node.description", "node.nick", "node.name"].map(|key| self.prop(id, key));
                list.push(Device {
                    id: self.prop(id, "node.name").into(),
                    name: tidy(name.into_iter().find(|n| !n.is_empty()).unwrap_or_default()),
                    direction,
                    channels,
                    is_default: default == Some(id),
                });
            }
        }
        list.sort_by(|a, b| (a.direction, &a.name, &a.id).cmp(&(b.direction, &b.name, &b.id)));
        list
    }

    // ---- what there should be ----------------------------------------------

    /// Of two wants for the same device of our own, the first decides its form.
    /// `awake`: also when no app plays or records.
    pub fn want(&mut self, wants: Vec<Want>, awake: bool) -> Result<(), pw::Error> {
        let mut needed = [0, 0];
        for want in &wants {
            let place = &mut needed[want.endpoint.direction() as usize];
            *place = (*place).max(want.first + want.endpoint.channels());
        }
        self.wants = wants;
        if awake != self.awake {
            self.awake = awake;
            self.update_node();
        }
        if let Some(Filter { inputs, outputs, .. }) = self.filter
            && (needed[0] > inputs || needed[1] > outputs) {
                let grow = |needed: usize, had: usize| needed.next_multiple_of(PORTS).max(had);
                self.open(grow(needed[0], inputs), grow(needed[1], outputs))?;
            }
        self.settle();
        Ok(())
    }

    pub fn set_settings(&mut self, settings: Settings) {
        self.settings = settings;
        self.set_clock(settings);
    }

    /// Before the end. The next one to use the system finds it as it was.
    pub fn release(&mut self) {
        self.set_clock(Settings::default());
    }

    /// The clock belongs to the whole system. Somebody who sets it here decides
    /// that for all, and otherwise PipeWire does.
    ///
    /// Not with `node.force-rate`: another rate suspends all nodes, a suspended
    /// node has no say, the rate goes back, and that suspends them all again,
    /// for ever and without a sound (seen with PipeWire 1.4.7).
    fn set_clock(&mut self, settings: Settings) {
        let Some((_, _, clock)) = &self.clock else { return };
        for (key, value, had) in [
            ("clock.force-rate", settings.rate, self.clock_set.rate),
            ("clock.force-quantum", settings.quantum, self.clock_set.quantum),
        ] {
            if value != had {
                clock.set_property(0, key, None, Some(&value.unwrap_or(0).to_string()));
            }
        }
        self.clock_set = settings;
    }

    /// Makes devices and links what they should be.
    pub fn settle(&mut self) {
        for direction in [DeviceDirection::Input, DeviceDirection::Output] {
            let now = &self.now[direction as usize];
            if !self.is_ours(direction) && !now.is_empty() {
                self.real[direction as usize] = now.clone();
            }
        }
        let number = self.next_number;
        self.settle_devices();
        self.settle_links();
        if self.next_number == number {
            // Nothing is missing, so nothing was refused the last time.
            self.refusals = 0;
        }
    }

    fn settle_devices(&mut self) {
        let mut wanted: BTreeMap<String, Vec<(&'static str, String)>> = BTreeMap::new();
        for want in &self.wants {
            let Endpoint::Own { direction, name, channels } = &want.endpoint else { continue };
            let node = own_node(*direction, name);
            let of = vec![
                ("factory.name", "support.null-audio-sink".into()),
                ("node.name", node.clone()),
                ("node.description", name.clone()),
                ("media.class", if *direction == DeviceDirection::Input { "Audio/Sink" } else { "Audio/Source/Virtual" }.into()),
                ("audio.channels", channels.to_string()),
                ("audio.position", positions(*channels).into()),
                // What says "true" here, KDE hides from its lists of devices.
                ("node.virtual", "false".into()),
                // Makes the volume that an app or the desktop shows for it work.
                ("monitor.channel-volumes", "true".into()),
                // It goes with us. Apps then use the real device again, and do
                // not play to nobody.
                ("object.linger", "false".into()),
            ];
            wanted.entry(node).or_insert(of);
        }
        self.devices.retain(|name, made| wanted.get(name) == Some(&made.of));
        for (name, of) in wanted {
            if !self.devices.contains_key(&name)
                && let Some(made) = self.make("adapter", of) {
                    self.devices.insert(name, made);
                }
        }
    }

    fn settle_links(&mut self) {
        let mut wanted = BTreeSet::new();
        let ours = self.filter.as_ref().and_then(Filter::node);
        if let Some(ours) = ours {
            // Our node as others see it: they play into what comes in.
            let ours_in = self.channels(ours, DeviceDirection::Output);
            let ours_out = self.channels(ours, DeviceDirection::Input);
            for want in &self.wants {
                let Some(node) = self.find(&want.endpoint) else { continue };
                let theirs = self.channels(node, want.endpoint.direction());
                for place in 0..want.endpoint.channels() {
                    let channel = match &want.endpoint {
                        Endpoint::Own { .. } => place,
                        Endpoint::Hardware { channels, .. } => channels[place],
                    };
                    let Some(&theirs) = theirs.get(channel) else { continue };
                    let link = match want.endpoint.direction() {
                        DeviceDirection::Input => ours_in.get(want.first + place).map(|&to| (theirs, to)),
                        DeviceDirection::Output => ours_out.get(want.first + place).map(|&from| (from, theirs)),
                    };
                    wanted.extend(link);
                }
            }
        }
        for &link in &wanted {
            if !self.links.contains_key(&link) {
                let of = vec![
                    ("link.output.port", link.0.to_string()),
                    ("link.input.port", link.1.to_string()),
                    ("object.linger", "false".into()),
                ];
                if let Some(made) = self.make::<pw::link::Link>("link-factory", of) {
                    let (tell, number) = (self.tell.clone(), made.number);
                    let listener = made
                        .object
                        .add_listener_local()
                        .info(move |info| {
                            if matches!(info.state(), LinkState::Paused | LinkState::Active) {
                                tell(Event::Ready(number));
                            }
                        })
                        .register();
                    self.links.insert(link, Link { made, since: Instant::now(), ready: false, _listener: listener });
                }
            }
        }
        if self.ready() {
            self.links.retain(|link, _| wanted.contains(link));
        }
    }

    fn make<T: ProxyT + ObjectOf>(&mut self, factory: &str, of: Vec<(&'static str, String)>) -> Option<Made<T>> {
        let mut props = PropertiesBox::new();
        for (key, value) in &of {
            props.insert(*key, value.as_str());
        }
        let object: T = self.core.create_object(factory, &props).ok()?;
        let number = self.next_number;
        self.next_number += 1;
        let (removed, refused) = (self.tell.clone(), self.tell.clone());
        let listener = object
            .proxy()
            .add_listener_local()
            .removed(move || removed(Event::Lost(number, None)))
            .error(move |_, _, message| refused(Event::Lost(number, Some(message.into()))))
            .register();
        Some(Made { number, of, _listener: listener, object })
    }
}

/// What both kinds of objects that we make have in common.
trait ObjectOf {
    fn proxy(&self) -> &pw::proxy::Proxy;
}

impl ObjectOf for pw::node::Node {
    fn proxy(&self) -> &pw::proxy::Proxy {
        self.upcast_ref()
    }
}

impl ObjectOf for pw::link::Link {
    fn proxy(&self) -> &pw::proxy::Proxy {
        self.upcast_ref()
    }
}

/// PipeWire writes into the name of a card that its usual channels do not fit
/// the rate it runs at. All of its channels work here, so that is no error.
fn tidy(name: &str) -> String {
    name.replace("[ALSA UCM error]", " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The node name of one of our devices. Made from the block's name only, so that
/// apps find it again, also in another patch with a block of that name.
fn own_node(direction: DeviceDirection, name: &str) -> String {
    let kind = if direction == DeviceDirection::Input { "output" } else { "microphone" };
    let mut node = format!("{OWN}{kind}.");
    for byte in name.to_lowercase().bytes() {
        if byte.is_ascii_alphanumeric() || byte == b'-' {
            node.push(byte as char);
        } else {
            node.push_str(&format!("_{byte:02x}"));
        }
    }
    node
}

/// What stands for which channel, so that apps know how to use them.
fn positions(channels: usize) -> &'static str {
    match channels {
        1 => "MONO",
        2 => "FL,FR",
        3 => "FL,FR,FC",
        4 => "FL,FR,RL,RR",
        5 => "FL,FR,FC,RL,RR",
        6 => "FL,FR,FC,LFE,RL,RR",
        7 => "FL,FR,FC,LFE,RC,SL,SR",
        _ => "FL,FR,FC,LFE,RL,RR,SL,SR",
    }
}

const EPIPE: c_int = 32;

/// Our node.
struct Filter {
    raw: ptr::NonNull<pw::sys::pw_filter>,
    hook: Box<libspa_sys::spa_hook>,
    inputs: usize,
    outputs: usize,
    // PipeWire has the addresses of these two, and it is done with them when
    // `drop` has destroyed the filter.
    _events: Box<pw::sys::pw_filter_events>,
    _data: Box<Data>,
}

struct Data {
    /// For the audio thread only, as long as the filter exists.
    sound: Sound,
    /// For the main thread only.
    tell: Tell,
}

impl Filter {
    /// No other filter with the same `sound` may exist.
    fn open(
        core: &pw::core::CoreRc,
        sound: &Sound,
        inputs: usize,
        outputs: usize,
        more: &[(&str, String)],
        tell: Tell,
    ) -> Result<Self, pw::Error> {
        let mut props = PropertiesBox::new();
        for (key, value) in [
            ("node.name", "LivePatch"),
            ("node.description", "LivePatch"),
            ("media.type", "Audio"),
            ("media.category", "Filter"),
            ("media.role", "DSP"),
            // Being linked to it is no reason for a device to run.
            ("node.passive", "true"),
        ] {
            props.insert(key, value);
        }
        for (key, value) in more {
            props.insert(*key, value.as_str());
        }
        let events = Box::new(pw::sys::pw_filter_events {
            version: pw::sys::PW_VERSION_FILTER_EVENTS,
            state_changed: Some(state_changed),
            process: Some(process),
            // SAFETY: a struct of a number and callbacks that may be missing.
            ..unsafe { std::mem::zeroed() }
        });
        let data = Box::new(Data { sound: sound.clone(), tell });
        // SAFETY: the core is connected and the properties are given away.
        let raw = unsafe { pw::sys::pw_filter_new(core.as_raw_ptr(), c"LivePatch".as_ptr(), props.into_raw()) };
        let raw = ptr::NonNull::new(raw).ok_or(pw::Error::CreationFailed)?;
        // SAFETY: zeroed is how a hook starts.
        let mut filter = Self { raw, hook: Box::new(unsafe { std::mem::zeroed() }), inputs, outputs, _events: events, _data: data };
        // SAFETY: hook, events and data stay where they are until the filter is destroyed.
        unsafe {
            let data = ptr::from_ref(&*filter._data).cast_mut().cast();
            pw::sys::pw_filter_add_listener(raw.as_ptr(), &mut *filter.hook, &*filter._events, data);
        }
        // SAFETY: the audio thread gets to it with `pw_filter_connect`, and the
        // filter before this one is gone.
        let engine = unsafe { &mut *sound.0.get() };
        engine.ports_in = filter.ports(libspa_sys::SPA_DIRECTION_INPUT, "in", inputs)?;
        engine.ports_out = filter.ports(libspa_sys::SPA_DIRECTION_OUTPUT, "out", outputs)?;
        engine.inputs = vec![ptr::null(); inputs];
        engine.outputs = vec![ptr::null_mut(); outputs];
        let flags = pw::sys::pw_filter_flags_PW_FILTER_FLAG_RT_PROCESS;
        // SAFETY: no parameters are given.
        if unsafe { pw::sys::pw_filter_connect(raw.as_ptr(), flags, ptr::null_mut(), 0) } < 0 {
            return Err(pw::Error::CreationFailed);
        }
        Ok(filter)
    }

    fn ports(&self, direction: u32, name: &str, count: usize) -> Result<Vec<*mut c_void>, pw::Error> {
        let port = |i| {
            let mut props = PropertiesBox::new();
            props.insert("format.dsp", "32 bit float mono audio");
            props.insert("port.name", format!("{name}_{}", i + 1));
            // SAFETY: the filter exists, and the properties are given away.
            let port = unsafe {
                pw::sys::pw_filter_add_port(
                    self.raw.as_ptr(),
                    direction,
                    pw::sys::pw_filter_port_flags_PW_FILTER_PORT_FLAG_MAP_BUFFERS,
                    0,
                    props.into_raw(),
                    ptr::null_mut(),
                    0,
                )
            };
            if port.is_null() { Err(pw::Error::CreationFailed) } else { Ok(port) }
        };
        (0..count).map(port).collect()
    }

    /// Its number in the system, which it gets a moment after it was opened.
    fn node(&self) -> Option<u32> {
        // SAFETY: the filter exists.
        let id = unsafe { pw::sys::pw_filter_get_node_id(self.raw.as_ptr()) };
        (id != u32::MAX).then_some(id)
    }

    fn update(&self, props: &[(&str, String)]) {
        let mut dict = PropertiesBox::new();
        for (key, value) in props {
            dict.insert(*key, value.as_str());
        }
        // SAFETY: the filter exists and copies what it is given.
        unsafe { pw::sys::pw_filter_update_properties(self.raw.as_ptr(), ptr::null_mut(), dict.dict().as_raw_ptr()) };
    }
}

impl Drop for Filter {
    fn drop(&mut self) {
        // SAFETY: both were set up in `open`. `process` is not running any more
        // when destroying returns.
        unsafe {
            libspa_sys::spa_hook_remove(&mut *self.hook);
            pw::sys::pw_filter_destroy(self.raw.as_ptr());
        }
    }
}

unsafe extern "C" fn state_changed(data: *mut c_void, _: pw::sys::pw_filter_state, state: pw::sys::pw_filter_state, error: *const c_char) {
    // SAFETY: `Filter::open` gave it, and only `sound` belongs to the audio thread.
    let tell = unsafe { &(*data.cast::<Data>()).tell };
    if state == pw::sys::pw_filter_state_PW_FILTER_STATE_ERROR {
        // SAFETY: null or a string, says PipeWire.
        let why = if error.is_null() { "unknown".into() } else { unsafe { CStr::from_ptr(error) }.to_string_lossy() };
        tell(Event::Failed(why.into()));
    } else {
        tell(Event::Running(state == pw::sys::pw_filter_state_PW_FILTER_STATE_STREAMING));
    }
}

/// One cycle, on PipeWire's realtime thread. Allocates nothing and waits for nothing.
unsafe extern "C" fn process(data: *mut c_void, position: *mut libspa_sys::spa_io_position) {
    // SAFETY: given by PipeWire for this call.
    let Some(position) = (unsafe { position.as_ref() }) else { return };
    let started = Instant::now();
    let (frames, rate) = (position.clock.duration as u32, position.clock.rate.denom);
    if frames == 0 || rate == 0 {
        return;
    }
    // SAFETY: nobody else touches the engine as long as the filter exists.
    let engine = unsafe { &mut *(*data.cast::<Data>()).sound.0.get() };
    // SAFETY: the ports are those of this filter. Null comes back for a port
    // that is not linked. Otherwise it has room for `frames` samples.
    unsafe {
        for (to, &port) in engine.inputs.iter_mut().zip(&engine.ports_in) {
            *to = pw::sys::pw_filter_get_dsp_buffer(port, frames).cast();
        }
        for (to, &port) in engine.outputs.iter_mut().zip(&engine.ports_out) {
            *to = pw::sys::pw_filter_get_dsp_buffer(port, frames).cast();
        }
        engine.renderer.process(frames as usize, rate, &engine.inputs, &engine.outputs);
    }
    let meter = &engine.meter;
    let load = started.elapsed().as_secs_f32() * rate as f32 / frames as f32;
    meter.load.store(load.to_bits(), Relaxed);
    if load > 1.0 {
        meter.overloads.fetch_add(1, Relaxed);
    }
    // After a sleep the clock is further on, or another one.
    let (clock, was) = (&position.clock, engine.clock);
    let missing = clock.position.wrapping_sub(was.1);
    if clock.id == was.0 && missing > 0 && missing <= 8 * clock.duration {
        meter.skipped.fetch_add((missing / clock.duration) as u32, Relaxed);
    }
    engine.clock = (clock.id, clock.position.wrapping_add(clock.duration));
    meter.rate.store(rate, Relaxed);
    meter.quantum.store(frames, Relaxed);
    meter.cycles.fetch_add(1, Relaxed);
}
