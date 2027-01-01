use crate::params::{AtomicF32, Swing, Way};
use crate::plan::{Amount, Late, Plan, PlanEdge, PlanNode, Work};
use crate::processor::{Io, Midi, Place, push};
use crate::{CHUNK, FADE_SECONDS, LOOP_CEILING, LOOP_DELAY};
use rtrb::{Consumer, Producer};
use std::ptr;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicU32, AtomicU64, Ordering::*};

/// How fast a parameter follows the knob.
const GLIDE_SECONDS: f32 = 0.008;

/// What the audio thread and the control thread tell each other.
#[derive(Debug, Default)]
pub struct Shared {
    /// The plan that the audio thread is to take next, or null. Whoever swaps it
    /// out owns it.
    pub next: AtomicPtr<Plan>,
    /// The newest plan that has finished fading.
    pub settled: AtomicU64,
    pub cycles: AtomicU64,
    pub rate: AtomicU32,
    /// Samples in a cycle.
    pub frames: AtomicU32,
    /// Measuring costs time, so it is done only while somebody looks.
    pub metering: AtomicBool,
}

impl Shared {
    /// Puts `plan` there, or nothing. Returns the one that nobody has taken.
    pub fn exchange(&self, plan: Option<Box<Plan>>) -> Option<Box<Plan>> {
        let old = self.next.swap(plan.map_or(ptr::null_mut(), Box::into_raw), AcqRel);
        // SAFETY: only this function puts anything there, and what the swap
        // returns, nobody else can get.
        (!old.is_null()).then(|| unsafe { Box::from_raw(old) })
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        self.exchange(None);
    }
}

/// Belongs to the audio thread.
pub struct Renderer {
    pub(crate) plan: Box<Plan>,
    pub(crate) used: Producer<Box<Plan>>,
    pub(crate) shared: Arc<Shared>,
    /// From [`crate::Graph::play`].
    pub(crate) played: Consumer<(usize, Midi)>,
    /// Messages of this cycle with their port.
    pub(crate) arrived: Vec<(usize, Midi)>,
    pub(crate) leaving: Vec<(usize, Midi)>,
}

impl Renderer {
    /// A message for the next cycle, at the frame where it belongs. In the order
    /// of time for each port.
    pub fn midi_arrives(&mut self, port: usize, message: Midi) {
        if self.arrived.len() < self.arrived.capacity() {
            self.arrived.push((port, message));
        }
    }

    /// Everything that the last cycle sends out, with the port, in the order of
    /// time for each port.
    pub fn midi_leaves(&self) -> &[(usize, Midi)] {
        &self.leaving
    }

    /// One cycle. Never allocates, locks or waits.
    ///
    /// # Safety
    /// Every pointer is null or good for `frames` samples. Null stands for a
    /// channel that is not connected to anything. Inputs and outputs do not overlap.
    pub unsafe fn process(
        &mut self,
        frames: usize,
        rate: u32,
        inputs: &[*const f32],
        outputs: &[*mut f32],
    ) {
        let _quick = QuickFloats::new();
        self.shared.rate.store(rate, Relaxed);
        self.shared.frames.store(frames as u32, Relaxed);
        self.take_plan();
        while let Ok((port, message)) = self.played.pop() {
            self.midi_arrives(port, message);
        }
        for &output in outputs {
            if !output.is_null() {
                // SAFETY: promised by the caller.
                unsafe { std::slice::from_raw_parts_mut(output, frames) }.fill(0.0);
            }
        }
        let metering = self.shared.metering.load(Relaxed);
        let plan = &mut *self.plan;
        self.leaving.clear();
        let mut at = 0;
        while at < frames {
            let n = CHUNK.min(frames - at);
            // SAFETY: as above, and `at + n <= frames`.
            unsafe { chunk(plan, at, n, rate as f32, inputs, outputs, metering, &self.arrived, &mut self.leaving) };
            at += n;
        }
        if metering {
            for node in plan.nodes.iter().filter(|node| !node.trace.is_empty()) {
                if let Work::Effect { processor: Some(processor), .. } = &node.work {
                    processor.trace(&node.trace);
                }
            }
        }
        self.arrived.clear();
        if plan.edges.iter().all(|e| e.gain == e.gain_to) {
            self.shared.settled.store(plan.serial, Release);
        }
        self.shared.cycles.fetch_add(1, Release);
    }

