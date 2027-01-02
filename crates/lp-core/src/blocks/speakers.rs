//! The speakers in a room. Each has a place and a channel of the cable that leaves it, all of them play together at the
//! seat, subwoofers take the bass of the others, and headphones hear the same room.
//!
//! Each speaker is a mix of the block. Places are in metres from the middle of the room, to the right and to the front,
//! and above the floor.

use super::head::{Ears, Head, Late, Past, SOUND, late};
use super::modular::{module, port};
use super::noise::Dice;
use super::{amplitude, fall, is_on, linear, log, lowest, switch};
use crate::kinds::KindOf;
use lp_graph::{AtomicF32, CHUNK, Effect, FADE_SECONDS, Io, Processor, Value, Values};
use lp_protocol::*;
use std::sync::Arc;

pub struct Speakers;

pub const SPEAKERS: &str = "speakers";
/// More of them stay silent.
pub const MOST: usize = 32;
/// A level all the way down is silence.
const SILENT: f64 = -60.0;
/// The bass goes to the subwoofers below this. All the way down it stays where it is.
const CROSS: (f64, f64) = (30.0, 200.0);
/// The sound that tells which speaker is which.
const TEST_SECONDS: f32 = 1.6;
const TEST_LEVEL: f32 = 0.16;
/// What a wall gives back at the most, and how dull it is.
const WALL: f32 = 0.8;
const WALL_HERTZ: f32 = 5000.0;
const ROOM_SECONDS: f32 = 0.12;
/// The longest way from a speaker, in seconds.
const FAR_SECONDS: f32 = 0.1;

const LEVEL: usize = 0;
const PHONES: usize = 1;
const MATCH: usize = 2;
const CROSSOVER: usize = 3;
const ECHO: usize = 4;
const WIDTH: usize = 5;
const DEPTH: usize = 6;
const HEIGHT: usize = 7;
const SEAT_X: usize = 8;
const SEAT_Y: usize = 9;
const EAR: usize = 10;
const TEST: usize = 11;
const OWN: usize = 12;
// Of each speaker.
const X: usize = 0;
const Y: usize = 1;
const Z: usize = 2;
const TRIM: usize = 3;
const SUB: usize = 4;
const MUTE: usize = 5;
const SOLO: usize = 6;
const EACH: usize = 7;

fn level(id: &str, title: &str) -> Param {
    let max = 10.0;
    let exponent = (-SILENT / (max - SILENT)).ln() / 0.75f64.ln();
    lowest(Param { curve: Curve::Power { exponent }, ..linear(id, title, Unit::Decibels, (SILENT, max), 0.0) }, "−∞")
}

impl KindOf for Speakers {
    fn kind(&self) -> Kind {
        let metres = |id: &str, title: &str, range, default| linear(id, title, Unit::Metres, range, default);
        let sound = |id: &str, title: &str, direction| port(id, title, direction, Signal::Audio);
        let params = vec![
            level("level", "Level"),
            level("phones", "Phones"),
            Param { default: 1.0, ..switch("match", "Align") },
            lowest(log("cross", "Bass to sub", Unit::Hertz, CROSS, 80.0), "Off"),
            linear("echo", "Room", Unit::Percent, (0.0, 100.0), 35.0),
            metres("width", "Room width", (1.5, 20.0), 4.0),
            metres("depth", "Room depth", (1.5, 20.0), 5.0),
            metres("height", "Room height", (1.8, 10.0), 2.5),
            metres("seatX", "Seat, left and right", (-10.0, 10.0), 0.0),
            metres("seatY", "Seat, front and back", (-10.0, 10.0), 0.0),
            metres("ear", "Ear height", (0.3, 3.0), 1.2),
            // One more than the speaker, and another 32 each second time, so that the same one can play again.
            linear("test", "Test", Unit::None, (0.0, 2.0 * MOST as f64), 0.0),
        ];
        let each = vec![
            metres("x", "Left and right", (-10.0, 10.0), 0.0),
            metres("y", "Front and back", (-10.0, 10.0), 2.0),
            metres("z", "Height", (0.0, 10.0), 1.2),
            linear("level", "Level", Unit::Decibels, (-24.0, 12.0), 0.0),
            switch("sub", "Subwoofer"),
            switch("mute", "Mute"),
            switch("solo", "Solo"),
        ];
        Kind {
            mix: Some(MixKind { ports: vec![], params: each, sends: vec![] }),
            ..module(SPEAKERS, "Speakers", vec![sound("in", "In", Direction::In), sound("out", "Speakers", Direction::Out), sound("phones", "Phones", Direction::Out)], params)
        }
    }
    fn effect(&self, _: &[Strip], mixes: &[Mix]) -> Arc<dyn Effect> {
        let Kind { mut params, mix: Some(mix), .. } = self.kind() else { unreachable!() };
        mixes.iter().for_each(|_| params.extend(mix.params.iter().cloned()));
        Arc::new(Rig { params, count: mixes.len() })
    }
    fn shows(&self) -> bool {
        true
    }
}

