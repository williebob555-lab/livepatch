//! Recordings for the Sampler: in memory, where the audio thread plays them and
//! records new ones, and as WAV files in the folder `samples`, one for each.
//!
//! A block names its file in the config as `sample`. What is not used any more stays
//! for a while, so that undo finds it. See [`tidy`].

use lp_graph::AtomicF32;
use rtrb::{Consumer, Producer, RingBuffer};
use std::collections::HashSet;
use std::f32::consts::TAU;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::*};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

/// The longest recording that the block makes, and the longest file that it takes, in seconds.
pub const LONGEST_TAKE: f32 = 60.0;
pub const LONGEST_FILE: f32 = 300.0;
pub const MOST_CUTS: usize = 64;
/// The loudest sample in each of these parts, for the picture.
pub const BARS: usize = 256;
/// Files that nothing names any more go after this long.
const KEPT: Duration = Duration::from_secs(30 * 24 * 3600);

/// Places with how much stands out there, in order.
pub struct Marks {
    count: AtomicUsize,
    all: [(AtomicF32, AtomicF32); MOST_CUTS],
    /// Goes up with every change.
    pub version: AtomicU32,
}

impl Default for Marks {
    fn default() -> Self {
        Self { count: AtomicUsize::new(0), all: std::array::from_fn(|_| Default::default()), version: AtomicU32::new(0) }
    }
}

impl Marks {
    pub fn set(&self, marks: impl Iterator<Item = (f32, f32)>) {
        let mut count = 0;
        for ((at, strength), to) in marks.zip(&self.all) {
            to.0.store(at);
            to.1.store(strength);
            count += 1;
        }
        self.count.store(count, Release);
        self.version.fetch_add(1, Release);
    }
    /// As shares of the whole, each with its strength from 0 to 1.
    pub fn get(&self) -> impl Iterator<Item = (f32, f32)> + '_ {
        self.all[..self.count.load(Acquire).min(MOST_CUTS)].iter().map(|(at, strength)| (at.load(), strength.load()))
    }
}

/// A recording in memory. All of it can be written while it is read: the worst that
/// can happen is that somebody reads a little of both.
pub struct Tape {
    sound: Box<[[AtomicF32; 2]]>,
    frames: AtomicUsize,
    rate: AtomicU32,
    pub hits: Marks,
    bars: [AtomicF32; BARS],
    /// Frames in each bar.
    bar: AtomicUsize,
    pub recording: AtomicBool,
    /// How many recordings were finished on it.
    pub takes: AtomicU32,
    /// Its hits are not known yet.
    pub listening: AtomicBool,
    pub state: AtomicU32,
}

/// Why a tape is empty.
pub const EMPTY: u32 = 0;
pub const LOADING: u32 = 1;
pub const MISSING: u32 = 2;

impl Tape {
    /// With room for so many frames. The system hands out memory when it is first written to, so all of it is.
    pub fn new(room: usize, rate: u32) -> Self {
        let silent = || [0, 1].map(|_| AtomicF32::new(std::hint::black_box(0.0)));
        Self {
            sound: std::iter::repeat_with(silent).take(room).collect(),
            frames: AtomicUsize::new(0),
            rate: AtomicU32::new(rate),
            hits: Marks::default(),
            bars: std::array::from_fn(|_| AtomicF32::default()),
            bar: AtomicUsize::new(1),
            recording: AtomicBool::new(false),
            takes: AtomicU32::new(0),
            listening: AtomicBool::new(false),
            state: AtomicU32::new(EMPTY),
        }
    }
    pub fn holding(sound: &[[f32; 2]], rate: u32, room: usize) -> Self {
        let tape = Self::new(room.max(sound.len()), rate);
        for (to, from) in tape.sound.iter().zip(sound) {
            to[0].store(from[0]);
            to[1].store(from[1]);
        }
        tape.bar.store(sound.len().div_ceil(BARS).max(1), Relaxed);
        for (to, part) in tape.bars.iter().zip(sound.chunks(sound.len().div_ceil(BARS).max(1))) {
            to.store(part.iter().flatten().fold(0.0f32, |most, s| most.max(s.abs())));
        }
        tape.frames.store(sound.len(), Release);
        tape
    }
    /// Without sound, for this reason.
    pub fn without(room: usize, why: u32) -> Self {
        let tape = Self::new(room, 48_000);
        tape.state.store(why, Relaxed);
        tape
    }
    pub fn room(&self) -> usize {
        self.sound.len()
    }
    pub fn frames(&self) -> usize {
        self.frames.load(Acquire).min(self.sound.len())
    }
    pub fn rate(&self) -> u32 {
        self.rate.load(Relaxed)
    }
    /// Silent outside of it.
    pub fn at(&self, frame: isize) -> [f32; 2] {
        match self.sound.get(frame as usize) {
            Some([left, right]) => [left.load(), right.load()],
            None => [0.0; 2],
        }
    }
    pub fn copy(&self) -> Vec<[f32; 2]> {
        (0..self.frames() as isize).map(|i| self.at(i)).collect()
    }

