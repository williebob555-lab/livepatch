//! A scene for as long as an app is on a call. A mixer has the list `follow` in its
//! config, `{ app, name, scene, then }`: what to recall when a call starts, and when it
//! ends. Without `then` the mixer goes back to how it was before. Only the start and
//! the end of a call change anything, so a hand on the mixer always wins.

use lp_protocol::{Block, BlockId};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

/// Browsers and other apps open the microphone for a moment to see what is there.
/// What Discord has for calls it opens only for one, so that counts at once.
const START: Duration = Duration::from_millis(500);
const AT_ONCE: &str = "discord";
/// A call that closes and opens its streams in between goes on. Everybody waits for
/// this after every call, so it is short. A longer gap costs one glide there and back.
const END: Duration = Duration::from_secs(1);

/// Where the mixer comes from while a call lasts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Away {
    pub app: String,
    /// The id of the scene that the call has brought.
    pub scene: String,
    /// What the scene holds, as it was before.
    pub before: Map<String, Value>,
    /// The key that was recalled last.
    pub last: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Rule {
    pub app: String,
    pub scene: String,
    #[serde(default)]
    pub then: Option<String>,
}

pub fn rules(block: &Block) -> Vec<Rule> {
    let list = block.config.get("follow").and_then(Value::as_array);
    list.into_iter().flatten().filter_map(|rule| Rule::deserialize(rule).ok()).collect()
}

#[derive(Default)]
struct Line {
    on: bool,
    /// When it turns, if it stays as it is now.
    due: Option<Instant>,
}

#[derive(Default)]
pub struct Calls {
    lines: BTreeMap<String, Line>,
    /// Kept over a restart, so that a call that ends meanwhile still ends.
    pub away: BTreeMap<BlockId, Away>,
}

impl Calls {
    pub fn with(away: BTreeMap<BlockId, Away>) -> Self {
        let lines = away.values().map(|away| (away.app.clone(), Line { on: true, due: None })).collect();
        Self { lines, away }
    }

    /// The apps that are on a call at this moment.
    pub fn hear(&mut self, talking: &BTreeSet<String>, now: Instant) {
        for app in talking {
            self.lines.entry(app.clone()).or_default();
        }
        for (app, line) in &mut self.lines {
            if talking.contains(app) == line.on {
                line.due = None;
            } else {
                let wait = if line.on { END } else if app == AT_ONCE { Duration::ZERO } else { START };
                line.due.get_or_insert(now + wait);
            }
        }
        self.lines.retain(|_, line| line.on || line.due.is_some());
    }

    /// Nothing is known without PipeWire, so nothing ends.
    pub fn deaf(&mut self) {
        self.lines.values_mut().for_each(|line| line.due = None);
    }

    pub fn next(&self) -> Option<Instant> {
        self.lines.values().filter_map(|line| line.due).min()
    }

    /// The apps whose call counts now.
    pub fn on(&self) -> Vec<String> {
        self.lines.iter().filter(|(_, line)| line.on).map(|(app, _)| app.clone()).collect()
    }

    /// The apps whose call has ended and those whose call has started.
    pub fn turned(&mut self, now: Instant) -> (Vec<String>, Vec<String>) {
        let (mut ended, mut started) = (Vec::new(), Vec::new());
        for (app, line) in &mut self.lines {
            if line.due.take_if(|due| *due <= now).is_some() {
                line.on = !line.on;
                if line.on { &mut started } else { &mut ended }.push(app.clone());
            }
        }
        (ended, started)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_ones_do_not_count() {
        let set = |app: &str| BTreeSet::from([app.to_string()]);
        let none = BTreeSet::new();
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let mut calls = Calls::default();
        calls.hear(&set("firefox"), at(0));
        calls.hear(&none, at(300));
        assert_eq!((calls.next(), calls.turned(at(9000))), (None, (vec![], vec![])), "only looked at the microphone");
        calls.hear(&set("firefox"), at(10_000));
        assert_eq!(calls.turned(at(10_500)), (vec![], vec!["firefox".into()]));
        calls.hear(&set("discord"), at(20_000));
        assert_eq!(calls.turned(at(20_000)).1, ["discord"], "Discord at once");
        assert_eq!(calls.turned(at(21_000)).0, ["firefox"]);
        calls.hear(&none, at(30_000));
        calls.hear(&set("discord"), at(30_900));
        assert_eq!(calls.turned(at(32_000)), (vec![], vec![]), "a short gap");
        calls.hear(&none, at(40_000));
        calls.deaf();
        assert_eq!(calls.next(), None, "without PipeWire");
        calls.hear(&none, at(50_000));
        assert_eq!(calls.turned(at(50_900)), (vec![], vec![]));
        assert_eq!(calls.turned(at(51_000)), (vec!["discord".into()], vec![]));
    }
}
