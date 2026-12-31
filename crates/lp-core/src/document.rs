//! Edits of the patch, with their inverse.

use crate::kinds::{GROUP, Kinds, group_jack};
use lp_protocol::*;
use std::collections::BTreeSet;

const LONGEST_NAME: usize = 100;

pub fn problem(code: ProblemCode, message: impl Into<String>) -> Problem {
    Problem { code, message: message.into(), block: None }
}

fn no_such(what: &str, id: &str) -> Problem {
    problem(ProblemCode::NotFound, format!("There is no {what} \"{id}\"."))
}

fn taken(what: &str, id: &str) -> Problem {
    problem(ProblemCode::AlreadyExists, format!("There is a {what} \"{id}\" already."))
}

fn invalid(message: impl Into<String>) -> Problem {
    problem(ProblemCode::Invalid, message)
}

/// A parameter's path, taken apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Path<'a> {
    pub strip: Option<&'a str>,
    pub mix: Option<&'a str>,
    pub module: Option<&'a str>,
    /// Of a parameter or a port.
    pub name: &'a str,
}

pub fn path(text: &str) -> Path<'_> {
    let (strip, rest) = part(text, "strip.");
    let (mix, rest) = part(rest, "mix.");
    let (module, name) = part(rest, "mod.");
    Path { strip, mix, module, name }
}

fn part<'a>(text: &'a str, prefix: &str) -> (Option<&'a str>, &'a str) {
    match text.strip_prefix(prefix).and_then(|t| t.split_once('/')) {
        Some((id, rest)) => (Some(id), rest),
        None => (None, text),
    }
}

/// The parameter that a path stands for, if the block has it.
pub fn find_param<'a>(kinds: &'a Kinds, block: &Block, text: &str) -> Option<&'a Param> {
    let path = path(text);
    let kind = kinds.get(&block.kind)?;
    if let Some(strip) = path.strip {
        block.strips.iter().find(|s| s.id == strip)?;
    }
    if let Some(mix) = path.mix {
        block.mixes.iter().find(|m| m.id == mix)?;
    }
    let params = match (path.strip, path.mix, path.module) {
        (None, None, None) => &kind.params,
        (Some(_), None, None) => &kind.strip.as_ref()?.params,
        (None, Some(_), None) => &kind.mix.as_ref()?.params,
        (Some(_), Some(_), None) => &kind.mix.as_ref()?.sends,
        (Some(_), None, Some(module)) => {
            let module = block.modules.iter().find(|m| m.id == module)?;
            &kinds.get(&module.kind)?.params
        }
        _ => return None,
    };
    params.iter().find(|p| p.id == path.name)
}

pub fn find_port<'a>(kind: &'a Kind, block: &Block, text: &str) -> Option<&'a Port> {
    let path = path(text);
    let ports = match (path.strip, path.mix, path.module) {
        (None, None, None) => &kind.ports,
        (Some(strip), None, None) => {
            block.strips.iter().find(|s| s.id == strip)?;
            &kind.strip.as_ref()?.ports
        }
        (None, Some(mix), None) => {
            block.mixes.iter().find(|m| m.id == mix)?;
            &kind.mix.as_ref()?.ports
        }
        _ => return None,
    };
    ports.iter().find(|p| p.id == path.name)
}

/// All edits or none. Returns what takes them back.
pub fn apply(patch: &mut Patch, kinds: &Kinds, edits: &[Edit]) -> Result<Vec<Edit>, Problem> {
    let mut changed = patch.clone();
    let mut undo = Vec::new();
    for edit in edits {
        // Each edit's own inverse is in order, and the last edit goes first.
        let mut inverse = one(&mut changed, kinds, edit)?;
        inverse.append(&mut undo);
        undo = inverse;
    }
    *patch = changed;
    Ok(undo)
}