    /// A recording begins, in place of what was there.
    pub fn begin(&self, rate: u32) {
        self.recording.store(true, Relaxed);
        self.rate.store(rate, Relaxed);
        self.hits.set(std::iter::empty());
        self.bars.iter().for_each(|bar| bar.store(0.0));
        self.bar.store(1, Relaxed);
        self.state.store(EMPTY, Relaxed);
        self.frames.store(0, Release);
    }
    /// The next frame of it. Only the audio thread writes.
    pub fn push(&self, sound: [f32; 2]) {
        let at = self.frames.load(Relaxed);
        let Some(to) = self.sound.get(at) else { return };
        to[0].store(sound[0]);
        to[1].store(sound[1]);
        let mut bar = self.bar.load(Relaxed);
        while at / bar >= BARS {
            // Twice as much in each.
            for i in 0..BARS {
                let both = if 2 * i < BARS { self.bars[2 * i].load().max(self.bars[2 * i + 1].load()) } else { 0.0 };
                self.bars[i].store(both);
            }
            bar *= 2;
            self.bar.store(bar, Relaxed);
        }
        let to = &self.bars[at / bar];
        to.store(to.load().max(sound[0].abs()).max(sound[1].abs()));
        self.frames.store(at + 1, Release);
    }
    pub fn finish(&self) {
        self.recording.store(false, Relaxed);
        self.listening.store(true, Relaxed);
        self.takes.fetch_add(1, Release);
    }
    /// The bars that there are, stretched over all places.
    pub fn picture(&self, to: &[AtomicF32]) {
        let frames = self.frames();
        let used = (frames as f32 / self.bar.load(Relaxed) as f32).max(1.0);
        let count = to.len() as f32;
        for (i, to) in to.iter().enumerate() {
            let place = ((i as f32 + 0.5) / count * used) as usize;
            to.store(if frames == 0 { 0.0 } else { self.bars[place.min(BARS - 1)].load() });
        }
    }
}

/// The audio thread's side of a [`Held`].
pub struct Hand {
    pub tape: Arc<Tape>,
    pub next: Consumer<Arc<Tape>>,
    used: Producer<Arc<Tape>>,
    /// Cuts that were set by hand.
    pub own: Arc<Marks>,
}

impl Hand {
    /// Takes the newest tape, and gives the old one back to be freed.
    pub fn change(&mut self) {
        while !self.used.is_full() {
            let Ok(next) = self.next.pop() else { return };
            let _ = self.used.push(std::mem::replace(&mut self.tape, next));
        }
    }
}

/// What a Sampler has in it, for the main thread. It stays as long as the block does.
pub struct Held(Mutex<Main>);

/// New tapes to the audio thread, and old ones back.
type Ways = (Producer<Arc<Tape>>, Consumer<Arc<Tape>>);

pub struct Main {
    pub tape: Arc<Tape>,
    /// The file that is on the tape, or will be as soon as it is read.
    pub sample: String,
    /// Of its takes, those that were looked at.
    pub seen: u32,
    pub own: Arc<Marks>,
    room: usize,
    ways: Option<Ways>,
}

