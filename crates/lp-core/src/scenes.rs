//! Scenes of a mixer, recalled without a window. The interface stores them in the
//! block's config as `scenes`: a list with one place per key, null for an empty
//! one, and in it `{ id, name, params }`.

use crate::document::{find_param, path, problem};
use crate::kinds::Kinds;
use crate::shortcuts::Action;
use crate::tray;
use lp_protocol::*;
use serde_json::{Map, Value};
use std::collections::HashMap;

/// The scenes with the place of their key, counted from 0. Whatever is not one is left out.
fn stored(block: &Block) -> Vec<(usize, &Map<String, Value>)> {
    let list = block.config.get("scenes").and_then(Value::as_array);
    let scenes = list.into_iter().flatten().enumerate();
    scenes.filter_map(|(key, scene)| Some((key, scene.as_object().filter(|s| s.contains_key("params"))?))).collect()
}

pub fn has_scenes(block: &Block) -> bool {
    !stored(block).is_empty()
}

/// The mixer that the keyboard shortcuts are for: the one with `keys` in its config,
/// or else the first with a scene.
pub fn for_keys(patch: &Patch) -> Option<(&BlockId, &Block)> {
    let mut mixers = patch.blocks.iter().filter(|(_, block)| has_scenes(block));
    let chosen = mixers.clone().find(|(_, block)| block.config.get("keys").and_then(Value::as_bool) == Some(true));
    chosen.or_else(|| mixers.next())
}

/// What can have a shortcut: every scene of that mixer, and from one to another.
pub fn actions(patch: &Patch) -> Vec<Action> {
    let Some((_, block)) = for_keys(patch) else { return Vec::new() };
    let scenes = stored(block).into_iter().map(|(key, scene)| {
        let usual = format!("Scene {}", key + 1);
        let name = name(key, scene);
        let title = if name == usual { usual } else { format!("{usual}: {name}") };
        Action { id: format!("scene-{}", key + 1), title, usual: format!("Meta+Ctrl+{}", key + 1) }
    });
    let steps = [("next", "Next scene", "Meta+Ctrl+PgDown"), ("previous", "Previous scene", "Meta+Ctrl+PgUp")];
    let steps = steps.map(|(id, title, usual)| Action { id: id.into(), title: title.into(), usual: usual.into() });
    scenes.chain(steps).collect()
}

fn name(key: usize, scene: &Map<String, Value>) -> String {
    let name = scene.get("name").and_then(Value::as_str).filter(|name| !name.is_empty());
    name.map_or_else(|| format!("Scene {}", key + 1), String::from)
}

/// Every mixer that has scenes, for the menu of the tray icon.
pub fn mixers(patch: &Patch, kinds: &Kinds, recalled: &HashMap<BlockId, usize>) -> Vec<tray::Mixer> {
    let mixers = patch.blocks.iter().filter(|(_, block)| has_scenes(block)).map(|(id, block)| {
        let scenes = stored(block);
        let on = current(id, block, kinds, &scenes, recalled.get(id).copied());
        let scenes = scenes.iter().map(|&(key, scene)| tray::Scene {
            id: scene.get("id").and_then(Value::as_str).map_or_else(|| (key + 1).to_string(), String::from),
            name: name(key, scene),
            on: on == Some(key),
        });
        tray::Mixer { id: id.clone(), name: block.name.clone(), scenes: scenes.collect() }
    });
    mixers.collect()
}

/// The place of the scene that the mixer stands exactly in. Of several that are the
/// same it is the one that was recalled last.
fn current(id: &str, block: &Block, kinds: &Kinds, scenes: &[(usize, &Map<String, Value>)], last: Option<usize>) -> Option<usize> {
    let stands = |scene: &&(usize, &Map<String, Value>)| changes(id, block, kinds, scene.1).is_empty();
    let by_last = scenes.iter().find(|(key, _)| Some(*key) == last).filter(stands);
    by_last.or_else(|| scenes.iter().find(stands)).map(|(key, _)| *key)
}

