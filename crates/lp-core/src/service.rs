//! Everything that is decided: the patch, who is told what, and what the audio
//! and the graph should be. Runs on the main thread.

use crate::audio::{self, Audio, Simulation, MOST_PORTS, Meter, PATIENCE, Sound, Tell, Want};
use crate::calls::{self, Away, Calls};
use crate::cards::{Cards, Found};
use crate::blocks::{keypad::KEYPAD, roll::{MOST_NOTES, NOTES, Note, ROLL}, sampler::{BY_HAND, CUTS, SAMPLE, SAMPLER}};
use crate::midi::{KEYBOARD, port_of};
use crate::blocks::midi_out::{INSTRUMENT, MIDI_OUT};
use crate::seq::Post;
use crate::blocks::speakers::SPEAKERS;
use crate::compile::{self, Compiled, Effects, Endpoint, cable_edge, compile, follow_rooms, param_place, readings, tap, traces};
use crate::document::{self, find_param, problem};
use crate::kinds::Kinds;
use crate::server::{Client, FromClient};
use crate::names::Names;
use crate::remote::SECONDS;
use crate::shortcuts::{self, Action, Shortcuts, Told};
use crate::files;
use crate::controls::{self, Controls};
use crate::{samples, saved, scenes};
use crate::tray::{self, Tray};
use crate::volume::{self, Home, Sounds, Volume};
use lp_graph::{Graph, GraphError};
use lp_protocol::*;
use pipewire::main_loop::MainLoopRc;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, atomic::Ordering::Relaxed};
use std::time::{Duration, Instant};

pub enum Message {
    Audio(audio::Event),
    Client(FromClient),
    Shortcut(shortcuts::Told),
    Tray(tray::Chosen),
    Sample(samples::Told),
    /// Something was moved on a MIDI controller.
    Controls,
    /// Other instruments are there now.
    Instruments,
    /// The system wants the core to end.
    End,
}

/// Something that is to happen later, once.
#[derive(Default)]
struct Due(Option<Instant>);

impl Due {
    fn within(&mut self, time: Duration) {
        let at = Instant::now() + time;
        self.0 = Some(self.0.map_or(at, |had| had.min(at)));
    }
    fn take(&mut self) -> bool {
        self.0.take_if(|at| *at <= Instant::now()).is_some()
    }
}

struct Window {
    client: Client,
    greeted: bool,
    /// Highest levels since it asked the last time.
    peaks: Vec<f32>,
    /// Lowest and highest sample of each cable since then.
    swings: Vec<(f32, f32)>,
}

/// Channels of our node that an endpoint has.
#[derive(Clone)]
struct Place {
    endpoint: Endpoint,
    first: usize,
    title: String,
    direct: Option<Endpoint>,
}

pub struct Service {
    kinds: Kinds,
    patch: Patch,
    names: Names,
    revision: u32,
    settings: Settings,
    effects: Effects,
    graph: Graph,
    compiled: Compiled,
    places: BTreeMap<String, Place>,
    /// Endpoints that stay until their sound has faded out.
    leaving: BTreeMap<String, Place>,
    layout: LevelsLayout,
    /// The nodes that the layout's readings come from.
    readings: Vec<String>,
    traces: Vec<String>,
    sound: Sound,
    meter: Arc<Meter>,
    audio: Option<Audio>,
    running: bool,
    devices: Vec<Device>,
    apps: Vec<Device>,
    programs: Vec<Program>,
    calls: Calls,
    /// Somebody has said what to do on calls, which may be for one that goes on.
    new_rules: bool,
    status: Status,
    /// Somebody has a window open.
    watched: bool,
    windows: HashMap<u64, Window>,
    folder: Option<PathBuf>,
    main: MainLoopRc,
    tell: Tell,
    samples: samples::Tell,
    ended: bool,
    /// The key of the scene that each mixer recalled last.
    recalled: HashMap<BlockId, usize>,

    connect: Due,
    settle: Due,
    poll: Due,
    save: Due,
    unsaved: Option<String>,
    /// The system's own default devices, for when ours take their place.
    real: [String; 2],
    /// Who gets the volume keys.
    volume: Volume,
    home: Home,
    listen: Due,
    stop_metering: Due,
    keyboards: Vec<Keyboard>,
    /// MIDI for apps and instruments, and what of them is there.
    post: Option<Post>,
    instruments: Vec<Keyboard>,
    /// Keys of keyboards on the bench that are down, with the window that holds them.
    down: BTreeMap<(BlockId, u8), u64>,
    controls: Controls,
    /// The window that wants to know which control is moved.
    learner: Option<u64>,
    /// What is on the sound cards that are ours alone.
    found: Found,
    /// After `audio`, which has to be done with them first.
    cards: Option<Cards>,
    simulation: Option<Simulation>,
    shortcuts: Option<Shortcuts>,
    offered: Vec<Action>,
    /// The key of each action that has a shortcut.
    keys: BTreeMap<String, String>,
    tray: Option<Tray>,
    /// The menu follows a little later: a fader that moves changes the patch all the time.
    show_scenes: Due,
}

/// While sound runs, the status is looked at this often.
const LOOK: Duration = Duration::from_millis(500);
/// A device arrives as dozens of events. Half of them would make half a device.
const ARRIVAL: Duration = Duration::from_millis(20);
const SHOW: Duration = Duration::from_millis(100);
const FADE_POLL: Duration = Duration::from_millis(3);

