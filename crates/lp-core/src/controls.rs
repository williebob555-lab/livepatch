//! Knobs, keys and pads of MIDI controllers that turn parameters.
//!
//! The audio thread hands on what arrives through a ring, and rings a bell for the
//! main thread. That makes an edit of it, as if somebody had turned the knob in a
//! window, so it is seen in all of them and saved with the patch.

use crate::compile::travel;
use crate::document::find_param;
use crate::kinds::Kinds;
use crate::midi::KEYBOARD_PORTS;
use lp_protocol::*;
use rtrb::{Consumer, Producer, RingBuffer};
use std::collections::{BTreeMap, HashMap};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::sync::Arc;

/// A controller has 128 steps, which are not to be heard. This is for the whole travel.
pub const SECONDS: f32 = 0.04;
/// More than anybody can move in the time that the main thread may take.
const MOST: usize = 1024;

/// The port that it came to, and the message.
type Message = (usize, [u8; 3]);

/// Wakes the main thread. For its loop, it can be read while there is something new.
#[derive(Clone)]
pub struct Bell(Arc<OwnedFd>);

impl Bell {
    pub fn build() -> Self {
        // SAFETY: it takes no pointers, and what it returns belongs to nobody else.
        let fd = unsafe { libc::eventfd(0, libc::EFD_CLOEXEC | libc::EFD_NONBLOCK) };
        assert!(fd >= 0, "no eventfd: {}", std::io::Error::last_os_error());
        // SAFETY: as above.
        Self(Arc::new(unsafe { OwnedFd::from_raw_fd(fd) }))
    }
    /// Waits for nothing, so the audio thread may do it.
    pub fn ring(&self) {
        // SAFETY: eight bytes that are there.
        unsafe { libc::write(self.as_raw_fd(), (&raw const ONE).cast(), 8) };
    }
    /// Until it rings again.
    pub fn quiet(&self) {
        let mut count = 0u64;
        // SAFETY: room for eight bytes.
        unsafe { libc::read(self.as_raw_fd(), (&raw mut count).cast(), 8) };
    }
}

static ONE: u64 = 1;

impl AsRawFd for Bell {
    fn as_raw_fd(&self) -> RawFd {
        self.0.as_raw_fd()
    }
}

/// The audio thread's end.
pub struct Ringer {
    to: Producer<Message>,
    bell: Bell,
    news: bool,
}

/// The main thread's end.
pub struct Moved {
    from: Consumer<Message>,
    bell: Bell,
}

pub fn ring() -> (Ringer, Moved) {
    let (to, from) = RingBuffer::new(MOST);
    let bell = Bell::build();
    (Ringer { to, bell: bell.clone(), news: false }, Moved { from, bell })
}

impl Ringer {
    pub fn arrives(&mut self, place: usize, message: [u8; 3]) {
        // The ticks of a clock turn nothing, and there are many.
        if message[0] < 0xF0 {
            self.news |= self.to.push((place, message)).is_ok();
        }
    }
    /// Once for all that has arrived.
    pub fn ring(&mut self) {
        if std::mem::take(&mut self.news) {
            self.bell.ring();
        }
    }
}

/// Where a control stands now, from 0 to 1.
pub type Move = (Control, f64);

pub struct Controls {
    moved: Moved,
    /// The controller at each port.
    devices: Vec<String>,
    /// Where each control that flips a switch stood last, to know a press.
    before: HashMap<BindingId, f64>,
}

/// The controllers that the patch listens to, and `more`: as many as there are ports.
pub fn wanted(patch: &Patch, more: Vec<String>) -> Vec<String> {
    let mut all: Vec<String> = Vec::new();
    for id in patch.bindings.values().map(|b| b.control.device.clone()).chain(more) {
        if all.len() < KEYBOARD_PORTS && !all.contains(&id) {
            all.push(id);
        }
    }
    all
}

impl Controls {
    pub fn new(moved: Moved) -> Self {
        Self { moved, devices: Vec::new(), before: HashMap::new() }
    }

    pub fn bell(&self) -> Bell {
        self.moved.bell.clone()
    }

    pub fn listen_to(&mut self, devices: Vec<String>) {
        if devices != self.devices {
            // What is still in the ring came from the ports as they were.
            while self.moved.from.pop().is_ok() {}
            self.devices = devices;
        }
    }

    /// Everything that was moved since the last time, in its order.
    pub fn take(&mut self) -> Vec<Move> {
        let mut moves = Vec::new();
        while let Ok((place, message)) = self.moved.from.pop() {
            let Some(device) = self.devices.get(place) else { continue };
            moves.extend(read(device, message));
        }
        moves
    }

