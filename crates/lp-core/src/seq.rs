//! MIDI to and from everything that is no node of PipeWire: instruments, and apps
//! such as Ableton in Wine, which only know ALSA's sequencer.
//!
//! LivePatch is one client there. Its port `LivePatch` is always there, since apps
//! may look for ports only when they start: they play into it, and a MIDI Out with
//! no instrument chosen comes out of it. Each instrument that is used has a port of
//! ours besides, connected to it.
//!
//! A thread of its own does that. The audio thread hands it messages with the time
//! when they are due, and the kernel sends them then, however long the audio's
//! cycles are. What apps play is put into the cycle after the one that it arrived in.

use crate::controls::Bell;
use crate::desktop::{Failed, Helper, Inbox};
use crate::midi::{APPS_PORT, bytes};
use alsa::seq::{Addr, ClientIter, EventType, MidiEvent, PortCap, PortIter, PortSubscribe, PortType, RemoveEvents, Remove, Seq};
use lp_graph::{Midi, Renderer};
use lp_protocol::Keyboard;
use rtrb::{Consumer, Producer, RingBuffer};
use std::collections::BTreeMap;
use std::ffi::CString;
use std::io;
use std::os::fd::AsRawFd;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// Our client, and its port for apps.
pub const NAME: &str = "LivePatch";
const MOST: usize = 2048;
/// Without a message for so long the kernel's clock for us stops.
const RESTS: Duration = Duration::from_secs(2);
/// Until the sequencer is asked for again, if there is none yet.
const AGAIN: Duration = Duration::from_secs(10);
/// How far our idea of the kernel's clock may be off.
const DRIFT: u64 = 500_000;

/// A message for the port of a MIDI Out, and when it is due.
type Leaving = (usize, [u8; 3], u64);
type Arriving = (u64, [u8; 3]);

/// The audio thread's side.
pub struct Door {
    out: Producer<Leaving>,
    into: Consumer<Arriving>,
    bell: Bell,
}

/// The side of the thread, for when it starts.
pub struct Outside {
    out: Consumer<Leaving>,
    into: Producer<Arriving>,
    bell: Bell,
}

pub fn door() -> (Door, Outside) {
    let (out, leaving) = RingBuffer::new(MOST);
    let (arriving, into) = RingBuffer::new(MOST);
    let bell = Bell::build();
    (Door { out, into, bell: bell.clone() }, Outside { out: leaving, into: arriving, bell })
}

/// Nanoseconds on the clock that PipeWire uses too.
pub fn now() -> u64 {
    let mut time = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: it writes one timespec.
    unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &raw mut time) };
    time.tv_sec as u64 * 1_000_000_000 + time.tv_nsec as u64
}

/// A cycle of the audio: when it began, in [`now`]'s time, and how long it is.
#[derive(Clone, Copy)]
pub struct Cycle {
    pub start: u64,
    pub frames: u32,
    pub rate: u32,
}

impl Cycle {
    fn long(&self) -> u64 {
        u64::from(self.frames) * 1_000_000_000 / u64::from(self.rate)
    }
    /// The frame of this cycle for what arrived during the one before.
    fn frame(&self, time: u64) -> u32 {
        let since = (time + self.long()).saturating_sub(self.start);
        ((since * u64::from(self.rate) / 1_000_000_000) as u32).min(self.frames - 1)
    }
    /// When a frame of it is due outside: never before it was computed.
    fn due(&self, frame: u32) -> u64 {
        self.start + self.long() + u64::from(frame) * 1_000_000_000 / u64::from(self.rate)
    }
}

impl Door {
    /// What apps have played. Neither this nor `leave` allocates or waits.
    pub fn enter(&mut self, renderer: &mut Renderer, cycle: Cycle) {
        while let Ok(&(time, _)) = self.into.peek()
            && time < cycle.start
            && let Ok((time, bytes)) = self.into.pop()
        {
            renderer.midi_arrives(APPS_PORT, Midi { at: cycle.frame(time), bytes });
        }
    }
    pub fn leave(&mut self, renderer: &Renderer, cycle: Cycle) {
        let mut any = false;
        for &(port, Midi { at, bytes }) in renderer.midi_leaves() {
            any |= self.out.push((port, bytes, cycle.due(at))).is_ok();
        }
        if any {
            self.bell.ring();
        }
    }
}

