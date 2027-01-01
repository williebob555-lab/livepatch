//! The patch: what is on the canvas. The core owns it, because it has to go on
//! without a window.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use ts_rs::TS;

pub type BlockId = String;
pub type CableId = String;
pub type BindingId = String;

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
    /// Which knob of a MIDI controller turns which parameter.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bindings: BTreeMap<BindingId, Binding>,
}

impl Patch {
    pub const FORMAT: &'static str = "livepatch";
    pub const VERSION: u32 = 2;
}

impl Default for Patch {
    fn default() -> Self {
        Self {
            format: Self::FORMAT.into(),
            version: Self::VERSION,
            blocks: BTreeMap::new(),
            cables: BTreeMap::new(),
            bindings: BTreeMap::new(),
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
    /// The group that it is in. `None`: it stands on the canvas itself.
    ///
    /// All blocks are in one list, with ids that are unique in the whole patch,
    /// so everything reaches a block in a group the same way as any other. The
    /// jacks of a group are the `group-in`, `group-out`, `group-midi-in` and
    /// `group-midi-out` blocks in it, and their ids are the names of its ports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub within: Option<BlockId>,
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
    /// For a mix, where each channel of the strip goes in it: the first number
    /// is for the first channel. Channels of a mix count from 1, and 0 is
    /// nowhere. A strip with one channel goes to every channel in the list. A mix
    /// that is not in here gets channel to channel, and one channel goes to the
    /// first two.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub routes: BTreeMap<String, Vec<u32>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Mix {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "Mix::stereo")]
    pub channels: u32,
}

impl Mix {
    fn stereo() -> u32 {
        2
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Module {
    pub id: String,
    /// A kind from the catalog with `asModule`.
    pub kind: String,
}

/// One cable carries any number of channels. An end that is not plugged in lies
/// somewhere on the canvas, and nothing sounds through the cable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Cable {
    pub from: Source,
    pub to: Target,
    /// Only for a cable that ends at a parameter: how far full CV moves it, as
    /// a share of its travel. Negative turns the movement around.
    /// A switch only takes the sign of it: it turns at 1 V.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub amount: Option<f64>,
    /// As `amount`: this cable moves the parameter no lower and no higher than
    /// this, in the parameter's own unit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub lowest: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub highest: Option<f64>,
    /// As `amount`: this cable moves the parameter only to one side of where it
    /// is set, and that place moves with the knob. A switch has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub only: Option<OneWay>,
    /// It is no cable but a wireless module, and this is its channel, from 1 to
    /// [`Cable::WIRELESS`]. It is plugged in with one end at most, and that says
    /// what it does: in an output it sends, in an input or at a parameter it receives. Everything
    /// that is sent on a channel arrives at all who receive it, whatever group
    /// they are in. The other end is where it lies while it is not plugged in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub wireless: Option<u32>,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    #[ts(type = "unknown", optional)]
    pub look: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum OneWay {
    /// Never below where the parameter is set.
    Up,
    /// Never above it.
    Down,
}

impl Cable {
    /// How many wireless channels there are.
    pub const WIRELESS: u32 = 32;
}

/// The end of a cable that is not plugged in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Loose {
    pub loose: Point,
    /// The group that it lies in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub within: Option<BlockId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Source {
    Jack(Jack),
    Loose(Loose),
}

impl Source {
    pub fn jack(&self) -> Option<&Jack> {
        match self {
            Self::Jack(jack) => Some(jack),
            Self::Loose(_) => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
pub struct Jack {
    pub block: BlockId,
    /// A port of the block's kind, `strip.<id>/<port>` or `mix.<id>/<port>`. For
    /// a group, the id of one of the jacks in it.
    pub port: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Target {
    Jack(Jack),
    /// Any parameter takes CV. It needs no jack of its own.
    Param {
        block: BlockId,
        param: ParamPath,
    },
    Loose(Loose),
}

impl Target {
    pub fn block(&self) -> Option<&str> {
        match self {
            Self::Jack(jack) => Some(&jack.block),
            Self::Param { block, .. } => Some(block),
            Self::Loose(_) => None,
        }
    }
}

/// A knob, key or pad of a MIDI controller that turns a parameter. A key or pad
/// puts it to the highest value while it is down, and to the lowest when it is up.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Binding {
    pub control: Control,
    pub block: BlockId,
    pub param: ParamPath,
    /// Where the parameter stands at either end of the knob, in its own unit.
    /// `None`: the end of its range. Lowest above highest turns it around.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub lowest: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub highest: Option<f64>,
    /// Only for a switch: every press turns it to its other side, and letting go
    /// does nothing. Otherwise it is on in the upper half of the knob.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub flips: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Control {
    /// The [`crate::Keyboard::id`] of the controller. Empty: any that is hardware.
    #[serde(default)]
    pub device: String,
    /// 1 to 16.
    pub channel: u8,
    pub sends: ControlSends,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ControlSends {
    /// Control change.
    Controller { number: u8 },
    Note { key: u8 },
    PitchBend,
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
    /// Takes its cables along, and for a group everything in it.
    RemoveBlock {
        id: BlockId,
    },
    /// Into a group, or with `null` out onto the canvas. Its cables stay, but a
    /// jack of a group loses those that end at the group.
    SetWithin {
        id: BlockId,
        within: Option<BlockId>,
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
    /// Puts the ends of a cable somewhere else. Limits that the parameter at the
    /// new end can not have are forgotten.
    Replug {
        id: CableId,
        from: Source,
        to: Target,
    },
    SetAmount {
        id: CableId,
        amount: Option<f64>,
    },
    SetLimits {
        id: CableId,
        lowest: Option<f64>,
        highest: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        only: Option<OneWay>,
    },
    /// Puts a wireless module on another channel.
    SetWireless {
        id: CableId,
        channel: u32,
    },
    AddBinding {
        id: BindingId,
        binding: Binding,
    },
    RemoveBinding {
        id: BindingId,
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
    /// `null` goes back to channel to channel.
    RouteStrip {
        id: BlockId,
        strip: String,
        mix: String,
        to: Option<Vec<u32>>,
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
    /// 1 to 64. Routes to channels that are gone stay for when they come back.
    SetMixChannels {
        id: BlockId,
        mix: String,
        channels: u32,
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

impl Edit {
    /// Whether it only changes a value or a place, and nothing else with it.
    pub fn is_small(&self) -> bool {
        matches!(self, Self::SetConfig { key, .. } if key == "cuts" || key == "notes") || matches!(
            self,
            Self::SetParam { .. } | Self::SetAmount { .. } | Self::SetLimits { .. } | Self::MoveBlock { .. } | Self::SetLook { .. }
        )
    }
}
