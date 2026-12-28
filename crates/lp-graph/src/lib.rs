//! The audio graph. No I/O, threads or clocks: [`Renderer::process`] is called
//! once per cycle by whoever has the samples.
//!
//! ```text
//! Graph (control thread) ──plans──► Renderer (audio thread)
//!        ◄──────────── used plans, so that they are freed here
//! ```
//!
//! A change of the patch becomes a new plan. The audio thread takes it over
//! between two cycles, moves the state of everything that stays, and fades what
//! comes and goes. See `docs/next/architecture.md`, "Rules of the core".

mod graph;
mod params;
mod plan;
mod processor;
mod render;

pub use graph::{Edge, End, Graph, GraphError, Layout, Node, What, Wiring};
pub use processor::{Effect, Inputs, Io, Outputs, Processor, Value, Values};
pub use render::Renderer;

/// Frames that are computed at once. Parameters and CV move in steps of this
/// length, with a straight line in between.
pub const CHUNK: usize = 32;
/// Cables carry at most this many channels.
pub const MAX_CHANNELS: usize = 64;
/// How long anything that comes or goes takes to do so.
pub const FADE_SECONDS: f32 = 0.005;
