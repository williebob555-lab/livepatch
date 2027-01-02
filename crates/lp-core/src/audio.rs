//! The connection to PipeWire: one node with all of LivePatch's channels, the
//! devices that other apps see, and the links between them and the hardware.
//!
//! Everything here runs on the main thread, except [`process`]. PipeWire's
//! callbacks only put an [`Event`] into a queue, so none of them runs into the
//! middle of something else.

use crate::cards::{self, Found, Line};
use crate::compile::{Endpoint, NOWHERE};
use crate::controls::{Moved, Ringer, ring};
use crate::files;
use crate::midi::{self, APPS_PORT, KEYBOARD_PORTS, LET_GO};
use crate::seq::{self, Cycle, Door, Outside, door, now};
use crate::put_back::Note;
use crate::volume::{Home, Sounds};
use lp_graph::{Midi, Renderer};
use lp_protocol::{Card, Device, DeviceDirection, Keyboard, Program, Settings};
use pipewire as pw;
use pw::link::LinkState;
use pw::node::NodeState;
use pw::permissions::{Permission, PermissionFlags};
use pw::properties::PropertiesBox;
use pw::proxy::{ProxyListener, ProxyT};
use pw::spa::param::ParamType;
use pw::spa::pod::{Pod, Value, ValueArray, deserialize::PodDeserializer};
use pw::spa::utils::dict::DictRef;
use pw::registry::GlobalObject;
use pw::types::ObjectType;
use std::cell::UnsafeCell;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};
use std::time::{Duration, Instant};

/// How many channels our node has at first in each direction. One that is not
/// connected costs next to nothing. Adding some interrupts the sound for a moment.
const PORTS: usize = 64;
pub const MOST_PORTS: usize = 512;

/// How long a link may take until it can carry sound.
pub const PATIENCE: Duration = Duration::from_secs(1);

/// The node names of our own devices begin with this.
const OWN: &str = "livepatch.";

/// What PipeWire's PulseAudio server shows while an app would find no output at all.
/// It is made anew at once if it is hidden, for ever.
const NO_DEVICE: &str = "auto_null";

/// The node names of the devices on a sound card that is ours alone.
const TAKEN: &str = "hardware.";

/// What of the settings goes for the whole system.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Clock {
    rate: Option<u32>,
    quantum: Option<u32>,
}

impl From<&Settings> for Clock {
    fn from(settings: &Settings) -> Self {
        Self { rate: settings.rate, quantum: settings.quantum }
    }
}

pub enum Event {
    Global(GlobalObject<PropertiesBox>),
    Gone(u32),
    /// From PipeWire's metadata: the node name of a default device. `chosen`: the
    /// one that somebody picked, which may not be there. Else the one in use.
    Default { direction: DeviceDirection, chosen: bool, name: String },
    /// From PipeWire's settings: the smallest buffer it allows, or the one it is
    /// told to use.
    Quantum { forced: bool, value: u32 },
    /// From PipeWire's metadata: which device a stream was sent to.
    Target { stream: u32, key: String, value: Option<String> },
    /// PipeWire has done all that it was told before the `sync` with this number.
    Done(i32),
    /// What a stream of an app says about it. `aim`: the device that it asks for itself.
    Stream { id: u32, program: Option<Program>, aim: Option<String> },
    /// The loudest channel of a device of ours, as somebody has set it. 0 when muted.
    Volume(u32, f32),
    /// From PipeWire's settings: the rate it uses if nobody asks for another.
    Rate(u32),
    /// All that there is on the sound cards that are ours alone.
    Cards(Found),
    /// An object that we made is gone or was refused. The number is ours.
    Lost(u32, Option<String>),
    /// A link that we made can carry sound now.
    Ready(u32),
    /// PipeWire took a link that we made for the one that closes a circle.
    Circle(u32),
    Running(bool),
    Failed(String),
    Disconnected(String),
}

/// Puts an event into the queue.
pub type Tell = Rc<dyn Fn(Event)>;

/// Written by the audio thread, read by the main thread.
pub struct Meter {
    /// Share of the last cycle that was needed, as the bits of an f32.
    load: AtomicU32,
    overloads: AtomicU32,
    skipped: AtomicU32,
    cycles: AtomicU32,
    rate: AtomicU32,
    quantum: AtomicU32,
    /// Whether anybody wants to know `heard`.
    listens: AtomicBool,
    /// The highest level at each input since the last look, as the bits of an f32.
    /// Without their sign, those have the same order as the numbers.
    heard: Vec<AtomicU32>,
}

impl Default for Meter {
    fn default() -> Self {
        let zero = AtomicU32::default;
        Self {
            load: zero(),
            overloads: zero(),
            skipped: zero(),
            cycles: zero(),
            rate: zero(),
            quantum: zero(),
            listens: AtomicBool::default(),
            heard: (0..MOST_PORTS).map(|_| zero()).collect(),
        }
    }
}

impl Meter {
    pub fn listen(&self, on: bool) {
        self.listens.store(on, Relaxed);
    }
    /// The highest level at these inputs since the last call.
    pub fn take_heard(&self, inputs: std::ops::Range<usize>) -> f32 {
        f32::from_bits(self.heard[inputs].iter().map(|one| one.swap(0, Relaxed)).max().unwrap_or(0))
    }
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
    ports_midi: Vec<*mut c_void>,
    /// For the controllers that turn parameters.
    ports_control: Vec<*mut c_void>,
    ringer: Ringer,
    door: Door,
    /// A bit for each MIDI port that a keyboard has gone from, maybe with keys down.
    let_go: Arc<AtomicU32>,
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
    pub fn new(renderer: Renderer) -> (Self, Arc<Meter>, Moved, Outside) {
        let (ringer, moved) = ring();
        let (door, outside) = door();
        let meter = Arc::<Meter>::default();
        let engine = Engine {
            renderer,
            ports_in: Vec::new(),
            ports_out: Vec::new(),
            ports_midi: Vec::new(),
            ports_control: Vec::new(),
            ringer,
            door,
            let_go: Arc::default(),
            inputs: Vec::new(),
            outputs: Vec::new(),
            meter: meter.clone(),
            clock: (0, 0),
        };
        (Self(Rc::new(UnsafeCell::new(engine))), meter, moved, outside)
    }
}

/// A sound card that is not there, for work on the interface without PipeWire.
pub struct Simulation {
    at: f32,
    inputs: Vec<Vec<f32>>,
    outputs: Vec<Vec<f32>>,
}

impl Default for Simulation {
    fn default() -> Self {
        let silence = vec![vec![0.0; Self::FRAMES]; MOST_PORTS];
        Self { at: 0.0, inputs: silence.clone(), outputs: silence }
    }
}

impl Simulation {
    const FRAMES: usize = 960;
    pub const EVERY: Duration = Duration::from_millis(20);

    /// A tone on every input that swells and fades, on each at another time.
    /// What comes out goes nowhere.
    pub fn cycle(&mut self, sound: &Sound, controls: &[String]) {
        for (channel, input) in self.inputs.iter_mut().enumerate() {
            let swell = (self.at * 0.8 + channel as f32 * 1.3).sin().max(0.0) * 0.6;
            for (i, sample) in input.iter_mut().enumerate() {
                let time = self.at + i as f32 / 48_000.0;
                *sample = swell * (time * std::f32::consts::TAU * 110.0 * (channel % 5 + 1) as f32).sin();
            }
        }
        self.at = (self.at + Self::FRAMES as f32 / 48_000.0) % 1000.0;
        let inputs: Vec<_> = self.inputs.iter().map(|i| i.as_ptr()).collect();
        let outputs: Vec<_> = self.outputs.iter_mut().map(|o| o.as_mut_ptr()).collect();
        let started = Instant::now();
        // SAFETY: there is no connection to PipeWire, so nobody else has it, and
        // every buffer has that many samples.
        let meter = unsafe {
            let engine = &mut *sound.0.get();
            Self::play(controls, engine);
            engine.renderer.process(Self::FRAMES, 48_000, &inputs, &outputs);
            &engine.meter
        };
        let load = started.elapsed().as_secs_f32() / Self::EVERY.as_secs_f32();
        meter.load.store(load.to_bits(), Relaxed);
        meter.rate.store(48_000, Relaxed);
        meter.quantum.store(Self::FRAMES as u32, Relaxed);
    }

    /// For tests: what the made-up controller sends is in the file that
    /// `LIVEPATCH_SIMULATE_MIDI` names, three bytes for each message. It is taken away then.
    fn play(controls: &[String], Engine { renderer, ringer, .. }: &mut Engine) {
        let Some(file) = std::env::var_os("LIVEPATCH_SIMULATE_MIDI") else { return };
        let Ok(bytes) = std::fs::read(&file) else { return };
        let _ = std::fs::remove_file(&file);
        let place = controls.iter().position(|id| *id == Self::keyboards()[0].id);
        for &bytes in bytes.as_chunks().0 {
            if let Some(place) = place {
                ringer.arrives(place, bytes);
            }
            // The clock is that of an app, and the notes are those of its keyboard.
            if bytes[0] >= 0xF0 {
                renderer.midi_arrives(APPS_PORT, Midi { at: 0, bytes });
            } else {
                (0..KEYBOARD_PORTS).for_each(|port| renderer.midi_arrives(port, Midi { at: 0, bytes }));
            }
        }
        ringer.ring();
    }

