//! Which of our devices the volume keys of a keyboard are for.
//!
//! The desktop turns the system's default output with them. So that one moves to the
//! Audio In that plays. Apps that were sent nowhere would follow it, and `audio.rs`
//! holds those where they are. This here only decides, and knows no PipeWire.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

/// How often to listen while sound runs.
pub const EVERY: Duration = Duration::from_millis(250);
/// Sound for this long is no notification any more.
const LASTS: Duration = Duration::from_secs(2);
/// A pause in music or speech, and not the end of it.
const PAUSE: Duration = Duration::from_secs(1);
/// So long without a sound, and another one that plays may take the keys.
const QUIET: Duration = Duration::from_secs(10);
/// Who was silent for this long begins anew, and gets the keys for it.
const RESTED: Duration = Duration::from_secs(30);
/// -70 dB, before the volume.
const SILENCE: f32 = 0.000_32;

/// What one of our devices sounds like just now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Sounds {
    Level(f32),
    /// It is turned all the way down, so nobody can tell.
    Unknown,
}

/// The default output that somebody picked, for the time that another one has its place.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Home {
    /// As PipeWire had it. Empty if nobody ever picked one.
    pub chosen: String,
    /// The node that was in use.
    pub node: String,
    /// Our device that has its place now. Empty if none has.
    pub shown: String,
}

impl Home {
    pub fn is_away(&self) -> bool {
        !self.shown.is_empty()
    }
}

#[derive(Debug, Default, Clone, Copy)]
struct Channel {
    /// Since when it plays without more than a pause.
    since: Option<Instant>,
    last: Option<Instant>,
    /// Was silent for long, and did not get the keys since.
    fresh: bool,
}

impl Channel {
    fn hear(&mut self, now: Instant) {
        let silent = self.last.map(|last| now - last);
        self.fresh |= silent.is_none_or(|silent| silent >= RESTED);
        if silent.is_none_or(|silent| silent > PAUSE) {
            self.since = Some(now);
        }
        self.last = Some(now);
    }
    fn silent_for(&self, time: Duration, now: Instant) -> bool {
        self.last.is_none_or(|last| now - last >= time)
    }
    /// Since when, if it is more than a short sound.
    fn plays(&self, now: Instant) -> Option<Instant> {
        self.since.filter(|_| !self.silent_for(PAUSE, now) && self.last.zip(self.since).is_some_and(|(last, since)| last - since >= LASTS))
    }
}

#[derive(Debug, Default)]
pub struct Volume {
    channels: BTreeMap<String, Channel>,
    /// Somebody picked the output. It stays until something begins to play.
    by_hand: bool,
}

impl Volume {
    pub fn picked(&mut self, now: Instant) {
        self.by_hand = true;
        // What begins from here on is news, however short its rest was.
        self.channels.values_mut().for_each(|c| c.fresh = c.silent_for(PAUSE, now));
    }

