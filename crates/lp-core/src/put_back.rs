//! What the core changes in the system beyond its own life, and how that is undone.
//!
//! Nearly everything belongs to the core's connections and goes with them. For the
//! rest there is a note as long as it is not undone, in a folder that is empty
//! after the next login. `livepatch-core --put-back` goes by these notes. systemd
//! runs it whenever the core is gone, also after a crash.

use crate::volume::Home;
use crate::{audio, cards, files};
use std::path::PathBuf;
use std::process::Command;
use std::fs;

#[derive(Debug, Clone, Copy)]
pub enum Note {
    /// PipeWire was told which rate or buffer size to use.
    Clock,
    /// Apps were kept from seeing devices that are not ours.
    Hidden,
    /// One of our devices stands in for the default output that somebody picked.
    Home,
    /// A card was unplugged while it was ours. The session manager does not
    /// notice that, and thinks that the card is a second one when it returns. It
    /// would call it so (`usb-MOTU_828.2`), and apps would not find it again.
    Unplugged,
}

impl Note {
    fn path(self) -> Option<PathBuf> {
        Some(files::runtime()?.join(match self {
            Self::Clock => "put-back-clock",
            Self::Hidden => "put-back-hidden",
            Self::Home => "put-back-home",
            Self::Unplugged => "put-back-cards",
        }))
    }

    pub fn write(self) {
        let Some(path) = self.path() else { return };
        let written = path.parent().map_or(Ok(()), fs::create_dir_all).and_then(|()| fs::write(&path, ""));
        if let Err(error) = written {
            eprintln!("{}: {error}", path.display());
        }
    }

    pub fn remove(self) {
        if let Some(path) = self.path() {
            let _ = fs::remove_file(path);
        }
    }

    fn is_there(self) -> bool {
        self.path().is_some_and(|path| path.exists())
    }
}

/// Undoes what is left. The core must have ended.
pub fn put_back() {
    if Note::Clock.is_there() {
        audio::free_clock();
        Note::Clock.remove();
    }
    if Note::Hidden.is_there() {
        audio::show_all();
        Note::Hidden.remove();
    }
    if Note::Home.is_there() {
        if let Some(home) = files::state().and_then(|folder| files::load::<Home>(&folder.join("home.json")))
            && home.is_away()
        {
            audio::put_home(&home);
        }
        Note::Home.remove();
    }
    if Note::Unplugged.is_there() {
        // It then looks at all cards anew. Sound that plays goes on afterwards.
        // Never wait for it: our unit comes after WirePlumber's, so systemd restarts
        // that one only when we have ended. Each would wait for the other until
        // systemd kills us.
        let done = Command::new("systemctl").args(["--user", "--no-block", "try-restart", "wireplumber.service"]).status();
        if !done.is_ok_and(|status| status.success()) {
            eprintln!("WirePlumber could not be restarted. A sound card may have another name until the next login.");
        }
        Note::Unplugged.remove();
    }
    cards::see_them_back();
}
