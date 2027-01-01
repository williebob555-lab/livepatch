//! Framing on the socket, the same in both directions: the length of what
//! follows as u32, one byte that says what it is, then the content. All
//! numbers are little-endian.

use std::io::{self, Read, Write};
use std::path::PathBuf;

/// UTF-8 JSON: a request, a reply or an event.
pub const JSON: u8 = 0;
/// u32 id of the layout, f32 share of the cycle that the sound needed, then
/// one f32 per number in the layout.
pub const LEVELS: u8 = 1;

/// A recording from a window, for a Sampler: u32 id of the request, u32 samples per
/// second, u32 length of its name, the name in UTF-8, then f32 left and right in turn.
/// Answered with [`crate::Answer::Sampled`], like any request.
pub const SAMPLE: u8 = 2;

/// Above five minutes of sound. More means that the other side is confused.
pub const MAX_FRAME: u32 = 128 << 20;

/// Where the core listens.
pub fn socket() -> Option<PathBuf> {
    let from = |variable| std::env::var_os(variable).filter(|v| !v.is_empty()).map(PathBuf::from);
    from("LIVEPATCH_SOCKET").or_else(|| Some(from("XDG_RUNTIME_DIR")?.join("livepatch/core.sock")))
}

pub fn frame(kind: u8, content: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + content.len());
    out.extend_from_slice(&(content.len() as u32 + 1).to_le_bytes());
    out.push(kind);
    out.extend_from_slice(content);
    out
}

pub fn write(to: &mut impl Write, kind: u8, content: &[u8]) -> io::Result<()> {
    to.write_all(&frame(kind, content))
}

/// `None` when the other side has closed the connection.
pub fn read(from: &mut impl Read) -> io::Result<Option<(u8, Vec<u8>)>> {
    let mut length = [0; 4];
    match from.read_exact(&mut length) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        other => other?,
    }
    let length = u32::from_le_bytes(length);
    if length == 0 || length > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame of an impossible length"));
    }
    let mut kind = [0];
    from.read_exact(&mut kind)?;
    let mut content = vec![0; length as usize - 1];
    from.read_exact(&mut content)?;
    Ok(Some((kind[0], content)))
}