impl Default for Held {
    fn default() -> Self {
        let tape = Arc::new(Tape::new(0, 48_000));
        Self(Mutex::new(Main { tape, sample: String::new(), seen: 0, own: Arc::default(), room: 0, ways: None }))
    }
}

/// Tapes that can lie in the queue while nothing computes.
const WAITING: usize = 64;

impl Held {
    pub fn main(&self) -> std::sync::MutexGuard<'_, Main> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// For a new processor. What was on the tape stays, with room for a recording at this rate.
    pub fn hand(&self, rate: f32) -> Hand {
        let mut main = self.main();
        main.room = (LONGEST_TAKE * rate) as usize;
        if main.tape.room() < main.room {
            let old = main.tape.clone();
            let new = Tape::holding(&old.copy(), old.rate(), main.room);
            new.hits.set(old.hits.get());
            new.state.store(old.state.load(Relaxed), Relaxed);
            new.listening.store(old.listening.load(Relaxed), Relaxed);
            new.takes.store(old.takes.load(Relaxed), Relaxed);
            main.tape = Arc::new(new);
        }
        let (to, next) = RingBuffer::new(WAITING);
        let (used, back) = RingBuffer::new(WAITING);
        main.ways = Some((to, back));
        Hand { tape: main.tape.clone(), next, used, own: main.own.clone() }
    }
}

impl Main {
    /// How many frames a tape needs, so that it can be recorded on.
    pub fn room(&self) -> usize {
        self.room
    }
    /// Another tape for the audio thread. It takes it when it is silent.
    pub fn give(&mut self, tape: Arc<Tape>) {
        self.tape = tape;
        self.seen = self.tape.takes.load(Relaxed);
        if let Some((to, back)) = &mut self.ways {
            while back.pop().is_ok() {}
            let _ = to.push(self.tape.clone());
        }
    }
}

// ---- work for threads of their own ------------------------------------------------

/// What such a thread has done.
pub enum Told {
    /// The file `sample` was read for this block.
    Loaded { block: String, sample: String, tape: Arc<Tape> },
    /// A recording was kept as a file. None: there is no place for it.
    Taken { block: String, tape: Arc<Tape>, takes: u32, sample: Option<String> },
    /// A recording was so short that nobody meant it.
    Slipped { block: String },
    /// What a window has sent is a file now.
    Stored { window: u64, request: u32, sample: Result<String, String> },
}
pub type Tell = Arc<dyn Fn(Told) + Send + Sync>;

/// A shorter recording was a slip of the finger.
const SHORTEST_TAKE: f32 = 0.02;

pub fn read_for(block: String, sample: String, folder: PathBuf, room: usize, tell: Tell) {
    std::thread::spawn(move || {
        let tape = match load(&folder, &sample) {
            Ok((sound, rate)) => {
                let tape = Tape::holding(&sound, rate, room);
                tape.hits.set(hits(&sound, rate).into_iter());
                tape
            }
            Err(error) => {
                eprintln!("The recording {sample} can not be read: {error}");
                Tape::without(room, MISSING)
            }
        };
        tell(Told::Loaded { block, sample, tape: Arc::new(tape) });
    });
}

/// Finds the hits of what was just recorded, and keeps it.
pub fn keep_take(block: String, tape: Arc<Tape>, takes: u32, folder: Option<PathBuf>, tell: Tell) {
    std::thread::spawn(move || {
        let (sound, rate) = (tape.copy(), tape.rate());
        let found = hits(&sound, rate);
        if tape.takes.load(Acquire) != takes || tape.recording.load(Relaxed) {
            // The next one is on it already.
            return;
        }
        tape.hits.set(found.into_iter());
        tape.listening.store(false, Release);
        if (sound.len() as f32) < SHORTEST_TAKE * rate as f32 {
            return tell(Told::Slipped { block });
        }
        let kept = folder.map(|folder| store(&folder, "Recording", &sound, rate));
        let sample = kept.and_then(|kept| kept.inspect_err(|error| eprintln!("The recording can not be kept: {error}")).ok());
        tell(Told::Taken { block, tape, takes, sample });
    });
}