impl Service {
    #[allow(clippy::too_many_arguments, reason = "called once, at the start")]
    pub fn new(kinds: Kinds, folder: Option<PathBuf>, main: MainLoopRc, tell: Tell, samples: samples::Tell, cards: Option<Cards>, shortcuts: Option<Shortcuts>, tray: Option<Tray>, other_instruments: impl Fn() + Send + 'static) -> Self {
        let simulation = std::env::var_os("LIVEPATCH_SIMULATE").map(|_| Simulation::default());
        let (graph, renderer) = Graph::new(48_000);
        let (sound, meter, moved, outside) = Sound::new(renderer);
        let post = simulation.is_none().then(|| Post::start(outside, other_instruments)).and_then(|started| started.inspect_err(|why| eprintln!("No MIDI for apps and instruments: {why}")).ok());
        let mut service = Self {
            kinds,
            patch: Patch::default(),
            names: Names::default(),
            revision: 0,
            settings: Settings::default(),
            effects: Effects::default(),
            graph,
            compiled: Compiled::default(),
            places: BTreeMap::new(),
            leaving: BTreeMap::new(),
            layout: LevelsLayout::default(),
            readings: Vec::new(),
            traces: Vec::new(),
            sound,
            meter,
            audio: None,
            running: false,
            devices: Vec::new(),
            apps: Vec::new(),
            programs: Vec::new(),
            calls: Calls::default(),
            new_rules: false,
            keyboards: Vec::new(),
            instruments: if simulation.is_some() { Simulation::instruments() } else { Vec::new() },
            post,
            down: BTreeMap::new(),
            controls: Controls::new(moved),
            learner: None,
            status: Status::default(),
            watched: false,
            windows: HashMap::new(),
            folder,
            main,
            tell,
            samples,
            ended: false,
            recalled: HashMap::new(),
            connect: Due::default(),
            settle: Due::default(),
            poll: Due::default(),
            save: Due::default(),
            unsaved: None,
            real: Default::default(),
            found: Found::default(),
            cards,
            simulation,
            shortcuts,
            offered: Vec::new(),
            keys: BTreeMap::new(),
            tray,
            show_scenes: Due::default(),
            stop_metering: Due::default(),
            volume: Volume::default(),
            home: Home::default(),
            listen: Due::default(),
        };
        service.read_files();
        if let Some(folder) = service.folder.clone() {
            // What is not there can't be tidied.
            std::thread::spawn(move || samples::tidy(&folder, &folder.join("samples")));
        }
        if service.simulation.is_some() {
            service.found = Simulation::cards(&service.settings.leave);
        }
        service.connect.within(Duration::ZERO);
        service.offer_shortcuts();
        service.show_scenes.within(Duration::ZERO);
        service
    }

    /// Can be read when there is a [`Message::Controls`] to be handled.
    pub fn bell(&self) -> controls::Bell {
        self.controls.bell()
    }

    pub fn ended(&self) -> bool {
        self.ended
    }

    /// Does what is due. Returns when to call it again, if nothing happens before.
    pub fn tick(&mut self) -> Option<Instant> {
        if self.connect.take() {
            self.connect_audio();
        }
        if self.poll.take() {
            self.poll_graph();
        }
        if self.settle.take() {
            self.settle_audio();
        }
        if self.stop_metering.take() {
            self.graph.set_metering(false);
        }
        if self.save.take() {
            self.write_files();
            self.look();
        }
        if self.listen.take() {
            self.follow_sound();
        }
        self.follow_calls();
        if self.show_scenes.take()
            && let Some(tray) = &mut self.tray
        {
            tray.show(scenes::mixers(&self.patch, &self.kinds, &self.recalled));
        }
        let all = [&self.connect, &self.poll, &self.settle, &self.stop_metering, &self.save, &self.show_scenes, &self.listen];
        all.into_iter().filter_map(|due| due.0).chain(self.calls.next()).min()
    }

    pub fn handle(&mut self, message: Message) {
        match message {
            Message::Audio(event) => self.audio_event(event),
            Message::Client(FromClient::Joined(id, client)) => {
                self.windows.insert(id, Window { client, greeted: false, peaks: Vec::new(), swings: Vec::new() });
            }
            Message::Client(FromClient::Left(id)) => {
                self.windows.remove(&id);
                self.learn(id, false);
            }
            Message::Client(FromClient::Said(id, request)) => self.request(id, request),
            Message::Client(FromClient::Sampled(id, sent)) => self.sampled(id, sent),
            Message::Sample(told) => self.sample_told(told),
            Message::Shortcut(Told::Keys(keys)) => {
                self.keys = keys;
                self.broadcast(Event::Shortcuts { shortcuts: self.shortcuts() });
            }
            Message::Shortcut(Told::Pressed(action)) => {
                let Some(id) = scenes::for_keys(&self.patch).map(|(id, _)| id.clone()) else { return };
                let scene = action.strip_prefix("scene-").unwrap_or(&action);
                self.recall_here(&id, scene);
            }
            Message::Tray(tray::Chosen { mixer, scene }) => self.recall_here(&mixer, &scene),
            Message::Controls => self.moved(),
            Message::Instruments => {
                let now = self.post.as_ref().map(Post::instruments).unwrap_or_default();
                if now != self.instruments {
                    self.instruments = now.clone();
                    self.broadcast(Event::Instruments { instruments: now });
                }
            }
            Message::End => self.end(),
        }
        let watched = self.windows.values().any(|w| w.greeted);
        if watched != self.watched {
            self.watched = watched;
            if self.compiled.shows {
                self.want_audio();
            }
        }
        self.let_go();
    }

    // ---- keyboards on the bench ----------------------------------------------

    fn play(&mut self, from: u64, block: BlockId, key: u8, velocity: u8) -> Result<Answer, Problem> {
        if self.patch.blocks.get(&block).is_none_or(|b| ![KEYBOARD, KEYPAD, SAMPLER].contains(&b.kind.as_str())) || key > 127 || velocity > 127 {
            return Err(problem(ProblemCode::Invalid, "There is no such key."));
        }
        let port = port_of(&block);
        if velocity == 0 {
            // Not when another window has taken the key over.
            if self.down.get(&(block.clone(), key)) == Some(&from) {
                self.graph.play(port, [0x80, key, 0]);
                self.down.remove(&(block, key));
            }
        } else if self.running && self.graph.play(port, [0x90, key, velocity]) {
            // While nothing sounds it would only be heard much later.
            self.down.insert((block, key), from);
        }
        Ok(Answer::Done)
    }

    /// The keys that a window held down when it went away.
    fn let_go(&mut self) {
        let Self { down, windows, graph, .. } = self;
        down.retain(|(block, key), window| {
            let there = windows.contains_key(window);
            if !there {
                graph.play(port_of(block), [0x80, *key, 0]);
            }
            there
        });
    }

    // ---- recordings ------------------------------------------------------------

    fn samples_folder(&self) -> Option<PathBuf> {
        self.folder.as_ref().map(|folder| folder.join("samples"))
    }

    fn sampled(&mut self, from: u64, sent: samples::Sent) {
        if !self.windows.get(&from).is_some_and(|w| w.greeted) {
            return;
        }
        match self.samples_folder() {
            Some(folder) => samples::keep_sent(from, sent, folder, self.samples.clone()),
            None => self.reply(from, Reply::Error { id: sent.request, error: problem(ProblemCode::Invalid, "There is no folder to keep recordings in.") }),
        }
    }

