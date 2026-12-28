//! Takes the sound cards for LivePatch alone, as long as the core lives.
//!
//! On a Linux desktop a program says that a card is its own by owning a name on
//! the session bus, `org.freedesktop.ReserveDevice1.Audio0` for card 0. The
//! session manager (WirePlumber) then takes away its devices for that card, and
//! brings them back as soon as nobody has the name. The bus itself gives the name
//! back when its owner is gone, however that happened. So nothing here is ever
//! written to a file, and there is nothing to put right after a crash.
//!
//! All of it runs on a thread of its own, since cards and buses can take their time.

use crate::put_back::Note;
use alsa::pcm::{HwParams, PCM};
use alsa::{Ctl, Direction, ValueOr};
use dbus::arg::{RefArg, Variant};
use dbus::blocking::Connection;
use dbus::blocking::stdintf::org_freedesktop_dbus::RequestNameReply;
use dbus::channel::{BusType, Channel, MatchingReceiver, Sender};
use dbus::message::MatchRule;
use lp_protocol::{Card, DeviceDirection};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::CString;
use std::io::{PipeReader, PipeWriter, Read, Write, pipe};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{JoinHandle, sleep, spawn};
use std::time::Duration;
use std::{fs, io};

/// All that the kernel has. Also those without a card, so that one that is
/// plugged in later is ours from the first moment.
const CARDS: i32 = 32;
const RATES: [u32; 6] = [44_100, 48_000, 88_200, 96_000, 176_400, 192_000];
const RESERVE: &str = "org.freedesktop.ReserveDevice1";

/// One direction of one device on a card that is ours.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub card: i32,
    /// The device on the card.
    pub device: u32,
    pub direction: DeviceDirection,
    /// Of the card, and the same after it was plugged in again.
    pub id: String,
    pub name: String,
    /// How many channels there are at which rate.
    pub channels: BTreeMap<u32, u32>,
    /// The higher, the rather it is the default.
    pub rank: u32,
}

impl Line {
    pub fn node_name(&self) -> String {
        let direction = if self.direction == DeviceDirection::Input { "input" } else { "output" };
        format!("hardware.{direction}.{}.{}", self.id, self.device)
    }

    /// Whether a device of the session manager with this node name is on the same card.
    pub fn is_on_card_of(&self, node_name: &str) -> bool {
        is_on_card(node_name, self.direction, &self.id)
    }

    /// The rate and the channels to open it with.
    pub fn form(&self, rate: u32) -> Option<(u32, u32)> {
        let at = |rate| Some((rate, *self.channels.get(&rate)?));
        at(rate).or_else(|| at(48_000)).or_else(|| self.channels.last_key_value().map(|(r, c)| (*r, *c)))
    }
}

pub fn is_on_card(node_name: &str, direction: DeviceDirection, id: &str) -> bool {
    let kind = if direction == DeviceDirection::Input { "alsa_input." } else { "alsa_output." };
    let rest = node_name.strip_prefix(kind).and_then(|rest| rest.strip_prefix(id));
    rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
}

/// All that is known about the cards.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Found {
    /// Only on those that are ours.
    pub lines: Vec<Line>,
    pub cards: Vec<Card>,
}

/// The cards are ours as long as this exists.
pub struct Cards {
    /// The ids of those that others keep.
    leave: Arc<Mutex<Vec<String>>>,
    changed: PipeWriter,
    quit: Option<PipeWriter>,
    thread: Option<JoinHandle<()>>,
}

impl Cards {
    /// `tell` gets everything that is ours, whenever that changes.
    pub fn take(leave: Vec<String>, tell: impl Fn(Found) + Send + 'static) -> io::Result<Self> {
        let (told_to_quit, quit) = pipe()?;
        let (mut told, changed) = pipe()?;
        let leave = Arc::new(Mutex::new(leave));
        let shared = leave.clone();
        let thread = spawn(move || {
            let mut complained = false;
            loop {
                let why = match hold(told_to_quit.as_raw_fd(), &mut told, &shared, &tell) {
                    Ok(()) => return,
                    Err(why) => why,
                };
                tell(Found::default());
                if !complained {
                    eprintln!("The sound cards can not be taken: {why}. Trying again.");
                    complained = true;
                }
                if wait(&[told_to_quit.as_raw_fd()], 2000)[0] {
                    return;
                }
            }
        });
        Ok(Self { leave, changed, quit: Some(quit), thread: Some(thread) })
    }