pub fn keep_sent(window: u64, mut sent: Sent, folder: PathBuf, tell: Tell) {
    std::thread::spawn(move || {
        sent.sound.truncate((LONGEST_FILE * sent.rate as f32) as usize);
        let sample = if sent.sound.is_empty() {
            Err("There is no sound in this file.".into())
        } else {
            store(&folder, &sent.name, &sent.sound, sent.rate).map_err(|error| format!("The recording could not be saved: {error}"))
        };
        tell(Told::Stored { window, request: sent.request, sample });
    });
}

// ---- where the hits are ----------------------------------------------------------

/// Loudness is compared in this many parts of the hearing range, from 50 Hz up.
const BANDS: usize = 28;
const RANGE: (f32, f32) = (50.0, 16_000.0);
/// Two hits are at least this far apart, in seconds.
const APART: f32 = 0.05;

/// In place, by the usual steps of two.
fn transform(parts: &mut [(f32, f32)], turns: &[(f32, f32)]) {
    let size = parts.len();
    let bits = size.trailing_zeros();
    for i in 0..size {
        let j = i.reverse_bits() >> (usize::BITS - bits);
        if i < j {
            parts.swap(i, j);
        }
    }
    let mut half = 1;
    while half < size {
        for group in parts.chunks_exact_mut(2 * half) {
            let (low, high) = group.split_at_mut(half);
            for ((a, b), (cos, sin)) in low.iter_mut().zip(high).zip(turns.iter().step_by(size / 2 / half)) {
                let c = (b.0 * cos - b.1 * sin, b.0 * sin + b.1 * cos);
                *b = (a.0 - c.0, a.1 - c.1);
                *a = (a.0 + c.0, a.1 + c.1);
            }
        }
        half *= 2;
    }
}

/// Every place where something new begins, as a share of the whole, and how much it stands out, from 0 to 1.
pub fn hits(sound: &[[f32; 2]], rate: u32) -> Vec<(f32, f32)> {
    let rate = rate as f32;
    let loudest = sound.iter().flatten().fold(0.0f32, |most, s| most.max(s.abs()));
    if loudest < 1e-4 || sound.len() < (APART * rate) as usize {
        return Vec::new();
    }
    // About 20 ms, looked at every 5 ms.
    let size = ((rate * 0.02) as usize).next_power_of_two();
    let hop = size / 4;
    let window: Vec<f32> = (0..size).map(|i| 0.5 - 0.5 * (TAU * i as f32 / size as f32).cos()).collect();
    let turns: Vec<_> = (0..size / 2).map(|i| (TAU * i as f32 / size as f32).sin_cos()).map(|(sin, cos)| (cos, -sin)).collect();
    let edge = |k: usize| RANGE.0 * (RANGE.1 / RANGE.0).powf(k as f32 / BANDS as f32) * size as f32 / rate;
    let bands: Vec<_> = (0..BANDS).map(|k| (edge(k) as usize, (edge(k + 1) as usize).max(edge(k) as usize + 1).min(size / 2))).collect();
    let mut parts = vec![(0.0f32, 0.0f32); size];
    let mut look = |middle: isize| -> [f32; BANDS] {
        for (i, part) in parts.iter_mut().enumerate() {
            let [left, right] = sound.get((middle + i as isize - size as isize / 2) as usize).copied().unwrap_or_default();
            // Both sides at once, as the two halves of one number.
            *part = (left * window[i] / loudest, right * window[i] / loudest);
        }
        transform(&mut parts, &turns);
        let power = |k: usize| {
            let (a, b) = (parts[k], parts[(size - k) % size]);
            a.0 * a.0 + a.1 * a.1 + b.0 * b.0 + b.1 * b.1
        };
        std::array::from_fn(|k| {
            let (from, to) = bands[k];
            let sum: f32 = (from..to).map(power).sum();
            // What is 60 dB below the loudest counts for nothing.
            (1.0 + sum / (size * size) as f32 * 1e6).ln()
        })
    };
    // Not past the end, where a sound that is cut off looks like a hit.
    let count = (sound.len().saturating_sub(size / 2) / hop + 1).max(1);
    let mut rises = Vec::with_capacity(count);
    let mut before = [[0.0f32; BANDS]; 2];
    for i in 0..count {
        let now = look((i * hop) as isize);
        rises.push(now.iter().zip(&before[0]).map(|(now, before)| (now - before).max(0.0)).sum::<f32>());
        before = [before[1], now];
    }
    let around = |i: usize, by: usize| i.saturating_sub(by)..(i + by + 1).min(count);
    let mut found: Vec<(usize, f32)> = (0..count)
        .filter_map(|i| {
            let near = &rises[around(i, 3)];
            let usual = &rises[around(i, 20)];
            let over = rises[i] - 1.4 * usual.iter().sum::<f32>() / usual.len() as f32 - 0.02 * BANDS as f32;
            (over > 0.0 && near.iter().all(|other| *other <= rises[i])).then_some((i, over))
        })
        .collect();
    found.sort_by(|a, b| b.1.total_cmp(&a.1));
    let most = found.first().map_or(1.0, |f| f.1);
    found.retain(|f| f.1 > 0.03 * most);
    let mut cuts: Vec<(usize, f32)> = Vec::new();
    for (i, over) in found {
        let at = attack(sound, i * hop, rate);
        if cuts.len() < MOST_CUTS && cuts.iter().all(|(other, _)| other.abs_diff(at) as f32 >= APART * rate) {
            cuts.push((at, over / most));
        }
    }
    cuts.sort_by_key(|cut| cut.0);
    // What sounds in front of the first hit is a piece too, but not silence.
    let first = cuts.first().map_or(0, |cut| cut.0);
    let lead = sound[..first].iter().flatten().fold(0.0f32, |most, s| most.max(s.abs()));
    if first as f32 > APART * rate && lead > loudest * 0.03 {
        cuts.truncate(MOST_CUTS - 1);
        cuts.insert(0, (0, 1.0));
    }
    cuts.into_iter().map(|(at, strength)| (at as f32 / sound.len() as f32, strength)).collect()
}