    fn sample_told(&mut self, told: samples::Told) {
        match told {
            samples::Told::Stored { window, request: id, sample } => self.reply(window, match sample {
                Ok(sample) => Reply::Ok { id, ok: Answer::Sampled { sample } },
                Err(why) => Reply::Error { id, error: problem(ProblemCode::Invalid, why) },
            }),
            samples::Told::Loaded { block: id, sample, tape } => {
                let Some(held) = self.patch.blocks.get(&id).and_then(|block| self.effects.held(&self.patch, &id, block)) else { return };
                let mut main = held.main();
                // Somebody can have picked another one meanwhile.
                if main.sample == sample {
                    main.give(tape);
                }
            }
            samples::Told::Slipped { block: id } => {
                if let Some(held) = self.patch.blocks.get(&id).and_then(|block| self.effects.held(&self.patch, &id, block)) {
                    // What was there before comes back from its file.
                    let mut main = held.main();
                    let room = main.room();
                    main.sample.clear();
                    main.give(Arc::new(samples::Tape::without(room, samples::EMPTY)));
                }
                self.follow_samples();
            }
            samples::Told::Taken { block: id, tape, takes, sample } => {
                let Some(block) = self.patch.blocks.get(&id) else { return };
                let Some(held) = self.effects.held(&self.patch, &id, block) else { return };
                let mut main = held.main();
                if !Arc::ptr_eq(&main.tape, &tape) || tape.takes.load(Relaxed) != takes || tape.recording.load(Relaxed) {
                    return;
                }
                // It is on the tape, so nothing has to be read.
                main.sample = sample.clone().unwrap_or_default();
                drop(main);
                let config = |key: &str, value: serde_json::Value| Edit::SetConfig { id: id.clone(), key: key.into(), value };
                let usual = |param: &str| Edit::SetParam { id: id.clone(), param: param.into(), value: None };
                let mut edits = vec![config(SAMPLE, sample.map_or(serde_json::Value::Null, Into::into)), config(CUTS, serde_json::Value::Null)];
                // Where it was cut before means nothing any more, and a full tape has ended by itself.
                edits.extend(["record", "start", "end"].into_iter().filter(|param| block.params.contains_key(*param)).map(usual));
                edits.extend(block.params.get("cut").filter(|cut| **cut as usize == BY_HAND).map(|_| usual("cut")));
                if let Err(why) = self.edit(edits, None) {
                    eprintln!("{}", why.message);
                }
            }
        }
    }

    /// Notes that were played into a Piano Roll since the last look.
    fn look_for_notes(&mut self) {
        let rolls = self.patch.blocks.iter().filter(|(_, block)| block.kind == ROLL);
        let played: Vec<_> = rolls.filter_map(|(id, block)| Some((id.clone(), self.effects.paper(&self.patch, id, block)?.played(), notes(block)))).filter(|(_, played, _)| !played.is_empty()).collect();
        for (id, played, mut all) in played {
            for note in played {
                // Played again on top, it takes the place of the one before.
                all.retain(|other| (other.key, other.start) != (note.key, note.start));
                all.push(note);
            }
            // A full sheet loses what was there first.
            all.drain(..all.len().saturating_sub(MOST_NOTES));
            let value = all.iter().map(Note::write).collect();
            if let Err(why) = self.edit(vec![Edit::SetConfig { id, key: NOTES.into(), value }], None) {
                eprintln!("{}", why.message);
            }
        }
    }

    /// Recordings that were finished since the last look.
    fn look_for_takes(&mut self) {
        self.look_for_notes();
        for (id, block) in self.patch.blocks.iter().filter(|(_, block)| block.kind == SAMPLER) {
            let Some(held) = self.effects.held(&self.patch, id, block) else { continue };
            let mut main = held.main();
            let takes = main.tape.takes.load(Relaxed);
            if takes != main.seen {
                main.seen = takes;
                samples::keep_take(id.clone(), main.tape.clone(), takes, self.samples_folder(), self.samples.clone());
            }
        }
    }

    /// Puts into each Sampler what its config names.
    fn follow_samples(&self) {
        for (id, block) in self.patch.blocks.iter().filter(|(_, block)| block.kind == ROLL) {
            if let Some(paper) = self.effects.paper(&self.patch, id, block) {
                paper.set(&notes(block));
            }
        }
        for (id, block) in self.patch.blocks.iter().filter(|(_, block)| block.kind == SAMPLER) {
            let Some(held) = self.effects.held(&self.patch, id, block) else { continue };
            let mut main = held.main();
            let cuts: Vec<f32> = block.config.get(CUTS).and_then(|cuts| cuts.as_array()).into_iter().flatten().filter_map(|at| Some(at.as_f64()? as f32)).collect();
            if !main.own.get().map(|(at, _)| at).eq(cuts.iter().copied()) {
                let mut cuts: Vec<_> = cuts.into_iter().filter(|at| (0.0..1.0).contains(at)).collect();
                cuts.sort_by(f32::total_cmp);
                main.own.set(cuts.into_iter().map(|at| (at, 1.0)));
            }
            let sample = block.config.get(SAMPLE).and_then(|sample| sample.as_str()).unwrap_or_default();
            if main.sample == sample {
                continue;
            }
            main.sample = sample.into();
            let room = main.room();
            match self.samples_folder() {
                _ if sample.is_empty() => main.give(Arc::new(samples::Tape::without(room, samples::EMPTY))),
                Some(folder) => {
                    // What was there plays until the new one is read.
                    main.tape.state.store(samples::LOADING, Relaxed);
                    samples::read_for(id.clone(), sample.into(), folder, room, self.samples.clone());
                }
                None => main.give(Arc::new(samples::Tape::without(room, samples::MISSING))),
            }
        }
    }

    fn end(&mut self) {
        self.ended = true;
        if self.save.0.is_some() {
            self.write_files();
        }
        if let Some(audio) = &mut self.audio {
            audio.release();
        }
    }

    // ---- interfaces ----------------------------------------------------------