fn one(patch: &mut Patch, kinds: &Kinds, edit: &Edit) -> Result<Vec<Edit>, Problem> {
    Ok(match edit {
        Edit::AddBlock { id, block } => {
            if patch.blocks.contains_key(id) {
                return Err(taken("block", id));
            }
            check_id(id)?;
            check_block(kinds, block)?;
            check_within(patch, id, block.within.as_ref())?;
            patch.blocks.insert(id.clone(), block.clone());
            vec![Edit::RemoveBlock { id: id.clone() }]
        }
        Edit::RemoveBlock { id } => {
            block(patch, id)?;
            // A group before what is in it, which is also the order to put them back.
            let mut gone = vec![id.clone()];
            let mut next = 0;
            while let Some(group) = gone.get(next).cloned() {
                let inside = patch.blocks.iter().filter(|(_, b)| b.within.as_ref() == Some(&group));
                gone.extend(inside.map(|(id, _)| id.clone()));
                next += 1;
            }
            let group = patch.blocks[id].within.clone();
            let mut undo = Vec::new();
            for id in &gone {
                undo.extend(patch.blocks.remove(id).map(|block| Edit::AddBlock { id: id.clone(), block }));
            }
            let gone: BTreeSet<_> = gone.into_iter().collect();
            undo.extend(unplug(
                patch,
                // It can be a jack of the group around it.
                |jack| gone.contains(&jack.block) || group.as_ref() == Some(&jack.block) && jack.port == *id,
                |block, _| gone.contains(block),
                |loose| loose.within.as_ref().is_some_and(|group| gone.contains(group)),
            ));
            undo
        }
        Edit::SetWithin { id, within } => {
            check_within(patch, id, within.as_ref())?;
            let place = block(patch, id)?;
            if place.within == *within {
                return Ok(vec![Edit::SetWithin { id: id.clone(), within: within.clone() }]);
            }
            let before = std::mem::replace(&mut place.within, within.clone());
            let mut undo = vec![Edit::SetWithin { id: id.clone(), within: before.clone() }];
            undo.extend(unplug(
                patch,
                |jack| before.as_ref() == Some(&jack.block) && jack.port == *id,
                |_, _| false,
                |_| false,
            ));
            undo
        }
        Edit::RenameBlock { id, name } => {
            check_block_name(name)?;
            let name = std::mem::replace(&mut block(patch, id)?.name, name.clone());
            vec![Edit::RenameBlock { id: id.clone(), name }]
        }
        Edit::MoveBlock { id, at } => {
            let at = std::mem::replace(&mut block(patch, id)?.at, *at);
            vec![Edit::MoveBlock { id: id.clone(), at }]
        }
        Edit::SetLook { id, look } => {
            let look = std::mem::replace(&mut block(patch, id)?.look, look.clone());
            vec![Edit::SetLook { id: id.clone(), look }]
        }
        Edit::SetConfig { id, key, value } => {
            let config = &mut block(patch, id)?.config;
            let before = if value.is_null() { config.remove(key) } else { config.insert(key.clone(), value.clone()) };
            vec![Edit::SetConfig { id: id.clone(), key: key.clone(), value: before.unwrap_or_default() }]
        }
        Edit::SetParam { id, param, value } => {
            let block = block(patch, id)?;
            let spec = find_param(kinds, block, param).ok_or_else(|| no_such("parameter", param))?;
            let before = match value {
                Some(value) => {
                    check_value(spec, *value)?;
                    block.params.insert(param.clone(), *value)
                }
                None => block.params.remove(param),
            };
            vec![Edit::SetParam { id: id.clone(), param: param.clone(), value: before }]
        }
        Edit::AddCable { id, cable } => {
            if patch.cables.contains_key(id) {
                return Err(taken("cable", id));
            }
            check_id(id)?;
            check_cable(patch, kinds, cable)?;
            patch.cables.insert(id.clone(), cable.clone());
            vec![Edit::RemoveCable { id: id.clone() }]
        }
        Edit::RemoveCable { id } => {
            let cable = patch.cables.remove(id).ok_or_else(|| no_such("cable", id))?;
            vec![Edit::AddCable { id: id.clone(), cable }]
        }
        Edit::SetAmount { id, amount } => {
            check_amount(*amount)?;
            let cable = patch.cables.get_mut(id).ok_or_else(|| no_such("cable", id))?;
            let amount = std::mem::replace(&mut cable.amount, *amount);
            vec![Edit::SetAmount { id: id.clone(), amount }]
        }
        Edit::Replug { id, from, to } => {
            let old = patch.cables.remove(id).ok_or_else(|| no_such("cable", id))?;
            let mut new = Cable { from: from.clone(), to: to.clone(), ..old.clone() };
            let mut undo = vec![Edit::Replug { id: id.clone(), from: old.from.clone(), to: old.to.clone() }];
            if check_limits(patch, kinds, &new).is_err() {
                (new.lowest, new.highest) = (None, None);
                undo.push(Edit::SetLimits { id: id.clone(), lowest: old.lowest, highest: old.highest });
            }
            check_cable(patch, kinds, &new)?;
            patch.cables.insert(id.clone(), new);
            undo
        }
        Edit::SetLimits { id, lowest, highest } => {
            let old = patch.cables.get(id).ok_or_else(|| no_such("cable", id))?;
            let new = Cable { lowest: *lowest, highest: *highest, ..old.clone() };
            check_limits(patch, kinds, &new)?;
            let undo = Edit::SetLimits { id: id.clone(), lowest: old.lowest, highest: old.highest };
            patch.cables.insert(id.clone(), new);
            vec![undo]
        }
        Edit::SetWireless { id, channel } => {
            let old = patch.cables.get(id).ok_or_else(|| no_such("cable", id))?;
            let Some(before) = old.wireless else { return Err(invalid("A cable has no channel.")) };
            let new = Cable { wireless: Some(*channel), ..old.clone() };
            check_wireless(&new)?;
            patch.cables.insert(id.clone(), new);
            vec![Edit::SetWireless { id: id.clone(), channel: before }]
        }
        Edit::AddBinding { id, binding } => {
            if patch.bindings.contains_key(id) {
                return Err(taken("binding", id));
            }
            check_id(id)?;
            check_binding(patch, kinds, binding)?;
            patch.bindings.insert(id.clone(), binding.clone());
            vec![Edit::RemoveBinding { id: id.clone() }]
        }
        Edit::RemoveBinding { id } => {
            let binding = patch.bindings.remove(id).ok_or_else(|| no_such("binding", id))?;
            vec![Edit::AddBinding { id: id.clone(), binding }]
        }
        Edit::AddStrip { id, strip, index } => {
            let block = block(patch, id)?;
            if kinds.get(&block.kind).is_none_or(|k| k.strip.is_none()) {
                return Err(invalid(format!("\"{}\" has no channel strips.", block.name)));
            }
            check_id(&strip.id)?;
            check_name(&strip.name)?;
            if block.strips.iter().any(|s| s.id == strip.id) {
                return Err(taken("strip", &strip.id));
            }
            check_routes(block, strip)?;
            block.strips.insert((*index).min(block.strips.len()), strip.clone());
            vec![Edit::RemoveStrip { id: id.clone(), strip: strip.id.clone() }]
        }
        Edit::RemoveStrip { id, strip } => {
            let place = block(patch, id)?;
            let index = place.strips.iter().position(|s| s.id == *strip).ok_or_else(|| no_such("strip", strip))?;
            let removed = place.strips.remove(index);
            let mut undo = vec![Edit::AddStrip { id: id.clone(), strip: removed, index }];
            let inside = |text: &str| path(text).strip == Some(strip);
            undo.extend(forget_params(id, place, inside));
            undo.extend(unplug(
                patch,
                |jack| jack.block == *id && inside(&jack.port),
                |block, param| block == id && inside(param),
                |_| false,
            ));
            undo
        }
        Edit::RenameStrip { id, strip, name } => {
            check_name(name)?;
            let place = block(patch, id)?;
            let found = place.strips.iter_mut().find(|s| s.id == *strip).ok_or_else(|| no_such("strip", strip))?;
            let name = std::mem::replace(&mut found.name, name.clone());
            vec![Edit::RenameStrip { id: id.clone(), strip: strip.clone(), name }]
        }
        Edit::MoveStrip { id, strip, index } => {
            let strips = &mut block(patch, id)?.strips;
            let from = strips.iter().position(|s| s.id == *strip).ok_or_else(|| no_such("strip", strip))?;
            let moved = strips.remove(from);
            strips.insert((*index).min(strips.len()), moved);
            vec![Edit::MoveStrip { id: id.clone(), strip: strip.clone(), index: from }]
        }
        Edit::RouteStrip { id, strip, mix, to } => {
            let place = block(patch, id)?;
            let index = place.strips.iter().position(|s| s.id == *strip).ok_or_else(|| no_such("strip", strip))?;
            let mut new = place.strips[index].clone();
            let before = match to {
                Some(to) => new.routes.insert(mix.clone(), to.clone()),
                None => new.routes.remove(mix),
            };
            check_routes(place, &new)?;
            place.strips[index] = new;
            vec![Edit::RouteStrip { id: id.clone(), strip: strip.clone(), mix: mix.clone(), to: before }]
        }
        Edit::AddMix { id, mix, index } => {
            let block = block(patch, id)?;
            if kinds.get(&block.kind).is_none_or(|k| k.mix.is_none()) {
                return Err(invalid(format!("\"{}\" has no mixes.", block.name)));
            }
            check_mix(mix)?;
            if block.mixes.iter().any(|m| m.id == mix.id) {
                return Err(taken("mix", &mix.id));
            }
            block.mixes.insert((*index).min(block.mixes.len()), mix.clone());
            vec![Edit::RemoveMix { id: id.clone(), mix: mix.id.clone() }]
        }
        Edit::RemoveMix { id, mix } => {
            let place = block(patch, id)?;
            let index = place.mixes.iter().position(|m| m.id == *mix).ok_or_else(|| no_such("mix", mix))?;
            let removed = place.mixes.remove(index);
            let mut undo = vec![Edit::AddMix { id: id.clone(), mix: removed, index }];
            for strip in &mut place.strips {
                let to = strip.routes.remove(mix);
                undo.extend(to.map(|to| Edit::RouteStrip {
                    id: id.clone(),
                    strip: strip.id.clone(),
                    mix: mix.clone(),
                    to: Some(to),
                }));
            }
            let inside = |text: &str| path(text).mix == Some(mix);
            undo.extend(forget_params(id, place, inside));
            undo.extend(unplug(
                patch,
                |jack| jack.block == *id && inside(&jack.port),
                |block, param| block == id && inside(param),
                |_| false,
            ));
            undo
        }
        Edit::RenameMix { id, mix, name } => {
            check_name(name)?;
            let place = block(patch, id)?;
            let found = place.mixes.iter_mut().find(|m| m.id == *mix).ok_or_else(|| no_such("mix", mix))?;
            let name = std::mem::replace(&mut found.name, name.clone());
            vec![Edit::RenameMix { id: id.clone(), mix: mix.clone(), name }]
        }
        Edit::SetMixChannels { id, mix, channels } => {
            check_channels(*channels)?;
            let place = block(patch, id)?;
            let found = place.mixes.iter_mut().find(|m| m.id == *mix).ok_or_else(|| no_such("mix", mix))?;
            let channels = std::mem::replace(&mut found.channels, *channels);
            vec![Edit::SetMixChannels { id: id.clone(), mix: mix.clone(), channels }]
        }
        Edit::MoveMix { id, mix, index } => {
            let mixes = &mut block(patch, id)?.mixes;
            let from = mixes.iter().position(|m| m.id == *mix).ok_or_else(|| no_such("mix", mix))?;
            let moved = mixes.remove(from);
            mixes.insert((*index).min(mixes.len()), moved);
            vec![Edit::MoveMix { id: id.clone(), mix: mix.clone(), index: from }]
        }
        Edit::AddModule { id, module, index } => {
            let block = block(patch, id)?;
            if kinds.get(&block.kind).is_none_or(|k| k.strip.is_none()) {
                return Err(invalid(format!("\"{}\" has no room for modules.", block.name)));
            }
            check_module(kinds, &module.id, &module.kind)?;
            if block.modules.iter().any(|m| m.id == module.id) {
                return Err(taken("module", &module.id));
            }
            block.modules.insert((*index).min(block.modules.len()), module.clone());
            vec![Edit::RemoveModule { id: id.clone(), module: module.id.clone() }]
        }
        Edit::RemoveModule { id, module } => {
            let place = block(patch, id)?;
            let index = place.modules.iter().position(|m| m.id == *module).ok_or_else(|| no_such("module", module))?;
            let removed = place.modules.remove(index);
            let mut undo = vec![Edit::AddModule { id: id.clone(), module: removed, index }];
            let inside = |text: &str| path(text).module == Some(module);
            undo.extend(forget_params(id, place, inside));
            undo.extend(unplug(patch, |_| false, |block, param| block == id && inside(param), |_| false));
            undo
        }
        Edit::MoveModule { id, module, index } => {
            let modules = &mut block(patch, id)?.modules;
            let from = modules.iter().position(|m| m.id == *module).ok_or_else(|| no_such("module", module))?;
            let moved = modules.remove(from);
            modules.insert((*index).min(modules.len()), moved);
            vec![Edit::MoveModule { id: id.clone(), module: module.clone(), index: from }]
        }
    })
}

