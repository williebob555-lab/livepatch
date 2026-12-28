//! Where the core keeps things, and how it saves them.

use serde::{Serialize, de::DeserializeOwned};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

fn from(variable: &str) -> Option<PathBuf> {
    std::env::var_os(variable).filter(|v| !v.is_empty()).map(PathBuf::from)
}

pub fn socket() -> Option<PathBuf> {
    from("LIVEPATCH_SOCKET").or_else(|| Some(from("XDG_RUNTIME_DIR")?.join("livepatch/core.sock")))
}

/// The patch and the settings.
pub fn state() -> Option<PathBuf> {
    from("LIVEPATCH_STATE")
        .or_else(|| Some(from("XDG_STATE_HOME")?.join("livepatch")))
        .or_else(|| Some(from("HOME")?.join(".local/state/livepatch")))
}

/// Whole or not at all, also when the power goes out in between.
pub fn save(path: &Path, content: &impl Serialize) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let next = path.with_extension("new");
    let mut file = fs::File::create(&next)?;
    file.write_all(&serde_json::to_vec_pretty(content)?)?;
    file.sync_all()?;
    fs::rename(next, path)
}

/// `None` if there is no such file. One that can not be read is put aside, so
/// that saving does not destroy it.
pub fn load<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let text = match fs::read(path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return None,
        Err(error) => {
            put_aside(path, &error.to_string());
            return None;
        }
    };
    match serde_json::from_slice(&text) {
        Ok(content) => Some(content),
        Err(error) => {
            put_aside(path, &error.to_string());
            None
        }
    }
}

pub fn put_aside(path: &Path, why: &str) {
    let aside = unused(path, "unreadable");
    eprintln!("{} can not be used ({why}). It is kept as {}.", path.display(), aside.display());
    let _ = fs::rename(path, aside);
}

/// Before it is saved in another form.
pub fn keep_copy(path: &Path, why: &str) {
    let copy = unused(path, "before");
    eprintln!("{} was changed to fit this version ({why}). It is kept as {}.", path.display(), copy.display());
    let _ = fs::copy(path, copy);
}

/// So that a second accident does not destroy what was kept after the first.
fn unused(path: &Path, ending: &str) -> PathBuf {
    let numbered = |n| path.with_extension(if n == 1 { ending.to_string() } else { format!("{n}.{ending}") });
    (1..1000).map(numbered).find(|p| !p.exists()).unwrap_or_else(|| numbered(1))
}