    fn request(&mut self, from: u64, request: Result<Request, String>) {
        let Request { id, command } = match request {
            Ok(request) => request,
            Err(why) => {
                // Without an id there is nothing to answer to, so it gets 0.
                let error = problem(ProblemCode::BadRequest, format!("This request makes no sense: {why}"));
                return self.reply(from, Reply::Error { id: 0, error });
            }
        };
        let greeted = self.windows.get(&from).is_some_and(|w| w.greeted);
        if !greeted && !matches!(command, Command::Hello { .. }) {
            let error = problem(ProblemCode::BadRequest, "The first request has to be hello.");
            return self.reply(from, Reply::Error { id, error });
        }
        let quit = command == Command::Quit;
        let answer = match command {
            Command::Hello { protocol } => self.hello(from, protocol),
            Command::Edit { edits, seconds } => self.edit(edits, seconds),
            Command::RecallScene { block, scene, seconds } => self.recall_scene(&block, &scene, seconds),
            Command::SetShortcut { action, keys } => {
                if let Some(shortcuts) = &mut self.shortcuts {
                    shortcuts.set(action, keys);
                }
                Ok(Answer::Done)
            }
            Command::Play { block, key, velocity } => self.play(from, block, key, velocity),
            Command::Learn { on } => {
                self.learn(from, on);
                Ok(Answer::Done)
            }
            Command::Load { patch } => self.load(patch),
            Command::SaveWorkspace { name, patch, picture } => self.keep(|folder| saved::save(folder, &name, patch, picture)),
            Command::RenameWorkspace { name, to } => self.keep(|folder| saved::rename(folder, &name, &to)),
            Command::RemoveWorkspace { name } => self.keep(|folder| saved::remove(folder, &name)),
            Command::OpenWorkspace { name } => self.open_saved(&name),
            Command::SetSettings { settings } => self.set_settings(settings),
            Command::Levels => return self.levels(from),
            Command::Quit => Ok(Answer::Done),
        };
        self.reply(from, match answer {
            Ok(ok) => Reply::Ok { id, ok },
            Err(error) => Reply::Error { id, error },
        });
        if quit {
            self.end();
        }
    }

    fn reply(&mut self, to: u64, reply: Reply) {
        self.send(to, json(&reply));
    }

    fn send(&mut self, to: u64, frame: Vec<u8>) {
        if self.windows.get(&to).is_some_and(|w| !w.client.send(frame)) {
            self.windows.remove(&to);
        }
    }

    fn broadcast(&mut self, event: Event) {
        let frame = json(&event);
        self.windows.retain(|_, w| !w.greeted || w.client.send(frame.clone()));
    }

    fn hello(&mut self, from: u64, protocol: u32) -> Result<Answer, Problem> {
        if protocol != PROTOCOL {
            return Err(problem(
                ProblemCode::ProtocolMismatch,
                format!("The core speaks version {PROTOCOL} and the window version {protocol}. Restart LivePatch."),
            ));
        }
        self.look();
        if let Some(window) = self.windows.get_mut(&from) {
            window.greeted = true;
        }
        Ok(Answer::Welcome {
            protocol: PROTOCOL,
            catalog: self.kinds.catalog().clone(),
            patch: self.patch.clone(),
            revision: self.revision,
            settings: self.settings.clone(),
            devices: self.devices.clone(),
            cards: self.found.cards.clone(),
            apps: self.apps.clone(),
            programs: self.programs.clone(),
            keyboards: self.keyboards.clone(),
            instruments: self.instruments.clone(),
            saved: self.saved_folder().map(|folder| saved::list(&folder)).unwrap_or_default(),
            shortcuts: self.shortcuts(),
            status: self.status.clone(),
            layout: self.layout.clone(),
        })
    }

    /// Taking the levels sets them back, so everybody else's are kept for them.
    fn levels(&mut self, from: u64) {
        self.look_for_takes();
        self.graph.set_metering(true);
        self.stop_metering = Due::default();
        self.stop_metering.within(Duration::from_secs(1));
        let mut peaks: Vec<f32> = Vec::new();
        for cable in &self.layout.cables {
            let before = peaks.len();
            peaks.extend(self.graph.take_peaks(&cable_edge(&cable.cable)));
            peaks.resize(before + cable.channels as usize, 0.0);
        }
        for meter in &self.layout.meters {
            let before = peaks.len();
            peaks.extend(self.graph.take_peaks(&tap(&meter.block, &meter.path)));
            peaks.resize(before + meter.channels as usize, 0.0);
        }
        const STILL: (f32, f32) = (f32::INFINITY, f32::NEG_INFINITY);
        let swings: Vec<_> = self.layout.cables.iter().map(|c| self.graph.take_swing(&cable_edge(&c.cable)).unwrap_or(STILL)).collect();
        for window in self.windows.values_mut() {
            window.swings.resize(swings.len(), STILL);
            window.swings.iter_mut().zip(&swings).for_each(|(had, new)| *had = (had.0.min(new.0), had.1.max(new.1)));
            window.peaks.resize(peaks.len(), 0.0);
            window.peaks.iter_mut().zip(&peaks).for_each(|(had, new)| *had = had.max(*new));
        }
        let Some(window) = self.windows.get_mut(&from) else { return };
        let mut numbers = std::mem::take(&mut window.peaks);
        let swings = std::mem::take(&mut window.swings);
        numbers.extend(self.readings.iter().map(|node| self.graph.reading(node)));
        numbers.extend(self.layout.params.iter().map(|place| {
            param_place(&self.patch, &self.kinds, &place.block, &place.param)
                .map_or(0.0, |(node, param)| self.graph.shown(&node, param))
        }));
        for (trace, node) in self.layout.traces.iter().zip(&self.traces) {
            let before = numbers.len();
            numbers.extend(self.graph.trace(node));
            numbers.resize(before + trace.count as usize, 0.0);
        }
        numbers.extend(swings.into_iter().flat_map(|(low, high)| if low <= high { [low, high] } else { [f32::NAN; 2] }));
        let load = if self.running { self.meter.load() } else { 0.0 };
        let mut content = self.layout.id.to_le_bytes().to_vec();
        content.extend_from_slice(&load.to_le_bytes());
        content.extend(numbers.iter().flat_map(|n| n.to_le_bytes()));
        self.send(from, wire::frame(wire::LEVELS, &content));
    }

    // ---- keyboard shortcuts --------------------------------------------------

    /// After every change that can add, remove or name a scene.
    fn offer_shortcuts(&mut self) {
        let Some(shortcuts) = &mut self.shortcuts else { return };
        let actions = scenes::actions(&self.patch);
        if actions != self.offered {
            self.offered.clone_from(&actions);
            shortcuts.offer(actions);
        }
    }

    fn shortcuts(&self) -> Vec<Shortcut> {
        let Some((mixer, _)) = scenes::for_keys(&self.patch) else { return Vec::new() };
        let shortcut = |(action, keys): (&String, &String)| Shortcut { action: action.clone(), mixer: mixer.clone(), keys: keys.clone() };
        self.keys.iter().map(shortcut).collect()
    }

    // ---- the volume keys -----------------------------------------------------

