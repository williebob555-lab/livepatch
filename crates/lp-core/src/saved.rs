//! Workspaces that were saved under a name. Each is a file with that name in the
//! folder `saved`, and a patch of its own, so it can be copied to another computer.

use crate::document::problem;
use crate::files;
use lp_protocol::{Patch, Problem, ProblemCode, SavedWorkspace};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const ENDING: &str = ".json";
/// Most file systems take names of 255 bytes, and `files` adds endings of its own.
const LONGEST: usize = 220;
/// A picture is only a help to find it again. A larger one is not kept.
const LARGEST_PICTURE: usize = 200_000;

#[derive(Serialize, Deserialize)]
struct Content {
    #[serde(flatten)]
    patch: Patch,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    picture: Option<String>,
}

/// Only what can not be in the name of a file, or would hide it, is written in another way.
fn file(name: &str) -> String {
    let mut out = String::new();
    for (i, c) in name.chars().enumerate() {
        if c == '/' || c == '%' || c.is_ascii_control() || (i == 0 && c == '.') {
            out += &format!("%{:02X}", c as u32);
        } else {
            out.push(c);
        }
    }
    out + ENDING
}
/// `None` for a file that is none of ours.
fn name(file: &str) -> Option<String> {
    let mut parts = file.strip_suffix(ENDING)?.split('%');
    let mut out = parts.next()?.to_string();
    for part in parts {
        // Somebody may have put a file there with a name of their own.
        match part.get(..2).and_then(|code| u8::from_str_radix(code, 16).ok()).filter(u8::is_ascii) {
            Some(code) => {
                out.push(code as char);
                out += &part[2..];
            }
            None => {
                out.push('%');
                out += part;
            }
        }
    }
    Some(out).filter(|name| !name.is_empty() && self::file(name) == *file)
}
fn place(folder: &Path, name: &str) -> Result<PathBuf, Problem> {
    if name.trim().is_empty() {
        return Err(problem(ProblemCode::Invalid, "A saved workspace needs a name."));
    }
    let file = file(name);
    if file.len() > LONGEST {
        return Err(problem(ProblemCode::Invalid, "This name is too long."));
    }
    Ok(folder.join(file))
}
fn failed(name: &str, doing: &str, error: &io::Error) -> Problem {
    if error.kind() == io::ErrorKind::NotFound {
        return problem(ProblemCode::NotFound, format!("There is no saved workspace \"{name}\" any more."));
    }
    problem(ProblemCode::Invalid, format!("\"{name}\" could not be {doing}: {error}"))
}

/// All of them, sorted by name.
pub fn list(folder: &Path) -> Vec<SavedWorkspace> {
    let Ok(entries) = fs::read_dir(folder) else { return Vec::new() };
    let mut all: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let name = name(entry.file_name().to_str()?)?;
            let content: Content = serde_json::from_slice(&fs::read(entry.path()).ok()?).ok()?;
            Some(SavedWorkspace { name, blocks: content.patch.blocks.len() as u32, picture: content.picture })
        })
        .collect();
    all.sort_by_cached_key(|one| (one.name.to_lowercase(), one.name.clone()));
    all
}
/// In place of the one that had this name, if there was one.
pub fn save(folder: &Path, name: &str, patch: Patch, picture: Option<String>) -> Result<(), Problem> {
    let picture = picture.filter(|picture| picture.len() <= LARGEST_PICTURE);
    files::save(&place(folder, name)?, &Content { patch, picture }).map_err(|error| failed(name, "saved", &error))
}
pub fn open(folder: &Path, name: &str) -> Result<(Patch, Option<String>), Problem> {
    let text = fs::read(place(folder, name)?).map_err(|error| failed(name, "opened", &error))?;
    let content: Content = serde_json::from_slice(&text).map_err(|error| failed(name, "opened", &error.into()))?;
    Ok((content.patch, content.picture))
}
pub fn remove(folder: &Path, name: &str) -> Result<(), Problem> {
    fs::remove_file(place(folder, name)?).map_err(|error| failed(name, "removed", &error))
}
pub fn rename(folder: &Path, name: &str, to: &str) -> Result<(), Problem> {
    let (from, next) = (place(folder, name)?, place(folder, to)?);
    if next.exists() {
        return Err(problem(ProblemCode::AlreadyExists, format!("There is already a saved workspace \"{to}\".")));
    }
    fs::rename(from, next).map_err(|error| failed(name, "renamed", &error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_name_comes_back_from_its_file() {
        for text in ["Main", "Discord / calls", "100%", ".hidden", "..", "50%2F", "Größe 🎛", "a.json", "a\nb"] {
            let there = file(text);
            assert!(!there.contains('/') && !there.starts_with('.'), "{there}");
            assert_eq!(name(&there).as_deref(), Some(text));
        }
        assert_eq!(name("notes.txt"), None);
        assert_eq!(name("Main.new"), None);
        assert_eq!(name(".json"), None);
    }

    #[test]
    fn kept_found_renamed_and_removed() {
        let folder = std::env::temp_dir().join(format!("livepatch-saved-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        assert!(list(&folder).is_empty());
        save(&folder, "b/1", Patch::default(), Some("data:x".into())).unwrap();
        save(&folder, "A", Patch::default(), Some("x".repeat(LARGEST_PICTURE + 1))).unwrap();
        fs::write(folder.join("broken.json"), "{").unwrap();
        let names = || list(&folder).into_iter().map(|one| one.name).collect::<Vec<_>>();
        assert_eq!(names(), ["A", "b/1"]);
        assert_eq!(list(&folder)[0].picture, None);
        assert_eq!(open(&folder, "b/1").unwrap(), (Patch::default(), Some("data:x".into())));
        assert_eq!(rename(&folder, "A", "b/1").unwrap_err().code, ProblemCode::AlreadyExists);
        rename(&folder, "A", "C").unwrap();
        assert_eq!(names(), ["b/1", "C"]);
        remove(&folder, "C").unwrap();
        assert_eq!(remove(&folder, "C").unwrap_err().code, ProblemCode::NotFound);
        assert_eq!(save(&folder, " ", Patch::default(), None).unwrap_err().code, ProblemCode::Invalid);
        assert_eq!(save(&folder, &"🎛".repeat(60), Patch::default(), None).unwrap_err().code, ProblemCode::Invalid);
        fs::remove_dir_all(&folder).unwrap();
    }
}