    fn take_plan(&mut self) {
        // Without room for the one that is replaced, the next has to wait.
        if self.used.slots() == 0 {
            return;
        }
        let Some(mut next) = self.shared.exchange(None) else { return };
        for &(new, old) in &next.kept_nodes {
            let (new, old) = (&mut next.nodes[new], &mut self.plan.nodes[old]);
            std::mem::swap(&mut new.work, &mut old.work);
            for (new, old) in new.params.iter_mut().zip(&old.params) {
                new.travel = old.travel;
                new.way = old.way;
                new.moved = old.moved;
            }
            new.values.copy_from_slice(&old.values);
        }
        for &(new, old) in &next.kept_edges {
            let (new, old) = (&mut next.edges[new], &mut self.plan.edges[old]);
            new.gain = old.gain;
            if let (Some(new), Some(old)) = (&mut new.amount, &old.amount) {
                new.now = old.now;
            }
            if let (Some(new), Some(old)) = (&mut new.late, &mut old.late) {
                std::mem::swap(&mut new.ring, &mut old.ring);
                new.at = old.at;
                new.empty = old.empty;
            }
        }
        let used = std::mem::replace(&mut self.plan, next);
        if let Err(rtrb::PushError::Full(used)) = self.used.push(used) {
            std::mem::forget(used);
        }
    }
}

