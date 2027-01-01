//! What the keyboard shortcuts and the tray icon share: a thread of its own for
//! each, since a session bus can take its time.

use dbus::Message;
use dbus::blocking::Connection;
use dbus::channel::{BusType, Channel, MatchingReceiver};
use dbus::message::MatchRule;
use std::io::{self, PipeReader, PipeWriter, Read, Write, pipe};
use std::os::fd::{AsRawFd, RawFd};
use std::sync::mpsc::{self, TryIter};
use std::thread::{JoinHandle, spawn};
use std::time::Duration;

pub(crate) const PATIENCE: Duration = Duration::from_secs(2);
pub(crate) type Failed = Box<dyn std::error::Error>;

/// Works as long as this exists.
pub(crate) struct Helper<Order> {
    orders: mpsc::Sender<Order>,
    /// `None` ends it.
    wake: Option<PipeWriter>,
    thread: Option<JoinHandle<()>>,
}

impl<Order: Send + 'static> Helper<Order> {
    /// `what` is what there is none of when `work` fails.
    pub fn start(what: &'static str, work: impl FnOnce(&mut Inbox<Order>) -> Result<(), Failed> + Send + 'static) -> io::Result<Self> {
        let (woken, wake) = pipe()?;
        let (orders, inbox) = mpsc::channel();
        let thread = spawn(move || {
            if let Err(why) = work(&mut Inbox { orders: inbox, woken }) {
                eprintln!("No {what}: {why}");
            }
        });
        Ok(Self { orders, wake: Some(wake), thread: Some(thread) })
    }

    pub fn order(&mut self, order: Order) {
        // It is only gone if the thread is.
        let _ = self.orders.send(order);
        let _ = self.wake.as_mut().map(|wake| wake.write_all(&[1]));
    }
}

impl<Order> Drop for Helper<Order> {
    fn drop(&mut self) {
        self.wake = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub(crate) struct Inbox<Order> {
    orders: mpsc::Receiver<Order>,
    woken: PipeReader,
}

impl<Order> Inbox<Order> {
    pub fn orders(&self) -> TryIter<'_, Order> {
        self.orders.try_iter()
    }

    /// For a wait together with others.
    pub fn fd(&self) -> RawFd {
        self.woken.as_raw_fd()
    }
    /// False when this is to end. Waits for nothing.
    pub fn goes_on(&mut self) -> bool {
        let mut poll = libc::pollfd { fd: self.fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: one of them.
        let silent = unsafe { libc::poll(&raw mut poll, 1, 0) } <= 0;
        silent || self.woken.read(&mut [0; 64]).is_ok_and(|read| read > 0)
    }

    /// Waits for an order, or for something on the bus. False when this is to end.
    pub fn wait(&mut self, bus: Option<&Bus>) -> io::Result<bool> {
        // A negative one is left out.
        let said = wait([self.woken.as_raw_fd(), bus.map_or(-1, |bus| bus.fd)]);
        Ok(!said[0] || self.woken.read(&mut [0; 64])? > 0)
    }
}

/// The session bus, and what it says to us.
pub(crate) struct Bus {
    pub bus: Connection,
    heard: mpsc::Receiver<Message>,
    fd: RawFd,
}

impl Bus {
    /// Hears the calls to us, the signals of `service`, and when it comes or goes.
    pub fn open(service: &str) -> Result<Self, Failed> {
        let mut channel = Channel::get_private(BusType::Session)?;
        channel.set_watch_enabled(true);
        let bus = Connection::from(channel);
        let (said, heard) = mpsc::channel();
        let owner = MatchRule::new_signal("org.freedesktop.DBus", "NameOwnerChanged");
        let owner = format!("{},arg0='{service}'", owner.match_str());
        for rule in [owner, format!("type='signal',sender='{service}'")] {
            bus.add_match_no_cb(&rule)?;
        }
        for kind in [dbus::MessageType::Signal, dbus::MessageType::MethodCall] {
            let said = said.clone();
            bus.start_receive(MatchRule::new().with_type(kind), Box::new(move |message, _| {
                let _ = said.send(message);
                true
            }));
        }
        let fd = bus.channel().watch().fd;
        Ok(Self { bus, heard, fd })
    }

    /// The next that has come in, without waiting. Ask until there is none before
    /// a wait, since a call reads what comes meanwhile and keeps it for here.
    pub fn next(&self) -> Result<Option<Message>, Failed> {
        while self.bus.process(Duration::ZERO)? {}
        if !self.bus.channel().is_connected() {
            return Err("the session bus is gone".into());
        }
        Ok(self.heard.try_recv().ok())
    }

    pub fn has_owner(&self, service: &str) -> bool {
        let dbus = self.bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", PATIENCE);
        let has: Result<(bool,), _> = dbus.method_call("org.freedesktop.DBus", "NameHasOwner", (service,));
        has.is_ok_and(|(has,)| has)
    }
}

/// Whether `service` is there now, if that is what the message says.
pub(crate) fn came_or_went(message: &Message, service: &str) -> Option<bool> {
    let (name, _, owner) = message.read3::<String, String, String>().ok()?;
    (message.member().as_deref() == Some("NameOwnerChanged") && name == service).then_some(!owner.is_empty())
}

/// Waits until one of them has something to say, and says which.
fn wait<const N: usize>(fds: [RawFd; N]) -> [bool; N] {
    let mut polls = fds.map(|fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 });
    // SAFETY: as many as the array has.
    unsafe { libc::poll(polls.as_mut_ptr(), N as libc::nfds_t, -1) };
    polls.map(|poll| poll.revents != 0)
}