struct Rig {
    params: Vec<Param>,
    count: usize,
}

impl Effect for Rig {
    fn params(&self) -> &[Param] {
        &self.params
    }
    fn inputs(&self) -> usize {
        1
    }
    fn outputs(&self) -> usize {
        2
    }
    fn width(&self, output: usize, _: &[usize]) -> usize {
        if output == 0 { self.count.max(1) } else { 2 }
    }
    fn takes(&self, _: usize, plugged: usize) -> usize {
        plugged.min(self.count.max(1))
    }
    /// The speaker that is tested, counted from 1, and how loud each of them is.
    fn trace(&self) -> usize {
        1 + self.count
    }
    fn build(&self, rate: f32, _: &[usize]) -> Box<dyn Processor> {
        let head = Head::new(rate);
        let used = self.count.min(MOST);
        let speaker = |_| Speaker {
            gain: None,
            heard: 0.0,
            past: Past::new(FAR_SECONDS, rate),
            late: Late::default(),
            near: None,
            high: [Split::default(); 2],
            low: [Split::default(); 2],
            dry: Past::new(ROOM_SECONDS, rate),
            ears: Ears::new(&head),
            sides: std::array::from_fn(|_| Past::new(FAR_SECONDS + 0.002, rate)),
            at_ear: [Late::default(); 2],
            arrives: None,
            walls: [(Late::default(), None); 6],
        };
        let wall = |k: usize| {
            let mut from = [0.0; 3];
            from[k / 2] = if k.is_multiple_of(2) { -1.0 } else { 1.0 };
            let mut ears = Ears::new(&head);
            ears.turn(&head, from);
            Wall { ears, sides: std::array::from_fn(|_| Past::new(0.002, rate)), dull: 0.0, late: late(from).map(|s| (s * rate).round()) }
        };
        Box::new(Playing {
            rate,
            speakers: (0..used).map(speaker).collect(),
            walls: std::array::from_fn(wall),
            head,
            split: 0.0,
            phones: 0.0,
            test: None,
            left: 0.0,
            tested: 0,
            dice: Dice::default(),
            pink: [0.0; 3],
            deep: [0.0; 2],
        })
    }
}

/// Half of a filter that parts bass and the rest so that both together are the whole again (Linkwitz-Riley).
#[derive(Clone, Copy, Default)]
struct Split {
    a: f32,
    b: f32,
}

impl Split {
    /// What is below and what is above.
    fn step(&mut self, x: f32, g: f32) -> (f32, f32) {
        const K: f32 = std::f32::consts::SQRT_2;
        let high = (x - (K + g) * self.a - self.b) / (1.0 + g * (g + K));
        let band = g * high + self.a;
        let low = g * band + self.b;
        self.a = g * high + band;
        self.b = g * band + low;
        (low, high)
    }
}

struct Speaker {
    /// Where its level is, with mute and solo.
    gain: Option<f32>,
    /// The loudest lately.
    heard: f32,
    past: Past,
    late: Late,
    near: Option<f32>,
    high: [Split; 2],
    low: [Split; 2],
    // For the headphones.
    dry: Past,
    ears: Ears,
    sides: [Past; 2],
    at_ear: [Late; 2],
    arrives: Option<f32>,
    walls: [(Late, Option<f32>); 6],
}