    /// `sounds` has all our devices by their nodes, and `now_on` is the one with the
    /// keys. Says which one is to get them, if that is another.
    pub fn hear(&mut self, sounds: &BTreeMap<String, Sounds>, now_on: &str, now: Instant) -> Option<String> {
        self.channels.retain(|node, _| sounds.contains_key(node));
        for (node, sound) in sounds {
            let channel = self.channels.entry(node.clone()).or_default();
            match sound {
                Sounds::Level(level) if level.is_finite() && *level > SILENCE => channel.hear(now),
                // Somebody has just turned it down, and wants to turn it up again.
                Sounds::Unknown if !channel.silent_for(QUIET, now) => channel.last = Some(now),
                _ => {}
            }
        }
        let latest = |fresh: bool| {
            let playing = self.channels.iter().filter(|(_, c)| c.fresh || !fresh);
            playing.filter_map(|(node, c)| Some((c.plays(now)?, node))).max().map(|(_, node)| node.clone())
        };
        let idle = !self.by_hand && self.channels.get(now_on).is_none_or(|c| c.silent_for(QUIET, now));
        let next = latest(true).or_else(|| latest(false).filter(|_| idle))?;
        // All that began by now have had their turn.
        self.channels.values_mut().filter(|c| c.plays(now).is_some()).for_each(|c| c.fresh = false);
        self.by_hand = false;
        (next != now_on).then_some(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Room {
        volume: Volume,
        on: String,
        at: Instant,
    }

    impl Room {
        fn new() -> Self {
            Self { volume: Volume::default(), on: "desk".into(), at: Instant::now() }
        }
        /// So long with these playing, and who has the keys then.
        fn play(&mut self, seconds: f32, loud: &[&str]) -> &str {
            self.with(seconds, |node| Sounds::Level(if loud.contains(&node) { 0.1 } else { 0.0 }))
        }
        fn with(&mut self, seconds: f32, sounds: impl Fn(&str) -> Sounds) -> &str {
            let end = self.at + Duration::from_secs_f32(seconds);
            while self.at < end {
                self.at += EVERY;
                let all = ["desk", "music", "voice"].map(|node| (node.to_string(), sounds(node)));
                if let Some(next) = self.volume.hear(&all.into(), &self.on, self.at) {
                    self.on = next;
                }
            }
            &self.on
        }
    }

    #[test]
    fn what_begins_to_play_gets_the_keys() {
        let mut room = Room::new();
        assert_eq!(room.play(1.5, &["music"]), "desk");
        assert_eq!(room.play(1.5, &["music"]), "music");
        assert_eq!(room.play(60.0, &["music"]), "music");
        assert_eq!(room.play(3.0, &["music", "voice"]), "voice");
        assert_eq!(room.play(60.0, &["music", "voice"]), "voice", "two that go on don't take turns");
    }

    #[test]
    fn a_short_sound_does_not() {
        let mut room = Room::new();
        room.play(5.0, &["music"]);
        for _ in 0..5 {
            assert_eq!(room.play(1.5, &["music", "voice"]), "music");
            assert_eq!(room.play(4.0, &["music"]), "music");
        }
        let mut room = Room::new();
        assert_eq!(room.play(1.5, &["voice"]), "desk", "nor when all else is silent");
        assert_eq!(room.play(20.0, &[]), "desk");
    }

    #[test]
    fn silence_changes_nothing_until_another_one_plays() {
        let mut room = Room::new();
        room.play(5.0, &["music"]);
        assert_eq!(room.play(600.0, &[]), "music");
        assert_eq!(room.play(3.0, &["voice"]), "voice");
    }

    #[test]
    fn the_end_of_one_gives_them_back_to_what_goes_on() {
        let mut room = Room::new();
        room.play(40.0, &["music"]);
        assert_eq!(room.play(5.0, &["music", "voice"]), "voice");
        assert_eq!(room.play(8.0, &["music"]), "voice");
        assert_eq!(room.play(4.0, &["music"]), "music");
        assert_eq!(room.play(5.0, &["music", "voice"]), "music", "somebody who goes on talking");
        room.play(31.0, &["music"]);
        assert_eq!(room.play(3.0, &["music", "voice"]), "voice", "somebody who begins again");
    }

    #[test]
    fn speech_that_begins_with_a_short_word() {
        let mut room = Room::new();
        room.play(5.0, &["music"]);
        room.play(0.5, &["music", "voice"]);
        room.play(3.0, &["music"]);
        assert_eq!(room.play(3.0, &["music", "voice"]), "voice");
    }

    #[test]
    fn one_picked_by_hand_stays() {
        let mut room = Room::new();
        room.play(5.0, &["music"]);
        room.on = "desk".into();
        room.volume.picked(room.at);
        assert_eq!(room.play(100.0, &["music"]), "desk");
        assert_eq!(room.play(3.0, &["music", "voice"]), "voice");
        assert_eq!(room.play(15.0, &["music"]), "music");
        room.play(2.0, &[]);
        room.on = "desk".into();
        room.volume.picked(room.at);
        assert_eq!(room.play(3.0, &["music"]), "music", "also after a short rest");
    }

    #[test]
    fn one_that_is_muted_keeps_them() {
        let mut room = Room::new();
        room.play(40.0, &["voice"]);
        assert_eq!(room.play(5.0, &["music", "voice"]), "music");
        let muted = |node: &str| match node {
            "music" => Sounds::Unknown,
            "voice" => Sounds::Level(0.1),
            _ => Sounds::Level(0.0),
        };
        assert_eq!(room.with(120.0, muted), "music");
    }
}