    /// Makes the Audio In that plays the system's default output.
    fn follow_sound(&mut self) {
        let Some(audio) = &mut self.audio else { return };
        if audio.is_asking() {
            return self.listen.within(volume::EVERY);
        }
        let on = self.settings.follow_sound;
        self.meter.listen(on);
        let mut sounds: BTreeMap<String, Sounds> = BTreeMap::new();
        for place in self.places.values().filter(|_| on) {
            let heard = self.meter.take_heard(place.first..place.first + place.endpoint.channels());
            if let Some((node, sound)) = audio.sounds(&place.endpoint, heard) {
                sounds.insert(node, sound);
            }
        }
        if audio.take_picked() {
            self.volume.picked(Instant::now());
        }
        let shown = &audio.home().shown;
        if !shown.is_empty() && !sounds.contains_key(shown) {
            audio.go_home();
        } else if let Some(next) = self.volume.hear(&sounds, audio.output(), Instant::now()) {
            audio.show(&next);
        }
        if *audio.home() != self.home {
            self.home = audio.home().clone();
            self.save.within(Duration::ZERO);
        }
        if on && self.running {
            self.listen.within(volume::EVERY);
        }
    }

    // ---- calls ---------------------------------------------------------------

    fn heard(&mut self, programs: Vec<Program>) {
        let talking = programs.iter().filter(|p| p.calls).map(|p| p.id.clone()).collect();
        self.calls.hear(&talking, Instant::now());
        if programs != self.programs {
            self.programs.clone_from(&programs);
            self.broadcast(Event::Programs { programs });
        }
    }

    fn follow_calls(&mut self) {
        let (ended, mut started) = self.calls.turned(Instant::now());
        if std::mem::take(&mut self.new_rules) {
            started = self.calls.on();
        }
        let before = self.calls.away.clone();
        for app in &ended {
            let (back, still) = std::mem::take(&mut self.calls.away).into_iter().partition(|(_, away)| away.app == *app);
            self.calls.away = still;
            BTreeMap::into_iter(back).for_each(|(id, away)| self.call_ended(&id, away));
        }
        for app in &started {
            let ids: Vec<_> = self.patch.blocks.keys().filter(|id| !self.calls.away.contains_key(*id)).cloned().collect();
            ids.iter().for_each(|id| self.call_started(id, app));
        }
        if self.calls.away != before {
            self.save_calls();
        }
    }

    fn save_calls(&self) {
        if let Some(folder) = &self.folder
            && let Err(error) = files::save(&folder.join("calls.json"), &self.calls.away)
        {
            eprintln!("The calls could not be saved: {error}");
        }
    }

    fn call_started(&mut self, id: &str, app: &str) {
        let block = &self.patch.blocks[id];
        let Some(rule) = calls::rules(block).into_iter().find(|rule| rule.app == app) else { return };
        let last = self.recalled.get(id).copied();
        let Ok((key, _)) = scenes::recall(id, block, &self.kinds, &rule.scene, last) else { return };
        let before = scenes::before(block, &self.kinds, key);
        let last = scenes::place(id, block, &self.kinds, last);
        self.recall_here(id, &rule.scene);
        self.calls.away.insert(id.into(), Away { app: app.into(), scene: rule.scene, before, last });
    }

    fn call_ended(&mut self, id: &str, away: Away) {
        let Some(block) = self.patch.blocks.get(id) else { return };
        let Some(rule) = calls::rules(block).into_iter().find(|rule| rule.app == away.app) else { return };
        let last = self.recalled.get(id).copied();
        let key = scenes::recall(id, block, &self.kinds, &away.scene, last).ok().map(|(key, _)| key);
        // Somebody has picked another scene meanwhile, and that is to stay. After a
        // restart nobody knows what was recalled, and faders may have been moved.
        if scenes::place(id, block, &self.kinds, last).is_some_and(|at| Some(at) != key) {
            return;
        }
        if let Some(then) = rule.then {
            return self.recall_here(id, &then);
        }
        let edits = scenes::back(id, block, &self.kinds, away.before);
        if !edits.is_empty()
            && let Err(why) = self.edit(edits, Some(SECONDS))
        {
            return eprintln!("{}", why.message);
        }
        match away.last {
            Some(last) => self.recalled.insert(id.into(), last),
            None => self.recalled.remove(id),
        };
        self.show_scenes.within(SHOW);
    }

    // ---- MIDI controllers ----------------------------------------------------

    fn learn(&mut self, window: u64, on: bool) {
        let learner = if on { Some(window) } else { self.learner.filter(|had| *had != window) };
        if learner != self.learner {
            self.learner = learner;
            self.want_audio();
        }
    }

    /// The controllers to listen to, by their ids.
    fn listen_to(&self) -> Vec<String> {
        let ids = self.keyboards.iter().map(|k| k.id.clone());
        controls::wanted(&self.patch, if self.learner.is_some() { ids.collect() } else { Vec::new() })
    }

    fn moved(&mut self) {
        let moves = self.controls.take();
        if let Some(learner) = self.learner {
            for (control, value) in moves {
                self.send(learner, json(&Event::Moved { control, value }));
            }
            return;
        }
        let edits = self.controls.edits(&self.patch, &self.kinds, &moves);
        if !edits.is_empty()
            && let Err(why) = self.edit(edits, Some(controls::SECONDS))
        {
            eprintln!("{}", why.message);
        }
    }

    // ---- the patch -----------------------------------------------------------

    fn edit(&mut self, edits: Vec<Edit>, seconds: Option<f32>) -> Result<Answer, Problem> {
        if seconds.is_some_and(|seconds| !(0.0..=10.0).contains(&seconds)) {
            return Err(problem(ProblemCode::Invalid, "A change takes 0 to 10 seconds."));
        }
        let mut patch = self.patch.clone();
        let undo = document::apply(&mut patch, &self.kinds, &edits)?;
        if edits.iter().any(changes_structure) {
            let names = self.names.follow(&self.patch, &patch);
            self.adopt(patch, names)?;
        } else {
            self.patch = patch;
            if edits.iter().any(|edit| matches!(edit, Edit::AddBinding { .. } | Edit::RemoveBinding { .. })) {
                self.want_audio();
            }
            edits.iter().for_each(|edit| self.turn(edit, seconds.unwrap_or(0.0)));
        }
        self.note_scenes(&edits, seconds);
        self.new_rules |= edits.iter().any(|edit| matches!(edit, Edit::SetConfig { key, .. } if key == "follow"));
        self.revision += 1;
        self.save.within(Duration::from_secs(1));
        self.show_scenes.within(SHOW);
        let revision = self.revision;
        let patch = (!edits.iter().all(Edit::is_small)).then(|| self.patch.clone());
        let seconds = seconds.filter(|_| !edits.iter().any(changes_structure));
        let small = patch.is_none();
        self.broadcast(Event::Edited { revision, edits, patch, seconds });
        if !small {
            self.offer_shortcuts();
        }
        self.look();
        Ok(Answer::Edited { revision, undo })
    }