fn block<'a>(patch: &'a mut Patch, id: &str) -> Result<&'a mut Block, Problem> {
    patch.blocks.get_mut(id).ok_or_else(|| no_such("block", id))
}

/// Takes away the cables that end at something that is gone, and the bindings.
fn unplug(
    patch: &mut Patch,
    jack: impl Fn(&Jack) -> bool,
    param: impl Fn(&str, &str) -> bool,
    loose: impl Fn(&Loose) -> bool,
) -> Vec<Edit> {
    let gone: Vec<String> = patch
        .cables
        .iter()
        .filter(|(_, cable)| {
            let from = match &cable.from {
                Source::Jack(from) => jack(from),
                Source::Loose(end) => loose(end),
            };
            from || match &cable.to {
                Target::Jack(to) => jack(to),
                Target::Param { block, param: name } => param(block, name),
                Target::Loose(end) => loose(end),
            }
        })
        .map(|(id, _)| id.clone())
        .collect();
    let bindings = patch.bindings.iter().filter(|(_, b)| param(&b.block, &b.param));
    let bindings: Vec<String> = bindings.map(|(id, _)| id.clone()).collect();
    let mut undo: Vec<Edit> = gone
        .into_iter()
        .filter_map(|id| patch.cables.remove(&id).map(|cable| Edit::AddCable { id, cable }))
        .collect();
    undo.extend(
        bindings
            .into_iter()
            .filter_map(|id| patch.bindings.remove(&id).map(|binding| Edit::AddBinding { id, binding })),
    );
    undo
}

