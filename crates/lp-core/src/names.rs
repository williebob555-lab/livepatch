//! Under which name apps know our devices.
//!
//! An app that is told to use a device keeps the name of its node, and finds it
//! again by that. The name that people see is another one, and only that changes
//! when a block is renamed: the node keeps the name it got from the first one.
//!
//! This goes by the name of a block and not by the block, so that "Music" in one
//! patch is the same device to apps as "Music" in another.

use crate::compile::own_names;
use lp_protocol::Patch;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// By the kind of block and its name, only for those that were renamed.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Names(BTreeMap<String, BTreeMap<String, String>>);

impl Names {
    /// What the node of this device is named after.
    pub fn of(&self, kind: &str, title: &str) -> String {
        let title = title.to_lowercase();
        let Some(renamed) = self.0.get(kind) else { return title };
        if let Some(name) = renamed.get(&title) {
            return name.clone();
        }
        // The usual one may belong to a device that has another name by now.
        let mut name = title.clone();
        let mut number = 2;
        while renamed.values().any(|taken| *taken == name) {
            name = format!("{title}-{number}");
            number += 1;
        }
        name
    }

    /// After an edit: blocks with a new name keep their device.
    pub fn follow(&self, before: &Patch, after: &Patch) -> Self {
        let (old, new) = (own_names(before), own_names(after));
        let mut next = self.clone();
        let mut moves = Vec::new();
        for (id, title) in &new {
            let kind = &after.blocks[*id].kind;
            let Some(was) = old.get(id).filter(|_| before.blocks[*id].kind == *kind) else { continue };
            if was.to_lowercase() != title.to_lowercase() {
                moves.push((kind, was, title));
            }
        }
        for (kind, was, _) in &moves {
            next.0.entry((*kind).clone()).or_default().remove(&was.to_lowercase());
        }
        for (kind, was, title) in moves {
            next.0.entry(kind.clone()).or_default().insert(title.to_lowercase(), self.of(kind, was));
        }
        for renamed in next.0.values_mut() {
            renamed.retain(|title, name| title != name);
        }
        next.0.retain(|_, renamed| !renamed.is_empty());
        next
    }
}