    pub fn cards(leave: &[String]) -> Found {
        let card = |id: &str, name: &str, rates: &[u32]| Card {
            id: id.into(),
            name: name.into(),
            taken: !leave.iter().any(|left| left == id),
            rates: rates.to_vec(),
        };
        let cards = vec![
            card("usb-MOTU_828", "828", &[44_100, 48_000, 88_200, 96_000, 176_400, 192_000]),
            card("pci-0000_08_00.1", "HDA ATI HDMI", &[44_100, 48_000, 96_000, 192_000]),
        ];
        Found { lines: Vec::new(), cards }
    }

    pub fn apps() -> Vec<Device> {
        let app = |direction, socket| Device {
            id: "Ableton Live 12 Suite".into(),
            name: "Ableton Live 12 Suite".into(),
            direction,
            channels: (1..=8).map(|i| format!("{socket}_{i}")).collect(),
            is_default: false,
        };
        vec![app(DeviceDirection::Input, "out"), app(DeviceDirection::Output, "in")]
    }

    /// For tests: Discord is on a call while there is the file that `LIVEPATCH_SIMULATE_CALL` names.
    pub fn programs() -> Vec<Program> {
        let calls = std::env::var_os("LIVEPATCH_SIMULATE_CALL").is_some_and(|file| std::path::Path::new(&file).exists());
        vec![Program { id: "discord".into(), name: "Discord".into(), calls }, Program { id: "firefox".into(), name: "Firefox".into(), calls: false }]
    }

    pub fn keyboards() -> Vec<Keyboard> {
        vec![Keyboard { id: "simulated.keystep".into(), name: "KeyStep".into() }]
    }

    pub fn instruments() -> Vec<Keyboard> {
        [("simulated.keystep", "KeyStep"), ("simulated.volca", "volca keys")].map(|(id, name)| Keyboard { id: id.into(), name: name.into() }).into()
    }

    pub fn devices() -> Vec<Device> {
        let device = |id: &str, name: &str, direction, channels, is_default| Device {
            id: id.into(),
            name: name.into(),
            direction,
            channels: (0..channels).map(|i| format!("AUX{i}")).collect(),
            is_default,
        };
        vec![
            device("simulated.input.828", "828", DeviceDirection::Input, 22, true),
            device("simulated.output.828", "828", DeviceDirection::Output, 24, true),
            device("simulated.output.tv", "Television", DeviceDirection::Output, 2, false),
        ]
    }
}

/// What the patch asks for.
#[derive(Debug, Clone, PartialEq)]
pub struct Want {
    pub endpoint: Endpoint,
    /// First channel on our node.
    pub first: usize,
    /// What people see, for a device of our own.
    pub title: String,
    /// Gets its sound right from there, and not from our node.
    pub direct: Option<Endpoint>,
}

struct Port {
    node: u32,
    inwards: bool,
    index: u32,
    monitor: bool,
    channel: String,
    alias: String,
    midi: bool,
    physical: bool,
}