    /// A window recalls a scene with edits of its own, which count as well.
    fn note_scenes(&mut self, edits: &[Edit], seconds: Option<f32>) {
        let first = edits.first().filter(|_| seconds.is_some_and(|seconds| seconds > 0.0));
        let Some(Edit::SetParam { id, .. }) = first else { return };
        let (block, last) = (&self.patch.blocks[id], self.recalled.get(id).copied());
        if let Some(at) = scenes::place(id, block, &self.kinds, last) {
            self.recalled.insert(id.clone(), at);
        }
    }

    fn recall_scene(&mut self, id: &str, scene: &str, seconds: Option<f32>) -> Result<Answer, Problem> {
        let Some(block) = self.patch.blocks.get(id) else {
            return Err(problem(ProblemCode::NotFound, format!("There is no block \"{id}\".")));
        };
        let (key, edits) = scenes::recall(id, block, &self.kinds, scene, self.recalled.get(id).copied())?;
        let answer = if edits.is_empty() {
            Answer::Edited { revision: self.revision, undo: Vec::new() }
        } else {
            self.edit(edits, seconds)?
        };
        self.recalled.insert(id.into(), key);
        Ok(answer)
    }

    /// For somebody who sees no answer.
    fn recall_here(&mut self, id: &str, scene: &str) {
        if let Err(why) = self.recall_scene(id, scene, Some(SECONDS)) {
            eprintln!("{}", why.message);
        }
        // Another scene can be on now without an edit, when two are the same.
        self.show_scenes.within(SHOW);
    }

    fn load(&mut self, patch: Patch) -> Result<Answer, Problem> {
        let (patch, left_out) = document::fit(patch, &self.kinds)?;
        // Blocks of another patch are other blocks, also with the same ids.
        self.adopt(patch, self.names.clone())?;
        self.recalled.clear();
        if !self.calls.away.is_empty() {
            self.calls.away.clear();
            self.save_calls();
        }
        self.revision += 1;
        self.save.within(Duration::from_secs(1));
        self.show_scenes.within(SHOW);
        let revision = self.revision;
        let patch = self.patch.clone();
        self.broadcast(Event::Loaded { revision, patch });
        self.offer_shortcuts();
        self.look();
        Ok(Answer::Loaded { revision, left_out })
    }

    /// An edit that only turns a knob goes straight to the audio thread.
    fn turn(&mut self, edit: &Edit, seconds: f32) {
        match edit {
            Edit::SetParam { id, param, .. } => {
                let block = &self.patch.blocks[id];
                let place = param_place(&self.patch, &self.kinds, id, param);
                if let (Some((node, index)), Some(spec)) = (place, find_param(&self.kinds, block, param)) {
                    let seconds = if spec.unit == Unit::Switch { 0.0 } else { seconds };
                    self.graph.move_param(&node, index, compile::travel(block, param, spec), seconds);
                }
                if block.kind == SPEAKERS {
                    follow_rooms(&self.patch, &self.kinds, &self.effects);
                }
            }
            Edit::SetAmount { id, .. } | Edit::SetLimits { id, .. } => {
                let sway = compile::sway(&self.patch, &self.kinds, &self.patch.cables[id]);
                self.graph.set_sway(&cable_edge(id), sway);
            }
            Edit::SetConfig { .. } => self.follow_samples(),
            _ => {}
        }
    }

    /// Makes `patch` the one that sounds. Nothing changes if that is not possible.
    fn adopt(&mut self, patch: Patch, names: Names) -> Result<(), Problem> {
        let mut effects = self.effects.clone();
        let mut places = self.places.clone();
        places.extend(self.leaving.clone());
        let compiled = compile(&patch, &self.kinds, &names, &mut effects, |node, endpoint| {
            if let Some(place) = places.get(node) {
                return Some(place.first);
            }
            let first = gap(&places, endpoint)?;
            places.insert(node.into(), Place { endpoint: endpoint.clone(), first, title: String::new(), direct: None });
            Some(first)
        });
        let channels = self.graph.set(compiled.wiring.clone()).map_err(|error| match error {
            GraphError::Loop(_) => problem(ProblemCode::Loop, "MIDI can not go round in a circle."),
            other => problem(ProblemCode::Invalid, other.to_string()),
        })?;
        (self.places, self.leaving) =
            places.into_iter().partition(|(node, _)| compiled.endpoints.contains_key(node));
        for (node, title) in &compiled.titles {
            if let Some(place) = self.places.get_mut(node) {
                place.title.clone_from(title);
            }
        }
        for (node, place) in &mut self.places {
            place.direct = compiled.direct.get(node).cloned();
        }
        self.names = names;
        self.patch = patch;
        self.effects = effects;
        self.compiled = compiled;
        self.new_layout(&channels);
        self.follow_samples();
        self.lead_midi();
        self.want_audio();
        self.poll.within(FADE_POLL);
        Ok(())
    }

    /// Tells where each MIDI Out leads.
    fn lead_midi(&mut self) {
        let Some(post) = &mut self.post else { return };
        let outs = self.patch.blocks.iter().filter(|(_, block)| block.kind == MIDI_OUT);
        post.lead(outs.map(|(id, block)| (port_of(id), block.config.get(INSTRUMENT).and_then(|v| v.as_str()).unwrap_or_default().to_string())).collect());
    }

    fn new_layout(&mut self, channels: &lp_graph::Layout) {
        let mut layout = LevelsLayout { id: self.layout.id, swings: true, ..Default::default() };
        for (id, cable) in &self.patch.cables {
            if let Some(wire) = channels.get(&cable_edge(id)) {
                let channels = wire.channels as u32;
                layout.cables.push(CableChannels { cable: id.clone(), channels, closes_loop: wire.lags });
            }
            // Also with a wireless module, which has no jack at its other end.
            if let (true, Target::Param { block, param }) = (cable.from.jack().is_some() || cable.wireless.is_some(), &cable.to) {
                let place = ParamPlace { block: block.clone(), param: param.clone() };
                if !layout.params.contains(&place) {
                    layout.params.push(place);
                }
            }
        }
        for (id, block) in &self.patch.blocks {
            let strips = block.strips.iter().map(|s| format!("strip.{}", s.id));
            for path in strips.chain(block.mixes.iter().map(|m| format!("mix.{}", m.id))) {
                if let Some(wire) = channels.get(&tap(id, &path)) {
                    let channels = wire.channels as u32;
                    layout.meters.push(lp_protocol::Meter { block: id.clone(), path, channels });
                }
            }
        }
        (layout.readings, self.readings) = readings(&self.patch, &self.kinds).into_iter().unzip();
        (layout.traces, self.traces) = traces(&self.patch, &self.kinds).into_iter().unzip();
        if layout != self.layout {
            layout.id += 1;
            self.layout = layout.clone();
            self.windows.values_mut().for_each(|w| {
                w.peaks.clear();
                w.swings.clear();
            });
            self.broadcast(Event::Layout { layout });
        }
    }