struct Wall {
    ears: Ears,
    sides: [Past; 2],
    dull: f32,
    late: [f32; 2],
}

struct Playing {
    rate: f32,
    speakers: Vec<Speaker>,
    /// Left, right, below, above, front and back.
    walls: [Wall; 6],
    head: Head,
    /// How much of the bass goes to the subwoofers, 0 or 1 or on its way.
    split: f32,
    /// The same for the headphones, which are only computed with a cable in them.
    phones: f32,
    test: Option<u32>,
    /// Seconds that the test still plays.
    left: f32,
    tested: usize,
    dice: Dice,
    pink: [f32; 3],
    deep: [f32; 2],
}

fn loud(value: Value) -> f32 {
    if value.to <= SILENT as f32 { 0.0 } else { amplitude(value.to) }
}

/// From where it was to where it should be, and that is then where it is.
fn go(at: &mut Option<f32>, to: f32, part: f32) -> [f32; 2] {
    let from = at.unwrap_or(to);
    let mut next = from + (to - from) * part;
    if (next - to).abs() < 1e-5 {
        next = to;
    }
    *at = Some(next);
    [from, next]
}

fn length(v: [f32; 3]) -> f32 {
    v.iter().map(|v| v * v).sum::<f32>().sqrt()
}

impl Playing {
    /// Pink noise, and for a subwoofer only the bass of it.
    fn noise(&mut self, sub: bool) -> f32 {
        let white = self.dice.roll();
        // Paul Kellet's three filters.
        self.pink[0] = 0.99765 * self.pink[0] + white * 0.099046;
        self.pink[1] = 0.963 * self.pink[1] + white * 0.2965164;
        self.pink[2] = 0.57 * self.pink[2] + white * 1.0526913;
        let pink = (self.pink.iter().sum::<f32>() + white * 0.1848) * 0.25;
        if !sub {
            return pink;
        }
        let step = 1.0 - (-std::f32::consts::TAU * 70.0 / self.rate).exp();
        self.deep[0] += (pink - self.deep[0]) * step;
        self.deep[1] += (self.deep[0] - self.deep[1]) * step;
        self.deep[1] * 2.5
    }
}