#[allow(clippy::too_many_arguments, reason = "all of a cycle, and called from one place")]
unsafe fn chunk(
    plan: &mut Plan,
    at: usize,
    n: usize,
    rate: f32,
    inputs: &[*const f32],
    outputs: &[*mut f32],
    metering: bool,
    arrived: &[(usize, Midi)],
    leaving: &mut Vec<(usize, Midi)>,
) {
    let fade = n as f32 / (FADE_SECONDS * rate);
    let glide = 1.0 - (-(n as f32) / (GLIDE_SECONDS * rate)).exp();
    let Plan { nodes, edges, memory, taps, midi, late, .. } = plan;
    for &edge in &*late {
        arrive(memory, &edges[edge], n);
    }
    for node in nodes {
        collect_midi(node, midi, metering);
        for (place, range) in node.inputs.iter().zip(&node.input_edges) {
            for channel in 0..place.width {
                memory[place.at + channel * CHUNK..][..n].fill(0.0);
            }
            for edge in &mut edges[range.clone()] {
                mix(memory, edge, *place, n, fade, metering);
            }
        }
        params(node, edges, memory, n, fade, glide, n as f32 / rate, metering);
        match &mut node.work {
            Work::Capture { first, open } => {
                let place = node.outputs[0];
                let connected = (0..place.width)
                    .any(|channel| inputs.get(*first + channel).is_some_and(|from| !from.is_null()));
                let start = if connected { *open } else { 0.0 };
                *open = if connected { (start + fade).min(1.0) } else { 0.0 };
                let step = (*open - start) / n as f32;
                for channel in 0..place.width {
                    let to = &mut memory[place.at + channel * CHUNK..][..n];
                    match inputs.get(*first + channel) {
                        // SAFETY: promised by the caller of `process`.
                        Some(from) if !from.is_null() => to.copy_from_slice(unsafe {
                            std::slice::from_raw_parts(from.add(at), n)
                        }),
                        _ => to.fill(0.0),
                    }
                    if step != 0.0 {
                        for (i, sample) in to.iter_mut().enumerate() {
                            *sample *= start + step * (i + 1) as f32;
                        }
                    }
                }
            }
            Work::Playback { first, open } => {
                let place = node.inputs[0];
                let connected = (0..place.width)
                    .any(|channel| outputs.get(*first + channel).is_some_and(|to| !to.is_null()));
                let start = if connected { *open } else { 0.0 };
                *open = if connected { (start + fade).min(1.0) } else { 0.0 };
                let step = (*open - start) / n as f32;
                for channel in 0..place.width {
                    let Some(to) = outputs.get(*first + channel) else { continue };
                    if to.is_null() {
                        continue;
                    }
                    let from = &memory[place.at + channel * CHUNK..][..n];
                    // SAFETY: promised by the caller of `process`.
                    let to = unsafe { std::slice::from_raw_parts_mut(to.add(at), n) };
                    for (i, (to, from)) in to.iter_mut().zip(from).enumerate() {
                        // An effect that has gone wrong must not reach a speaker
                        // or a recording as anything but silence.
                        *to = if from.is_finite() { from * (start + step * (i + 1) as f32) } else { 0.0 };
                    }
                }
            }
            Work::MidiIn { port } => {
                let to = &mut midi[node.midi.outputs.start];
                for (_, message) in arrived.iter().filter(|(p, m)| p == port && (at..at + n).contains(&(m.at as usize))) {
                    push(to, Midi { at: message.at - at as u32, ..*message });
                }
            }
            Work::MidiOut { port } => {
                for message in &midi[node.midi.inputs.start] {
                    if leaving.len() < leaving.capacity() {
                        leaving.push((*port, Midi { at: message.at + at as u32, ..*message }));
                    }
                }
            }
            Work::Effect { processor: Some(processor), engaged } => {
                let steered = node.params.iter().any(|p| !p.edges.is_empty());
                let rests = processor.is_off(&node.values) || !steered && processor.is_neutral(&node.values);
                if metering {
                    node.reading.store(if rests { f32::NAN } else { processor.reading() });
                }
                // What is new begins at once as it should be. The cables behind
                // it fade it in.
                let from = engaged.unwrap_or(if rests { 0.0 } else { 1.0 });
                if rests && from == 0.0 {
                    *engaged = Some(0.0);
                    if let (Some(&from), Some(&to)) = (node.inputs.first(), node.outputs.first()) {
                        copy(memory, from, to, n);
                    }
                    // The others would stay at their last sample, and a gate open for ever.
                    for to in node.outputs.iter().skip(1) {
                        for channel in 0..to.width {
                            memory[to.at + channel * CHUNK..][..n].fill(0.0);
                        }
                    }
                    let (inputs, outputs) = midi.split_at_mut(node.midi.outputs.start);
                    if let (Some(from), Some(to)) = (inputs[node.midi.inputs.clone()].first(), outputs.first_mut())
                        && !node.midi.outputs.is_empty() {
                            to.extend_from_slice(from);
                        }
                    continue;
                }
                if from == 0.0 {
                    processor.reset();
                }
                let (midi_in, midi_out) = midi.split_at_mut(node.midi.outputs.start);
                let mut io = Io {
                    memory: memory.as_mut_ptr(),
                    inputs: &node.inputs,
                    cables: &node.input_edges,
                    outputs: &node.outputs,
                    wired: &node.output_wired,
                    frames: n,
                    midi_in: &midi_in[node.midi.inputs.clone()],
                    midi_out: &mut midi_out[..node.midi.outputs.len()],
                };
                processor.process(&mut io, &node.values);
                let to = if rests { (from - fade).max(0.0) } else { (from + fade).min(1.0) };
                *engaged = Some(to);
                if (from < 1.0 || to < 1.0)
                    && let (Some(&dry), Some(&wet)) = (node.inputs.first(), node.outputs.first()) {
                        blend(memory, dry, wet, n, from, to);
                    }
            }
            Work::Effect { processor: None, .. } => {}
        }
    }
    for &edge in &*late {
        if let Some(late) = &mut edges[edge].late {
            depart(memory, late, n);
        }
    }
    if metering {
        for tap in taps {
            measure(memory, tap.from, &tap.meter, n);
        }
    }
}

/// Puts what went into a late cable some time ago where its end looks for it.
fn arrive(memory: &mut [f32], edge: &PlanEdge, n: usize) {
    let Some(late) = &edge.late else { return };
    let length = 2 * LOOP_DELAY;
    for (channel, ring) in late.ring.chunks_exact(length).enumerate() {
        let to = &mut memory[edge.from.at + channel * CHUNK..][..n];
        for (i, to) in to.iter_mut().enumerate() {
            *to = ring[(late.at + LOOP_DELAY + i) % length];
        }
    }
}

