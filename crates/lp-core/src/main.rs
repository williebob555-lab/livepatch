use lp_core::cards::Cards;
use lp_core::kinds::Kinds;
use lp_core::put_back::put_back;
use lp_core::service::{Message, Service};
use lp_core::audio::Event;
use lp_core::shortcuts::Shortcuts;
use lp_core::tray::Tray;
use lp_core::{files, server};
use lp_protocol::Settings;
use pipewire as pw;
use pw::loop_::{Signal, Timeout};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::error::Error;
use std::path::PathBuf;
use std::process::ExitCode;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How long a new version has to run until it counts as working.
const TRIAL: Duration = Duration::from_secs(5);

fn main() -> ExitCode {
    // What systemd runs when the core is gone, also after a crash.
    if std::env::args().nth(1).as_deref() == Some("--put-back") {
        put_back();
        return ExitCode::SUCCESS;
    }
    let done = match std::env::args().nth(1).as_deref() {
        Some("--scene") => lp_core::remote::scene(&std::env::args().skip(2).filter(|a| a != "--put-back").collect::<Vec<_>>()),
        _ => run(),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("livepatch-core: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    pw::init();
    let main = pw::main_loop::MainLoopRc::new(None)?;
    // Callbacks only fill this queue, and the loop below empties it.
    let queue = Rc::new(RefCell::new(VecDeque::new()));
    let put = {
        let queue = queue.clone();
        move |message| queue.borrow_mut().push_back(message)
    };

    let (sender, receiver) = pw::channel::channel();
    let _receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |message| put(Message::Client(message))
    });
    let _signals = [Signal::TERM, Signal::INT].map(|signal| {
        let put = put.clone();
        main.loop_().add_signal_local(signal, move || put(Message::End))
    });

    let socket = lp_protocol::wire::socket().ok_or("neither LIVEPATCH_SOCKET nor XDG_RUNTIME_DIR is set")?;
    // The lock before the patch, so that no other core has the file.
    let _lock = server::listen(&socket, move |message| sender.send(message).is_ok())
        .map_err(|error| format!("{}: {error}", socket.display()))?;
    let (sender, receiver) = pw::channel::channel();
    let _cards_receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |lines| put(Message::Audio(Event::Cards(lines)))
    });
    // Before the first one is taken.
    let settings = files::state().and_then(|folder| files::load::<Settings>(&folder.join("settings.json")));
    let leave = settings.unwrap_or_default().leave;
    // Without them the devices of the session manager are used, beside other apps.
    let simulated = std::env::var_os("LIVEPATCH_SIMULATE").is_some();
    let cards = (!simulated).then(|| Cards::take(leave, move |lines| drop(sender.send(lines)))).and_then(|taken| {
        taken.inspect_err(|error| eprintln!("The sound cards can not be taken: {error}")).ok()
    });
    let (sender, receiver) = pw::channel::channel();
    let _shortcuts_receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |told| put(Message::Shortcut(told))
    });
    let (sender_tray, receiver) = pw::channel::channel();
    let _tray_receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |chosen| put(Message::Tray(chosen))
    });
    let tray = (!simulated || std::env::var_os("LIVEPATCH_TRAY").is_some())
        .then(|| Tray::start(move |chosen| drop(sender_tray.send(chosen))))
        .and_then(|started| started.inspect_err(|error| eprintln!("No tray icon: {error}")).ok());
    // A simulated core leaves the desktop alone, unless a test wants its keys or its icon.
    let shortcuts = (!simulated || std::env::var_os("LIVEPATCH_SHORTCUTS").is_some())
        .then(|| Shortcuts::start(move |told| drop(sender.send(told))))
        .and_then(|started| started.inspect_err(|error| eprintln!("No keyboard shortcuts: {error}")).ok());
    let tell = {
        let put = put.clone();
        Rc::new(move |event| put(Message::Audio(event)))
    };
    let (sender, receiver) = pw::channel::channel();
    let _samples_receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |told| put(Message::Sample(told))
    });
    let samples = Arc::new(move |told| drop(sender.send(told)));
    let (sender, receiver) = pw::channel::channel();
    let _instruments_receiver = receiver.attach(main.loop_(), {
        let put = put.clone();
        move |()| put(Message::Instruments)
    });
    let mut service = Service::new(Kinds::standard(), files::state(), main.clone(), tell, samples, cards, shortcuts, tray, move || _ = sender.send(()));

    let bell = service.bell();
    let _controls = {
        let put = put.clone();
        main.loop_().add_io(bell, pw::spa::support::system::IoFlags::IN, move |bell| {
            bell.quiet();
            put(Message::Controls);
        })
    };
    // A new version is on trial until then, see `lp-start`.
    let mut worked = std::env::var_os("LIVEPATCH_WORKED").map(|file| (Instant::now() + TRIAL, PathBuf::from(file)));
    while !service.ended() {
        let mut next = service.tick();
        if let Some((_, file)) = worked.take_if(|(at, _)| *at <= Instant::now()) {
            let written = file.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(&file, ""));
            if let Err(error) = written {
                eprintln!("{}: {error}", file.display());
            }
        }
        if let Some((at, _)) = &worked {
            next = Some(next.map_or(*at, |next| next.min(*at)));
        }
        if queue.borrow().is_empty() {
            let wait = next.map_or(Timeout::Infinite, |at| Timeout::Finite(at.saturating_duration_since(Instant::now())));
            main.loop_().iterate(wait);
        }
        while let Some(message) = { queue.borrow_mut().pop_front() } {
            service.handle(message);
        }
    }
    // Sends what was said last.
    let end = Instant::now() + Duration::from_millis(30);
    while Instant::now() < end {
        main.loop_().iterate(Timeout::Finite(end.saturating_duration_since(Instant::now())));
    }
    drop(service);
    if !simulated {
        put_back();
    }
    let _ = std::fs::remove_file(socket);
    Ok(())
}