    /// What these moves change in the patch.
    pub fn edits(&mut self, patch: &Patch, kinds: &Kinds, moves: &[Move]) -> Vec<Edit> {
        self.before.retain(|id, _| patch.bindings.contains_key(id));
        let mut values: BTreeMap<(&str, &str), (f64, &Param)> = BTreeMap::new();
        for (control, value) in moves {
            for (id, binding) in patch.bindings.iter().filter(|(_, b)| b.control == *control) {
                let Some(block) = patch.blocks.get(&binding.block) else { continue };
                let Some(spec) = find_param(kinds, block, &binding.param) else { continue };
                let place = (binding.block.as_str(), binding.param.as_str());
                let to = if spec.unit == Unit::Switch && binding.flips {
                    let before = self.before.insert(id.clone(), *value).unwrap_or(0.0);
                    // Some buttons say only that they are pressed, and so the same again.
                    if *value < 0.5 || before >= 0.5 && before != *value {
                        continue;
                    }
                    let now = values.get(&place).map_or_else(|| spec.from_travel(travel(block, &binding.param, spec).into()), |(v, _)| *v);
                    if now >= 0.5 { spec.min } else { spec.max }
                } else {
                    let whole = if spec.unit == Unit::Switch { value.round() } else { *value };
                    reached(binding, spec, whole)
                };
                values.insert(place, (to, spec));
            }
        }
        let edit = |((id, param), (value, spec)): ((&str, &str), (f64, &Param))| {
            let now = patch.blocks[id].params.get(param).copied().unwrap_or(spec.default);
            let value_or_default = (value != spec.default).then_some(value);
            (value != now).then(|| Edit::SetParam { id: id.into(), param: param.into(), value: value_or_default })
        };
        values.into_iter().filter_map(edit).collect()
    }
}

/// The parameter's value for a control that stands at `value`.
fn reached(binding: &Binding, spec: &Param, value: f64) -> f64 {
    let (low, high) = (binding.lowest.unwrap_or(spec.min), binding.highest.unwrap_or(spec.max));
    // The ends as they were typed, and not as sums leave them.
    if value <= 0.0 {
        return low;
    }
    if value >= 1.0 {
        return high;
    }
    let (from, to) = (spec.to_travel(low), spec.to_travel(high));
    let at = from + (to - from) * value;
    // One of the steps is 0 where there is one, or the middle of a pan or an exact 0 dB
    // could not be reached.
    if spec.min < 0.0 && spec.max > 0.0 && (at - spec.to_travel(0.0)).abs() <= (to - from).abs() / 254.0 {
        return 0.0;
    }
    spec.from_travel(at)
}