/// Where exactly the sound that was heard around this frame begins.
fn attack(sound: &[[f32; 2]], around: usize, rate: f32) -> usize {
    let step = (rate / 1000.0) as usize;
    let first = around.saturating_sub(12 * step) / step;
    let of = |i: usize| sound.get(i).copied().unwrap_or_default();
    // Of the sound, and of how steep it is, in which a quiet hiss stands out from a loud bass.
    let energy = |block: usize| -> [f32; 2] {
        (block * step..(block + 1) * step).fold([1e-6; 2], |[all, steep], i| {
            let (now, before) = (of(i), of(i.saturating_sub(1)));
            let more = |a: f32, b: f32| a * a + b * b;
            [all + more(now[0], now[1]), steep + more(now[0] - before[0], now[1] - before[1])]
        })
    };
    let blocks: Vec<_> = (first..first + 24).map(energy).collect();
    let rise = |i: usize| {
        let near = &blocks[i.saturating_sub(4)..i];
        (0..2).map(|k| (blocks[i][k] * near.len() as f32 / near.iter().map(|b| b[k]).sum::<f32>()).ln()).sum::<f32>()
    };
    // At the very beginning there is nothing to compare with.
    if first == 0 && blocks[0][0] > 0.1 * blocks.iter().map(|b| b[0]).fold(0.0, f32::max) {
        return 0;
    }
    let best = (1..blocks.len()).max_by(|a, b| rise(*a).total_cmp(&rise(*b))).unwrap_or(1);
    // To the quietest sample just in front of it.
    let to = ((first + best) * step).min(sound.len() - 1);
    let loud = |i: &usize| sound[*i][0].abs() + sound[*i][1].abs();
    (to.saturating_sub(step)..=to).min_by(|a, b| loud(a).total_cmp(&loud(b))).unwrap_or(to)
}

// ---- files -------------------------------------------------------------------------

/// What a window sends: a request with a whole recording.
#[derive(Debug, Clone, PartialEq)]
pub struct Sent {
    pub request: u32,
    pub rate: u32,
    pub name: String,
    pub sound: Vec<[f32; 2]>,
}

