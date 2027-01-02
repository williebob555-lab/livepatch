//! What the blocks that make or change notes have in common.

use lp_graph::{AtomicF32, Midi, Outputs};

/// So many notes at once are shown.
pub const SHOWN: usize = 16;
/// The note of middle C.
pub const MIDDLE: f32 = 60.0;

/// The notes that a block has sent on, so that each of them ends. One that was
/// begun twice sounds until it was ended twice.
pub struct Sent {
    /// For each channel and note.
    count: [[u8; 128]; 16],
    velocity: [u8; 128],
}

impl Default for Sent {
    fn default() -> Self {
        Self { count: [[0; 128]; 16], velocity: [0; 128] }
    }
}

impl Sent {
    pub fn on(&mut self, outputs: &mut Outputs, at: u32, channel: u8, note: u8, velocity: u8) {
        let (channel, note) = (channel & 15, note & 127);
        let count = &mut self.count[channel as usize][note as usize];
        *count = count.saturating_add(1);
        self.velocity[note as usize] = velocity.clamp(1, 127);
        outputs.send(0, Midi { at, bytes: [0x90 | channel, note, velocity.clamp(1, 127)] });
    }
    pub fn off(&mut self, outputs: &mut Outputs, at: u32, channel: u8, note: u8) {
        let (channel, note) = (channel & 15, note & 127);
        let count = &mut self.count[channel as usize][note as usize];
        if *count == 0 {
            return;
        }
        *count -= 1;
        if *count == 0 {
            outputs.send(0, Midi { at, bytes: [0x80 | channel, note, 0] });
        }
    }
    /// Ends all of them.
    pub fn quiet(&mut self, outputs: &mut Outputs, at: u32) {
        for (channel, notes) in self.count.iter_mut().enumerate() {
            for (note, count) in notes.iter_mut().enumerate().filter(|(_, count)| **count > 0) {
                *count = 0;
                outputs.send(0, Midi { at, bytes: [0x80 | channel as u8, note as u8, 0] });
            }
        }
    }
    /// The notes that sound, from low to high, each with its velocity from 0 to 1. The rest is -1.
    pub fn show(&self, to: &[AtomicF32]) {
        let sounds = (0..128).filter(|&note| self.count.iter().any(|c| c[note] > 0));
        let mut all = sounds.map(|note| (note as f32, f32::from(self.velocity[note]) / 127.0));
        for to in to.as_chunks::<2>().0 {
            let (note, velocity) = all.next().unwrap_or((-1.0, 0.0));
            to[0].store(note);
            to[1].store(velocity);
        }
    }
}

/// What a message does to notes.
pub enum Told {
    On { channel: u8, note: u8, velocity: u8 },
    Off { channel: u8, note: u8 },
    /// Every key is up.
    Quiet,
    /// Something else, such as a wheel.
    Other,
}

pub fn told([status, first, second]: [u8; 3]) -> Told {
    let (channel, note) = (status & 15, first & 127);
    match status & 0xF0 {
        0x90 if second > 0 => Told::On { channel, note, velocity: second & 127 },
        0x80 | 0x90 => Told::Off { channel, note },
        0xB0 if matches!(first, 120 | 123) => Told::Quiet,
        _ => Told::Other,
    }
}