impl Processor for Playing {
    fn process(&mut self, io: &mut Io, values: &Values) {
        let frames = io.frames();
        let (inputs, mut outputs) = io.split();
        let rate = self.rate;
        let count = self.speakers.len();
        let part = 1.0 - (-(frames as f32) / (FADE_SECONDS * rate)).exp();
        let of = |i: usize, which: usize| values[OWN + i * EACH + which];
        let matched = is_on(values[MATCH]);

        // On its way to another number it passes those of other speakers.
        if values[TEST].from == values[TEST].to {
            let wanted = values[TEST].to.round() as u32;
            if self.test.is_some_and(|test| test != wanted) {
                (self.tested, self.left) = if wanted == 0 { (0, 0.0) } else { ((wanted as usize - 1) % MOST + 1, TEST_SECONDS) };
            }
            self.test = Some(wanted);
        }
        if self.left <= 0.0 {
            self.tested = 0;
        }

        let seat = [values[SEAT_X].to, values[EAR].to, -values[SEAT_Y].to];
        // To the right, up and to the back, as the head has it.
        let at = |i: usize| [of(i, X).to, of(i, Z).to, -of(i, Y).to];
        let way = |i: usize| std::array::from_fn::<f32, 3, _>(|k| at(i)[k] - seat[k]);
        let far = |i: usize| length(way(i)).max(0.1);
        let solo = (0..count).any(|i| is_on(of(i, SOLO)));
        let subs = (0..count).filter(|i| is_on(of(*i, SUB))).count();
        let farthest = (0..count).map(far).fold(0.1, f32::max);
        let nearest = (0..count).map(far).fold(f32::MAX, f32::min);

        let cross = values[CROSSOVER].to;
        let splits = subs > 0 && subs < count && cross > CROSS.0 as f32 * 1.001;
        let split_from = self.split;
        self.split += (f32::from(splits) - self.split) * part;
        if (self.split - f32::from(splits)).abs() < 1e-5 {
            self.split = f32::from(splits);
        }
        let g = (std::f32::consts::PI * cross.max(CROSS.0 as f32) / rate).tan();

        let wired = outputs.is_wired(1);
        let phones = if wired { loud(values[PHONES]) } else { 0.0 };
        let phones_from = self.phones;
        self.phones = go(&mut Some(phones_from), phones, part)[1];
        let listens = phones_from > 0.0 || self.phones > 0.0;
        let mut ears = [[0.0f32; CHUNK]; 2];
        let mut given = [[0.0f32; CHUNK]; 6];
        let mut bass = [0.0f32; CHUNK];
        let mut ready = [[0.0f32; CHUNK]; MOST];

        let half = [values[WIDTH].to / 2.0, values[HEIGHT].to, values[DEPTH].to / 2.0];
        let sides = [-half[0], half[0], 0.0, half[1], -half[2], half[2]];
        let echo = values[ECHO].to / 100.0 * WALL;
        let master = loud(values[LEVEL]);
        for i in 0..count {
            let sub = is_on(of(i, SUB));
            let plays = !is_on(of(i, MUTE)) && (!solo || is_on(of(i, SOLO)));
            let gain = go(&mut self.speakers[i].gain, if plays { amplitude(of(i, TRIM).to) } else { 0.0 }, part);
            // One channel is in the middle, between the first two.
            let wide = inputs.channels(0);
            let from = if wide == 1 { (i < 2).then_some(0) } else { (i < wide).then_some(i) };
            let mut sound = [0.0f32; CHUNK];
            if let Some(from) = from {
                for (k, (to, s)) in sound.iter_mut().zip(inputs.get(0, from)).enumerate() {
                    *to = s * (gain[0] + (gain[1] - gain[0]) * (k + 1) as f32 / frames as f32);
                }
            }
            if self.tested == i + 1 && self.left > 0.0 {
                for to in &mut sound[..frames] {
                    let done = TEST_SECONDS - self.left;
                    let swell = (done / 0.03).min(self.left / 0.25).clamp(0.0, 1.0);
                    *to += self.noise(sub) * TEST_LEVEL * swell;
                    self.left -= 1.0 / rate;
                }
            }
            let sound = &sound[..frames];
            let speaker = &mut self.speakers[i];

            if listens {
                let way = way(i);
                let far = far(i);
                let (arrives, after) = if matched { (1.0, 0.0) } else { (nearest / far, (far - nearest) / SOUND) };
                let arrives = go(&mut speaker.arrives, arrives, part);
                speaker.dry.write(sound);
                if sub {
                    // Nobody hears where the bass comes from.
                    for ear in &mut ears {
                        speaker.dry.read([0.0; 2], arrives.map(|a| a * std::f32::consts::FRAC_1_SQRT_2), &mut ear[..frames]);
                    }
                } else {
                    let from = if length(way) > 0.1 { way.map(|w| w / far) } else { [0.0, 0.0, -1.0] };
                    speaker.ears.turn(&self.head, from);
                    let mut both = [[0.0f32; CHUNK]; 2];
                    let [left, right] = &mut both;
                    speaker.ears.hear(sound, [&mut left[..frames], &mut right[..frames]]);
                    for (k, late) in late(from).into_iter().enumerate() {
                        speaker.sides[k].write(&both[k][..frames]);
                        let late = speaker.at_ear[k].step(late + after, rate, frames);
                        speaker.sides[k].read(late, arrives, &mut ears[k][..frames]);
                    }
                    for (k, (late, strength)) in speaker.walls.iter_mut().enumerate() {
                        // As from a mirror in the wall. A speaker outside of the room is taken to be at the wall.
                        let axis = k / 2;
                        let mut image = at(i);
                        let inside = image[axis].clamp(sides[axis * 2], sides[axis * 2 + 1]);
                        image[axis] = 2.0 * sides[k] - inside;
                        let image = length(std::array::from_fn(|k| image[k] - seat[k])).max(far);
                        let strength = go(strength, echo * far / image, part);
                        let late = late.step((after + (image - far) / SOUND).min(ROOM_SECONDS), rate, frames);
                        if strength != [0.0; 2] {
                            let gain = [strength[0] * arrives[0], strength[1] * arrives[1]];
                            speaker.dry.read(late, gain, &mut given[k][..frames]);
                        }
                    }
                }
            }

            let ready = &mut ready[i][..frames];
            ready.copy_from_slice(sound);
            if !sub && (split_from > 0.0 || self.split > 0.0) {
                for (k, (to, bass)) in ready.iter_mut().zip(&mut bass).enumerate() {
                    let low = speaker.low[0].step(*to, g).0;
                    *bass += speaker.low[1].step(low, g).0;
                    let high = speaker.high[0].step(*to, g).1;
                    let high = speaker.high[1].step(high, g).1;
                    let split = split_from + (self.split - split_from) * (k + 1) as f32 / frames as f32;
                    *to += (high - *to) * split;
                }
            }
        }

        for (i, speaker) in self.speakers.iter_mut().enumerate() {
            let sound = &mut ready[i][..frames];
            if is_on(of(i, SUB)) && (split_from > 0.0 || self.split > 0.0) {
                for (k, (to, bass)) in sound.iter_mut().zip(bass).enumerate() {
                    let split = split_from + (self.split - split_from) * (k + 1) as f32 / frames as f32;
                    *to += bass * split / subs as f32;
                }
            }
            speaker.past.write(sound);
            let (wait, near) = if matched { ((farthest - far(i)) / SOUND, far(i) / farthest) } else { (0.0, 1.0) };
            let late = speaker.late.step(wait.min(FAR_SECONDS), rate, frames);
            let gain = go(&mut speaker.near, near * master, part);
            let out = outputs.get(0, i);
            out.fill(0.0);
            speaker.past.read(late, gain, out);
            let peak = out.iter().fold(0.0f32, |peak, s| peak.max(s.abs()));
            speaker.heard = peak.max(speaker.heard * fall(0.15, rate / frames as f32));
        }
        for i in count..outputs.channels(0) {
            outputs.get(0, i).fill(0.0);
        }

        if listens {
            let dull = 1.0 - (-std::f32::consts::TAU * WALL_HERTZ / rate).exp();
            for (wall, given) in self.walls.iter_mut().zip(&mut given) {
                for s in &mut given[..frames] {
                    wall.dull += (*s - wall.dull) * dull;
                    if wall.dull.abs() < 1e-12 {
                        wall.dull = 0.0;
                    }
                    *s = wall.dull;
                }
                let mut both = [[0.0f32; CHUNK]; 2];
                let [left, right] = &mut both;
                wall.ears.hear(&given[..frames], [&mut left[..frames], &mut right[..frames]]);
                for k in 0..2 {
                    wall.sides[k].write(&both[k][..frames]);
                    wall.sides[k].read([wall.late[k]; 2], [1.0; 2], &mut ears[k][..frames]);
                }
            }
        }
        for (ear, sound) in ears.iter().enumerate() {
            for (k, (to, s)) in outputs.get(1, ear).iter_mut().zip(sound).enumerate() {
                *to = s * (phones_from + (self.phones - phones_from) * (k + 1) as f32 / frames as f32);
            }
        }
    }

    fn trace(&self, to: &[AtomicF32]) {
        let levels = self.speakers.iter().map(|s| s.heard);
        to.iter().zip(std::iter::once(self.tested as f32).chain(levels)).for_each(|(to, v)| to.store(v));
    }

    fn reset(&mut self) {
        for speaker in &mut self.speakers {
            [&mut speaker.past, &mut speaker.dry].into_iter().chain(&mut speaker.sides).for_each(Past::clear);
            speaker.ears.forget();
            speaker.high = Default::default();
            speaker.low = Default::default();
        }
        for wall in &mut self.walls {
            wall.sides.iter_mut().for_each(Past::clear);
        }
    }
}