    /// Others get these cards back, and all the rest is taken.
    pub fn leave(&mut self, ids: Vec<String>) {
        *self.leave.lock().unwrap_or_else(PoisonError::into_inner) = ids;
        // It is only gone if the thread is.
        let _ = self.changed.write_all(&[1]);
    }
}

impl Drop for Cards {
    fn drop(&mut self) {
        self.quit = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// Which of them has something to say. Waits for up to `patience` ms, or for ever with -1.
fn wait(fds: &[RawFd], patience: i32) -> Vec<bool> {
    let mut polls: Vec<_> = fds.iter().map(|&fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 }).collect();
    // SAFETY: as many as the vector has.
    unsafe { libc::poll(polls.as_mut_ptr(), polls.len() as libc::nfds_t, patience) };
    polls.iter().map(|poll| poll.revents != 0).collect()
}

/// Says when something in /dev/snd comes, goes, or may be used by us.
fn watch_cards() -> io::Result<OwnedFd> {
    // SAFETY: a new descriptor that nobody else has.
    let fd = unsafe {
        let fd = libc::inotify_init1(libc::IN_CLOEXEC | libc::IN_NONBLOCK);
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        OwnedFd::from_raw_fd(fd)
    };
    let events = libc::IN_CREATE | libc::IN_DELETE | libc::IN_ATTRIB;
    // Without any card the folder may not be there, and it comes with the first one.
    for path in [c"/dev/snd", c"/dev"] {
        let events = if path == c"/dev" { libc::IN_CREATE | libc::IN_ONLYDIR } else { events };
        // SAFETY: the path ends with a zero.
        unsafe { libc::inotify_add_watch(fd.as_raw_fd(), path.as_ptr(), events) };
    }
    Ok(fd)
}

fn hold(
    quit: RawFd,
    told: &mut PipeReader,
    leave: &Mutex<Vec<String>>,
    tell: &impl Fn(Found),
) -> Result<(), Box<dyn std::error::Error>> {
    let left = || -> Vec<i32> {
        let leave = leave.lock().unwrap_or_else(PoisonError::into_inner);
        there().into_iter().filter(|(_, id)| leave.contains(id)).map(|(card, _)| card).collect()
    };
    let mut channel = Channel::get_private(BusType::Session)?;
    channel.set_watch_enabled(true);
    let bus = Connection::from(channel);
    bus.start_receive(MatchRule::new_method_call(), Box::new(|message, bus| {
        if let Some(reply) = answer(&message) {
            let _ = bus.send(reply);
        }
        true
    }));
    let bus_fd = bus.channel().watch().fd;
    let me = bus.unique_name().to_string();
    // In the queue first, and then the owner is asked to leave. The bus hands the
    // name right on, so that nobody can take it in between. The session manager
    // otherwise tries at once, and then loses count of its own devices.
    let mut ours = [false; CARDS as usize];
    let mut given = left();
    for card in (0..CARDS).filter(|card| !given.contains(card)) {
        ours[card as usize] = ask_for(&bus, card)?;
    }

    // The session manager now asks for them back, and only stops asking when it
    // has an answer. If we ended before that, it would never look again.
    while wait(&[bus_fd], 100)[0] && bus.channel().is_connected() {
        while bus.process(Duration::ZERO)? {}
    }

    let mut had: Option<Found> = None;
    let mut known = BTreeMap::new();
    let mut plugged = Vec::new();
    let mut cards = watch_cards()?;
    loop {
        let give = left();
        for card in given.iter().copied().filter(|card| !give.contains(card)) {
            ours[card as usize] = ask_for(&bus, card)?;
        }
        for card in (0..CARDS).filter(|card| !ours[*card as usize] && !give.contains(card)).collect::<Vec<_>>() {
            let dbus = bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", Duration::from_secs(2));
            let owner: Result<(String,), _> =
                dbus.method_call("org.freedesktop.DBus", "GetNameOwner", (format!("{RESERVE}.Audio{card}"),));
            ours[card as usize] = owner.is_ok_and(|(owner,)| owner == me);
        }
        let now: Vec<i32> = there().into_iter().map(|(card, _)| card).collect();
        if plugged.iter().any(|card| ours[*card as usize] && !now.contains(card)) {
            Note::Unplugged.write();
        }
        plugged = now;
        let (found, complete) = scan(&ours, &give, &mut known);
        if had.as_ref() != Some(&found) {
            tell(found.clone());
            had = Some(found);
        }
        let new: Vec<i32> = give.iter().copied().filter(|card| !given.contains(card)).collect();
        given = give;
        if !new.is_empty() {
            // Our devices on it have to be closed first.
            sleep(Duration::from_millis(300));
            for card in new {
                bus.release_name(format!("{RESERVE}.Audio{card}"))?;
                ours[card as usize] = false;
            }
            continue;
        }
        // Something that is in use, or not ours yet, may be free a moment later.
        let patience = if complete { -1 } else { 1000 };
        loop {
            let said = wait(&[quit, bus_fd, cards.as_raw_fd(), told.as_raw_fd()], patience);
            if said[0] {
                return Ok(());
            }
            while bus.process(Duration::ZERO)? {}
            if !bus.channel().is_connected() {
                return Err("the session bus is gone".into());
            }
            if said[2] {
                // A card arrives in pieces. A new watch also finds a new folder.
                sleep(Duration::from_millis(200));
                cards = watch_cards()?;
            }
            if said[3] {
                let _ = told.read(&mut [0; 16])?;
            }
            if said[2] || said[3] || !said[1] || ours.contains(&false) {
                break;
            }
        }
    }
}

/// Sees to it that the session manager has taken the cards back. To be called
/// when the core has ended, however it did.
///
/// It takes them when it hears that a name is free. If that happens while it is
/// just asking for the name, it misses it, and the devices would stay away. So a
/// card that nobody has is taken and given back once more.
pub fn see_them_back() {
    let Ok(bus) = Connection::new_session() else { return };
    for card in (0..CARDS).filter(|card| Path::new(&format!("/proc/asound/card{card}")).exists()) {
        let name = format!("{RESERVE}.Audio{card}");
        for _ in 0..3 {
            let dbus = bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", Duration::from_secs(2));
            let taken = || {
                let has: Result<(bool,), _> = dbus.method_call("org.freedesktop.DBus", "NameHasOwner", (&name,));
                has.map_or(true, |(has,)| has)
            };
            if (0..20).any(|i| taken() || { sleep(Duration::from_millis(if i < 10 { 10 } else { 50 })); false }) {
                break;
            }
            let _ = bus.request_name(name.clone(), false, false, true);
            sleep(Duration::from_millis(50));
            let _ = bus.release_name(name.clone());
        }
    }
}

/// Whether it is ours at once. Otherwise it is as soon as its owner has left.
fn ask_for(bus: &Connection, card: i32) -> Result<bool, dbus::Error> {
    let reply = bus.request_name(format!("{RESERVE}.Audio{card}"), false, false, false)?;
    if matches!(reply, RequestNameReply::PrimaryOwner | RequestNameReply::AlreadyOwner) {
        return Ok(true);
    }
    ask_to_leave(bus, card);
    Ok(false)
}

fn ask_to_leave(bus: &Connection, card: i32) {
    let path = format!("/org/freedesktop/ReserveDevice1/Audio{card}");
    let owner = bus.with_proxy(format!("{RESERVE}.Audio{card}"), path, Duration::from_secs(3));
    // Whether it did shows in who owns the name afterwards.
    let _: Result<(bool,), _> = owner.method_call(RESERVE, "RequestRelease", (i32::MAX,));
}

/// Others may ask for a card, and who has it. It stays here.
fn answer(message: &dbus::Message) -> Option<dbus::Message> {
    let property = |name: &str| -> Option<Variant<Box<dyn RefArg>>> {
        Some(Variant(match name {
            "Priority" => Box::new(i32::MAX),
            "ApplicationName" | "ApplicationDeviceName" => Box::new("LivePatch".to_string()),
            _ => return None,
        }))
    };
    match message.member().as_deref()? {
        "RequestRelease" => Some(message.method_return().append1(false)),
        "Get" => {
            let (_, name): (String, String) = message.read2().ok()?;
            Some(message.method_return().append1(property(&name)?))
        }
        "GetAll" => {
            let names = ["Priority", "ApplicationName", "ApplicationDeviceName"];
            let all: BTreeMap<_, _> = names.into_iter().filter_map(|name| Some((name, property(name)?))).collect();
            Some(message.method_return().append1(all.into_iter().collect::<std::collections::HashMap<_, _>>()))
        }
        _ => dbus::channel::default_reply(message),
    }
}

/// What is known about a card's device, by card, device, whether it plays, and the
/// id of the card. Asking opens it, which is not possible while it is in use.
type Known = BTreeMap<(i32, u32, bool, String), BTreeMap<u32, u32>>;

/// The number and the id of every card.
fn there() -> Vec<(i32, String)> {
    let mut all: Vec<(i32, String)> = Vec::new();
    let mut plain = Vec::new();
    for card in (0..CARDS).filter(|card| Path::new(&format!("/proc/asound/card{card}")).exists()) {
        let mut id = udev(card, "ID_ID").or_else(|| udev(card, "ID_PATH")).unwrap_or_else(|| {
            let id = fs::read_to_string(format!("/proc/asound/card{card}/id"));
            id.map_or_else(|_| "card".into(), |id| id.trim().to_string())
        });
        id = id.replace(|c: char| !(c.is_ascii_alphanumeric() || "_-.".contains(c)), "_");
        let same = plain.iter().filter(|had| **had == id).count();
        plain.push(id.clone());
        all.push((card, if same > 0 { format!("{id}.{}", same + 1) } else { id }));
    }
    all
}

/// Everything on the cards, and whether that is all there is. Those in `given` are for others.
fn scan(ours: &[bool], given: &[i32], known: &mut Known) -> (Found, bool) {
    let (mut lines, mut cards, mut complete) = (Vec::new(), Vec::new(), true);
    for (card, id) in there() {
        let control = CString::new(format!("/dev/snd/controlC{card}")).expect("no zero in it");
        // SAFETY: the path ends with a zero. Not ready yet, or for somebody else's session.
        let allowed = unsafe { libc::access(control.as_ptr(), libc::R_OK | libc::W_OK) } == 0;
        let ready = !Path::new("/run/udev/data").exists() || udev(card, "SOUND_INITIALIZED").is_some();
        if !allowed || !ready {
            complete = false;
            continue;
        }
        let Ok(control) = Ctl::new(&format!("hw:{card}"), false) else { continue };
        let Ok(info) = control.card_info() else { continue };
        let name = info.get_name().unwrap_or("Sound card").to_string();
        let taken = ours[card as usize] && !given.contains(&card);
        let mut entry = Card { id: id.clone(), name: name.clone(), taken, rates: Vec::new() };
        if !taken {
            complete &= given.contains(&card);
            let of_it = known.iter().filter(|((had, _, _, had_id), _)| *had == card && *had_id == id);
            entry.rates = rates(of_it.map(|(_, channels)| channels));
            cards.push(entry);
            continue;
        }
        let before = lines.len();
        for device in alsa::ctl::PcmDeviceIter::new(&control).flatten() {
            for (direction, plays) in [(DeviceDirection::Input, false), (DeviceDirection::Output, true)] {
                let stream = if plays { Direction::Playback } else { Direction::Capture };
                let Ok(what) = control.pcm_info(device, 0, stream) else { continue };
                let what = what.get_name().unwrap_or_default().to_string();
                let screen = plays.then(|| screen(card, device)).flatten();
                if screen.as_ref().is_some_and(Option::is_none) {
                    continue;
                }
                let key = (card, device, plays, id.clone());
                if !known.contains_key(&key) {
                    match probe(card, device, stream) {
                        Ok(channels) => drop(known.insert(key.clone(), channels)),
                        Err(error) if error.errno() == libc::EBUSY => {
                            complete = false;
                            continue;
                        }
                        Err(_) => continue,
                    }
                }
                let mut channels = known[&key].clone();
                let on_screen = screen.flatten();
                if let Some((_, most)) = &on_screen {
                    channels.values_mut().for_each(|c| *c = (*c).min(*most));
                }
                if channels.is_empty() {
                    continue;
                }
                lines.push(Line {
                    card,
                    device,
                    direction,
                    id: id.clone(),
                    name: on_screen.as_ref().map_or(what, |(name, _)| name.clone()),
                    channels,
                    rank: match (&on_screen, id.starts_with("usb-")) {
                        (Some(_), _) => 1,
                        (None, false) => 2,
                        (None, true) => 3,
                    } * 100 - (device).min(99),
                });
            }
        }
        entry.rates = rates(lines[before..].iter().map(|line: &Line| &line.channels));
        cards.push(entry);
        // Only a card with several devices needs their names. A screen has its own.
        let mine = &mut lines[before..];
        let several = mine.iter().any(|line| line.device != mine[0].device);
        for line in mine {
            let on_screen = line.rank <= 100;
            line.name = if several || on_screen { format!("{name} {}", line.name) } else { name.clone() };
        }
    }
    known.retain(|(card, ..), _| Path::new(&format!("/proc/asound/card{card}")).exists());
    cards.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    (Found { lines, cards }, complete)
}

fn rates<'a>(of: impl Iterator<Item = &'a BTreeMap<u32, u32>>) -> Vec<u32> {
    of.flat_map(BTreeMap::keys).copied().collect::<BTreeSet<_>>().into_iter().collect()
}