fn forget_params(id: &str, block: &mut Block, inside: impl Fn(&str) -> bool) -> Vec<Edit> {
    let gone: Vec<String> = block.params.keys().filter(|p| inside(p)).cloned().collect();
    gone.into_iter()
        .map(|param| Edit::SetParam { id: id.into(), value: block.params.remove(&param), param })
        .collect()
}

fn check_id(id: &str) -> Result<(), Problem> {
    let fits = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if id.is_empty() || id.len() > 64 || !id.chars().all(fits) {
        return Err(invalid(format!("{id:?} can not be an id. It takes 1 to 64 letters, digits, - and _.")));
    }
    Ok(())
}

/// Other apps show it in their lists.
fn check_name(name: &str) -> Result<(), Problem> {
    if name.chars().count() > LONGEST_NAME || name.contains(char::is_control) {
        return Err(invalid(format!("A name takes up to {LONGEST_NAME} characters, all in one line.")));
    }
    Ok(())
}

fn check_block_name(name: &str) -> Result<(), Problem> {
    if name.trim().is_empty() {
        return Err(invalid("A block needs a name."));
    }
    check_name(name)
}

fn check_module(kinds: &Kinds, id: &str, kind: &str) -> Result<(), Problem> {
    check_id(id)?;
    if !kinds.get(kind).ok_or_else(|| no_such("kind", kind))?.as_module {
        return Err(invalid(format!("\"{kind}\" can not be a module.")));
    }
    Ok(())
}

