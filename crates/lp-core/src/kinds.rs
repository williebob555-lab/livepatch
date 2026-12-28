//! The kinds of blocks, with the code behind them.

use crate::mixer::Mixer;
use lp_graph::Effect;
use lp_protocol::{Catalog, Direction, Kind, Port, Signal};
use std::sync::Arc;

pub const APP_IN: &str = "app-in";
pub const APP_OUT: &str = "app-out";
pub const HARDWARE_IN: &str = "hardware-in";
pub const HARDWARE_OUT: &str = "hardware-out";

pub trait KindOf: Send + Sync {
    fn kind(&self) -> Kind;

    /// The code for a block with this many strips and mixes, 0 for a kind without any.
    ///
    /// Inputs, outputs and parameters are those of the kind, then those of each
    /// strip, then those of each mix. A strip's own parameters are followed by
    /// its sends to each mix. The first input of a strip arrives after its modules.
    fn effect(&self, strips: usize, mixes: usize) -> Arc<dyn Effect>;

    /// What a strip does in front of its modules. The parameters that this has
    /// are among those of the strip, and are not given to `effect` again.
    fn entry(&self) -> Option<Arc<dyn Effect>> {
        None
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
        Self::new(vec![Box::new(Mixer)])
    }

    pub fn new(effects: Vec<Box<dyn KindOf>>) -> Self {
        let effects: Vec<_> = effects.into_iter().map(|e| (e.kind(), e)).collect();
        let mut kinds = vec![
            endpoint(APP_IN, "App In", Direction::Out, true),
            endpoint(APP_OUT, "App Out", Direction::In, true),
            endpoint(HARDWARE_IN, "Hardware In", Direction::Out, false),
            endpoint(HARDWARE_OUT, "Hardware Out", Direction::In, false),
        ];
        kinds.extend(effects.iter().map(|(kind, _)| kind.clone()));
        Self { effects, catalog: Catalog { kinds } }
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

/// Where sound enters or leaves the patch.
fn endpoint(id: &str, title: &str, direction: Direction, names_device: bool) -> Kind {
    let port = if direction == Direction::Out { "out" } else { "in" };
    Kind {
        id: id.into(),
        title: title.into(),
        ports: vec![Port { id: port.into(), title: String::new(), direction, signal: Signal::Audio }],
        params: vec![],
        names_device,
        as_block: true,
        as_module: false,
        strip: None,
        mix: None,
    }
}
