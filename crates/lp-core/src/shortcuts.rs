//! Keys that work in every app, for the scenes of a mixer. KDE keeps them
//! (`org.kde.kglobalaccel` on the session bus, in Plasma 6 a part of KWin), so they
//! are also in its settings, and what somebody chose there stays. Without KDE there
//! are none, and nothing else changes.
//!
//! On a thread of its own, since a bus can take its time.

use dbus::blocking::{Connection, Proxy};
use dbus::channel::{BusType, Channel, MatchingReceiver};
use dbus::message::MatchRule;
use std::collections::BTreeMap;
use std::io::{self, PipeReader, PipeWriter, Read, Write, pipe};
use std::os::fd::{AsRawFd, RawFd};
use std::sync::mpsc::{self, TryRecvError};
use std::thread::{JoinHandle, spawn};
use std::time::{Duration, Instant};

const SERVICE: &str = "org.kde.kglobalaccel";
const INTERFACE: &str = "org.kde.KGlobalAccel";
/// How KDE keeps us apart from others. Another one would lose the keys that somebody chose.
const COMPONENT: &str = "livepatch";
const PATIENCE: Duration = Duration::from_secs(2);
/// A held key repeats on some systems. It counts once.
const REPEAT: Duration = Duration::from_millis(700);

/// Flags of `setShortcutKeys`.
const SET_PRESENT: u32 = 2;
const NOT_THE_STORED: u32 = 4;
const IS_DEFAULT: u32 = 8;

/// Something that can have a key.
#[derive(Debug, Clone, PartialEq)]
pub struct Action {
    pub id: String,
    /// As in the settings of KDE.
    pub title: String,
    /// The key that it gets when nobody has chosen one, if no other app has it.
    pub usual: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Told {
    /// The key of each action, empty for none. Without KDE there are no actions.
    Keys(BTreeMap<String, String>),
    Pressed(String),
}

enum Order {
    Offer(Vec<Action>),
    Set(String, String),
}

/// The keys work as long as this exists.
pub struct Shortcuts {
    orders: mpsc::Sender<Order>,
    /// `None` ends it.
    wake: Option<PipeWriter>,
    thread: Option<JoinHandle<()>>,
}

impl Shortcuts {
    pub fn start(tell: impl Fn(Told) + Send + 'static) -> io::Result<Self> {
        let (mut woken, wake) = pipe()?;
        let (orders, inbox) = mpsc::channel();
        let thread = spawn(move || {
            // Without a session bus there is no desktop either.
            if let Err(why) = listen(&mut woken, &inbox, &tell) {
                eprintln!("No keyboard shortcuts: {why}");
            }
        });
        Ok(Self { orders, wake: Some(wake), thread: Some(thread) })
    }

    /// These have keys from now on, and no others.
    pub fn offer(&mut self, actions: Vec<Action>) {
        self.order(Order::Offer(actions));
    }

    /// Another key for one of them, or none when `keys` is empty.
    pub fn set(&mut self, action: String, keys: String) {
        self.order(Order::Set(action, keys));
    }