fn check_value(spec: &Param, value: f64) -> Result<(), Problem> {
    if !(spec.min..=spec.max).contains(&value) {
        return Err(invalid(format!("{} goes from {} to {}, not to {value}.", spec.title, spec.min, spec.max)));
    }
    Ok(())
}

fn check_amount(amount: Option<f64>) -> Result<(), Problem> {
    match amount {
        Some(amount) if !(-1.0..=1.0).contains(&amount) => Err(invalid("The amount of CV goes from -1 to 1.")),
        _ => Ok(()),
    }
}

fn check_channels(channels: u32) -> Result<(), Problem> {
    let most = lp_graph::MAX_CHANNELS as u32;
    if !(1..=most).contains(&channels) {
        return Err(invalid(format!("A mix has 1 to {most} channels.")));
    }
    Ok(())
}

fn check_mix(mix: &Mix) -> Result<(), Problem> {
    check_id(&mix.id)?;
    check_name(&mix.name)?;
    check_channels(mix.channels)
}

fn check_routes(block: &Block, strip: &Strip) -> Result<(), Problem> {
    for (mix, to) in &strip.routes {
        if !block.mixes.iter().any(|m| m.id == *mix) {
            return Err(no_such("mix", mix));
        }
        let most = lp_graph::MAX_CHANNELS;
        if to.len() > most || to.iter().any(|&channel| channel as usize > most) {
            return Err(invalid(format!("A strip goes to channels 1 to {most} of a mix, or to 0 for none.")));
        }
    }
    Ok(())
}