/// An object in PipeWire that exists because of us, and goes when this is dropped.
struct Made<T> {
    number: u32,
    of: Vec<(&'static str, String)>,
    // Before the object that it listens to.
    _listener: ProxyListener,
    object: T,
}

struct OwnNode {
    /// The loudest of its channels.
    volume: f32,
    // Before the object that it listens to.
    _listener: pw::node::NodeListener,
    made: Made<pw::node::Node>,
}

struct Link {
    made: Made<pw::link::Link>,
    since: Instant,
    ready: bool,
    /// It closed a circle when it was made.
    circle: bool,
    /// How often it was made anew because that circle was gone.
    renewed: u8,
    _listener: pw::link::LinkListener,
}

struct Stream {
    // Before the object that it listens to.
    _listener: pw::node::NodeListener,
    _node: pw::node::Node,
    program: Option<Program>,
    plays: bool,
    /// The device that it asks for itself, if it does, once that is known.
    aim: Option<Option<String>>,
    /// It is certain that `targets` has it if it was sent somewhere.
    known: bool,
}

/// Everything in here is gone from PipeWire when this is dropped.
pub struct Audio {
    nodes: BTreeMap<u32, PropertiesBox>,
    ports: BTreeMap<u32, Port>,
    /// All links in the system, from and to which port.
    wires: BTreeMap<u32, (u32, u32)>,
    /// The system's default devices, inputs and outputs: in use, and picked.
    now: [String; 2],
    chosen: [String; 2],
    /// The last ones in use that were hardware.
    pub real: [String; 2],
    /// By node name.
    devices: BTreeMap<String, OwnNode>,
    /// The ones before of devices with a new title, until all have moved over.
    retiring: Vec<OwnNode>,
    /// By the stream and the key.
    targets: BTreeMap<(u32, String), String>,
    /// By the ports, from and to.
    links: BTreeMap<(u32, u32), Link>,
    next_number: u32,
    /// How often in a row something was refused.
    refusals: u32,
    wants: Vec<Want>,
    /// For each of our MIDI ports, empty for any.
    keyboards: Vec<String>,
    /// The same for the ports of controllers.
    controls: Vec<String>,
    /// The links from keyboards that there were.
    fed: BTreeSet<(u32, u32)>,
    /// Runs also when no app plays or records.
    awake: bool,
    settings: Settings,
    /// PipeWire's settings for the whole system, and what we have set there.
    clock: Option<(u32, pw::metadata::MetadataListener, pw::metadata::Metadata)>,
    clock_set: Clock,
    pub least_quantum: u32,
    pub forced_quantum: u32,
    usual_rate: u32,
    lines: Vec<Line>,
    noted_hidden: bool,
    /// Every other app, and what it is not to see.
    apps: BTreeMap<u32, (pw::client::Client, BTreeSet<u32>)>,
    /// What apps play and record, and whose it is once that is known.
    streams: BTreeMap<u32, Stream>,
    /// The default output that another one of ours stands in for.
    home: Home,
    /// The same from before a restart, until it is known whether it still holds.
    was_home: Option<Home>,
    picked: bool,
    /// The default output that we chose was not said again yet.
    unsaid: bool,
    /// Asked anew where these streams were sent, and the number of the `sync` after it.
    asked: Option<(i32, Vec<u32>)>,
    /// Our devices by their numbers in PipeWire, and those of the core before us.
    numbers: BTreeMap<String, String>,
    old_numbers: BTreeMap<String, String>,
    // The rest goes in this order.
    metadata: BTreeMap<u32, (pw::metadata::MetadataListener, pw::metadata::Metadata, GlobalObject<PropertiesBox>)>,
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
    #[allow(clippy::too_many_arguments)]
    pub fn connect(
        main: &pw::main_loop::MainLoopRc,
        sound: Sound,
        settings: Settings,
        real: [String; 2],
        lines: Vec<Line>,
        home: Home,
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
        let on_done = tell.clone();
        let core_listener = core
            .add_listener_local()
            .done(move |id, seq| {
                if id == pw::core::PW_ID_CORE {
                    on_done(Event::Done(seq.seq()));
                }
            })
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
                ObjectType::Node | ObjectType::Port | ObjectType::Link | ObjectType::Metadata | ObjectType::Client => on_global(Event::Global(global.to_owned())),
                _ => {}
            })
            .global_remove(move |id| on_gone(Event::Gone(id)))
            .register();
        let mut audio = Self {
            nodes: BTreeMap::new(),
            ports: BTreeMap::new(),
            wires: BTreeMap::new(),
            now: Default::default(),
            chosen: Default::default(),
            real,
            devices: BTreeMap::new(),
            retiring: Vec::new(),
            targets: BTreeMap::new(),
            links: BTreeMap::new(),
            next_number: 1,
            refusals: 0,
            wants: Vec::new(),
            keyboards: Vec::new(),
            controls: Vec::new(),
            fed: BTreeSet::new(),
            awake: false,
            settings,
            clock: None,
            clock_set: Clock::default(),
            least_quantum: 0,
            forced_quantum: 0,
            usual_rate: 48_000,
            noted_hidden: false,
            apps: BTreeMap::new(),
            streams: BTreeMap::new(),
            home: Home::default(),
            was_home: Some(home).filter(Home::is_away),
            picked: false,
            unsaid: false,
            asked: None,
            numbers: BTreeMap::new(),
            old_numbers: numbers_file().and_then(|file| files::load(&file)).unwrap_or_default(),
            lines,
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
                if self.metadata.remove(&id).is_some() {
                    (self.unsaid, self.asked) = (false, None);
                }
                self.targets.retain(|(stream, _), _| *stream != id);
                self.apps.remove(&id);
                self.streams.remove(&id);
                // PipeWire has forgotten it as well, and may give the number to something else.
                for (_, hidden) in self.apps.values_mut() {
                    hidden.remove(&id);
                }
                self.clock.take_if(|(of, ..)| *of == id);
                // It may have been part of a circle that one of our links closed.
                let circle = self.wires.remove(&id).is_some() && self.links.values().any(|link| link.circle);
                return circle || self.nodes.remove(&id).is_some() || self.ports.remove(&id).is_some();
            }
            Event::Default { direction, chosen: true, name } => {
                let had = std::mem::replace(&mut self.chosen[direction as usize], name);
                if direction == DeviceDirection::Output {
                    self.chosen_anew(&had);
                }
            }
            Event::Default { direction, chosen: false, name } => self.now[direction as usize] = name,
            Event::Rate(rate) => self.usual_rate = rate,
            Event::Cards(found) => self.lines = found.lines,
            Event::Target { stream, key, value: Some(value) } => {
                let old = self.old_numbers.contains_key(&value);
                self.targets.insert((stream, key), value);
                return old;
            }
            Event::Target { stream, key, value: None } => {
                self.targets.remove(&(stream, key));
                return false;
            }
            Event::Quantum { forced: true, value } => self.forced_quantum = value,
            Event::Quantum { forced: false, value } => self.least_quantum = value,
            Event::Lost(number, refusal) => {
                self.links.retain(|_, link| link.made.number != number);
                self.devices.retain(|_, node| node.made.number != number);
                self.retiring.retain(|node| node.made.number != number);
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
            Event::Circle(number) => {
                self.links.values_mut().filter(|l| l.made.number == number).for_each(|l| l.circle = true);
            }
            Event::Stream { id, program, aim } => {
                let Some(stream) = self.streams.get_mut(&id) else { return false };
                stream.aim = Some(aim);
                let new = program.is_some() && stream.program != program;
                if new {
                    stream.program = program;
                }
                self.hold();
                return new;
            }
            Event::Volume(number, volume) => {
                self.devices.values_mut().filter(|d| d.made.number == number).for_each(|d| d.volume = volume);
                return false;
            }
            Event::Done(seq) => {
                if let Some((_, streams)) = self.asked.take_if(|(asked, _)| *asked == seq) {
                    for (_, stream) in self.streams.iter_mut().filter(|(id, _)| streams.contains(id)) {
                        stream.known = true;
                    }
                    self.hold();
                }
                return false;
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
                        if let (Some("clock.rate"), Some(rate)) = (key, value.and_then(|v| v.parse().ok())) {
                            tell(Event::Rate(rate));
                        }
                        if let Some(key @ ("clock.min-quantum" | "clock.force-quantum")) = key {
                            let value = value.and_then(|v| v.parse().ok()).unwrap_or(0);
                            tell(Event::Quantum { forced: key == "clock.force-quantum", value });
                        }
                        0
                    })
                    .register();
                self.clock = Some((id, listener, metadata));
                self.clock_set = Clock::default();
                self.set_clock(Clock::from(&self.settings));
                return false;
            }
            self.listen_to_metadata(global, metadata);
            return false;
        }
        if global.type_ == ObjectType::Client {
            let name = global.props.as_ref().and_then(|p| p.get("application.name")).unwrap_or_default();
            if sees_less(name) && let Ok(client) = self.registry.bind::<pw::client::Client, _>(&global) {
                self.apps.insert(id, (client, BTreeSet::new()));
                return true;
            }
            return false;
        }
        if global.type_ == ObjectType::Node {
            self.listen_to_stream(&global);
        }
        let Some(props) = global.props else { return false };
        if global.type_ == ObjectType::Node {
            self.nodes.insert(id, props);
            return true;
        }
        let number = |key| props.get(key).and_then(|v| v.parse().ok());
        if global.type_ == ObjectType::Link {
            let (Some(from), Some(to)) = (number("link.output.port"), number("link.input.port")) else { return false };
            self.wires.insert(id, (from, to));
            self.hold();
            // Ours say by themselves when they are ready.
            return !self.links.contains_key(&(from, to));
        }
        let Some(node) = number("node.id") else { return false };
        let midi = props.get("format.dsp").is_some_and(|f| f.contains("midi") || f.contains("UMP"));
        let port = Port {
            node,
            inwards: props.get("port.direction") == Some("in"),
            index: number("port.id").unwrap_or(0),
            monitor: props.get("port.monitor") == Some("true"),
            channel: props.get("audio.channel").or(props.get("port.name")).unwrap_or_default().into(),
            alias: props.get("port.alias").unwrap_or_default().into(),
            midi,
            physical: props.get("port.physical") == Some("true"),
        };
        self.ports.insert(id, port);
        true
    }

    /// PipeWire says all that is in there first, and then what changes.
    fn listen_to_metadata(&mut self, global: GlobalObject<PropertiesBox>, metadata: pw::metadata::Metadata) {
        let tell = self.tell.clone();
        let listener = metadata
            .add_listener_local()
            .property(move |stream, key, _, value| {
                if let Some(key @ ("target.object" | "target.node")) = key {
                    tell(Event::Target { stream, key: key.into(), value: value.map(Into::into) });
                }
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
        self.metadata.insert(global.id, (listener, metadata, global));
    }

    /// The registry does not say which program a stream is from. The stream does.
    fn listen_to_stream(&mut self, global: &GlobalObject<PropertiesBox>) {
        let class = global.props.as_ref().and_then(|p| p.get("media.class"));
        let Some(class @ ("Stream/Input/Audio" | "Stream/Output/Audio")) = class else { return };
        let records = class == "Stream/Input/Audio";
        let Ok(node) = self.registry.bind::<pw::node::Node, _>(global) else { return };
        let (tell, id) = (self.tell.clone(), global.id);
        let listener = node
            .add_listener_local()
            .info(move |info| {
                // Each change of its state arrives without them.
                let Some(props) = info.props().filter(|props| props.get("media.class").is_some()) else { return };
                let aim = ["target.object", "node.target"].iter().find_map(|key| props.get(key)).map(Into::into);
                tell(Event::Stream { id, program: program(records, |key| props.get(key)), aim });
            })
            .register();
        self.streams.insert(id, Stream { _listener: listener, _node: node, program: None, plays: !records, aim: None, known: false });
    }

    /// The apps that play or record, sorted by name.
    pub fn list_programs(&self) -> Vec<Program> {
        let mut list: Vec<Program> = Vec::new();
        for program in self.streams.values().filter_map(|stream| stream.program.as_ref()) {
            match list.iter_mut().find(|had| had.id == program.id) {
                Some(had) => had.calls |= program.calls,
                None => list.push(program.clone()),
            }
        }
        list.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
        list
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
        // Only a device for sound going out has its monitor for an output.
        let class = self.prop(node, "media.class");
        let duplex = class == "Audio/Duplex" || !class.starts_with("Audio/");
        let inwards = direction == DeviceDirection::Output;
        let fits = |p: &Port| p.node == node && !p.midi && p.inwards == inwards && !(duplex && p.monitor);
        let mut ports: Vec<_> = self.ports.iter().filter(|(_, p)| fits(p)).collect();
        ports.sort_by_key(|(_, port)| port.index);
        ports.into_iter().map(|(id, _)| *id).collect()
    }

    /// Apps that bring sockets of their own instead of picking a device, such as a
    /// DAW with an ASIO or JACK driver. The session manager leaves those alone.
    fn plugged_apps(&self) -> impl Iterator<Item = u32> + '_ {
        let ours = self.filter.as_ref().and_then(Filter::node);
        self.nodes.iter().filter_map(move |(&id, props)| {
            let is = |key, value| props.get(key) == Some(value);
            let device = props.get("media.class").is_some_and(|class| class.starts_with("Audio/"));
            (is("media.role", "DSP") && is("media.category", "Duplex") && !device && Some(id) != ours).then_some(id)
        })
    }

    /// Those apps, once for each direction that they have sockets in.
    pub fn list_apps(&self) -> Vec<Device> {
        let mut list: Vec<Device> = Vec::new();
        for id in self.plugged_apps() {
            for direction in [DeviceDirection::Input, DeviceDirection::Output] {
                let channels: Vec<_> = self.channels(id, direction).iter().map(|p| self.ports[p].channel.clone()).collect();
                let app = self.prop(id, "node.name");
                if channels.is_empty() || list.iter().any(|had| had.id == app && had.direction == direction) {
                    continue;
                }
                let name = ["node.description", "node.name"].map(|key| self.prop(id, key)).into_iter().find(|n| !n.is_empty());
                list.push(Device { id: app.into(), name: name.unwrap_or_default().into(), direction, channels, is_default: false });
            }
        }
        list.sort_by(|a, b| (a.direction, &a.name, &a.id).cmp(&(b.direction, &b.name, &b.id)));
        list
    }

    /// Everything that keys can be played on, sorted by name.
    pub fn list_keyboards(&self) -> Vec<Keyboard> {
        let mut list: Vec<_> = self.ports.values().filter_map(|p| self.keyboard(p)).collect();
        list.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
        list.dedup();
        list
    }

    /// All MIDI hardware is on one node of the session manager, with a port for each.
    fn is_bridge(&self, port: &Port) -> bool {
        self.prop(port.node, "media.class") == "Midi/Bridge"
    }

    /// What a port is as a keyboard: hardware, or an app that plays notes. The
    /// system's own loop back to itself is none.
    fn keyboard(&self, port: &Port) -> Option<Keyboard> {
        if !port.midi || port.inwards || port.channel.is_empty() || port.channel.starts_with("Midi Through") {
            return None;
        }
        if !self.is_bridge(port) {
            let node = self.prop(port.node, "node.name");
            let title = ["node.description", "node.name"].map(|key| self.prop(port.node, key)).into_iter().find(|n| !n.is_empty())?;
            let alone = self.ports.values().filter(|p| p.node == port.node && p.midi && !p.inwards).count() == 1;
            let name = if alone { title.into() } else { format!("{title} {}", port.channel) };
            return Some(Keyboard { id: format!("{node}:{}", port.channel), name });
        }
        // Such as "Arturia KeyStep 32:Arturia KeyStep 32 MIDI 1".
        let alias = if port.alias.is_empty() { &port.channel } else { &port.alias };
        let (device, socket) = alias.split_once(':').unwrap_or((alias, ""));
        // That is us: what goes out must not come in again.
        if device == seq::NAME {
            return None;
        }
        let more = socket.trim().strip_prefix(device).unwrap_or(socket).trim();
        let name = if more.is_empty() || more == "MIDI 1" { device.trim().into() } else { format!("{} {more}", device.trim()) };
        Some(Keyboard { id: port.channel.clone(), name })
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
            let name = props.get("node.name")?;
            (fits && !name.starts_with(OWN) && name != NO_DEVICE).then_some(id)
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
        self.named(direction, &name[direction as usize]).or_else(|| self.best(direction))
    }

    fn best(&self, direction: DeviceDirection) -> Option<u32> {
        self.hardware(direction)
            .filter(|&id| {
                self.prop(id, "node.name").starts_with(TAKEN) || !self.prop(id, "media.class").ends_with("/Internal")
            })
            .max_by_key(|&id| self.prop(id, "priority.session").parse().unwrap_or(0))
    }

    /// The device with this node name. A card has other names while it is ours
    /// alone than when the session manager has it, and it is the same card.
    fn named(&self, direction: DeviceDirection, name: &str) -> Option<u32> {
        let find = |name: &str| self.hardware(direction).find(|&id| self.prop(id, "node.name") == name);
        if name.is_empty() {
            return None;
        }
        find(name)
            .or_else(|| {
                let line = self.lines.iter().find(|line| line.direction == direction && line.is_on_card_of(name))?;
                find(&line.node_name())
            })
            .or_else(|| {
                let kind = if direction == DeviceDirection::Input { "input" } else { "output" };
                let (card, _) = name.strip_prefix(TAKEN)?.strip_prefix(kind)?.strip_prefix('.')?.rsplit_once('.')?;
                let theirs = format!("alsa_{kind}.{card}.");
                self.hardware(direction)
                    .filter(|&id| self.prop(id, "node.name").starts_with(&theirs))
                    .max_by_key(|&id| self.channels(id, direction).len())
            })
    }

    /// Whether one of our devices is the system's default, or will be as soon as it is there.
    fn is_ours(&self, direction: DeviceDirection) -> bool {
        [&self.now, &self.chosen].iter().any(|names| names[direction as usize].starts_with(OWN))
    }

    /// The port behind a channel of an endpoint.
    fn port_of(&self, endpoint: &Endpoint, place: usize) -> Option<u32> {
        let channel = match endpoint {
            Endpoint::Own { .. } => place,
            Endpoint::Hardware { channels, .. } | Endpoint::App { channels, .. } => channels[place],
        };
        self.channels(self.find(endpoint)?, endpoint.direction()).get(channel).copied()
    }

    fn find(&self, endpoint: &Endpoint) -> Option<u32> {
        match endpoint {
            // The newest: the one before may still be there, after a restart or
            // when it has got another title. Its number in PipeWire is no sign of
            // age, that is used again.
            Endpoint::Own { direction, name, .. } => {
                let name = own_node(*direction, name);
                let all = self.nodes.iter().filter(|(_, p)| p.get("node.name") == Some(&name));
                all.max_by_key(|(id, _)| self.serial(**id)).map(|(id, _)| *id)
            }
            // After a restart of the app the one before may be there for a moment.
            Endpoint::App { app, .. } => {
                self.plugged_apps().filter(|&id| self.prop(id, "node.name") == app).max_by_key(|&id| self.serial(id))
            }
            Endpoint::Hardware { direction, device, .. } if device.is_empty() => self.default(*direction),
            // Silent when it is not there. A mix that is meant for one device
            // must not come out of whichever other one is left.
            Endpoint::Hardware { direction, device, .. } => {
                self.named(*direction, device)
            }
        }
    }

    /// Why an endpoint can not work as it is set, if that is so.
    pub fn complaint(&self, endpoint: &Endpoint) -> Option<String> {
        let (direction, device, channels) = match endpoint {
            Endpoint::Own { .. } => return None,
            Endpoint::Hardware { direction, device, channels } => (direction, device, channels),
            Endpoint::App { direction, app, channels } => {
                let Some(node) = self.find(endpoint) else { return Some(format!("{app} is not running, or its sound is off.")) };
                let there = self.channels(node, *direction).len();
                let most = channels.iter().filter(|c| **c != NOWHERE).max().map_or(0, |c| c + 1);
                let what = if *direction == DeviceDirection::Input { "outputs" } else { "inputs" };
                return (there > 0 && most > there)
                    .then(|| format!("{app} has {there} {what}, and number {most} is asked for. Its sound driver's settings can give it more."));
            }
        };
        let Some(node) = self.find(endpoint) else {
            return Some(if device.is_empty() {
                "There is no device.".into()
            } else {
                format!("The device \"{device}\" is not connected.")
            });
        };
        let there = self.channels(node, *direction).len();
        // A device that has just arrived shows its channels a moment later.
        let most = channels.iter().filter(|c| **c != NOWHERE).max().map_or(0, |c| c + 1);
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
    pub fn want(&mut self, wants: Vec<Want>, keyboards: Vec<String>, controls: Vec<String>, awake: bool) -> Result<(), pw::Error> {
        let mut needed = [0, 0];
        for want in &wants {
            let place = &mut needed[want.endpoint.direction() as usize];
            *place = (*place).max(want.first + want.endpoint.channels());
        }
        self.wants = wants;
        self.keyboards = keyboards;
        self.controls = controls;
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
        self.set_clock(Clock::from(&settings));
        self.settings = settings;
    }

    /// Before the end. The next one to use the system finds it as it was.
    pub fn release(&mut self) {
        self.set_clock(Clock::default());
        self.go_home();
        // The cards have to be free when others are told that they are.
        self.links.clear();
        self.devices.retain(|name, _| !name.starts_with(TAKEN));
    }

    /// The clock belongs to the whole system. Somebody who sets it here decides
    /// that for all, and otherwise PipeWire does.
    ///
    /// Not with `node.force-rate`: another rate suspends all nodes, a suspended
    /// node has no say, the rate goes back, and that suspends them all again,
    /// for ever and without a sound (seen with PipeWire 1.4.7).
    fn set_clock(&mut self, settings: Clock) {
        let Some((_, _, clock)) = &self.clock else { return };
        if settings != Clock::default() {
            Note::Clock.write();
        }
        for (key, value, had) in [
            ("clock.force-rate", settings.rate, self.clock_set.rate),
            ("clock.force-quantum", settings.quantum, self.clock_set.quantum),
        ] {
            if value != had {
                clock.set_property(0, key, None, Some(&value.unwrap_or(0).to_string()));
            }
        }
        self.clock_set = settings;
        if settings == Clock::default() {
            Note::Clock.remove();
        }
    }

    /// Makes devices and links what they should be.
    pub fn settle(&mut self) {
        for direction in [DeviceDirection::Input, DeviceDirection::Output] {
            let now = &self.now[direction as usize];
            let chosen = &self.chosen[direction as usize];
            if self.is_ours(direction) {
                continue;
            }
            // While the cards are ours, whatever is left is in use instead.
            if self.named(direction, chosen).is_some() {
                self.real[direction as usize] = chosen.clone();
            } else if self.lines.is_empty() && self.named(direction, now).is_some() {
                self.real[direction as usize] = now.clone();
            }
        }
        let number = self.next_number;
        self.settle_devices();
        self.hide();
        self.settle_links();
        // Not while a link of ours is still being set up: that one would stay silent.
        if self.ready() {
            self.unplug_others();
        }
        self.retire();
        self.call_back();
        if self.next_number == number {
            // Nothing is missing, so nothing was refused the last time.
            self.refusals = 0;
        }
    }

    /// Apps that use JACK or PipeWire itself see all nodes, whatever their class
    /// says. The cards, and our own node with its many channels, are not theirs.
    /// These go with us, so nothing stays hidden after us.
    ///
    /// What is on no sound card, such as a loudspeaker with Bluetooth or in the
    /// network, cannot be taken from the session manager. So nobody sees it, and
    /// `--put-back` shows it again.
    fn hide(&mut self) {
        let ours = self.filter.as_ref().and_then(Filter::node);
        let others: BTreeSet<u32> = [DeviceDirection::Input, DeviceDirection::Output]
            .into_iter()
            .flat_map(|direction| self.hardware(direction))
            .filter(|&id| !self.is_left(self.prop(id, "node.name")))
            .collect();
        if others.iter().any(|&id| !self.prop(id, "node.name").starts_with(TAKEN)) && !self.noted_hidden {
            self.noted_hidden = true;
            Note::Hidden.write();
        }
        let node = |id: u32| Some(id) == ours || others.contains(&id);
        let nodes = self.nodes.keys().copied().filter(|&id| node(id));
        let ports = self.ports.iter().filter(|(_, port)| node(port.node)).map(|(&id, _)| id);
        let hidden: BTreeSet<u32> = nodes.chain(ports).collect();
        // PipeWire refuses a link to the node of an app that can not see the other
        // end. So an app that a block is plugged into sees us.
        let mut partners = BTreeSet::new();
        for want in &self.wants {
            if let Endpoint::App { .. } = &want.endpoint
                && let Some(node) = self.find(&want.endpoint)
            {
                partners.extend(self.prop(node, "client.id").parse::<u32>());
            }
        }
        // Without us in between, it has to see that one device as well.
        let mut met: BTreeMap<u32, BTreeSet<u32>> = BTreeMap::new();
        for want in &self.wants {
            let Some(from) = &want.direct else { continue };
            let (app, device) = if let Endpoint::App { .. } = from { (from, &want.endpoint) } else { (&want.endpoint, from) };
            if let (Some(app), Some(device)) = (self.find(app), self.find(device))
                && let Ok(client) = self.prop(app, "client.id").parse()
            {
                met.entry(client).or_default().insert(device);
            }
        }
        let is_of = |id: &u32, node: u32| *id == node || self.ports.get(id).is_some_and(|port| port.node == node);
        for (id, (client, had)) in &mut self.apps {
            let devices = met.get(id);
            let seen = |thing: &u32| {
                partners.contains(id) && ours.is_some_and(|ours| is_of(thing, ours))
                    || devices.is_some_and(|devices| devices.iter().any(|&device| is_of(thing, device)))
            };
            let less: BTreeSet<u32>;
            let hidden = if partners.contains(id) {
                less = hidden.iter().copied().filter(|thing| !seen(thing)).collect();
                &less
            } else {
                &hidden
            };
            let hide = hidden.difference(had).map(|&id| Permission::new(id, PermissionFlags::empty()));
            // Without an exception of its own, the usual rights count again.
            let show = had.difference(hidden).map(|&id| Permission::new(id, PermissionFlags::from_bits_retain(u32::MAX)));
            let new: Vec<_> = hide.chain(show).collect();
            if !new.is_empty() {
                client.update_permissions(&new);
                had.clone_from(hidden);
            }
        }
    }

    /// Whether this node of the session manager is on a card that other apps keep.
    fn is_left(&self, name: &str) -> bool {
        self.settings.leave.iter().any(|id| cards::is_on_card(name, DeviceDirection::Input, id) || cards::is_on_card(name, DeviceDirection::Output, id))
    }

    // ---- the output that the volume keys are for -----------------------------

    pub fn home(&self) -> &Home {
        self.was_home.as_ref().unwrap_or(&self.home)
    }

    /// Whether somebody has picked another output since the last call.
    pub fn take_picked(&mut self) -> bool {
        std::mem::take(&mut self.picked)
    }

    /// What we choose is in `chosen` at once, so this is somebody else, or the start.
    fn chosen_anew(&mut self, had: &str) {
        let now = self.chosen_output().to_string();
        if now == had {
            self.unsaid = false;
            self.hold();
            return;
        }
        let was = self.was_home.take();
        if let Some(was) = was.filter(|was| was.shown == now) {
            // We ended without giving it back, or nobody remembered that we did.
            self.home = was;
            Note::Home.write();
            self.hold();
            return;
        }
        self.picked = !had.is_empty();
        if self.home.is_away() {
            // Who follows the default, follows that.
            let home = std::mem::take(&mut self.home);
            self.let_loose(&home);
            Note::Home.remove();
        }
    }

    /// The output that somebody has picked last, or we. Empty if nobody ever did.
    pub fn chosen_output(&self) -> &str {
        &self.chosen[DeviceDirection::Output as usize]
    }

    /// The one in use.
    pub fn output(&self) -> &str {
        &self.now[DeviceDirection::Output as usize]
    }

    /// How loud it is in this one of our devices, if `heard` arrives from there.
    pub fn sounds(&self, endpoint: &Endpoint, heard: f32) -> Option<(String, Sounds)> {
        let Endpoint::Own { direction: direction @ DeviceDirection::Input, name, .. } = endpoint else { return None };
        let node = own_node(*direction, name);
        let volume = self.devices.get(&node)?.volume;
        // 1% in the desktop is a millionth, and there is no more than noise left.
        let sounds = if volume < 2e-6 { Sounds::Unknown } else { Sounds::Level(heard / volume) };
        Some((node, sounds))
    }

    /// Makes one of our devices the system's default output. Whoever plays to the
    /// default goes on where it is.
    pub fn show(&mut self, node: &str) {
        if self.metadata.is_empty() {
            return;
        }
        self.was_home = None;
        if !self.home.is_away() {
            let chosen = self.chosen_output().to_string();
            // What is in use follows what is chosen a moment later.
            let is_there = self.nodes.values().any(|props| props.get("node.name") == Some(&chosen));
            self.home.node = if is_there { chosen.clone() } else { self.output().into() };
            self.home.chosen = chosen;
        }
        if node == self.home.node {
            return self.go_home();
        }
        self.home.shown = node.into();
        Note::Home.write();
        // First those, or they would jump there and back.
        self.hold();
        self.choose(node);
    }

    /// Puts the default output back that somebody had picked.
    pub fn go_home(&mut self) {
        if self.home.is_away() && !self.metadata.is_empty() {
            let home = std::mem::take(&mut self.home);
            self.let_loose(&home);
            self.choose(&home.chosen);
        }
    }

    fn choose(&mut self, node: &str) {
        for (_, metadata, _) in self.metadata.values() {
            choose_output(metadata, node);
        }
        // It is said again by PipeWire, and is no news then.
        self.unsaid = self.chosen_output() != node;
        self.chosen[DeviceDirection::Output as usize] = node.into();
    }

    /// Sends apps that play to the default output to the one it was, for as long as
    /// another one stands in for it. Whoever asks for a device by itself is sent to
    /// that one: when it becomes the default, the session manager takes that for a
    /// wish to follow the default from then on (`linking.follow-default-target`).
    ///
    /// By the name of the node and not by its number, as everybody else does: the
    /// session manager remembers only numbers for an app. So nobody is sent there
    /// next time, and it shows which ones we have sent.
    fn hold(&mut self) {
        let mut connected = BTreeSet::new();
        connected.extend(self.wires.values().filter_map(|(from, _)| self.ports.get(from)).map(|port| port.node));
        // Before it is connected, the session manager may still know where it was last.
        let new = |(id, stream): &(&u32, &Stream)| stream.plays && !stream.known && stream.aim.is_some() && connected.contains(*id);
        let new: Vec<u32> = self.streams.iter().filter(new).map(|(&id, _)| id).collect();
        if !new.is_empty() {
            self.ask(new);
        }
        if !self.home.is_away() || self.home.node.is_empty() {
            return;
        }
        let mut sends = Vec::new();
        for (&id, stream) in self.streams.iter().filter(|(id, stream)| stream.plays && stream.known && connected.contains(id)) {
            // -1 is the default one.
            let sent = |key: &str| self.targets.get(&(id, key.into())).is_some_and(|to| to != "-1");
            if sent("target.object") || sent("target.node") {
                continue;
            }
            let Some(aim) = &stream.aim else { continue };
            let to = match aim {
                Some(aim) => self.nodes.values().find(|p| p.get("object.serial") == Some(aim)).and_then(|p| p.get("node.name")).unwrap_or(aim),
                None => &self.home.node,
            };
            sends.push((id, to.to_string()));
        }
        sends.into_iter().for_each(|(id, to)| self.send(id, Some(&to)));
    }

    /// Asks anew where all streams were sent. PipeWire (1.6.2) sometimes does not say
    /// it for one that has just begun, about 1 in 100. That one would be sent away
    /// from the device that somebody had given it, and the session manager forgets
    /// that device.
    fn ask(&mut self, streams: Vec<u32>) {
        // What we chose last could be missing in the answer.
        if self.asked.is_some() || self.unsaid {
            return;
        }
        for (_, _, global) in std::mem::take(&mut self.metadata).into_values() {
            if let Ok(metadata) = self.registry.bind::<pw::metadata::Metadata, _>(&global) {
                self.listen_to_metadata(global, metadata);
            }
        }
        self.asked = self.core.sync(0).ok().map(|seq| (seq.seq(), streams));
    }

    /// Nothing may be chosen now, because what was chosen before is still to be said.
    pub fn is_asking(&self) -> bool {
        self.asked.is_some()
    }

    fn let_loose(&mut self, home: &Home) {
        let asks = |stream: &u32| self.streams.get(stream).is_some_and(|stream| matches!(stream.aim, Some(Some(_))));
        let ours = |to: &str| to == home.node || to.starts_with(OWN);
        let sent = self.targets.iter().filter(|((stream, key), to)| key == "target.object" && !asks(stream) && ours(to));
        let sent: Vec<u32> = sent.map(|((stream, _), _)| *stream).collect();
        sent.into_iter().for_each(|stream| self.send(stream, None));
    }

    fn send(&mut self, stream: u32, to: Option<&str>) {
        for (_, metadata, _) in self.metadata.values() {
            metadata.set_property(stream, "target.object", to.map(|_| "Spa:String"), to);
        }
        // PipeWire does not always say it again.
        let key = (stream, "target.object".to_string());
        match to {
            Some(to) => self.targets.insert(key, to.into()),
            None => self.targets.remove(&key),
        };
    }

    /// An app that was sent to one of our devices, and played on while we restarted,
    /// still has the number of the device that is gone. It gets the new one, but only
    /// once that is connected: the session manager remembers "nowhere" for an app that
    /// is sent to a device which it has not heard of yet.
    fn call_back(&mut self) {
        let ours = self.nodes.values().filter_map(|p| Some((p.get("object.serial")?, p.get("node.name")?)));
        let ours: BTreeMap<String, String> = ours.filter(|(_, name)| name.starts_with(OWN)).map(|(number, name)| (number.into(), name.into())).collect();
        for ((stream, key), number) in &self.targets {
            if key == "target.object"
                && !self.nodes.values().any(|props| props.get("object.serial") == Some(number))
                && let Some(name) = self.old_numbers.get(number)
                && let Some((&id, new)) = self.nodes.iter().find(|(_, props)| props.get("node.name") == Some(name)).map(|(id, _)| (id, self.prop(*id, "object.serial")))
                && self.ready()
                && self.is_connected(id)
            {
                for (_, metadata, _) in self.metadata.values() {
                    metadata.set_property(*stream, key, Some("Spa:Id"), Some(new));
                }
            }
        }
        if ours != self.numbers {
            self.numbers = ours;
            if let Some(Err(error)) = numbers_file().map(|file| files::save(&file, &self.numbers)) {
                eprintln!("The numbers of the devices could not be saved: {error}");
            }
        }
    }

    /// Sends whoever uses a device with an old title to the one with the new title,
    /// once that is connected.
    fn retire(&mut self) {
        if self.retiring.is_empty() || !self.ready() {
            return;
        }
        let Some(pairs) = self.retired() else { return };
        let mut moves = Vec::new();
        for (before, new) in pairs {
            for ((stream, key), value) in &self.targets {
                let (was, is) = if key == "target.object" {
                    (self.prop(before, "object.serial").to_string(), self.prop(new, "object.serial").to_string())
                } else {
                    (before.to_string(), new.to_string())
                };
                if *value == was {
                    moves.push((*stream, key.clone(), is));
                }
            }
        }
        for (_, metadata, _) in self.metadata.values() {
            for (stream, key, value) in &moves {
                metadata.set_property(*stream, key, Some("Spa:Id"), Some(value));
            }
        }
        // What is there without having been sent there finds the new one by its name.
        self.retiring.clear();
    }

    /// The devices with an old title, each with the one that takes its place. None
    /// if one of those is not connected yet.
    fn retired(&self) -> Option<Vec<(u32, u32)>> {
        let mut pairs = Vec::new();
        for old in &self.retiring {
            let name = value_of(&old.made.of, "node.name");
            let mut all: Vec<u32> = self.nodes.keys().copied().filter(|&id| Some(self.prop(id, "node.name")) == name).collect();
            all.sort_by_key(|&id| self.serial(id));
            let new = all.pop()?;
            if all.is_empty() || !self.is_connected(new) {
                return None;
            }
            pairs.extend(all.into_iter().map(|before| (before, new)));
        }
        Some(pairs)
    }

    fn retiring_ports(&self) -> Vec<u32> {
        let names: Vec<&str> = self.retiring.iter().filter_map(|node| value_of(&node.made.of, "node.name")).collect();
        let nodes = self.nodes.keys().copied().filter(|&id| names.contains(&self.prop(id, "node.name")));
        nodes.flat_map(|id| [DeviceDirection::Input, DeviceDirection::Output].map(|way| self.channels(id, way))).flatten().collect()
    }

    /// Whether all channels of one of our own devices are linked with us.
    fn is_connected(&self, node: u32) -> bool {
        let linked = |port: u32| self.links.keys().any(|&(from, to)| from == port || to == port);
        let direction = if self.prop(node, "media.class") == "Audio/Sink" { DeviceDirection::Input } else { DeviceDirection::Output };
        let ports = self.channels(node, direction);
        !ports.is_empty() && ports.into_iter().all(linked)
    }

    /// Goes up with every object, and is never used again.
    fn serial(&self, id: u32) -> u64 {
        self.prop(id, "object.serial").parse().unwrap_or(0)
    }

    fn settle_devices(&mut self) {
        let mut wanted: BTreeMap<String, Vec<(&'static str, String)>> = BTreeMap::new();
        for want in &self.wants {
            let Endpoint::Own { direction, name, channels } = &want.endpoint else { continue };
            let title = &want.title;
            let node = own_node(*direction, name);
            let of = vec![
                ("factory.name", "support.null-audio-sink".into()),
                ("node.name", node.clone()),
                ("node.description", title.clone()),
                ("media.class", if *direction == DeviceDirection::Input { "Audio/Sink" } else { "Audio/Source/Virtual" }.into()),
                ("audio.channels", channels.to_string()),
                ("audio.position", positions(*channels).into()),
                // What says "true" here, KDE hides from its lists of devices.
                ("node.virtual", "false".into()),
                // Rather than any device that is not on a sound card, such as a
                // loudspeaker in the network, which nobody picked.
                ("priority.session", "3000".into()),
                // Makes the volume that an app or the desktop shows for it work.
                ("monitor.channel-volumes", "true".into()),
                // It goes with us. Apps then use the real device again, and do
                // not play to nobody.
                ("object.linger", "false".into()),
            ];
            wanted.entry(node).or_insert(of);
        }
        let rate = self.settings.rate.unwrap_or(self.usual_rate);
        for line in &self.lines {
            // The session manager is still putting its own away.
            if self.nodes.values().any(|p| p.get("node.name").is_some_and(|name| line.is_on_card_of(name))) {
                continue;
            }
            if let Some(form) = line.form(rate) {
                wanted.insert(line.node_name(), hardware_node(line, form));
            }
        }
        for (name, node) in std::mem::take(&mut self.devices) {
            match wanted.get(&name) {
                Some(of) if *of == node.made.of => drop(self.devices.insert(name, node)),
                // Only the title is another. PipeWire cannot change that, so there
                // is a new device in its place, and nobody is to notice.
                Some(of) if name.starts_with(OWN) && same_but_title(of, &node.made.of) => self.retiring.push(node),
                _ => {}
            }
        }
        // The block may be gone again before its new device was there.
        self.retiring.retain(|old| value_of(&old.made.of, "node.name").is_some_and(|name| wanted.contains_key(name)));
        for (name, of) in wanted {
            if !self.devices.contains_key(&name)
                && let Some(made) = self.make::<pw::node::Node>("adapter", of) {
                    let (tell, told, number) = (self.tell.clone(), self.tell.clone(), made.number);
                    let listener = made
                        .object
                        .add_listener_local()
                        .info(move |info| {
                            if let NodeState::Error(why) = info.state() {
                                tell(Event::Lost(number, Some(why.into())));
                            }
                        })
                        .param(move |_, _, _, _, param| {
                            if let Some(volume) = param.and_then(volume_of) {
                                told(Event::Volume(number, volume));
                            }
                        })
                        .register();
                    made.object.subscribe_params(&[ParamType::Props]);
                    self.devices.insert(name, OwnNode { volume: 1.0, _listener: listener, made });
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
                        Endpoint::Hardware { channels, .. } | Endpoint::App { channels, .. } => channels[place],
                    };
                    let Some(&theirs) = theirs.get(channel) else { continue };
                    if let Some(from) = &want.direct {
                        // While the other end is away there is nothing to hear. A way
                        // through us until then would double its first moments.
                        wanted.extend(self.port_of(from, place.min(from.channels() - 1)).map(|port| (port, theirs)));
                        continue;
                    }
                    let link = match want.endpoint.direction() {
                        DeviceDirection::Input => ours_in.get(want.first + place).map(|&to| (theirs, to)),
                        DeviceDirection::Output => ours_out.get(want.first + place).map(|&from| (from, theirs)),
                    };
                    wanted.extend(link);
                }
            }
        }
        let sockets = self.midi_ports();
        let controls = self.controls.iter().zip(sockets.iter().skip(KEYBOARD_PORTS));
        for (wish, &to) in self.keyboards.iter().zip(&sockets).chain(controls) {
            // Any one that somebody can play on. What an app sends has to be picked.
            let fits = |p: &Port| self.keyboard(p).is_some_and(|k| if wish.is_empty() { p.physical || self.is_bridge(p) } else { k.id == *wish });
            wanted.extend(self.ports.iter().filter(|(_, p)| fits(p)).map(|(&from, _)| (from, to)));
        }
        let renewed = if self.ready() { self.drop_stale() } else { BTreeMap::new() };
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
                            if info.props().and_then(|props| props.get("link.feedback")) == Some("true") {
                                tell(Event::Circle(number));
                            }
                            if matches!(info.state(), LinkState::Paused | LinkState::Active) {
                                tell(Event::Ready(number));
                            }
                        })
                        .register();
                    self.links.insert(link, Link { made, since: Instant::now(), ready: false, circle: false, renewed: renewed.get(&link).copied().unwrap_or(0), _listener: listener });
                }
            }
        }
        if self.ready() {
            // One with an old title goes on until the new one is connected.
            let old: Vec<u32> = if self.retired().is_none() { self.retiring_ports() } else { Vec::new() };
            self.links.retain(|link, _| wanted.contains(link) || old.contains(&link.0) || old.contains(&link.1));
        }
        self.let_go();
    }

    /// Those of our node that keyboards are connected to, in order, and then those
    /// for controllers.
    fn midi_ports(&self) -> Vec<u32> {
        let Some(ours) = self.filter.as_ref().and_then(Filter::node) else { return Vec::new() };
        let mut ports: Vec<_> = self.ports.iter().filter(|(_, p)| p.node == ours && p.midi && p.inwards).collect();
        ports.sort_by_key(|(_, port)| port.index);
        ports.into_iter().map(|(id, _)| *id).collect()
    }

    /// A keyboard that is unplugged can't say any more that its keys are up.
    fn let_go(&mut self) {
        let sockets = self.midi_ports();
        let now: BTreeSet<_> = self.links.keys().filter(|link| sockets.contains(&link.1)).copied().collect();
        for (_, to) in self.fed.difference(&now) {
            if let (Some(place), Some(filter)) = (sockets.iter().position(|s| s == to), &self.filter) {
                filter.let_go.fetch_or(1 << place, Relaxed);
            }
        }
        self.fed = now;
    }

    /// Where links go round, PipeWire lets the last one of them wait a cycle, and
    /// computes its two ends the other way round. It never looks at that again. So
    /// once the circle is open, that order can contradict links made later: every
    /// node waits for another, and all sound stops for good. Such a link goes here,
    /// and is made anew. Says how often that was done to each.
    fn drop_stale(&mut self) -> BTreeMap<(u32, u32), u8> {
        if !self.links.values().any(|link| link.circle) {
            return BTreeMap::new();
        }
        let node = |port: u32| self.ports.get(&port).map(|port| port.node);
        let mut next: BTreeMap<u32, BTreeSet<u32>> = BTreeMap::new();
        for &(from, to) in self.wires.values() {
            let (Some(from), Some(to)) = (node(from), node(to)) else { return BTreeMap::new() };
            next.entry(from).or_default().insert(to);
        }
        let mut stale = BTreeMap::new();
        for (&ports, link) in self.links.iter_mut().filter(|(_, link)| link.circle) {
            let (Some(from), Some(to)) = (self.ports.get(&ports.0), self.ports.get(&ports.1)) else { continue };
            if leads(&next, to.node, from.node) {
                link.renewed = 0;
            } else if link.renewed < 3 {
                // PipeWire can know of a circle a moment before we do, but not for ever.
                stale.insert(ports, link.renewed + 1);
            }
        }
        self.links.retain(|ports, _| !stale.contains_key(ports));
        stale
    }

    /// An app with sockets of its own also connects itself to the system's default
    /// device. Where a block has such a socket, that would be heard twice, so only
    /// the block's cable stays. Other sockets keep what they are connected to, but
    /// only hardware that they were given.
    fn unplug_others(&self) {
        let mut taken: BTreeSet<u32> = BTreeSet::new();
        let mut apps = BTreeSet::new();
        for want in &self.wants {
            let Endpoint::App { direction, channels, .. } = &want.endpoint else { continue };
            let Some(node) = self.find(&want.endpoint) else { continue };
            apps.insert(node);
            let ports = self.channels(node, *direction);
            taken.extend(channels.iter().filter_map(|&channel| ports.get(channel)));
        }
        if taken.is_empty() {
            return;
        }
        let hardware: BTreeSet<u32> = [DeviceDirection::Input, DeviceDirection::Output]
            .into_iter()
            .flat_map(|direction| self.hardware(direction))
            .collect();
        let node = |port: u32| self.ports.get(&port).map(|port| port.node);
        for (&id, link) in &self.wires {
            let unwanted = [(link.0, link.1), (link.1, link.0)].into_iter().any(|(app, device)| {
                let Some(device) = node(device) else { return false };
                let name = self.prop(device, "node.name");
                taken.contains(&app) && (name.starts_with(OWN) || hardware.contains(&device))
                    || node(app).is_some_and(|app| apps.contains(&app)) && hardware.contains(&device) && !self.is_left(name)
            });
            if unwanted && !self.links.contains_key(link) {
                self.registry.destroy_global(id);
            }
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

/// Whether one can get from here to there along these links.
fn leads(next: &BTreeMap<u32, BTreeSet<u32>>, from: u32, to: u32) -> bool {
    let (mut seen, mut open) = (BTreeSet::new(), vec![from]);
    while let Some(at) = open.pop() {
        if at == to {
            return true;
        }
        if seen.insert(at) {
            open.extend(next.get(&at).into_iter().flatten());
        }
    }
    false
}

/// Connects for a moment, to undo what a core left behind. `each` gets everything
/// there is in PipeWire, and `then` runs once it has seen all of it.
fn visit(each: impl Fn(&pw::registry::RegistryRc, &GlobalObject<&DictRef>) + 'static, then: impl FnOnce()) {
    let visit = || -> Result<(), pw::Error> {
        pw::init();
        let main = pw::main_loop::MainLoopRc::new(None)?;
        let context = pw::context::ContextRc::new(&main, None)?;
        let core = context.connect_rc(None)?;
        let registry = core.get_registry_rc()?;
        let _listener = registry
            .add_listener_local()
            .global({
                let registry = registry.clone();
                move |global| each(&registry, global)
            })
            .register();
        let turn = || -> Result<(), pw::Error> {
            let reached = Rc::new(std::cell::Cell::new(None));
            let _listener = core
                .add_listener_local()
                .done({
                    let reached = reached.clone();
                    move |_, seq| reached.set(Some(seq))
                })
                .register();
            let last = core.sync(0)?;
            // It may be PipeWire that has crashed. Then there is nothing to undo.
            let until = Instant::now() + Duration::from_secs(1);
            while reached.get() != Some(last) && Instant::now() < until {
                main.loop_().iterate(pw::loop_::Timeout::Finite(Duration::from_millis(20)));
            }
            Ok(())
        };
        turn()?;
        then();
        turn()
    };
    if let Err(error) = visit() {
        eprintln!("PipeWire could not be put back as it was: {error}");
    }
}

/// Leaves rate and buffer size to PipeWire again, after a core that could not.
pub fn free_clock() {
    let found = Rc::new(std::cell::RefCell::new(None));
    let each = {
        let found = found.clone();
        move |registry: &pw::registry::RegistryRc, global: &GlobalObject<&DictRef>| {
            let name = global.props.and_then(|p| p.get("metadata.name"));
            if global.type_ == ObjectType::Metadata && name == Some("settings") {
                *found.borrow_mut() = registry.bind::<pw::metadata::Metadata, _>(global).ok();
            }
        }
    };
    visit(each, || {
        // The handles must not outlive the connection.
        if let Some(clock) = found.take() {
            for key in ["clock.force-rate", "clock.force-quantum"] {
                clock.set_property(0, key, None, Some("0"));
            }
        }
    });
}

/// PipeWire's numbers are only good until the next login.
fn numbers_file() -> Option<std::path::PathBuf> {
    Some(files::runtime()?.join("devices.json"))
}

/// An empty name for none.
fn choose_output(metadata: &pw::metadata::Metadata, node: &str) {
    let value = serde_json::json!({ "name": node }).to_string();
    let value = (!node.is_empty()).then_some(value.as_str());
    metadata.set_property(0, "default.configured.audio.sink", value.map(|_| "Spa:String:JSON"), value);
}

/// Gives the default output back, after a core that could not.
pub fn put_home(home: &Home) {
    let found = Rc::new(std::cell::RefCell::new(None));
    let each = {
        let found = found.clone();
        move |registry: &pw::registry::RegistryRc, global: &GlobalObject<&DictRef>| {
            let name = global.props.and_then(|p| p.get("metadata.name"));
            if global.type_ == ObjectType::Metadata && name == Some("default") {
                *found.borrow_mut() = registry.bind::<pw::metadata::Metadata, _>(global).ok();
            }
        }
    };
    visit(each, || {
        // The handles must not outlive the connection.
        if let Some(metadata) = found.take() {
            choose_output(&metadata, &home.chosen);
        }
    });
}

/// The loudest channel's volume in the properties of a device, if they say so.
fn volume_of(param: &Pod) -> Option<f32> {
    let Ok((_, Value::Object(object))) = PodDeserializer::deserialize_any_from(param.as_bytes()) else { return None };
    let of = |key| object.properties.iter().find(|one| one.key == key).map(|one| &one.value);
    let Value::ValueArray(ValueArray::Float(volumes)) = of(libspa_sys::SPA_PROP_channelVolumes)? else { return None };
    let muted = of(libspa_sys::SPA_PROP_mute) == Some(&Value::Bool(true));
    Some(if muted { 0.0 } else { volumes.iter().copied().fold(0.0, f32::max) })
}

/// Lets all apps see everything again that [`Audio::hide`] took from them.
pub fn show_all() {
    type Found = (Vec<pw::client::Client>, Vec<Permission>);
    let found = Rc::new(std::cell::RefCell::new(Found::default()));
    let each = {
        let found = found.clone();
        move |registry: &pw::registry::RegistryRc, global: &GlobalObject<&DictRef>| {
            let (clients, things) = &mut *found.borrow_mut();
            match global.type_ {
                ObjectType::Client if global.props.and_then(|p| p.get("application.name")).is_some_and(sees_less) => {
                    clients.extend(registry.bind::<pw::client::Client, _>(global));
                }
                // "All bits" takes an exception away, so that the usual rights count.
                ObjectType::Node | ObjectType::Port => {
                    things.push(Permission::new(global.id, PermissionFlags::from_bits_retain(u32::MAX)));
                }
                _ => {}
            }
        }
    };
    visit(each, || {
        let (clients, things) = found.take();
        for client in clients {
            client.update_permissions(&things);
        }
    });
}

fn value_of<'a>(props: &'a [(&'static str, String)], key: &str) -> Option<&'a str> {
    props.iter().find(|(one, _)| *one == key).map(|(_, value)| value.as_str())
}

/// The session manager has to know everything, and so do the tools that look for
/// faults.
fn sees_less(app: &str) -> bool {
    !["WirePlumber", "pw-", "LivePatch"].iter().any(|knows| app.starts_with(knows))
}

/// How the part of Discord that does calls names itself, instead of saying Discord.
const VOICE: &str = "WEBRTC VoiceEngine";
/// Programs that are Discord with another window around it.
const DISCORDS: [&str; 5] = ["vesktop", "equibop", "legcord", "armcord", "webcord"];

/// Whose stream it is, from its properties.
fn program<'a>(records: bool, prop: impl Fn(&str) -> Option<&'a str>) -> Option<Program> {
    let name = prop("application.name").unwrap_or_default();
    let binary = prop("application.process.binary").filter(|binary| !binary.is_empty()).unwrap_or(name);
    let id = binary.to_lowercase();
    if id.is_empty() {
        return None;
    }
    // What the meters of a volume control and recorders of the whole system listen to is no microphone.
    let copy = ["stream.monitor", "stream.capture.sink"].iter().any(|key| prop(key) == Some("true"));
    // Discord may close the microphone while it is muted, but the voices of the others go on.
    let calls = if records { !copy } else { name == VOICE };
    if id.contains("discord") || id == VOICE.to_lowercase() || DISCORDS.iter().any(|one| id.contains(one)) {
        return Some(Program { id: "discord".into(), name: "Discord".into(), calls });
    }
    // Browsers put "input" behind their name while they record.
    let name = name.strip_suffix(" input").unwrap_or(name);
    let name = if name.is_empty() || name == VOICE { binary } else { name };
    Some(Program { id, name: name.into(), calls })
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

/// Plays into a sound card, or records from it, without a session manager.
fn hardware_node(line: &Line, (rate, channels): (u32, u32)) -> Vec<(&'static str, String)> {
    let input = line.direction == DeviceDirection::Input;
    let position = match channels {
        1 => "MONO".into(),
        2 => "FL,FR".into(),
        _ => (0..channels).map(|i| format!("AUX{i}")).collect::<Vec<_>>().join(","),
    };
    vec![
        ("factory.name", if input { "api.alsa.pcm.source" } else { "api.alsa.pcm.sink" }.into()),
        ("node.name", line.node_name()),
        ("node.description", line.name.clone()),
        // Apps and the desktop do not list this kind.
        ("media.class", if input { "Audio/Source/Internal" } else { "Audio/Sink/Internal" }.into()),
        ("api.alsa.path", format!("hw:{},{}", line.card, line.device)),
        ("api.alsa.pcm.card", line.card.to_string()),
        // In and out of one card run on one clock. Without this, PipeWire takes
        // them for two and resamples every channel of one of them.
        ("clock.name", format!("api.alsa.{}", line.card)),
        ("api.alsa.pcm.stream", if input { "capture" } else { "playback" }.into()),
        ("audio.rate", rate.to_string()),
        ("audio.channels", channels.to_string()),
        ("audio.position", position),
        ("adapter.auto-port-config", "{ mode = dsp monitor = false control = false position = preserve }".into()),
        ("priority.session", line.rank.to_string()),
        // One of these gives the time to all others. As in the session manager,
        // that is an input if there is one.
        ("priority.driver", (line.rank + if input { 2000 } else { 1000 }).to_string()),
        // Nobody else would put it to sleep.
        ("node.pause-on-idle", "true".into()),
        ("object.linger", "false".into()),
    ]
}

fn same_but_title(a: &[(&str, String)], b: &[(&str, String)]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a == b || (a.0 == b.0 && a.0 == "node.description"))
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
const AUDIO: &str = "32 bit float mono audio";
const MIDI: &str = "8 bit raw midi";

/// Our node.
struct Filter {
    let_go: Arc<AtomicU32>,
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
        // SAFETY: the audio thread is not there yet, see below.
        let let_go = unsafe { &*sound.0.get() }.let_go.clone();
        let mut filter = Self { let_go, raw, hook: Box::new(unsafe { std::mem::zeroed() }), inputs, outputs, _events: events, _data: data };
        // SAFETY: hook, events and data stay where they are until the filter is destroyed.
        unsafe {
            let data = ptr::from_ref(&*filter._data).cast_mut().cast();
            pw::sys::pw_filter_add_listener(raw.as_ptr(), &mut *filter.hook, &*filter._events, data);
        }
        // SAFETY: the audio thread gets to it with `pw_filter_connect`, and the
        // filter before this one is gone.
        let engine = unsafe { &mut *sound.0.get() };
        engine.ports_in = filter.ports(libspa_sys::SPA_DIRECTION_INPUT, "in", AUDIO, inputs)?;
        engine.ports_midi = filter.ports(libspa_sys::SPA_DIRECTION_INPUT, "keyboard", MIDI, KEYBOARD_PORTS)?;
        engine.ports_control = filter.ports(libspa_sys::SPA_DIRECTION_INPUT, "control", MIDI, KEYBOARD_PORTS)?;
        engine.ports_out = filter.ports(libspa_sys::SPA_DIRECTION_OUTPUT, "out", AUDIO, outputs)?;
        engine.inputs = vec![ptr::null(); inputs];
        engine.outputs = vec![ptr::null_mut(); outputs];
        let flags = pw::sys::pw_filter_flags_PW_FILTER_FLAG_RT_PROCESS;
        // SAFETY: no parameters are given.
        if unsafe { pw::sys::pw_filter_connect(raw.as_ptr(), flags, ptr::null_mut(), 0) } < 0 {
            return Err(pw::Error::CreationFailed);
        }
        Ok(filter)
    }

    fn ports(&self, direction: u32, name: &str, format: &str, count: usize) -> Result<Vec<*mut c_void>, pw::Error> {
        let port = |i| {
            let mut props = PropertiesBox::new();
            props.insert("format.dsp", format);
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

/// Hands on what was played on the keyboards and moved on the controllers in this cycle.
///
/// # Safety
/// The ports are those of the filter that is in its `process`.
unsafe fn listen(engine: &mut Engine, frames: u32) {
    let gone = engine.let_go.swap(0, Relaxed);
    let Engine { renderer, ports_midi, ports_control, ringer, .. } = engine;
    for (place, &port) in ports_midi.iter().enumerate() {
        if gone & 1 << place != 0 {
            LET_GO.into_iter().for_each(|bytes| renderer.midi_arrives(place, Midi { at: 0, bytes }));
        }
        // SAFETY: it is one of the filter's.
        unsafe {
            messages(port, |message| {
                let at = message.at.min(frames - 1);
                renderer.midi_arrives(place, Midi { at, ..message });
            });
        }
    }
    for (place, &port) in ports_control.iter().enumerate() {
        // SAFETY: it is one of the filter's.
        unsafe { messages(port, |message| ringer.arrives(place, message.bytes)) };
    }
    ringer.ring();
}

/// Everything that has arrived at a MIDI port in this cycle.
///
/// # Safety
/// The port is one of the filter that is in its `process`.
unsafe fn messages(port: *mut c_void, each: impl FnMut(Midi)) {
    // SAFETY: null, or a buffer that is ours until it is given back, with
    // one block of data that is mapped.
    unsafe {
        let buffer = pw::sys::pw_filter_dequeue_buffer(port);
        let Some(held) = buffer.as_ref().and_then(|b| b.buffer.as_ref()) else { return };
        if held.n_datas > 0
            && let Some(data) = held.datas.as_ref()
            && let Some(chunk) = data.chunk.as_ref()
            && !data.data.is_null()
        {
            let start = chunk.offset.min(data.maxsize);
            let size = chunk.size.min(data.maxsize - start);
            midi::read(std::slice::from_raw_parts(data.data.cast::<u8>().add(start as usize), size as usize), each);
        }
        pw::sys::pw_filter_queue_buffer(port, buffer);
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
        listen(engine, frames);
        // A driver that says no time, or one of another clock.
        let (said, real) = (position.clock.nsec, now());
        let start = if said.abs_diff(real) < 1_000_000_000 { said } else { real };
        let cycle = Cycle { start, frames, rate };
        engine.door.enter(&mut engine.renderer, cycle);
        engine.renderer.process(frames as usize, rate, &engine.inputs, &engine.outputs);
        engine.door.leave(&engine.renderer, cycle);
    }
    let meter = &engine.meter;
    if meter.listens.load(Relaxed) {
        for (heard, &input) in meter.heard.iter().zip(&engine.inputs).filter(|(_, input)| !input.is_null()) {
            // SAFETY: as above, and nobody writes there before the next cycle.
            let samples = unsafe { std::slice::from_raw_parts(input, frames as usize) };
            let most = samples.iter().fold(0, |most, sample| sample.abs().to_bits().max(most));
            heard.fetch_max(most, Relaxed);
        }
    }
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

#[cfg(test)]
mod tests {
    use super::program;

    #[test]
    fn who_is_on_a_call() {
        let of = |records, props: &[(&str, &'static str)]| {
            let found = program(records, |key| props.iter().find(|(k, _)| *k == key).map(|(_, v)| *v)).unwrap();
            (found.id, found.name, found.calls)
        };
        let is = |id: &str, name: &str, calls| (id.to_string(), name.to_string(), calls);
        let voice = [("application.name", "WEBRTC VoiceEngine"), ("application.process.binary", "Discord")];
        assert_eq!(of(true, &voice), is("discord", "Discord", true));
        assert_eq!(of(false, &voice), is("discord", "Discord", true), "muted");
        let sounds = [("application.name", "Chromium"), ("application.process.binary", "Discord")];
        assert_eq!(of(false, &sounds), is("discord", "Discord", false), "a message arrives");
        let vesktop = [("application.name", "Chromium input"), ("application.process.binary", "vesktop.bin")];
        assert_eq!(of(true, &vesktop), is("discord", "Discord", true));
        let browser = [("application.name", "Google Chrome input"), ("application.process.binary", "chrome")];
        assert_eq!(of(true, &browser), is("chrome", "Google Chrome", true));
        let meter = [("application.name", "Volume Control"), ("application.process.binary", "pavucontrol"), ("stream.monitor", "true")];
        assert_eq!(of(true, &meter), is("pavucontrol", "Volume Control", false));
    }
}