/// Takes in what the source of a late cable has just computed.
fn depart(memory: &[f32], late: &mut Late, n: usize) {
    let length = 2 * LOOP_DELAY;
    for (channel, ring) in late.ring.chunks_exact_mut(length).enumerate() {
        let from = &memory[late.from.at + channel * CHUNK..][..n];
        for (i, from) in from.iter().enumerate() {
            // One broken sample would otherwise stay in the loop for ever.
            let sample = if from.is_finite() { from.clamp(-LOOP_CEILING, LOOP_CEILING) } else { 0.0 };
            ring[(late.at + i) % length] = sample;
        }
    }
    late.at = (late.at + n) % length;
    late.empty = late.empty.saturating_sub(n);
}

/// Everything that arrives at a node's MIDI jacks in this chunk.
fn collect_midi(node: &mut PlanNode, midi: &mut [Vec<Midi>], metering: bool) {
    let places = &mut node.midi;
    for jack in &mut midi[places.inputs.start..places.outputs.end] {
        jack.clear();
    }
    for input in places.release.drain(..) {
        for channel in 0..16 {
            // The pedal up, and all notes off.
            for controller in [64, 123] {
                push(&mut midi[input], Midi { at: 0, bytes: [0xB0 | channel, controller, 0] });
            }
        }
    }
    for &(from, to, ref swing) in &places.edges {
        // What a node gets comes from nodes before it.
        let (before, here) = midi.split_at_mut(places.inputs.start);
        for &message in &before[from] {
            push(&mut here[to - places.inputs.start], message);
        }
        if metering && !before[from].is_empty() {
            swing.add(0.0, 1.0);
        }
    }
}

/// Adds one cable to an input.
fn mix(memory: &mut [f32], edge: &mut PlanEdge, to: Place, n: usize, fade: f32, metering: bool) {
    let from = edge.from;
    if metering {
        measure(memory, edge.from, &edge.meter, n);
        sway(memory, edge.from, &edge.swing, n);
    }
    let start = edge.gain;
    fade_on(edge, fade);
    if start == 0.0 && edge.gain == 0.0 {
        return;
    }
    let scale = if to.width == 1 { 1.0 / from.width as f32 } else { 1.0 };
    let count = if to.width == 1 || from.width == 1 { from.width.max(to.width) } else { from.width.min(to.width) };
    let (first, step) = (start * scale, (edge.gain - start) * scale / n as f32);
    for channel in 0..count {
        let source = from.at + if from.width == 1 { 0 } else { channel } * CHUNK;
        let target = to.at + if to.width == 1 { 0 } else { channel } * CHUNK;
        let (source, target) = apart(memory, source, target, n);
        if step == 0.0 {
            for (t, s) in target.iter_mut().zip(source) {
                *t += s * first;
            }
        } else {
            for (i, (t, s)) in target.iter_mut().zip(source).enumerate() {
                *t += s * (first + step * (i + 1) as f32);
            }
        }
    }
}

#[allow(clippy::too_many_arguments, reason = "called from one place")]
fn params(
    node: &mut PlanNode,
    edges: &mut [PlanEdge],
    memory: &[f32],
    n: usize,
    fade: f32,
    glide: f32,
    seconds: f32,
    metering: bool,
) {
    for (param, value) in node.params.iter_mut().zip(&mut node.values) {
        let to = param.shared.target.load();
        if param.way.to != to {
            param.way = Way::begin(param.travel, to);
        }
        let target = to.0;
        if param.travel == target {
        } else if let Some(travel) = param.way.after(seconds) {
            param.travel = travel;
        } else {
            param.travel += (target - param.travel) * glide;
            if (target - param.travel).abs() < 1e-5 {
                param.travel = target;
            }
        }
        let mut moved = param.travel;
        for edge in &mut edges[param.edges.clone()] {
            if metering {
                measure(memory, edge.from, &edge.meter, n);
                sway(memory, edge.from, &edge.swing, n);
            }
            fade_on(edge, fade);
            // A wide CV cable steers with its first channel.
            let cv = memory[edge.from.at + n - 1];
            if let Some(Amount { target, now }) = &mut edge.amount {
                let target = target.load();
                now.amount += (target.amount - now.amount) * glide;
                now.lowest = follow(now.lowest, target.lowest, glide);
                now.highest = follow(now.highest, target.highest, glide);
                if cv.is_finite() {
                    let alone = (param.travel + cv * now.amount).max(now.lowest).min(now.highest);
                    moved += (alone - param.travel) * edge.gain;
                }
            }
        }
        moved = moved.clamp(0.0, 1.0);
        value.from = value.to;
        if moved != param.moved {
            param.moved = moved;
            value.to = param.range.value(moved);
            param.shared.shown.store(moved);
        }
    }
}

