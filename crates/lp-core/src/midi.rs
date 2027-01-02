//! Keyboards: what arrives at our MIDI ports, and which blocks hear which.

use libspa_sys::{SPA_TYPE_Sequence, spa_pod, spa_pod_control, spa_pod_sequence_body};
use lp_graph::Midi;
use lp_protocol::Block;

pub const MIDI_IN: &str = "midi-in";
/// Its jack for a cable, which takes the place of its keyboard.
pub const MIDI_JACK: &str = "midi";
/// So many keyboards can be told apart. One that is not connected costs nothing.
pub const KEYBOARD_PORTS: usize = 8;

/// The keyboard that a block listens to, empty for any.
pub fn keyboard_of(block: &Block) -> &str {
    block.config.get("keyboard").and_then(|v| v.as_str()).unwrap_or_default()
}

/// A keyboard on the bench, which is played with [`lp_protocol::Command::Play`].
pub const KEYBOARD: &str = "keyboard";

/// What apps play into LivePatch, as the `keyboard` of a block. It is no port of our node, see [`crate::seq`].
pub const APPS: &str = "livepatch:apps";
/// The port of the graph for it.
pub const APPS_PORT: usize = usize::MAX >> 1;
/// A Clock with this `keyboard` listens to nobody.
pub const NOBODY: &str = "livepatch:nobody";

/// The port of the graph where a keyboard on the bench is heard. It depends on
/// nothing but the block, so its keys stay down when others come and go.
pub fn port_of(block: &str) -> usize {
    let hash = block.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    // Never one of the ports of our node.
    hash as usize | 1 << 63
}

/// What a keyboard sends to let go of everything.
pub const LET_GO: [[u8; 3]; 2] = [[0xB0, 64, 0], [0xB0, 123, 0]];

// From spa/control/control.h. Older headers do not know the last.
const CONTROL_MIDI: u32 = 2;
const CONTROL_UMP: u32 = 4;

/// Every message in a buffer of a MIDI port, with its frame. Never allocates.
///
/// Since PipeWire 1.4 the messages come as packets of 32 bits (UMP), before that
/// as the bytes that go through the cable.
pub fn read(buffer: &[u8], mut each: impl FnMut(Midi)) {
    const HEAD: usize = size_of::<spa_pod>() + size_of::<spa_pod_sequence_body>();
    const CONTROL: usize = size_of::<spa_pod_control>();
    let number = |at: usize| buffer.get(at..at + 4).map(|b| u32::from_ne_bytes([b[0], b[1], b[2], b[3]]));
    let (Some(size), Some(kind)) = (number(0), number(4)) else { return };
    if kind != SPA_TYPE_Sequence {
        return;
    }
    let end = buffer.len().min(size_of::<spa_pod>().saturating_add(size as usize));
    let mut at = HEAD;
    while at + CONTROL <= end {
        // The frame, the type of control, and a pod: its size and its type.
        let (Some(frame), Some(control), Some(size)) = (number(at), number(at + 4), number(at + 8)) else { return };
        let content = at + CONTROL;
        let Some(data) = content.checked_add(size as usize).filter(|to| *to <= end).map(|to| &buffer[content..to]) else { return };
        let message = match control {
            CONTROL_MIDI => bytes(data),
            CONTROL_UMP => packet(data),
            _ => None,
        };
        if let Some(bytes) = message {
            each(Midi { at: frame, bytes });
        }
        at = content + data.len().next_multiple_of(8);
    }
}

/// What belongs to a channel, and a clock: its ticks, where it starts and stops, and the place in the song.
pub fn bytes(data: &[u8]) -> Option<[u8; 3]> {
    let &status = data.first()?;
    if matches!(status, 0xF8 | 0xFA | 0xFB | 0xFC) {
        return Some([status, 0, 0]);
    }
    if status == 0xF2 {
        return Some([status, *data.get(1)?, *data.get(2)?]);
    }
    let second = data.get(2).copied().unwrap_or(0);
    (0x80..0xF0).contains(&status).then_some([status, *data.get(1)?, second])
}

fn packet(data: &[u8]) -> Option<[u8; 3]> {
    let word = |i: usize| data.get(4 * i..4 * i + 4).map(|b| u32::from_ne_bytes([b[0], b[1], b[2], b[3]]));
    let first = word(0)?;
    let [_, status, a, b] = first.to_be_bytes();
    match first >> 28 {
        // MIDI 1 in a packet, for the whole device or for a channel.
        1 | 2 => bytes(&[status, a, b]),
        // MIDI 2, with finer values than we use.
        4 => {
            let value = word(1)?;
            match status & 0xF0 {
                // A note with no velocity still begins there.
                0x90 => Some([status, a, ((value >> 25) as u8).max(1)]),
                0x80 | 0xA0 => Some([status, a, (value >> 25) as u8]),
                0xB0 => Some([status, a, (value >> 25) as u8]),
                0xD0 => Some([status, (value >> 25) as u8, 0]),
                0xE0 => Some([status, (value >> 18) as u8 & 0x7F, (value >> 25) as u8]),
                _ => None,
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As PipeWire lays it out.
    fn sequence(controls: &[(u32, u32, &[u8])]) -> Vec<u8> {
        let mut body = vec![0; 8];
        for (frame, control, data) in controls {
            for number in [*frame, *control, data.len() as u32, 0] {
                body.extend(number.to_ne_bytes());
            }
            body.extend(*data);
            body.resize(body.len().next_multiple_of(8), 0);
        }
        let mut all = Vec::new();
        all.extend((body.len() as u32).to_ne_bytes());
        all.extend(SPA_TYPE_Sequence.to_ne_bytes());
        all.extend(body);
        all
    }

    fn heard(buffer: &[u8]) -> Vec<(u32, [u8; 3])> {
        let mut all = Vec::new();
        read(buffer, |m| all.push((m.at, m.bytes)));
        all
    }

    fn words(words: &[u32]) -> Vec<u8> {
        words.iter().flat_map(|w| w.to_ne_bytes()).collect()
    }

    #[test]
    fn reads_what_a_keyboard_sends() {
        let old = sequence(&[(3, 2, &[0x90, 60, 100]), (9, 2, &[0xFE]), (9, 2, &[0xF8]), (9, 2, &[0x80, 60, 0])]);
        assert_eq!(heard(&old), [(3, [0x90, 60, 100]), (9, [0xF8, 0, 0]), (9, [0x80, 60, 0])]);
        let clock = sequence(&[(1, 4, &words(&[0x10FA_0000])), (2, 4, &words(&[0x10F2_1002])), (3, 4, &words(&[0x10FE_0000]))]);
        assert_eq!(heard(&clock), [(1, [0xFA, 0, 0]), (2, [0xF2, 0x10, 2])]);
        let new = sequence(&[(5, 4, &words(&[0x2090_3C64])), (6, 4, &words(&[0x40E0_0000, 0x8000_0000])), (7, 4, &words(&[0x4090_3C00, 0]))]);
        assert_eq!(heard(&new), [(5, [0x90, 60, 100]), (6, [0xE0, 0, 64]), (7, [0x90, 60, 1])]);
    }

    #[test]
    fn stops_at_the_end_of_what_is_there() {
        let whole = sequence(&[(3, 2, &[0x90, 60, 100]), (4, 2, &[0x80, 60, 0])]);
        for end in 0..whole.len() {
            assert!(heard(&whole[..end]).len() < 3);
        }
        assert!(heard(&[0xFF; 64]).is_empty());
    }
}