impl Sent {
    /// See [`lp_protocol::wire::SAMPLE`].
    pub fn read(content: &[u8]) -> Option<Self> {
        let number = |at: usize| content.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        let (request, rate, long) = (number(0)?, number(4)?, number(8)? as usize);
        let name = String::from_utf8(content.get(12..12usize.checked_add(long)?)?.to_vec()).ok()?;
        let sound = content[12 + long..].as_chunks::<8>().0.iter().map(|b| {
            [f32::from_le_bytes([b[0], b[1], b[2], b[3]]), f32::from_le_bytes([b[4], b[5], b[6], b[7]])].map(|s| if s.is_finite() { s } else { 0.0 })
        });
        Some(Self { request, rate, name, sound: sound.collect() }).filter(|sent| (8_000..=768_000).contains(&sent.rate))
    }
}

/// A name of a file in the folder, and nothing that leads out of it.
fn is_ours(name: &str) -> bool {
    name.ends_with(".wav") && !name.starts_with('.') && !name.contains(['/', '\0'])
}

/// Keeps it as a file, and gives its name. The same sound under the same name is the same file.
pub fn store(folder: &Path, name: &str, sound: &[[f32; 2]], rate: u32) -> io::Result<String> {
    let simple: String = name.chars().map(|c| if c.is_alphanumeric() || " -_()+&".contains(c) { c } else { ' ' }).take(50).collect();
    let simple = simple.split_whitespace().collect::<Vec<_>>().join(" ");
    let simple = if simple.is_empty() { "Recording" } else { &simple };
    let mix = |hash: u64, bits: u32| (hash ^ u64::from(bits)).wrapping_mul(0x100_0000_01b3);
    let hash = sound.iter().flatten().fold(mix(0xcbf2_9ce4_8422_2325, rate), |hash, s| mix(hash, s.to_bits()));
    let file = format!("{simple}-{:08x}.wav", (hash >> 32) as u32 ^ hash as u32);
    let path = folder.join(&file);
    if !path.exists() {
        fs::create_dir_all(folder)?;
        let next = path.with_extension("new");
        write(&mut io::BufWriter::new(fs::File::create(&next)?), sound, rate)?;
        fs::rename(next, path)?;
    }
    Ok(file)
}

fn write(to: &mut impl Write, sound: &[[f32; 2]], rate: u32) -> io::Result<()> {
    let size = sound.len() as u32 * 8;
    to.write_all(b"RIFF")?;
    to.write_all(&(size + 36).to_le_bytes())?;
    to.write_all(b"WAVEfmt ")?;
    to.write_all(&16u32.to_le_bytes())?;
    // Floating point, two channels.
    for half in [3u16, 2] {
        to.write_all(&half.to_le_bytes())?;
    }
    to.write_all(&rate.to_le_bytes())?;
    to.write_all(&(rate * 8).to_le_bytes())?;
    for half in [8u16, 32] {
        to.write_all(&half.to_le_bytes())?;
    }
    to.write_all(b"data")?;
    to.write_all(&size.to_le_bytes())?;
    for sample in sound.iter().flatten() {
        to.write_all(&sample.to_le_bytes())?;
    }
    to.flush()
}