/// Whether the block `id` can be in this group.
fn check_within(patch: &Patch, id: &str, within: Option<&BlockId>) -> Result<(), Problem> {
    let mut next = within;
    while let Some(group) = next {
        if group == id {
            return Err(invalid("A group can not be inside itself."));
        }
        let block = patch.blocks.get(group).ok_or_else(|| no_such("group", group))?;
        if block.kind != GROUP {
            return Err(invalid(format!("\"{}\" is not a group.", block.name)));
        }
        next = block.within.as_ref();
    }
    Ok(())
}

fn check_binding(patch: &Patch, kinds: &Kinds, binding: &Binding) -> Result<(), Problem> {
    let block = patch.blocks.get(&binding.block).ok_or_else(|| no_such("block", &binding.block))?;
    let spec = find_param(kinds, block, &binding.param).ok_or_else(|| no_such("parameter", &binding.param))?;
    for value in [binding.lowest, binding.highest].into_iter().flatten() {
        check_value(spec, value)?;
    }
    if !(1..=16).contains(&binding.control.channel) {
        return Err(invalid("MIDI has the channels 1 to 16."));
    }
    match binding.control.sends {
        ControlSends::Controller { number: 128.. } | ControlSends::Note { key: 128.. } => {
            Err(invalid("MIDI counts from 0 to 127."))
        }
        _ => Ok(()),
    }
}

fn check_block(kinds: &Kinds, block: &Block) -> Result<(), Problem> {
    let kind = kinds.get(&block.kind).ok_or_else(|| no_such("kind", &block.kind))?;
    if !kind.as_block {
        return Err(invalid(format!("\"{}\" can not stand on its own.", kind.title)));
    }
    check_block_name(&block.name)?;
    if kind.mix.is_none() && !block.mixes.is_empty() {
        return Err(invalid(format!("\"{}\" has no mixes.", kind.title)));
    }
    for (i, mix) in block.mixes.iter().enumerate() {
        check_mix(mix)?;
        if block.mixes[..i].iter().any(|m| m.id == mix.id) {
            return Err(taken("mix", &mix.id));
        }
    }
    if kind.strip.is_none() && !(block.strips.is_empty() && block.modules.is_empty()) {
        return Err(invalid(format!("\"{}\" has no channel strips.", kind.title)));
    }
    for (i, strip) in block.strips.iter().enumerate() {
        check_id(&strip.id)?;
        check_name(&strip.name)?;
        check_routes(block, strip)?;
        if block.strips[..i].iter().any(|s| s.id == strip.id) {
            return Err(taken("strip", &strip.id));
        }
    }
    for (i, module) in block.modules.iter().enumerate() {
        check_module(kinds, &module.id, &module.kind)?;
        if block.modules[..i].iter().any(|m| m.id == module.id) {
            return Err(taken("module", &module.id));
        }
    }
    for (param, value) in &block.params {
        check_value(find_param(kinds, block, param).ok_or_else(|| no_such("parameter", param))?, *value)?;
    }
    Ok(())
}

