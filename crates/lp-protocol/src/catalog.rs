//! What blocks there are. The interface draws controls from this and never
//! repeats a range or a default.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct Catalog {
    pub kinds: Vec<Kind>,
    /// How many wireless channels there are, see [`crate::Cable::wireless`].
    #[serde(default)]
    pub wireless: u32,
}

impl Catalog {
    pub fn kind(&self, id: &str) -> Option<&Kind> {
        self.kinds.iter().find(|k| k.id == id)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Kind {
    pub id: String,
    pub title: String,
    pub ports: Vec<Port>,
    pub params: Vec<Param>,
    /// Its block name is a device that other apps see.
    pub names_device: bool,
    /// Can stand on the canvas.
    pub as_block: bool,
    /// Can be dropped into a block with `strips`.
    pub as_module: bool,
    /// What each channel strip of this kind has. `null`: it has no strips.
    pub strip: Option<StripKind>,
    /// What each mix of this kind has. `null`: it has no mixes.
    pub mix: Option<MixKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct StripKind {
    pub ports: Vec<Port>,
    pub params: Vec<Param>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct MixKind {
    pub ports: Vec<Port>,
    pub params: Vec<Param>,
    /// What every strip has once for each mix, such as its level in it.
    pub sends: Vec<Param>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Port {
    pub id: String,
    pub title: String,
    pub direction: Direction,
    pub signal: Signal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    In,
    Out,
}

/// Audio and CV are the same samples to the core, and go into each other's
/// jacks. The difference is for people: which plug and colour a cable has, and
/// what it is sensibly plugged into. MIDI is messages, and goes only into MIDI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum Signal {
    Audio,
    Cv,
    Midi,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Param {
    pub id: String,
    pub title: String,
    pub unit: Unit,
    pub min: f64,
    pub max: f64,
    pub default: f64,
    pub curve: Curve,
    /// What stands there in place of the number when it is all the way down, such
    /// as `Off`.
    pub lowest: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    None,
    Decibels,
    Hertz,
    Seconds,
    Percent,
    Ratio,
    Metres,
    /// 0 is off, anything from 0.5 is on.
    Switch,
}

/// How the travel of a knob, 0 to 1, maps to its range.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Curve {
    Linear,
    /// Equal steps are equal ratios, as for frequency. `min` is above 0.
    Log,
    /// `min + travel^exponent * (max - min)`
    Power { exponent: f64 },
}

impl Param {
    pub fn to_travel(&self, value: f64) -> f64 {
        let value = value.clamp(self.min, self.max);
        let span = self.max - self.min;
        if span <= 0.0 {
            return 0.0;
        }
        match self.curve {
            Curve::Linear => (value - self.min) / span,
            Curve::Log => (value / self.min).ln() / (self.max / self.min).ln(),
            Curve::Power { exponent } => ((value - self.min) / span).powf(1.0 / exponent),
        }
    }

    pub fn from_travel(&self, travel: f64) -> f64 {
        let travel = travel.clamp(0.0, 1.0);
        match self.curve {
            Curve::Linear => self.min + travel * (self.max - self.min),
            Curve::Log => self.min * (self.max / self.min).powf(travel),
            Curve::Power { exponent } => self.min + travel.powf(exponent) * (self.max - self.min),
        }
    }
}