/// A file of ours. Somebody may have put another WAV file in its place, so the usual forms are read as well.
pub fn load(folder: &Path, name: &str) -> io::Result<(Vec<[f32; 2]>, u32)> {
    let odd = || io::Error::new(io::ErrorKind::InvalidData, "this is no WAV file that can be read");
    if !is_ours(name) {
        return Err(odd());
    }
    let mut all = Vec::new();
    fs::File::open(folder.join(name))?.read_to_end(&mut all)?;
    let number = |at: usize| all.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if all.get(..4) != Some(b"RIFF") || all.get(8..12) != Some(b"WAVE") {
        return Err(odd());
    }
    let (mut at, mut form) = (12, None);
    while let Some(size) = number(at + 4) {
        let from = at + 8;
        let part = &all[from..from.saturating_add(size as usize).min(all.len())];
        match &all[at..at + 4] {
            b"fmt " if part.len() >= 16 => {
                let half = |at: usize| u16::from_le_bytes([part[at], part[at + 1]]);
                // A longer form says what it is further on.
                let kind = if half(0) == 0xFFFE && part.len() >= 26 { half(24) } else { half(0) };
                form = Some((kind, usize::from(half(2)), number(from + 4).ok_or_else(odd)?, usize::from(half(14)) / 8));
            }
            b"data" => {
                let (kind, channels, rate, bytes) = form.ok_or_else(odd)?;
                let sample: fn(&[u8]) -> f32 = match (kind, bytes) {
                    (3, 4) => |b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                    (1, 2) => |b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32_768.0,
                    (1, 3) => |b| i32::from_le_bytes([0, b[0], b[1], b[2]]) as f32 / 2_147_483_648.0,
                    (1, 4) => |b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2_147_483_648.0,
                    _ => return Err(odd()),
                };
                if channels == 0 || !(8_000..=768_000).contains(&rate) {
                    return Err(odd());
                }
                let of = |b: &[u8]| Some(sample(b)).filter(|s| s.is_finite()).unwrap_or(0.0);
                let most = (LONGEST_FILE * rate as f32) as usize;
                let frames = part.chunks_exact(channels * bytes).take(most);
                let sound = frames.map(|f| [of(&f[..bytes]), of(&f[if channels > 1 { bytes..2 * bytes } else { 0..bytes }])]).collect();
                return Ok((sound, rate));
            }
            _ => {}
        }
        at = from + size.next_multiple_of(2) as usize;
    }
    Err(odd())
}

