//! The patch: what is on the canvas. The core owns it, because it has to go on
//! without a window.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use ts_rs::TS;

pub type BlockId = String;
pub type CableId = String;

/// Where a parameter lives inside its block: `level`, `mix.m1/level`,
/// `strip.a/pan`, `strip.a/mix.m1/level` or `strip.a/mod.eq1/low`.
///
/// A module dropped on a mixer gives every strip its own values, so the strip
/// comes first and the module second.
pub type ParamPath = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    /// Always `livepatch`.
    pub format: String,
    pub version: u32,
    #[serde(default)]
    pub blocks: BTreeMap<BlockId, Block>,
    #[serde(default)]
    pub cables: BTreeMap<CableId, Cable>,
}

impl Patch {
    pub const FORMAT: &'static str = "livepatch";
    pub const VERSION: u32 = 1;
}

impl Default for Patch {
    fn default() -> Self {
        Self {
            format: Self::FORMAT.into(),
            version: Self::VERSION,
            blocks: BTreeMap::new(),
            cables: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    /// A kind from the catalog.
    pub kind: String,
    /// What the user calls it. For a block that opens a device, also the name
    /// that other apps see.
    pub name: String,
    #[serde(default)]
    pub at: Point,
    /// Only values that differ from the default, in the parameter's own unit.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<ParamPath, f64>,
    /// Settings that are not numbers to turn, such as which device.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(type = "Record<string, unknown>")]
    pub config: BTreeMap<String, Value>,
    /// Channel strips, from left to right. Only for kinds that have them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub strips: Vec<Strip>,
    /// What the strips are mixed into. Only for kinds that have them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mixes: Vec<Mix>,
    /// Effects dropped into the block. Every strip gets each of them, and the
    /// order is the order that the sound goes through.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modules: Vec<Module>,
    /// The interface's own notes, such as size or folded rows. The core keeps
    /// them and never looks inside.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    #[ts(type = "unknown", optional)]
    pub look: Value,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Strip {
    pub id: String,
    /// Empty: named after what is plugged in.
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Mix {
    pub id: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Module {
    pub id: String,
    /// A kind from the catalog with `asModule`.
    pub kind: String,
}

/// One cable carries any number of channels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Cable {
    pub from: Jack,
    pub to: Target,
    /// Only for a cable that ends at a parameter: how far full CV moves it, as
    /// a share of its travel. Negative turns the movement around.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    #[ts(type = "unknown", optional)]
    pub look: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
pub struct Jack {
    pub block: BlockId,
    /// A port of the block's kind, `strip.<id>/<port>` or `mix.<id>/<port>`.
    pub port: String,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Target {
    Jack(Jack),
    /// Any parameter takes CV. It needs no jack of its own.
    Param {
        block: BlockId,
        param: ParamPath,
    },
}

impl Target {
    pub fn block(&self) -> &str {
        match self {
            Self::Jack(jack) => &jack.block,
            Self::Param { block, .. } => block,
        }
    }
}

/// The only way a patch changes. Every edit has an inverse, which the core
/// returns, so the interface keeps an undo list without knowing the rules.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "edit", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Edit {
    AddBlock {
        id: BlockId,
        block: Block,
    },
    /// Takes its cables along.
    RemoveBlock {
        id: BlockId,
    },
    RenameBlock {
        id: BlockId,
        name: String,
    },
    MoveBlock {
        id: BlockId,
        at: Point,
    },
    SetLook {
        id: BlockId,
        #[ts(type = "unknown")]
        look: Value,
    },
    /// `null` removes the setting.
    SetConfig {
        id: BlockId,
        key: String,
        #[ts(type = "unknown")]
        value: Value,
    },
    /// `null` goes back to the default.
    SetParam {
        id: BlockId,
        param: ParamPath,
        value: Option<f64>,
    },
    AddCable {
        id: CableId,
        cable: Cable,
    },
    RemoveCable {
        id: CableId,
    },
    SetAmount {
        id: CableId,
        amount: Option<f64>,
    },
    AddStrip {
        id: BlockId,
        strip: Strip,
        index: usize,
    },
    /// Takes its settings and cables along.
    RemoveStrip {
        id: BlockId,
        strip: String,
    },
    RenameStrip {
        id: BlockId,
        strip: String,
        name: String,
    },
    MoveStrip {
        id: BlockId,
        strip: String,
        index: usize,
    },
    AddMix {
        id: BlockId,
        mix: Mix,
        index: usize,
    },
    /// Takes its settings and cables along, also those of the strips.
    RemoveMix {
        id: BlockId,
        mix: String,
    },
    RenameMix {
        id: BlockId,
        mix: String,
        name: String,
    },
    MoveMix {
        id: BlockId,
        mix: String,
        index: usize,
    },
    AddModule {
        id: BlockId,
        module: Module,
        index: usize,
    },
    /// Takes its settings and CV cables along.
    RemoveModule {
        id: BlockId,
        module: String,
    },
    MoveModule {
        id: BlockId,
        module: String,
        index: usize,
    },
}
