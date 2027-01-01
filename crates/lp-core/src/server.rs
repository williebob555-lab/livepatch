//! The socket. Threads here only move bytes, and everything is decided in
//! [`crate::service`].

use crate::samples::Sent;
use lp_protocol::{Request, wire};
use std::fs::{self, DirBuilder, File};
use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::mpsc::{SyncSender, TrySendError, sync_channel};
use std::thread;
use std::time::Duration;

pub enum FromClient {
    Joined(u64, Client),
    Said(u64, Result<Request, String>),
    /// A recording for a Sampler.
    Sampled(u64, Sent),
    Left(u64),
}

/// The way to an interface.
pub struct Client {
    frames: SyncSender<Vec<u8>>,
    stream: UnixStream,
}

/// An interface that is this many frames behind has stopped reading.
const QUEUE: usize = 1024;

impl Client {
    /// Never waits. False when the client is lost.
    pub fn send(&self, frame: Vec<u8>) -> bool {
        match self.frames.try_send(frame) {
            Ok(()) => true,
            Err(TrySendError::Full(_) | TrySendError::Disconnected(_)) => {
                let _ = self.stream.shutdown(std::net::Shutdown::Both);
                false
            }
        }
    }
}

/// Kept as long as this core runs. A second one can not start meanwhile.
pub struct Lock(#[allow(dead_code)] File);

pub fn listen(
    path: &Path,
    tell: impl Fn(FromClient) -> bool + Clone + Send + 'static,
) -> io::Result<Lock> {
    if let Some(folder) = path.parent() {
        DirBuilder::new().recursive(true).mode(0o700).create(folder)?;
    }
    let lock = File::create(path.with_extension("lock"))?;
    lock.try_lock().map_err(|_| io::Error::new(io::ErrorKind::AddrInUse, "LivePatch's core is running already"))?;
    // Left over from a core that has crashed, or there would be no lock.
    let _ = fs::remove_file(path);
    let listener = UnixListener::bind(path)?;
    thread::spawn(move || {
        for (id, stream) in (1..).zip(listener.incoming()) {
            let Ok(stream) = stream else {
                // Such as too many open files. It does not pass at once.
                thread::sleep(Duration::from_millis(200));
                continue;
            };
            let tell = tell.clone();
            if let Err(error) = welcome(id, stream, tell) {
                eprintln!("An interface could not connect: {error}");
            }
        }
    });
    Ok(Lock(lock))
}

fn welcome(id: u64, stream: UnixStream, tell: impl Fn(FromClient) -> bool + Send + 'static) -> io::Result<()> {
    let (frames, queue) = sync_channel::<Vec<u8>>(QUEUE);
    let mut from = stream.try_clone()?;
    let mut to = stream.try_clone()?;
    thread::spawn(move || {
        use io::Write;
        while let Ok(frame) = queue.recv() {
            if to.write_all(&frame).is_err() {
                break;
            }
        }
        let _ = to.shutdown(std::net::Shutdown::Both);
    });
    thread::spawn(move || {
        if !tell(FromClient::Joined(id, Client { frames, stream })) {
            return;
        }
        while let Ok(Some((kind, content))) = wire::read(&mut from) {
            if kind == wire::SAMPLE
                && let Some(sent) = Sent::read(&content)
                && !tell(FromClient::Sampled(id, sent))
            {
                return;
            }
            if kind != wire::JSON {
                continue;
            }
            let request = serde_json::from_slice(&content).map_err(|e| e.to_string());
            if !tell(FromClient::Said(id, request)) {
                return;
            }
        }
        tell(FromClient::Left(id));
    });
    Ok(())
}