/// The same for one mixer, or else the one that was recalled last, because a mixer
/// still counts as in that one when a fader has been moved since.
pub fn place(id: &str, block: &Block, kinds: &Kinds, last: Option<usize>) -> Option<usize> {
    current(id, block, kinds, &stored(block), last).or(last)
}

/// How everything stands now that the scene on key `at` holds.
pub fn before(block: &Block, kinds: &Kinds, at: usize) -> Map<String, Value> {
    let scene = stored(block).into_iter().find(|(key, _)| *key == at);
    let params = scene.and_then(|(_, scene)| scene.get("params")?.as_object()).into_iter().flatten();
    let now = |(param, _): (&String, &Value)| {
        let spec = find_param(kinds, block, param)?;
        Some((param.clone(), block.params.get(param).copied().unwrap_or(spec.default).into()))
    };
    params.filter_map(now).collect()
}

/// What brings that back.
pub fn back(id: &str, block: &Block, kinds: &Kinds, before: Map<String, Value>) -> Vec<Edit> {
    changes(id, block, kinds, &Map::from_iter([("params".to_string(), before.into())]))
}

/// What a scene changes. It leaves alone what it does not mention, solo, and the
/// strips in the config's `safe`.
fn changes(id: &str, block: &Block, kinds: &Kinds, scene: &Map<String, Value>) -> Vec<Edit> {
    let safe = block.config.get("safe").and_then(Value::as_array);
    let is_safe = |strip: &str| safe.is_some_and(|safe| safe.iter().any(|s| s == strip));
    let params = scene.get("params").and_then(Value::as_object);
    let change = |(param, value): (&String, &Value)| {
        let place = path(param);
        let solo = place.name == "solo" && place.module.is_none();
        if solo || place.strip.is_some_and(is_safe) {
            return None;
        }
        // Gone since then, or from a version with another range.
        let spec = find_param(kinds, block, param)?;
        let value = value.as_f64()?.clamp(spec.min, spec.max);
        let now = block.params.get(param).copied().unwrap_or(spec.default);
        let value_or_default = (value != spec.default).then_some(value);
        ((value - now).abs() >= 1e-6)
            .then(|| Edit::SetParam { id: id.into(), param: param.clone(), value: value_or_default })
    };
    params.into_iter().flatten().filter_map(change).collect()
}

/// The place of the scene that `wanted` means, and what it changes. `wanted` is an
/// id, the number of a key from 1, `next` or `previous`. `last` is the place of the
/// one that was recalled last.
pub fn recall(
    id: &str,
    block: &Block,
    kinds: &Kinds,
    wanted: &str,
    last: Option<usize>,
) -> Result<(usize, Vec<Edit>), Problem> {
    let scenes = stored(block);
    let none = |message: String| problem(ProblemCode::NotFound, message);
    let (Some(first), Some(end)) = (scenes.first(), scenes.last()) else {
        return Err(none(format!("\"{}\" has no scene stored.", block.name)));
    };
    let number = |at: usize| scenes.iter().find(|(key, _)| *key == at);
    // The mixer still counts as in the last scene when a fader has been moved since,
    // unless it stands exactly as in another one.
    let current = || current(id, block, kinds, &scenes, last).or(last);
    let found = match wanted {
        _ if scenes.iter().any(|(_, s)| s.get("id").is_some_and(|id| id == wanted)) => {
            scenes.iter().find(|(_, s)| s.get("id").is_some_and(|id| id == wanted))
        }
        "next" => Some(current().and_then(|at| scenes.iter().find(|(key, _)| *key > at)).unwrap_or(first)),
        "previous" => Some(current().and_then(|at| scenes.iter().rfind(|(key, _)| *key < at)).unwrap_or(end)),
        _ => wanted.parse::<usize>().ok().and_then(|key| number(key.checked_sub(1)?)),
    };
    let (key, scene) = found.ok_or_else(|| none(format!("\"{}\" has no scene {wanted}.", block.name)))?;
    Ok((*key, changes(id, block, kinds, scene)))
}