    fn order(&mut self, order: Order) {
        // It is only gone if the thread is.
        let _ = self.orders.send(order);
        let _ = self.wake.as_mut().map(|wake| wake.write_all(&[1]));
    }
}

impl Drop for Shortcuts {
    fn drop(&mut self) {
        self.wake = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn listen(
    woken: &mut PipeReader,
    inbox: &mpsc::Receiver<Order>,
    tell: &impl Fn(Told),
) -> Result<(), Box<dyn std::error::Error>> {
    let mut channel = Channel::get_private(BusType::Session)?;
    channel.set_watch_enabled(true);
    let bus = Connection::from(channel);
    let (said, heard) = mpsc::channel();
    // KWin comes after us at login, and may start again at any time.
    let owner = MatchRule::new_signal("org.freedesktop.DBus", "NameOwnerChanged");
    let owner = format!("{},arg0='{SERVICE}'", owner.match_str());
    for rule in [owner, format!("type='signal',sender='{SERVICE}'")] {
        bus.add_match_no_cb(&rule)?;
    }
    bus.start_receive(MatchRule::new().with_type(dbus::MessageType::Signal), Box::new(move |message, _| {
        let _ = said.send(message);
        true
    }));
    let bus_fd = bus.channel().watch().fd;
    let kde = bus.with_proxy(SERVICE, "/kglobalaccel", PATIENCE);
    let mut keys = Keys { kde, actions: Vec::new(), active: BTreeMap::new() };
    let mut there = has_owner(&bus);
    let mut held: Option<(String, Instant)> = None;
    loop {
        let before = keys.active.clone();
        loop {
            match inbox.try_recv() {
                Ok(Order::Offer(actions)) => keys.offer(actions, there),
                Ok(Order::Set(action, wanted)) if there => keys.set(&action, &wanted),
                Ok(Order::Set(..)) => {}
                Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
            }
        }
        while bus.process(Duration::ZERO)? {}
        while let Ok(message) = heard.try_recv() {
            match message.member().as_deref() {
                Some("NameOwnerChanged") => {
                    let Ok((name, _, owner)) = message.read3::<String, String, String>() else { continue };
                    if name != SERVICE {
                        continue;
                    }
                    there = !owner.is_empty();
                    keys.active.clear();
                    let actions = std::mem::take(&mut keys.actions);
                    keys.offer(actions, there);
                }
                Some("yourShortcutsChanged") => {
                    let Ok((id, now)) = message.read2::<Vec<String>, Vec<(Vec<i32>,)>>() else { continue };
                    if let [component, action, ..] = &id[..]
                        && component == COMPONENT
                        && let Some(key) = keys.active.get_mut(action)
                    {
                        *key = text(&now);
                    }
                }
                Some(member @ ("globalShortcutPressed" | "globalShortcutReleased")) => {
                    let Ok((component, action)) = message.read2::<String, String>() else { continue };
                    if component != COMPONENT {
                        continue;
                    }
                    if member == "globalShortcutReleased" {
                        held = None;
                        continue;
                    }
                    let repeats = held.as_ref().is_some_and(|(a, at)| *a == action && at.elapsed() < REPEAT);
                    held = Some((action.clone(), Instant::now()));
                    if !repeats {
                        tell(Told::Pressed(action));
                    }
                }
                _ => {}
            }
        }
        if keys.active != before {
            tell(Told::Keys(keys.active.clone()));
        }
        if !bus.channel().is_connected() {
            return Err("the session bus is gone".into());
        }
        // What came in while something was asked is in the queue already.
        let said = wait([woken.as_raw_fd(), bus_fd]);
        if said[0] && woken.read(&mut [0; 64])? == 0 {
            // Other apps get the keys while we are away. KDE remembers which they were.
            keys.offer(Vec::new(), there);
            return Ok(());
        }
    }
}

fn has_owner(bus: &Connection) -> bool {
    let dbus = bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", PATIENCE);
    let has: Result<(bool,), _> = dbus.method_call("org.freedesktop.DBus", "NameHasOwner", (SERVICE,));
    has.is_ok_and(|(has,)| has)
}

struct Keys<'a> {
    kde: Proxy<'a, &'a Connection>,
    actions: Vec<Action>,
    /// The key of each action that KDE knows of.
    active: BTreeMap<String, String>,
}

impl Keys<'_> {
    fn offer(&mut self, actions: Vec<Action>, there: bool) {
        if there {
            for old in self.actions.iter().filter(|old| !actions.iter().any(|new| new.id == old.id)) {
                self.active.remove(&old.id);
                let _: Result<(), _> = self.kde.method_call(INTERFACE, "setInactive", (name(old),));
            }
            for new in &actions {
                if self.actions.contains(new) && self.active.contains_key(&new.id) {
                    continue;
                }
                match self.register(new) {
                    Ok(keys) => drop(self.active.insert(new.id.clone(), keys)),
                    Err(why) => eprintln!("No key for \"{}\": {why}", new.title),
                }
            }
        }
        self.actions = actions;
    }

    /// What somebody chose before is what it gets, also when that is nothing.
    fn register(&self, action: &Action) -> Result<String, dbus::Error> {
        let () = self.kde.method_call(INTERFACE, "doRegister", (name(action),))?;
        self.keys(action, &action.usual, IS_DEFAULT)?;
        self.keys(action, &action.usual, SET_PRESENT)
    }

    fn set(&mut self, id: &str, wanted: &str) {
        let Some(action) = self.actions.iter().find(|a| a.id == id) else { return };
        if !wanted.is_empty() && code(wanted).is_none() {
            return;
        }
        let was = self.active.get(id).cloned().unwrap_or_default();
        let mut now = self.keys(action, wanted, SET_PRESENT | NOT_THE_STORED);
        // KDE takes the old key away also when it does not give the new one.
        if !wanted.is_empty() && now.as_ref().is_ok_and(String::is_empty) {
            now = self.keys(action, &was, SET_PRESENT | NOT_THE_STORED);
        }
        match now {
            Ok(now) => drop(self.active.insert(id.into(), now)),
            Err(why) => eprintln!("No key for \"{}\": {why}", action.title),
        }
    }

