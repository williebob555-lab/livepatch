//! The patch document and everything the interface and the sound core say to
//! each other. Types only, no behaviour.
//!
//! `packages/protocol/src/generated.ts` is written from this crate by
//! `cargo run -p lp-protocol --example typescript`. A test fails when it is stale.
//!
//! See `docs/next/architecture.md` for how the messages are used.

pub mod catalog;
pub mod message;
pub mod patch;
pub mod typescript;
pub mod wire;

pub use catalog::*;
pub use message::*;
pub use patch::*;

/// Raised whenever an older interface could not talk to this core any more.
pub const PROTOCOL: u32 = 3;