/// Where each MIDI Out leads, by its port in the graph: the id of an instrument, or nothing for apps.
type Ways = BTreeMap<usize, String>;

/// Works as long as it exists.
pub struct Post {
    helper: Helper<Ways>,
    ways: Ways,
    instruments: Arc<Mutex<Vec<Keyboard>>>,
}

impl Post {
    /// `tell` is called on another thread when the list of instruments is another.
    pub fn start(outside: Outside, tell: impl Fn() + Send + 'static) -> io::Result<Self> {
        let instruments = Arc::<Mutex<Vec<Keyboard>>>::default();
        let list = instruments.clone();
        let helper = Helper::start("MIDI for apps and instruments", move |inbox| work(inbox, outside, &list, &tell))?;
        Ok(Self { helper, ways: Ways::new(), instruments })
    }
    pub fn lead(&mut self, ways: Ways) {
        if ways != self.ways {
            self.ways = ways.clone();
            self.helper.order(ways);
        }
    }
    pub fn instruments(&self) -> Vec<Keyboard> {
        self.instruments.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

/// One port of ours that messages leave from.
#[derive(Default)]
struct Way {
    port: i32,
    /// Keys that are down there, for each channel.
    down: [u128; 16],
    /// What it is connected to now.
    to: Option<Addr>,
}

impl Way {
    fn notes(&mut self, [status, key, velocity]: [u8; 3]) {
        let (down, bit) = (&mut self.down[usize::from(status & 15)], 1u128 << (key & 127));
        match status & 0xF0 {
            0x90 if velocity > 0 => *down |= bit,
            0x80 | 0x90 => *down &= !bit,
            _ => {}
        }
    }
}

struct Sequencer {
    seq: Seq,
    coder: MidiEvent,
    queue: i32,
    /// What [`now`] was when the queue began to count, while it runs.
    began: Option<u64>,
    /// When something was sent last.
    last: Instant,
    /// The ways by the id of their instrument. Nothing is the one for apps.
    ways: BTreeMap<String, Way>,
    instruments: BTreeMap<String, Addr>,
}

fn text(name: &str) -> CString {
    CString::new(name.replace('\0', " ")).unwrap_or_default()
}

impl Sequencer {
    fn open() -> alsa::Result<Self> {
        let seq = Seq::open(None, None, true)?;
        seq.set_client_name(&text(NAME))?;
        let caps = PortCap::READ | PortCap::SUBS_READ | PortCap::WRITE | PortCap::SUBS_WRITE;
        let port = seq.create_simple_port(&text(NAME), caps, PortType::MIDI_GENERIC | PortType::SOFTWARE | PortType::APPLICATION)?;
        let queue = seq.alloc_named_queue(&text(NAME))?;
        let coder = MidiEvent::new(16)?;
        coder.enable_running_status(false);
        // What comes and goes.
        let hears = PortSubscribe::empty()?;
        hears.set_sender(Addr::system_announce());
        hears.set_dest(Addr { client: seq.client_id()?, port });
        seq.subscribe_port(&hears)?;
        let ways = BTreeMap::from([(String::new(), Way { port, ..Way::default() })]);
        Ok(Self { seq, coder, queue, began: None, last: Instant::now(), ways, instruments: BTreeMap::new() })
    }

    /// Everything that notes can be sent to, besides what other apps open for themselves.
    fn look(&mut self) -> Vec<Keyboard> {
        let ours = self.seq.client_id().unwrap_or(-1);
        let mut found = BTreeMap::new();
        for client in ClientIter::new(&self.seq) {
            let (id, device) = (client.get_client(), client.get_name().unwrap_or_default().trim().to_string());
            // The system, its loop back to itself, PipeWire's own, and Wine's, which a program plays through the port for apps.
            if id == ours || id == 0 || ["Midi Through", "PipeWire-", "WINE "].iter().any(|own| device.starts_with(own)) {
                continue;
            }
            for port in PortIter::new(&self.seq, id) {
                let caps = port.get_capability();
                if !caps.contains(PortCap::WRITE | PortCap::SUBS_WRITE) || caps.contains(PortCap::NO_EXPORT) {
                    continue;
                }
                let socket = port.get_name().unwrap_or_default().trim().to_string();
                let more = socket.strip_prefix(&device).unwrap_or(&socket).trim();
                let name = if more.is_empty() || more == "MIDI 1" { device.clone() } else { format!("{device} {more}") };
                let same = (1..).map(|n| if n == 1 { format!("{device}:{socket}") } else { format!("{device}:{socket} {n}") }).find(|id| !found.contains_key(id));
                found.insert(same.unwrap_or_default(), (port.addr(), name));
            }
        }
        self.instruments = found.iter().map(|(id, (addr, _))| (id.clone(), *addr)).collect();
        found.into_iter().map(|(id, (_, name))| Keyboard { id, name }).collect()
    }

    /// A port for each instrument that is wanted, connected if it is there.
    fn connect(&mut self, wanted: &Ways) {
        let old: Vec<String> = self.ways.keys().filter(|id| !id.is_empty() && !wanted.values().any(|w| w == *id)).cloned().collect();
        for id in old {
            self.let_go(&id);
            if let Some(way) = self.ways.remove(&id) {
                let _ = self.seq.delete_port(way.port);
            }
        }
        for id in wanted.values().filter(|id| !id.is_empty()) {
            if !self.ways.contains_key(id) {
                let caps = PortCap::READ | PortCap::SUBS_READ | PortCap::NO_EXPORT;
                let Ok(port) = self.seq.create_simple_port(&text(id), caps, PortType::MIDI_GENERIC | PortType::APPLICATION) else { continue };
                self.ways.insert(id.clone(), Way { port, ..Way::default() });
            }
            let there = self.instruments.get(id).copied();
            let Some(way) = self.ways.get_mut(id) else { continue };
            if there == way.to {
                continue;
            }
            way.to = there.filter(|dest| {
                let connects = || -> alsa::Result<()> {
                    let ties = PortSubscribe::empty()?;
                    ties.set_sender(Addr { client: self.seq.client_id()?, port: way.port });
                    ties.set_dest(*dest);
                    self.seq.subscribe_port(&ties)
                };
                connects().inspect_err(|why| eprintln!("No MIDI to {id}: {why}")).is_ok()
            });
            // It starts with no key down.
            way.down = Default::default();
        }
    }

    /// The queue's own time for a moment, in which it starts if it rests.
    fn time(&mut self, due: u64) -> Duration {
        let began = match self.began {
            Some(began) => began,
            None => {
                let _ = self.seq.control_queue(self.queue, EventType::Start, 0, None);
                let _ = self.seq.drain_output();
                now()
            }
        };
        self.began = Some(began);
        Duration::from_nanos(due.saturating_sub(began))
    }

    /// Once for each time that there is something to send.
    fn check(&mut self) {
        let Some(began) = self.began else { return };
        if let Ok(status) = self.seq.get_queue_status(self.queue) {
            let is = now().saturating_sub(status.get_real_time().as_nanos() as u64);
            if is.abs_diff(began) > DRIFT {
                self.began = Some(is);
            }
        }
    }

    fn send(&mut self, to: &str, bytes: [u8; 3], due: Option<u64>) {
        let time = due.map(|due| self.time(due));
        let Some(way) = self.ways.get_mut(to) else { return };
        way.notes(bytes);
        let long = match bytes[0] & 0xF0 {
            0xC0 | 0xD0 => 2,
            0xF0 if bytes[0] != 0xF2 => 1,
            _ => 3,
        };
        self.coder.reset_encode();
        let Ok((_, Some(mut event))) = self.coder.encode(&bytes[..long]) else { return };
        event.set_source(way.port);
        event.set_tag(way.port as u8);
        event.set_subs();
        match time {
            Some(time) => event.schedule_real(self.queue, false, time),
            None => event.set_direct(),
        }
        // If the kernel has no room for more, this one is lost and the later ones are not late.
        if self.seq.event_output(&mut event).is_err() {
            let _ = self.seq.drop_output();
        }
    }

    /// Ends every note there.
    fn let_go(&mut self, to: &str) {
        let Some(way) = self.ways.get_mut(to) else { return };
        let down = std::mem::take(&mut way.down);
        // What is still to come would begin some again.
        if let Ok(gone) = RemoveEvents::new() {
            gone.set_queue(self.queue);
            gone.set_tag(way.port as u8);
            gone.set_condition(Remove::OUTPUT | Remove::TAG_MATCH | Remove::IGNORE_OFF);
            let _ = self.seq.remove_events(gone);
        }
        for (channel, keys) in down.into_iter().enumerate() {
            for key in (0..128u8).filter(|key| keys >> key & 1 == 1) {
                self.send(to, [0x80 | channel as u8, key, 0], None);
            }
        }
        let _ = self.seq.drain_output();
    }

    /// What apps play. True if something has come or gone.
    fn hear(&mut self, into: &mut Producer<Arriving>) -> bool {
        let time = now();
        let mut news = false;
        let mut input = self.seq.input();
        // An error is that there is nothing more, or that some was lost.
        while let Ok(mut event) = input.event_input() {
            match event.get_type() {
                EventType::ClientExit | EventType::PortExit => {
                    let gone: Option<Addr> = event.get_data();
                    for way in self.ways.values_mut().filter(|way| way.to.is_some_and(|to| gone.is_some_and(|gone| gone.client == to.client))) {
                        way.to = None;
                    }
                    news = true;
                }
                EventType::ClientStart | EventType::ClientChange | EventType::PortStart | EventType::PortChange => news = true,
                EventType::PortSubscribed | EventType::PortUnsubscribed | EventType::Sysex => {}
                _ => {
                    let mut data = [0; 12];
                    if let Ok(long) = self.coder.decode(&mut data, &mut event)
                        && let Some(bytes) = bytes(&data[..long])
                    {
                        let _ = into.push((time, bytes));
                    }
                }
            }
        }
        news
    }

    fn rest(&mut self) {
        if self.began.take().is_some() {
            let _ = self.seq.control_queue(self.queue, EventType::Stop, 0, None);
            let _ = self.seq.drain_output();
        }
    }
}

/// Until there is something, or for so long.
fn wait(fds: &[i32], patience: Option<Duration>) {
    let mut polls: Vec<_> = fds.iter().map(|&fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 }).collect();
    let patience = patience.map_or(-1, |time| time.as_millis() as i32);
    // SAFETY: as many as there are.
    unsafe { libc::poll(polls.as_mut_ptr(), polls.len() as libc::nfds_t, patience) };
}

fn work(inbox: &mut Inbox<Ways>, mut outside: Outside, list: &Mutex<Vec<Keyboard>>, tell: &dyn Fn()) -> Result<(), Failed> {
    let mut wanted = Ways::new();
    let mut said = false;
    let mut all = loop {
        match Sequencer::open() {
            Ok(all) => break all,
            Err(why) if !said => {
                said = true;
                eprintln!("No MIDI for apps and instruments yet: {why}");
            }
            Err(_) => {}
        }
        wait(&[inbox.fd()], Some(AGAIN));
        if !inbox.goes_on() {
            return Ok(());
        }
        wanted = inbox.orders().last().unwrap_or(wanted);
        while outside.out.pop().is_ok() {}
    };
    let mut fds = vec![inbox.fd(), outside.bell.as_raw_fd()];
    fds.extend(alsa::poll::Descriptors::get(&(&all.seq, Some(alsa::Direction::Capture)))?.iter().map(|poll| poll.fd));
    let mut new = true;
    loop {
        if std::mem::take(&mut new) {
            let found = all.look();
            let mut known = list.lock().unwrap_or_else(PoisonError::into_inner);
            if *known != found {
                *known = found;
                drop(known);
                tell();
            }
            all.connect(&wanted);
        }
        wait(&fds, all.began.map(|_| RESTS));
        if !inbox.goes_on() {
            break;
        }
        if let Some(ways) = inbox.orders().last() {
            wanted = ways;
            all.connect(&wanted);
        }
        outside.bell.quiet();
        let mut sends = false;
        while let Ok((port, bytes, due)) = outside.out.pop() {
            if !std::mem::replace(&mut sends, true) {
                all.check();
            }
            let Some(to) = wanted.get(&port).cloned() else { continue };
            all.send(&to, bytes, Some(due));
        }
        if sends {
            let _ = all.seq.drain_output();
            all.last = Instant::now();
        } else if all.last.elapsed() >= RESTS {
            all.rest();
        }
        new = all.hear(&mut outside.into);
    }
    let ways: Vec<String> = all.ways.keys().cloned().collect();
    ways.iter().for_each(|to| all.let_go(to));
    all.rest();
    Ok(())
}