/// A limit that comes or goes does so at once, because none is infinitely far.
fn follow(now: f32, target: f32, glide: f32) -> f32 {
    if now.is_finite() && target.is_finite() { now + (target - now) * glide } else { target }
}

fn measure(memory: &[f32], from: Place, meters: &[AtomicF32], n: usize) {
    for (channel, meter) in meters.iter().enumerate().take(from.width) {
        let samples = &memory[from.at + channel * CHUNK..][..n];
        let peak = samples.iter().fold(0.0f32, |peak, s| peak.max(s.abs()));
        if peak > meter.load() {
            AtomicF32::store(meter, peak);
        }
    }
}

/// How far the sound in a cable goes to both sides, in any of its channels.
fn sway(memory: &[f32], from: Place, swing: &Swing, n: usize) {
    for channel in 0..from.width {
        let samples = &memory[from.at + channel * CHUNK..][..n];
        let (low, high) = samples.iter().fold((f32::INFINITY, f32::NEG_INFINITY), |(low, high), &s| (low.min(s), high.max(s)));
        swing.add(low, high);
    }
}

fn fade_on(edge: &mut PlanEdge, step: f32) {
    if edge.late.as_ref().is_none_or(|late| late.empty == 0) {
        edge.gain = approach(edge.gain, edge.gain_to, step);
    }
}

fn approach(from: f32, to: f32, step: f32) -> f32 {
    if from < to { (from + step).min(to) } else { (from - step).max(to) }
}

fn copy(memory: &mut [f32], from: Place, to: Place, n: usize) {
    for channel in 0..to.width {
        let (from, to) = apart(memory, from.at + channel.min(from.width - 1) * CHUNK, to.at + channel * CHUNK, n);
        to.copy_from_slice(from);
    }
}

/// Fades between what went into an effect and what came out.
fn blend(memory: &mut [f32], dry: Place, wet: Place, n: usize, from: f32, to: f32) {
    let step = (to - from) / n as f32;
    for channel in 0..wet.width {
        let (dry, wet) = apart(memory, dry.at + channel.min(dry.width - 1) * CHUNK, wet.at + channel * CHUNK, n);
        for (i, (w, d)) in wet.iter_mut().zip(dry).enumerate() {
            let share = from + step * (i + 1) as f32;
            *w = d + (*w - d) * share;
        }
    }
}

/// Two different stretches of the memory.
fn apart(memory: &mut [f32], read: usize, write: usize, n: usize) -> (&[f32], &mut [f32]) {
    if read < write {
        let (low, high) = memory.split_at_mut(write);
        (&low[read..read + n], &mut high[..n])
    } else {
        let (low, high) = memory.split_at_mut(read);
        (&high[..n], &mut low[write..write + n])
    }
}

/// Numbers so small that they are slow to compute count as zero. Without this,
/// the end of an echo costs a hundred times more than the echo.
struct QuickFloats {
    #[cfg(target_arch = "x86_64")]
    before: u32,
}

impl QuickFloats {
    #[cfg(target_arch = "x86_64")]
    #[allow(deprecated)]
    fn new() -> Self {
        use std::arch::x86_64::{_mm_getcsr, _mm_setcsr};
        // SAFETY: SSE is part of x86-64. Flush-to-zero and denormals-are-zero.
        unsafe {
            let before = _mm_getcsr();
            _mm_setcsr(before | 0x8040);
            Self { before }
        }
    }
    #[cfg(not(target_arch = "x86_64"))]
    fn new() -> Self {
        Self {}
    }
}

#[cfg(target_arch = "x86_64")]
impl Drop for QuickFloats {
    #[allow(deprecated)]
    fn drop(&mut self) {
        // SAFETY: puts back what was there.
        unsafe { std::arch::x86_64::_mm_setcsr(self.before) }
    }
}