/// Removes recordings that no file in `state` has named for a month. Undo, a saved
/// workspace and a patch that was put aside may all need one again.
pub fn tidy(state: &Path, folder: &Path) -> io::Result<()> {
    let mut texts = Vec::new();
    for place in [state.to_path_buf(), state.join("saved")] {
        let Ok(entries) = fs::read_dir(place) else { continue };
        for path in entries.flatten().map(|entry| entry.path()).filter(|path| path.is_file()) {
            // One that can't be read may name any of them.
            texts.push(String::from_utf8_lossy(&fs::read(path)?).into_owned());
        }
    }
    let now = SystemTime::now();
    let files: HashSet<PathBuf> = fs::read_dir(folder)?.flatten().map(|entry| entry.path()).collect();
    for path in files {
        let Some(name) = path.file_name().and_then(|name| name.to_str()).filter(|name| is_ours(name)) else { continue };
        if texts.iter().any(|text| text.contains(name)) {
            let _ = fs::File::options().append(true).open(&path).and_then(|file| file.set_modified(now));
        } else if fs::metadata(&path)?.modified()?.elapsed().is_ok_and(|age| age > KEPT) {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    fn dice(seed: &mut u32) -> f32 {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 17;
        *seed ^= *seed << 5;
        *seed as f32 / u32::MAX as f32 * 2.0 - 1.0
    }
    /// A drum at each of these seconds: a low one, a noisy one, or a short quiet one.
    fn drums(seconds: f32, hits: &[(f32, char)]) -> Vec<[f32; 2]> {
        let mut seed = 7;
        let mut sound = vec![[0.0f32; 2]; (seconds * RATE as f32) as usize];
        for &(at, which) in hits {
            let from = (at * RATE as f32) as usize;
            for (i, to) in sound[from..].iter_mut().enumerate().take(RATE as usize / 2) {
                let t = i as f32 / RATE as f32;
                let s = match which {
                    'k' => (TAU * (50.0 * t + 6.0 * (1.0 - (-t * 30.0).exp()))).sin() * (-t * 9.0).exp() * 0.9,
                    's' => (dice(&mut seed) * 0.5 + (TAU * 190.0 * t).sin() * 0.3) * (-t * 16.0).exp(),
                    _ => dice(&mut seed) * 0.15 * (-t * 60.0).exp(),
                };
                to[0] += s;
                to[1] += s * 0.8;
            }
        }
        sound
    }

    #[test]
    fn every_drum_is_found_where_it_begins() {
        let beat: Vec<_> = (0..16).map(|i| (0.1 + i as f32 * 0.125, ['k', 'h', 's', 'h'][i % 4])).collect();
        let sound = drums(2.4, &beat);
        let found = hits(&sound, RATE);
        let places: Vec<f32> = found.iter().map(|(at, _)| at * 2.4).collect();
        assert_eq!(found.len(), beat.len(), "{places:?}");
        for ((at, _), place) in beat.iter().zip(&places) {
            assert!((place - at).abs() < 0.003, "{place} for {at}");
        }
        // The quiet ones stand out less than the loud ones.
        let of = |k: usize| found.iter().skip(k).step_by(4).map(|f| f.1).sum::<f32>() / 4.0;
        assert!(of(1) < of(0) && of(1) < of(2), "{} {} {}", of(0), of(1), of(2));
    }

    #[test]
    fn nothing_is_found_in_a_held_tone_or_in_silence() {
        let tone: Vec<_> = (0..RATE * 2).map(|i| [0.5 * (TAU * 220.0 * i as f32 / RATE as f32).sin(); 2]).collect();
        let found = hits(&tone, RATE);
        assert!(found.len() <= 1 && found.iter().all(|f| f.0 < 0.01), "{found:?}");
        assert!(hits(&vec![[0.0; 2]; 96_000], RATE).is_empty());
        assert!(hits(&[], RATE).is_empty());
    }

    #[test]
    fn what_comes_before_the_first_hit_is_a_piece_unless_it_is_silent() {
        let quiet = hits(&drums(1.0, &[(0.4, 'k')]), RATE);
        assert_eq!(quiet.len(), 1);
        let mut sound = drums(1.0, &[(0.4, 's')]);
        for (i, s) in sound.iter_mut().enumerate() {
            let fades = (i as f32 / 4800.0).min(1.0);
            s[0] += 0.1 * fades * (i as f32 * 0.03).sin();
        }
        assert_eq!(hits(&sound, RATE).first().map(|f| f.0), Some(0.0));
    }

    #[test]
    fn files_come_back_as_they_were() {
        let state = std::env::temp_dir().join(format!("livepatch-samples-{}", std::process::id()));
        let _ = fs::remove_dir_all(&state);
        let folder = state.join("samples");
        let sound = drums(0.5, &[(0.1, 's')]);
        let name = store(&folder, "../Amen: break.wav", &sound, 44_100).unwrap();
        assert!(name.starts_with("Amen break wav-"), "{name}");
        assert_eq!(load(&folder, &name).unwrap(), (sound.clone(), 44_100));
        assert_eq!(store(&folder, "../Amen: break.wav", &sound, 44_100).unwrap(), name);
        assert!(load(&folder, "../patch.json").is_err() && load(&folder, "none.wav").is_err());
        fs::write(folder.join("bad.wav"), b"RIFF\xff\xff\xff\xffWAVEdata\xff\xff\xff\xff").unwrap();
        assert!(load(&folder, "bad.wav").is_err());

        // A month later, only what something names is left.
        let old = store(&folder, "Old", &sound[..100], 48_000).unwrap();
        let young = store(&folder, "Young", &sound[..200], 48_000).unwrap();
        for file in [&name, &old] {
            let file = fs::File::options().append(true).open(folder.join(file)).unwrap();
            file.set_modified(SystemTime::now() - KEPT - Duration::from_secs(60)).unwrap();
        }
        fs::write(state.join("patch.json"), format!("{{\"sample\": \"{name}\"}}")).unwrap();
        tidy(&state, &folder).unwrap();
        assert!(folder.join(&name).exists() && folder.join(&young).exists() && !folder.join(&old).exists());
        fs::remove_dir_all(&state).unwrap();
    }

    #[test]
    fn what_a_window_sends_is_read() {
        let mut content = Vec::new();
        for number in [7u32, 48_000, 2] {
            content.extend(number.to_le_bytes());
        }
        content.extend(b"Hi");
        for sample in [0.5f32, -0.5, f32::NAN, 1.0] {
            content.extend(sample.to_le_bytes());
        }
        let sent = Sent::read(&content).unwrap();
        assert_eq!((sent.request, sent.rate, sent.name.as_str(), sent.sound), (7, 48_000, "Hi", vec![[0.5, -0.5], [0.0, 1.0]]));
        content[8] = 255;
        content[11] = 255;
        assert!(Sent::read(&content).is_none() && Sent::read(&[1, 2]).is_none());
    }
}