fn udev(card: i32, key: &str) -> Option<String> {
    let text = fs::read_to_string(format!("/run/udev/data/+sound:card{card}")).ok()?;
    text.lines().find_map(|line| line.strip_prefix("E:")?.strip_prefix(key)?.strip_prefix('=').map(str::to_string))
}

/// For the sound outputs of a graphics card: the name of the screen, and how many
/// channels it takes. Some(None) when there is no screen, None when it is not such an output.
#[allow(clippy::option_option)]
fn screen(card: i32, device: u32) -> Option<Option<(String, u32)>> {
    let mut any = false;
    for file in fs::read_dir(format!("/proc/asound/card{card}")).ok()?.flatten() {
        if !file.file_name().to_string_lossy().starts_with("eld#") {
            continue;
        }
        let Ok(text) = fs::read_to_string(file.path()) else { continue };
        let value = |key: &str| {
            text.lines().find_map(|line| line.strip_prefix(key).filter(|rest| rest.starts_with([' ', '\t'])).map(str::trim))
        };
        any = true;
        // Without a screen a file does not say which device it is for.
        if value("codec_pcm_id").or(value("pcm_id")).and_then(|v| v.parse().ok()) != Some(device) && value("eld_valid") == Some("1") {
            continue;
        }
        if value("monitor_present") == Some("1") && value("eld_valid") == Some("1") {
            let most = (0..15)
                .filter(|i| value(&format!("sad{i}_coding_type")).is_some_and(|v| v.contains("LPCM")))
                .filter_map(|i| value(&format!("sad{i}_channels"))?.parse().ok())
                .max();
            return Some(Some((value("monitor_name").unwrap_or("Screen").into(), most.unwrap_or(2))));
        }
    }
    any.then_some(None)
}

/// How many channels it has at which rate.
fn probe(card: i32, device: u32, stream: Direction) -> alsa::Result<BTreeMap<u32, u32>> {
    let pcm = PCM::new(&format!("hw:{card},{device}"), stream, true)?;
    let mut channels = BTreeMap::new();
    for rate in RATES {
        let form = HwParams::any(&pcm)?;
        if form.set_rate(rate, ValueOr::Nearest).is_ok()
            && form.get_rate() == Ok(rate)
            && let Ok(most) = form.get_channels_max()
        {
            channels.insert(rate, most.min(64));
        }
    }
    Ok(channels)
}