/// Which way a jack goes, and what for.
fn find_jack(patch: &Patch, kinds: &Kinds, jack: &Jack) -> Result<(Direction, Signal), Problem> {
    let block = patch.blocks.get(&jack.block).ok_or_else(|| no_such("block", &jack.block))?;
    let kind = kinds.get(&block.kind).ok_or_else(|| no_such("kind", &block.kind))?;
    let found = if block.kind == GROUP {
        let inside = patch.blocks.get(&jack.port).filter(|b| b.within.as_ref() == Some(&jack.block));
        inside.and_then(|b| group_jack(&b.kind))
    } else {
        find_port(kind, block, &jack.port).map(|port| (port.direction, port.signal))
    };
    found.ok_or_else(|| no_such("jack", &jack.port))
}

fn check_cable(patch: &Patch, kinds: &Kinds, cable: &Cable) -> Result<(), Problem> {
    let find = |jack: &Jack, wanted: Direction| match find_jack(patch, kinds, jack)? {
        (direction, signal) if direction == wanted => Ok(signal),
        _ => Err(invalid("A cable goes from an output to an input.")),
    };
    check_amount(cable.amount)?;
    check_limits(patch, kinds, cable)?;
    check_wireless(cable)?;
    let from = cable.from.jack().map(|jack| find(jack, Direction::Out)).transpose()?;
    let to = match &cable.to {
        Target::Jack(jack) => Some(find(jack, Direction::In)?),
        Target::Param { block, param } => {
            let block = patch.blocks.get(block).ok_or_else(|| no_such("block", block))?;
            find_param(kinds, block, param).ok_or_else(|| no_such("parameter", param))?;
            Some(Signal::Cv)
        }
        Target::Loose(_) => None,
    };
    if cable.wireless.is_some() && from.or(to) == Some(Signal::Midi) {
        return Err(invalid("A wireless module does not take MIDI."));
    }
    let ends = [(Some(&cable.from), None), (None, Some(&cable.to))];
    for loose in ends.into_iter().filter_map(|end| match end {
        (Some(Source::Loose(loose)), _) | (_, Some(Target::Loose(loose))) => Some(loose),
        _ => None,
    }) {
        // Only that the group is there. No block can be called "".
        check_within(patch, "", loose.within.as_ref())?;
    }
    if let (Some(from), Some(to)) = (from, to) {
        if (from == Signal::Midi) != (to == Signal::Midi) {
            return Err(invalid("MIDI goes only into MIDI."));
        }
        if patch.cables.values().any(|c| c.from == cable.from && c.to == cable.to) {
            return Err(problem(ProblemCode::AlreadyExists, "These two are connected already."));
        }
    }
    Ok(())
}

fn check_wireless(cable: &Cable) -> Result<(), Problem> {
    match cable.wireless {
        None => Ok(()),
        Some(channel) if !(1..=Cable::WIRELESS).contains(&channel) => {
            Err(invalid(format!("The wireless channels go from 1 to {}.", Cable::WIRELESS)))
        }
        Some(_) if matches!(cable.to, Target::Param { .. }) => Err(invalid("A wireless module goes into a jack.")),
        Some(_) if cable.from.jack().is_some() && cable.to.block().is_some() => {
            Err(invalid("A wireless module is plugged into one jack."))
        }
        Some(_) => Ok(()),
    }
}