/// What was moved, if a message says that at all.
fn read(device: &str, [status, first, second]: [u8; 3]) -> Option<Move> {
    let (first, second) = (first & 0x7F, second & 0x7F);
    // The middle of a knob is 64, so there are more steps below than above it.
    let middle = |value: u16, middle: u16, most: u16| {
        let half = if value <= middle { f64::from(value) / f64::from(middle) } else { 1.0 + f64::from(value - middle) / f64::from(most - middle) };
        half / 2.0
    };
    let (sends, value) = match status & 0xF0 {
        0x80 => (ControlSends::Note { key: first }, 0.0),
        0x90 => (ControlSends::Note { key: first }, if second > 0 { 1.0 } else { 0.0 }),
        // From 120 on they are orders such as "all notes off".
        0xB0 if first < 120 => (ControlSends::Controller { number: first }, middle(second.into(), 64, 127)),
        0xE0 => (ControlSends::PitchBend, middle(u16::from(second) << 7 | u16::from(first), 8192, 16383)),
        _ => return None,
    };
    Some((Control { device: device.into(), channel: (status & 0x0F) + 1, sends }, value))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Bench {
        patch: Patch,
        kinds: Kinds,
        ringer: Ringer,
        controls: Controls,
    }

    impl Bench {
        fn new(bindings: Vec<Binding>) -> Self {
            let (ringer, moved) = ring();
            let kinds = Kinds::standard();
            let mut patch = Patch::default();
            let block = |kind: &str| serde_json::from_value(serde_json::json!({ "kind": kind, "name": kind, "at": { "x": 0, "y": 0 } })).unwrap();
            let mut edits: Vec<Edit> = ["eq", "filter"].map(|kind| Edit::AddBlock { id: kind.into(), block: block(kind) }).into();
            edits.extend(bindings.into_iter().enumerate().map(|(i, binding)| Edit::AddBinding { id: i.to_string(), binding }));
            crate::document::apply(&mut patch, &kinds, &edits).unwrap();
            let mut controls = Controls::new(moved);
            controls.listen_to(wanted(&patch, vec![]));
            Self { patch, kinds, ringer, controls }
        }
        /// Plays these, and says what the parameters are afterwards.
        fn play(&mut self, messages: &[[u8; 3]]) -> Vec<(String, f64)> {
            messages.iter().for_each(|m| self.ringer.arrives(0, *m));
            let moves = self.controls.take();
            let edits = self.controls.edits(&self.patch, &self.kinds, &moves);
            crate::document::apply(&mut self.patch, &self.kinds, &edits).unwrap();
            let set = |edit: &Edit| match edit {
                Edit::SetParam { id, param, .. } => {
                    let block = &self.patch.blocks[id];
                    let spec = find_param(&self.kinds, block, param).unwrap();
                    (param.clone(), block.params.get(param).copied().unwrap_or(spec.default))
                }
                _ => panic!("{edit:?}"),
            };
            edits.iter().map(set).collect()
        }
    }

    fn bind(sends: ControlSends, block: &str, param: &str) -> Binding {
        let control = Control { device: "nano".into(), channel: 1, sends };
        Binding { control, block: block.into(), param: param.into(), lowest: None, highest: None, flips: false }
    }
    const KNOB: ControlSends = ControlSends::Controller { number: 21 };
    const PAD: ControlSends = ControlSends::Note { key: 36 };

    #[test]
    fn a_knob_goes_from_end_to_end_and_its_middle_is_0() {
        let mut b = Bench::new(vec![bind(KNOB, "eq", "low")]);
        let spec = find_param(&b.kinds, &b.patch.blocks["eq"], "low").unwrap().clone();
        assert_eq!(b.play(&[[0xB0, 21, 127]]), [("low".into(), spec.max)]);
        assert_eq!(b.play(&[[0xB0, 21, 5], [0xB0, 21, 0]]), [("low".into(), spec.min)]);
        assert_eq!(b.play(&[[0xB0, 21, 64]]), [("low".into(), 0.0)]);
        assert_eq!(b.play(&[[0xB0, 21, 64]]), [], "nothing new");
        assert_eq!(b.play(&[[0xB1, 21, 0], [0xB0, 22, 0], [0x90, 21, 9]]), [], "another channel, knob or a key");
    }

    #[test]
    fn it_stays_between_its_ends_also_turned_around() {
        let mut b = Bench::new(vec![Binding { lowest: Some(2000.0), highest: Some(200.0), ..bind(KNOB, "filter", "cutoff") }]);
        assert_eq!(b.play(&[[0xB0, 21, 0]]), [("cutoff".into(), 2000.0)]);
        assert_eq!(b.play(&[[0xB0, 21, 127]]), [("cutoff".into(), 200.0)]);
        let middle = b.play(&[[0xB0, 21, 64]])[0].1;
        assert!((middle - (2000.0f64 * 200.0).sqrt()).abs() < 1.0, "{middle}");
    }

    #[test]
    fn a_pad_flips_a_switch_or_holds_it() {
        let mut b = Bench::new(vec![Binding { flips: true, ..bind(PAD, "eq", "on") }]);
        assert_eq!(b.play(&[[0x90, 36, 9]]), [("on".into(), 0.0)]);
        assert_eq!(b.play(&[[0x80, 36, 0]]), []);
        assert_eq!(b.play(&[[0x90, 36, 9]]), [("on".into(), 1.0)]);
        assert_eq!(b.play(&[[0x90, 36, 0], [0x90, 36, 9], [0x90, 36, 0], [0x90, 36, 9]]), [], "twice in one go is as before");
        let mut b = Bench::new(vec![bind(PAD, "eq", "on")]);
        assert_eq!(b.play(&[[0x80, 36, 0]]), [("on".into(), 0.0)]);
        assert_eq!(b.play(&[[0x90, 36, 1]]), [("on".into(), 1.0)]);
    }

    #[test]
    fn a_button_that_only_says_pressed_flips_every_time() {
        let mut b = Bench::new(vec![Binding { flips: true, ..bind(KNOB, "eq", "on") }]);
        assert_eq!(b.play(&[[0xB0, 21, 127]]), [("on".into(), 0.0)]);
        assert_eq!(b.play(&[[0xB0, 21, 127]]), [("on".into(), 1.0)]);
        // A knob on its way up is one press.
        assert_eq!(b.play(&[[0xB0, 21, 0], [0xB0, 21, 70], [0xB0, 21, 80], [0xB0, 21, 90]]), [("on".into(), 0.0)]);
    }
}