    fn set_settings(&mut self, settings: Settings) -> Result<Answer, Problem> {
        if !possible(&settings) {
            return Err(problem(ProblemCode::Invalid, "This rate or buffer size is not possible."));
        }
        if let Some(audio) = &mut self.audio {
            audio.set_settings(settings.clone());
        }
        if settings.leave != self.settings.leave {
            if let Some(cards) = &mut self.cards {
                cards.leave(settings.leave.clone());
            }
            if self.simulation.is_some() {
                self.found(Simulation::cards(&settings.leave));
            }
            self.settle.within(ARRIVAL);
        }
        self.settings = settings.clone();
        self.listen.within(Duration::ZERO);
        self.save.within(Duration::from_secs(1));
        self.broadcast(Event::Settings { settings });
        Ok(Answer::Done)
    }

    // ---- sound ---------------------------------------------------------------

    fn connect_audio(&mut self) {
        let controls = if self.simulation.is_some() { self.listen_to() } else { Vec::new() };
        if let Some(simulation) = &mut self.simulation {
            simulation.cycle(&self.sound, &controls);
            self.connect.within(Simulation::EVERY);
            if !self.running {
                self.running = true;
                self.poll.within(LOOK);
                self.look();
            }
            return;
        }
        match Audio::connect(&self.main, self.sound.clone(), self.settings.clone(), self.real.clone(), self.found.lines.clone(), self.home.clone(), self.tell.clone()) {
            Ok(audio) => {
                self.audio = Some(audio);
                self.want_audio();
            }
            Err(error) => self.lost_audio(&error.to_string()),
        }
        self.look();
    }

    /// PipeWire can be restarted without restarting us.
    fn lost_audio(&mut self, why: &str) {
        if self.audio.take().is_some() || self.revision == 0 && self.status == Status::default() {
            eprintln!("No connection to PipeWire: {why}. Trying again.");
        }
        self.running = false;
        self.calls.deaf();
        self.connect.within(Duration::from_secs(1));
        self.look();
    }

    fn audio_event(&mut self, event: audio::Event) {
        match &event {
            audio::Event::Disconnected(why) | audio::Event::Failed(why) => {
                // Also for a connection that has been given up already.
                if self.audio.is_some() {
                    self.lost_audio(why);
                }
                return;
            }
            audio::Event::Running(running) => {
                self.running = *running;
                self.poll.within(FADE_POLL);
                self.listen.within(Duration::ZERO);
            }
            audio::Event::Cards(found) => self.found(found.clone()),
            _ => {}
        }
        if self.audio.as_mut().is_some_and(|audio| audio.handle(event)) {
            let wait = self.audio.as_ref().filter(|a| a.refused()).map_or(ARRIVAL, |a| a.patience());
            self.settle.within(wait);
        }
    }

    fn found(&mut self, found: Found) {
        if found.cards != self.found.cards {
            self.broadcast(Event::Cards { cards: found.cards.clone() });
        }
        self.found = found;
    }

    fn settle_audio(&mut self) {
        let Some(audio) = &mut self.audio else { return };
        audio.settle();
        if !audio.ready() {
            self.settle.within(PATIENCE);
        }
        self.look();
    }

    fn want_audio(&mut self) {
        let controls = self.listen_to();
        self.controls.listen_to(controls.clone());
        // Nothing arrives from a controller while the node sleeps.
        let awake = self.compiled.awake || self.compiled.shows && self.watched || self.keyboards.iter().any(|k| controls.contains(&k.id)) || controls.iter().any(String::is_empty) && !self.keyboards.is_empty();
        let Some(audio) = &mut self.audio else { return };
        let want = |place: &Place| Want {
            endpoint: place.endpoint.clone(),
            first: place.first,
            title: place.title.clone(),
            direct: place.direct.clone(),
        };
        let wants = self.places.values().chain(self.leaving.values()).map(want).collect();
        self.listen.within(Duration::ZERO);
        if let Err(error) = audio.want(wants, self.compiled.keyboards.clone(), controls, awake) {
            self.lost_audio(&error.to_string());
        }
    }

    fn poll_graph(&mut self) {
        if self.graph.poll() {
            self.poll.within(FADE_POLL);
            return;
        }
        if !self.leaving.is_empty() {
            if self.audio.as_ref().is_some_and(|audio| !audio.ready()) {
                self.poll.within(FADE_POLL);
                return;
            }
            self.leaving.clear();
            self.want_audio();
        }
        self.look_for_takes();
        self.look();
        // The rate can change at any time, and the core sleeps when nothing runs.
        if self.running {
            self.poll.within(LOOK);
        }
    }