fn check_limits(patch: &Patch, kinds: &Kinds, cable: &Cable) -> Result<(), Problem> {
    let limits = [cable.lowest, cable.highest];
    if let Target::Param { block, param } = &cable.to
        && let Some(spec) = patch.blocks.get(block).and_then(|b| find_param(kinds, b, param)) {
            limits.into_iter().flatten().try_for_each(|limit| check_value(spec, limit))?;
        }
    if limits.into_iter().flatten().any(|limit| !limit.is_finite()) {
        return Err(invalid("A limit has to be a number."));
    }
    match limits {
        [Some(lowest), Some(highest)] if lowest > highest => {
            Err(invalid(format!("The lowest value ({lowest}) is above the highest ({highest}).")))
        }
        _ => Ok(()),
    }
}

/// Takes a patch from a file as it comes: from another version, or changed by
/// hand. Whatever does not fit any more is left out or moved into its range, and
/// told in words. It is an error only if nothing can be made of it.
pub fn fit(patch: Patch, kinds: &Kinds) -> Result<(Patch, Vec<String>), Problem> {
    if patch.format != Patch::FORMAT {
        return Err(invalid("This is not a LivePatch patch."));
    }
    if patch.version > Patch::VERSION {
        return Err(invalid("This patch was made by a newer version of LivePatch."));
    }
    let mut fitting = Patch::default();
    let mut told = Vec::new();
    let mut waiting = patch.blocks;
    while !waiting.is_empty() {
        // Groups before what is in them.
        let there = |block: &Block| block.within.as_ref().is_none_or(|group| fitting.blocks.contains_key(group));
        let next = waiting.iter().find(|(_, block)| there(block)).or_else(|| waiting.iter().next());
        let Some((id, mut block)) = next.map(|(id, _)| id.clone()).and_then(|id| waiting.remove_entry(&id)) else { break };
        let name = block.name.clone();
        if let Err(why) = check_within(&fitting, &id, block.within.as_ref()) {
            told.push(format!("{name} is not in its group any more. {}", why.message));
            block.within = None;
        }
        for mix in &mut block.mixes {
            mix.channels = mix.channels.clamp(1, lp_graph::MAX_CHANNELS as u32);
        }
        for strip in &mut block.strips {
            strip.routes.retain(|mix, _| block.mixes.iter().any(|m| m.id == *mix));
        }
        block.modules.retain(|module| {
            let known = kinds.get(&module.kind).is_some_and(|k| k.as_module);
            if !known {
                told.push(format!("{name}: there is no module \"{}\".", module.kind));
            }
            known
        });
        for (param, value) in std::mem::take(&mut block.params) {
            match find_param(kinds, &block, &param).map(|spec| value.clamp(spec.min, spec.max)) {
                None => told.push(format!("{name}: there is no control \"{param}\".")),
                Some(within) => {
                    if within != value {
                        told.push(format!("{name}: {param} goes only to {within}, and was {value}."));
                    }
                    block.params.insert(param, within);
                }
            }
        }
        if let Err(why) = one(&mut fitting, kinds, &Edit::AddBlock { id, block }) {
            told.push(format!("{name} is left out. {}", why.message));
        }
    }
    for (id, mut cable) in patch.cables {
        let from = cable.from.jack().map_or("nowhere", |jack| &jack.block);
        let text = format!("The cable from {from} to {}", cable.to.block().unwrap_or("nowhere"));
        if let Err(why) = check_limits(&fitting, kinds, &cable) {
            told.push(format!("{text} has no limits any more. {}", why.message));
            (cable.lowest, cable.highest) = (None, None);
        }
        if let Err(why) = one(&mut fitting, kinds, &Edit::AddCable { id, cable }) {
            told.push(format!("{text} is left out. {}", why.message));
        }
    }
    for (id, binding) in patch.bindings {
        let text = format!("The MIDI control for {} of {}", binding.param, binding.block);
        if let Err(why) = one(&mut fitting, kinds, &Edit::AddBinding { id, binding }) {
            told.push(format!("{text} is left out. {}", why.message));
        }
    }
    Ok((fitting, told))
}
