//! Which version of LivePatch is started.
//!
//! The package puts one version on the computer, and later ones come by
//! themselves (`apps/desktop/update.ts`) into a folder of the user, so that no
//! password is needed:
//!
//! ```text
//! ~/.local/share/livepatch/
//!   versions/0.2.2/{core,window/}  whole and checked, or not there at all
//!   tried/0.2.2/{core,window}      how often each was started, until it has worked
//!   worked/0.2.2/{core,window}
//!   failed/0.2.2                   never started again
//!   before/0.2.2/                  the setup as it was before its first start
//! ```
//!
//! The updater only fills `versions`. This program is the part that an update can
//! not replace, so it stays small, and it depends on nothing.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// A version that ends this often before it has worked is not started again.
pub const TRIES: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version([u32; 3]);

impl Version {
    pub fn read(text: &str) -> Option<Self> {
        let numbers: Vec<u32> = text.trim().split('.').map(str::parse).collect::<Result<_, _>>().ok()?;
        numbers.try_into().ok().map(Self)
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let [a, b, c] = self.0;
        write!(f, "{a}.{b}.{c}")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Core,
    Window,
}

impl Part {
    pub fn name(self) -> &'static str {
        match self {
            Self::Core => "core",
            Self::Window => "window",
        }
    }
}

pub struct Versions {
    /// What the package has installed. It is always there to go back to.
    pub system: PathBuf,
    pub data: PathBuf,
    /// The patch and the settings.
    pub state: PathBuf,
}

/// One that is about to be started.
#[derive(Debug, PartialEq, Eq)]
pub struct Choice {
    pub version: Version,
    pub folder: PathBuf,
    /// Where this part has to put a file once it works. `None` if it has worked
    /// before, or if there is nothing older to go back to.
    pub on_trial: Option<PathBuf>,
}

impl Versions {
    pub fn from_environment() -> Option<Self> {
        let from = |variable: &str| std::env::var_os(variable).filter(|value| !value.is_empty()).map(PathBuf::from);
        let home = || from("HOME");
        Some(Self {
            system: from("LIVEPATCH_SYSTEM").unwrap_or_else(|| "/usr/lib/livepatch-core".into()),
            data: from("LIVEPATCH_DATA")
                .or_else(|| Some(from("XDG_DATA_HOME")?.join("livepatch")))
                .or_else(|| Some(home()?.join(".local/share/livepatch")))?,
            state: from("LIVEPATCH_STATE")
                .or_else(|| Some(from("XDG_STATE_HOME")?.join("livepatch")))
                .or_else(|| Some(home()?.join(".local/state/livepatch")))?,
        })
    }

    fn system_version(&self) -> Option<Version> {
        Version::read(&fs::read_to_string(self.system.join("version")).ok()?)
    }

    fn folder(&self, version: Version) -> PathBuf {
        if self.system_version() == Some(version) {
            return self.system.clone();
        }
        self.data.join("versions").join(version.to_string())
    }

    fn has_failed(&self, version: Version) -> bool {
        self.data.join("failed").join(version.to_string()).exists()
    }

    /// The newest first. The one of the package counts also if it has failed.
    fn usable(&self) -> Vec<Version> {
        let system = self.system_version();
        let mut all: Vec<Version> = fs::read_dir(self.data.join("versions"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| Version::read(entry.file_name().to_str()?))
            .filter(|&version| Some(version) > system && !self.has_failed(version))
            .filter(|version| self.data.join(format!("versions/{version}/core")).is_file())
            .chain(system)
            .collect();
        all.sort();
        all.reverse();
        all
    }

    /// The version to start now. `only` is the one that runs already, for a window
    /// that has to fit to its core.
    pub fn choose(&self, part: Part, only: Option<Version>) -> io::Result<Choice> {
        let mut usable = self.usable();
        if let Some(only) = only.filter(|only| usable.contains(only)) {
            usable = vec![only];
        }
        for version in usable {
            let folder = self.folder(version);
            let mark = |what: &str| self.data.join(what).join(version.to_string()).join(part.name());
            if folder == self.system || mark("worked").exists() {
                return Ok(Choice { version, folder, on_trial: None });
            }
            let tries = fs::read_to_string(mark("tried")).ok().and_then(|text| text.parse().ok()).unwrap_or(0);
            // The core starts again by itself. A window is only tried when somebody
            // opens it, and `main` watches how that goes.
            if part == Part::Core && tries >= TRIES {
                self.give_up(version)?;
                continue;
            }
            if part == Part::Core && tries == 0 {
                self.keep_setup(version)?;
            }
            write(&mark("tried"), &(tries + 1).to_string())?;
            return Ok(Choice { version, folder, on_trial: Some(mark("worked")) });
        }
        Err(io::Error::new(io::ErrorKind::NotFound, format!("LivePatch is not in {}", self.system.display())))
    }

    /// One that runs or did so just now.
    pub fn look_up(&self, version: Version) -> Choice {
        Choice { version, folder: self.folder(version), on_trial: None }
    }

    /// Never starts this version again, and takes the setup back to what it was.
    pub fn give_up(&self, version: Version) -> io::Result<()> {
        eprintln!("LivePatch {version} does not work here. The version before it is used again.");
        write(&self.data.join("failed").join(version.to_string()), "")?;
        let before = self.data.join("before").join(version.to_string());
        if before.is_dir() {
            copy_files(&before, &self.state)?;
        }
        Ok(())
    }

    /// A newer version may save the setup in a way that this one can not read.
    fn keep_setup(&self, version: Version) -> io::Result<()> {
        if !self.state.is_dir() {
            return Ok(());
        }
        let before = self.data.join("before");
        let _ = fs::remove_dir_all(&before);
        copy_files(&self.state, &before.join(version.to_string()))
    }
}

fn write(path: &Path, text: &str) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::write(path, text)
}

fn copy_files(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            // Whole or not at all.
            let part = to.join(format!("{}.part", entry.file_name().display()));
            fs::copy(entry.path(), &part)?;
            fs::rename(part, to.join(entry.file_name()))?;
        }
    }
    Ok(())
}