    /// Tells the interfaces what is new about devices and status.
    fn look(&mut self) {
        let mut problems = Vec::new();
        for (id, block) in &self.patch.blocks {
            if compile::is_endpoint(block) && !self.compiled.endpoints.values().any(|(of, _)| of == id) {
                let none = block.config.get("channels").and_then(|c| c.as_array()).is_some_and(|c| c.is_empty());
                let why = if none { "This block has no channels yet." } else { "There are not enough channels left for this block." };
                let mut full = problem(ProblemCode::TooManyChannels, why);
                full.block = Some(id.clone());
                problems.push(full);
            }
        }
        let programs = self.audio.as_ref().map(Audio::list_programs);
        if let Some(programs) = programs.or_else(|| self.simulation.as_ref().map(|_| Simulation::programs())) {
            self.heard(programs);
        }
        match &self.audio {
            None if self.simulation.is_some() => {
                self.devices = Simulation::devices();
                self.apps = Simulation::apps();
                self.keyboards = Simulation::keyboards();
            }
            None => problems.push(problem(ProblemCode::NoAudio, "There is no connection to PipeWire.")),
            Some(audio) => {
                for (block, endpoint) in self.compiled.endpoints.values() {
                    if let Some(why) = audio.complaint(endpoint) {
                        problems.push(Problem { block: Some(block.clone()), ..problem(ProblemCode::DeviceMissing, why) });
                    }
                }
                if audio.real != self.real {
                    self.real = audio.real.clone();
                    self.save.within(Duration::from_secs(1));
                }
                let (devices, apps) = (audio.list(), audio.list_apps());
                if devices != self.devices {
                    self.devices = devices.clone();
                    self.broadcast(Event::Devices { devices });
                }
                if apps != self.apps {
                    self.apps = apps.clone();
                    self.broadcast(Event::Apps { apps });
                }
                let keyboards = self.audio.as_ref().map(Audio::list_keyboards).unwrap_or_default();
                if keyboards != self.keyboards {
                    self.keyboards = keyboards.clone();
                    self.broadcast(Event::Keyboards { keyboards });
                    if self.learner.is_some() || !self.patch.bindings.is_empty() {
                        self.want_audio();
                    }
                }
            }
        }
        let status = Status {
            connected: self.audio.is_some() || self.simulation.is_some(),
            running: self.running,
            rate: self.meter.rate(),
            quantum: self.meter.quantum(),
            least_quantum: self.audio.as_ref().map_or(0, |a| a.least_quantum),
            forced_quantum: self.audio.as_ref().map_or(0, |a| a.forced_quantum),
            overloads: self.meter.overloads(),
            skipped: self.meter.skipped(),
            unsaved: self.unsaved.clone(),
            problems,
        };
        if status != self.status {
            self.status = status.clone();
            self.broadcast(Event::Status { status });
        }
    }

    // ---- saved workspaces ------------------------------------------------------

    fn saved_folder(&self) -> Result<PathBuf, Problem> {
        let none = || problem(ProblemCode::Invalid, "There is no folder to save workspaces in.");
        self.folder.as_ref().map(|folder| folder.join("saved")).ok_or_else(none)
    }

    /// Changes what is saved, and tells all windows.
    fn keep(&mut self, change: impl FnOnce(&Path) -> Result<(), Problem>) -> Result<Answer, Problem> {
        let folder = self.saved_folder()?;
        change(&folder)?;
        self.broadcast(Event::Saved { saved: saved::list(&folder) });
        Ok(Answer::Done)
    }

    fn open_saved(&self, name: &str) -> Result<Answer, Problem> {
        let (patch, picture) = saved::open(&self.saved_folder()?, name)?;
        let (patch, left_out) = document::fit(patch, &self.kinds)?;
        Ok(Answer::Opened { patch, left_out, picture })
    }

    // ---- files -----------------------------------------------------------------

    fn read_files(&mut self) {
        let Some(folder) = &self.folder else { return };
        if let Some(settings) = files::load(&folder.join("settings.json")) {
            // They go for the whole system, so nothing odd may come from a file.
            self.settings = if possible(&settings) { settings } else { Settings::default() };
        }
        self.real = files::load(&folder.join("defaults.json")).unwrap_or_default();
        self.home = files::load(&folder.join("home.json")).unwrap_or_default();
        let names = files::load(&folder.join("names.json")).unwrap_or_default();
        self.calls = Calls::with(files::load(&folder.join("calls.json")).unwrap_or_default());
        let path = folder.join("patch.json");
        let Some(patch) = files::load::<Patch>(&path) else { return };
        // Version 1 was only made by the test packages before the workspace. Its
        // blocks have no places, and its hardware had other names.
        if patch.version < 2 {
            return files::put_aside(&path, "it comes from a test version");
        }
        self.names.clone_from(&names);
        let taken = document::fit(patch, &self.kinds).and_then(|(patch, left_out)| {
            self.adopt(patch, names)?;
            Ok(left_out)
        });
        match taken {
            Err(why) => files::put_aside(&path, &why.message),
            Ok(left_out) if !left_out.is_empty() => files::keep_copy(&path, &left_out.join(" ")),
            Ok(_) => {}
        }
    }

    fn write_files(&mut self) {
        self.save = Due::default();
        let Some(folder) = &self.folder else { return };
        let patch = files::save(&folder.join("patch.json"), &self.patch);
        let result = patch.and_then(|()| files::save(&folder.join("settings.json"), &self.settings))
            .and_then(|()| files::save(&folder.join("names.json"), &self.names))
            .and_then(|()| files::save(&folder.join("defaults.json"), &self.real))
            .and_then(|()| files::save(&folder.join("home.json"), &self.home));
        let why = result.err().map(|error| format!("The patch could not be saved in {}: {error}", folder.display()));
        if let Some(why) = &why {
            if self.unsaved.is_none() {
                eprintln!("{why}");
            }
            self.save.within(Duration::from_secs(20));
        }
        self.unsaved = why;
    }
}

fn json(content: &impl serde::Serialize) -> Vec<u8> {
    wire::frame(wire::JSON, &serde_json::to_vec(content).expect("messages have no maps with odd keys"))
}

fn possible(settings: &Settings) -> bool {
    settings.rate.is_none_or(|rate| (8_000..=768_000).contains(&rate))
        && settings.quantum.is_none_or(|quantum| (16..=8192).contains(&quantum))
}

/// Whether the graph or the devices may be others afterwards.
/// What is drawn on a Piano Roll.
fn notes(block: &Block) -> Vec<Note> {
    block.config.get(NOTES).and_then(|notes| notes.as_array()).into_iter().flatten().filter_map(Note::read).collect()
}

fn changes_structure(edit: &Edit) -> bool {
    !matches!(edit, Edit::SetConfig { key, .. } if key == CUTS || key == NOTES) && !matches!(
        edit,
        Edit::SetParam { .. }
            | Edit::SetAmount { .. }
            | Edit::SetLimits { .. }
            | Edit::AddBinding { .. }
            | Edit::RemoveBinding { .. }
            | Edit::MoveBlock { .. }
            | Edit::SetLook { .. }
            | Edit::RenameStrip { .. }
            | Edit::RenameMix { .. }
    )
}

/// The first channels in a row that nobody has.
fn gap(places: &BTreeMap<String, Place>, endpoint: &Endpoint) -> Option<usize> {
    let mut used: Vec<_> = places
        .values()
        .filter(|p| p.endpoint.direction() == endpoint.direction())
        .map(|p| (p.first, p.endpoint.channels()))
        .collect();
    used.sort_unstable();
    let mut at = 0;
    for (first, channels) in used {
        if first >= at + endpoint.channels() {
            break;
        }
        at = at.max(first + channels);
    }
    (at + endpoint.channels() <= MOST_PORTS).then_some(at)
}