    /// The keys that it has afterwards.
    fn keys(&self, action: &Action, wanted: &str, flags: u32) -> Result<String, dbus::Error> {
        let list: Vec<(Vec<i32>,)> = code(wanted).map(|code| (vec![code, 0, 0, 0],)).into_iter().collect();
        let (now,): (Vec<(Vec<i32>,)>,) =
            self.kde.method_call(INTERFACE, "setShortcutKeys", (name(action), list, flags))?;
        Ok(text(&now))
    }
}

fn name(action: &Action) -> Vec<String> {
    vec![COMPONENT.into(), action.id.clone(), "LivePatch".into(), action.title.clone()]
}

const MODIFIERS: [(&str, i32); 5] =
    [("Meta", 0x1000_0000), ("Ctrl", 0x0400_0000), ("Alt", 0x0800_0000), ("Shift", 0x0200_0000), ("Num", 0x2000_0000)];
/// As Qt numbers them.
const NAMED: [(&str, i32); 27] = [
    ("Esc", 0x0100_0000), ("Tab", 0x0100_0001), ("Backspace", 0x0100_0003), ("Return", 0x0100_0004),
    ("Enter", 0x0100_0005), ("Ins", 0x0100_0006), ("Del", 0x0100_0007), ("Pause", 0x0100_0008),
    ("Print", 0x0100_0009), ("Home", 0x0100_0010), ("End", 0x0100_0011), ("Left", 0x0100_0012),
    ("Up", 0x0100_0013), ("Right", 0x0100_0014), ("Down", 0x0100_0015), ("PgUp", 0x0100_0016),
    ("PgDown", 0x0100_0017), ("Menu", 0x0100_0055), ("Space", 0x20), ("Volume Down", 0x0100_0070),
    ("Volume Mute", 0x0100_0071), ("Volume Up", 0x0100_0072), ("Media Play", 0x0100_0080),
    ("Media Stop", 0x0100_0081), ("Media Previous", 0x0100_0082), ("Media Next", 0x0100_0083), ("Plus", 0x2b),
];
const F1: i32 = 0x0100_0030;

/// Such as `Meta+Ctrl+1`, as a number of Qt. `None` if there is no such key.
fn code(keys: &str) -> Option<i32> {
    let mut parts = keys.split('+').collect::<Vec<_>>();
    let key = parts.pop()?;
    let mut code = 0;
    for part in parts {
        code |= MODIFIERS.iter().find(|(name, _)| *name == part)?.1;
    }
    let function = key.strip_prefix('F').and_then(|n| n.parse::<i32>().ok()).filter(|n| (1..=35).contains(n));
    let mut letters = key.chars();
    let key = match (function, NAMED.iter().find(|(name, _)| *name == key), letters.next(), letters.next()) {
        (Some(n), ..) => F1 + n - 1,
        (_, Some((_, code)), ..) => *code,
        (.., Some(letter), None) if !letter.is_control() => letter.to_uppercase().next()? as i32,
        _ => return None,
    };
    Some(code | key)
}

/// The first of them, in the same form. Empty if there is none.
fn text(keys: &[(Vec<i32>,)]) -> String {
    let Some(&code) = keys.iter().find_map(|(keys,)| keys.first().filter(|key| **key != 0)) else {
        return String::new();
    };
    let modifiers = MODIFIERS.iter().filter(|(_, bit)| code & bit != 0).map(|(name, _)| name.to_string());
    let key = code & 0x01ff_ffff;
    let name = match NAMED.iter().find(|(_, code)| *code == key) {
        Some((name, _)) => name.to_string(),
        None if (F1..F1 + 35).contains(&key) => format!("F{}", key - F1 + 1),
        None => u32::try_from(key).ok().and_then(char::from_u32).map_or("?".into(), String::from),
    };
    modifiers.chain([name]).collect::<Vec<_>>().join("+")
}

/// Waits until one of them has something to say, and says which.
fn wait<const N: usize>(fds: [RawFd; N]) -> [bool; N] {
    let mut polls = fds.map(|fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 });
    // SAFETY: as many as the array has.
    unsafe { libc::poll(polls.as_mut_ptr(), N as libc::nfds_t, -1) };
    polls.map(|poll| poll.revents != 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_the_same_there_and_back() {
        for (keys, number) in [("Meta+Ctrl+1", 0x1400_0031), ("F13", 0x0100_003c), ("Ctrl+Alt+PgDown", 0x0d00_0017), ("Meta+Plus", 0x1000_002b)] {
            assert_eq!(code(keys), Some(number), "{keys}");
            assert_eq!(text(&[(vec![number, 0, 0, 0],)]), keys);
        }
        assert_eq!(code("Hyper+1"), None);
        assert_eq!(code("Meta+Nonsense"), None);
        assert_eq!(text(&[(vec![0, 0, 0, 0],)]), "");
    }
}
