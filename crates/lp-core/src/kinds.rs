//! The kinds of blocks, with the code behind them.

use crate::blocks;
use lp_graph::Effect;
use lp_protocol::{Cable, Catalog, Direction, Kind, Mix, Port, Signal, Strip};
use std::sync::Arc;

pub const APP_IN: &str = "app-in";
pub const APP_OUT: &str = "app-out";
pub const HARDWARE_IN: &str = "hardware-in";
pub const HARDWARE_OUT: &str = "hardware-out";
/// Has other blocks in it, see [`lp_protocol::Block::within`].
pub const GROUP: &str = "group";
/// The jacks of a group. They stand in it, and only pass on.
const GROUP_JACKS: [(&str, &str, Direction, Signal); 4] = [
    ("group-in", "Group In", Direction::In, Signal::Audio),
    ("group-out", "Group Out", Direction::Out, Signal::Audio),
    ("group-midi-in", "Group MIDI In", Direction::In, Signal::Midi),
    ("group-midi-out", "Group MIDI Out", Direction::Out, Signal::Midi),
];

/// What a block is for the group that it stands in, if it is a jack of it.
pub fn group_jack(kind: &str) -> Option<(Direction, Signal)> {
    GROUP_JACKS.iter().find(|(id, ..)| *id == kind).map(|(_, _, direction, signal)| (*direction, *signal))
}

pub trait KindOf: Send + Sync {
    fn kind(&self) -> Kind;

    /// The code for a block with these strips and mixes, none for a kind without any.
    ///
    /// Inputs, outputs and parameters are those of the kind, then those of each
    /// strip, then those of each mix. A strip's own parameters are followed by
    /// its sends to each mix. The first input of a strip arrives after its modules.
    /// An output of a strip is not one of them: it has what leaves the modules.
    /// Jacks for MIDI are counted in the same order, but by themselves.
    fn effect(&self, strips: &[Strip], mixes: &[Mix]) -> Arc<dyn Effect>;

    /// What a strip does in front of its modules. The parameters that this has
    /// are among those of the strip, and are not given to `effect` again.
    fn entry(&self) -> Option<Arc<dyn Effect>> {
        None
    }

    /// Makes sound with nothing plugged into it.
    fn sounds_alone(&self) -> bool {
        false
    }

    /// Has lamps or keys of its own, which should work with no sound anywhere. It
    /// computes as long as there is a window, and sleeps without one.
    fn shows(&self) -> bool {
        false
    }
}

#[derive(Default)]
pub struct Kinds {
    effects: Vec<(Kind, Box<dyn KindOf>)>,
    catalog: Catalog,
}

impl Kinds {
    /// Everything that the core can do. Blocks are added here one at a time,
    /// each after it was agreed on.
    pub fn standard() -> Self {
        Self::new(blocks::all())
    }

    pub fn new(effects: Vec<Box<dyn KindOf>>) -> Self {
        let effects: Vec<_> = effects.into_iter().map(|e| (e.kind(), e)).collect();
        let mut kinds = vec![
            plain(APP_IN, "App In", Some((Direction::Out, Signal::Audio)), true),
            plain(APP_OUT, "App Out", Some((Direction::In, Signal::Audio)), true),
            plain(HARDWARE_IN, "Hardware In", Some((Direction::Out, Signal::Audio)), false),
            plain(HARDWARE_OUT, "Hardware Out", Some((Direction::In, Signal::Audio)), false),
            plain(GROUP, "Group", None, false),
        ];
        kinds.extend(GROUP_JACKS.iter().map(|&(id, title, direction, signal)| {
            // What comes into the group leaves its jack inside.
            let inside = if direction == Direction::In { Direction::Out } else { Direction::In };
            plain(id, title, Some((inside, signal)), false)
        }));
        kinds.extend(effects.iter().map(|(kind, _)| kind.clone()));
        Self { effects, catalog: Catalog { kinds, wireless: Cable::WIRELESS } }
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    pub fn get(&self, id: &str) -> Option<&Kind> {
        self.catalog.kind(id)
    }

    pub fn effect(&self, id: &str) -> Option<&dyn KindOf> {
        self.effects.iter().find(|(kind, _)| kind.id == id).map(|(_, e)| &**e)
    }
}

/// A kind without controls, which the wiring makes something of by itself.
fn plain(id: &str, title: &str, jack: Option<(Direction, Signal)>, names_device: bool) -> Kind {
    let port = jack.map(|(direction, signal)| {
        let id = if direction == Direction::Out { "out" } else { "in" };
        Port { id: id.into(), title: String::new(), direction, signal }
    });
    Kind {
        id: id.into(),
        title: title.into(),
        ports: port.into_iter().collect(),
        params: vec![],
        names_device,
        as_block: true,
        as_module: false,
        strip: None,
        mix: None,
    }
}
