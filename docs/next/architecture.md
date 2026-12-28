# The new LivePatch: architecture

_Last verified: 2026-12-28._

LivePatch is being rebuilt as a native part of the Linux audio system. This file
fixes the structure and the boundaries, so that the parts can be built side by
side. The app in `src/`, `engine/`, `electron/` and `native/` is the current
Windows version. It stays as it is until the new one can replace it, and the new
one shares no code with it.

What gets built, and in which order, is agreed with Wilson. No block, control or
behaviour is added here because the old version had it.

## Layout

```
crates/                 Rust. Everything that touches sound.
  lp-protocol/          the patch document and all messages. Types only.
  lp-graph/             the audio graph. No I/O, no PipeWire, no threads.
  lp-core/              the service: PipeWire, devices, the document, the socket.
  lp-try/               a plain window and a command to try the core with. Temporary.
packages/               TypeScript. Everything that can be seen.
  protocol/             generated from lp-protocol, and the framing.
  gear/                 draws blocks, controls, connectors and cables on the GPU.
  bench/                the canvas: camera, placing, plugging, selecting.
apps/desktop/           Electron: the window, menus, packaging.
```

Dependencies point one way: `apps/desktop → bench → gear` and
`bench → protocol`. `gear` knows nothing about patches or the core: it is told
what to draw and answers what is under the pointer. `packages/gear`,
`packages/bench` and `apps/desktop` do not exist yet.

## Two programs

```
┌ interface (Electron) ──────┐   socket    ┌ livepatch-core (Rust, systemd user service) ┐
│ draws on the GPU           │◄───────────►│ document ─► graph ─► PipeWire's audio thread │
│ exists only while it is    │  edits ►    │ starts at login, goes on without a window    │
│ open, holds no patch       │  ◄ events   │ saves the patch by itself                    │
└────────────────────────────┘  ◄ levels   └──────────────────────────────────────────────┘
```

- **The core owns the patch.** It has to go on without a window, so the window
  can not be the source of truth. The interface shows a copy, sends edits and
  applies the `edited` events that come back. Two windows then agree by themselves.
- **Closing the window ends the interface completely.** Sound, routing and devices stay.
- **No sample passes through JavaScript.** The interface gets levels, never audio.

## Talking to the core

The socket is `$XDG_RUNTIME_DIR/livepatch/core.sock`. `LIVEPATCH_SOCKET`
overrides it. Frames are described in `crates/lp-protocol/src/wire.rs`, and
`packages/protocol` reads and writes them.

1. `hello` is answered by `welcome` with everything that is needed to draw: the
   catalog, patch, devices, settings, status and the layout of the levels.
2. `edit` applies a list of edits, all or none, and answers with the edits that
   take them back. That is the whole undo system: keep the answers. While a knob
   is turned, send an edit per frame and keep only the first undo.
3. `levels` is answered with one binary frame. Ask again after drawing it. A
   slow window skips frames, and a hidden one that stops asking costs nothing.
   The numbers are the cables, then the meters (strips and mixes), then the
   readings (how much a compressor turns down, whether a gate is open, NaN while
   an effect rests), then where every parameter stands with its CV.
4. Events arrive without being asked for: `edited`, `loaded`, `devices`,
   `status`, `settings`, `layout`.

**The catalog is the only place with ranges, units and defaults.** The interface
generates its controls from it. Values travel in the parameter's own unit, and
`toTravel` / `fromTravel` turn them into the position of a knob.

## The patch

- **A cable carries any number of channels**, as many as its source has. Several
  cables into one jack are mixed. One channel into many goes to all of them, many
  into one are averaged, and otherwise channel goes to channel.
- **Any parameter takes CV.** A cable may end at a jack or at a parameter
  (`{ block, param }`), and `amount` is how far it moves it. No parameter needs a
  jack to be controllable. How a cable reaches a knob on the screen is a question
  for the interface.
- **Strips and modules.** A kind with `strip` has channel strips that can be
  added and removed. A module dropped into it appears in every strip with its own
  values: `strip.a/mod.eq1/low`. The order of `modules` is the order of the sound.
- **One effect, two forms.** A pedal on the canvas and a module in a strip are
  the same kind, with the same code (`asBlock`, `asModule`). Its parameter `on`
  switches it off, in a mixer for each channel.
- **Blocks inside blocks.** All blocks are in one flat list, and `within` names
  the group a block lies in. The jacks of a group are blocks in it (`group-in`,
  `group-out` and the same for MIDI), so they have a place and a name there. A
  group computes nothing. A CV cable may go from anywhere right to a parameter
  inside, but a jack is only reached from its own level.
- **Feedback is allowed.** In every circle one cable arrives 32 frames late
  (`LOOP_DELAY`), whatever the buffer size, so a patch sounds the same on every
  machine. `layout` says which one (`lags`). What goes round is held below +12 dB
  (`LOOP_CEILING`). That keeps a howl finite, not quiet. MIDI can not go in a circle.
- **MIDI** is a third signal beside audio and CV and only goes into MIDI jacks.
  Every message has its frame within the cycle, and effects get it at that frame.
  A cable that is pulled ends the notes that hang on it.
- **Hardware controls.** `bindings` ties a knob or a key of a MIDI device to a
  parameter, with the values at both ends.
- **A cable may have a loose end** that lies somewhere on the canvas. It carries
  nothing on, but shows what is in it.
- **CV limits.** `lowest` and `highest` on a cable are the values, in the
  parameter's own unit, that it may not move the parameter beyond.
- **Wide mixes.** A mix has 1 to 64 channels. `routes` in a strip says to which of
  them each of its channels goes. Without a route it goes straight through. Pan
  works between exactly two channels.
- **Mixes.** A kind with `mix` has any number of them, each with an own jack
  (`mix.m1/out`), its own parameters (`mix.m1/level`), and a send in every strip
  (`strip.a/mix.m1/level`). Whether a mix follows the solo buttons is a parameter
  of the mix. The core has no main mix: which one is, is decided by who adds it.

## Rules of the core

1. The audio callback allocates nothing, locks nothing and waits for nothing.
2. **No change may click.** Cables fade, values glide, and an effect is faded in
   and out when it starts or stops being needed.
3. **An effect at neutral settings does nothing**, not even a multiplication, and
   says so itself (`Processor::is_neutral`). With a parameter under CV it is never
   neutral, but it can still be switched off (`Processor::is_off`).
4. **An effect adds no delay.** Strips would otherwise drift apart. One that can
   not do without needs delay compensation in the graph first.
5. Clocks are bridged by PipeWire, which resamples every device but the one that
   leads. The core has one clock, the cycle it is called in.
6. When nothing plays or records, the core is not called at all.

## PipeWire

`crates/lp-core/src/audio.rs`. LivePatch is one node in PipeWire with all
channels, and the graph is computed right in that node's realtime callback. So
it adds no delay of its own: sound that goes through it arrives in the same cycle
as through a direct link.

- **A block's device** is a `support.null-audio-sink` node with the block's name.
  Its node name is made from that name alone, so apps find it again after a
  restart and in another patch. It goes when the block or the core goes.
- **Hardware** is found by node name, and `device` empty means the system's
  default. A named device that is missing stays silent and is reported. Sound
  never moves to another device by itself.
- **Sleeping.** Our node is `node.passive`, so it runs only while an app plays or
  records. Only for sound from hardware to hardware does it set
  `node.always-process`. A client's `link.passive` is ignored (1.0.5).
- **Our own devices are never the "default device"** of a hardware block. Making
  an app-in the system's default must not feed the patch into itself. The real
  device that was the default before is kept, also over a restart (`defaults.json`).

- **The clock** is set for the whole system, through PipeWire's `settings`
  metadata, and given back when the core ends. `Status` says when PipeWire was
  told to take a number of samples of its own (`forcedQuantum`, `leastQuantum`).

What was expensive to find:

- `node.force-rate` on our own node is a trap with 1.4.7. Changing the rate
  suspends the node that asked for it, which takes the wish back, so the rate
  flips for ever and no sound comes. The metadata does not have that problem.
- When a device or an app joins, PipeWire now and then (2 to 5 in 1000 changes)
  leaves our node out of a single cycle, also of the paths that nobody touched.
  The clock shows it, and `Status.skipped` counts it. Nothing on our side helps.

- Removing a link while another one to the same device is still being set up
  leaves that one silent for good, although it says "active". Links are therefore
  removed only when all others are ready (`Audio::ready`).
- KDE's volume menu hides devices with `node.virtual`, so ours say `false`.
- A card in a split ALSA profile (HiFi) has a whole device beside many small ones.
  Playing into the whole one goes past the volume set on the small one, so it can
  suddenly be louder (`not_louder` in `lp-try`).
- `node.always-process` is not looked at again until something else changes as
  well, so the latency changes with it.
- The first 64 channels in each direction are there from the start. More of them
  reopen the node, which interrupts the sound for a moment.

Still open:

- MIDI is in the patch and in the graph, but no MIDI port of PipeWire is connected
  yet, and nothing listens to `bindings`. That comes with the first block that
  plays notes, as does the scale of pitch CV (one volt per octave).
- The node stops as soon as the last app stops, which would cut off the tail of
  a delay or reverb. To be solved with the first block that has one.
- Tested against simulated devices, with PipeWire 1.0.5, 1.4.7 and 1.6.2, and in
  short runs on a real MOTU 828 at 96 kHz with 1.6.9.

## Testing

`cargo test --workspace` needs no audio system. `crates/lp-core/tests/system.py`
runs the core against a real PipeWire with a simulated 828, and `stress.py` next
to it makes random edits there for as long as it is told to, while it checks that
every output plays what it should. `abuse.py` does what no interface should:
nonsense, floods, damaged files, a full disk, a killed core. `cargo run --release
-p lp-core --example cost` measures what a mixer costs.

Without realtime priority, as in a container, gaps of one cycle appear every few
seconds. PipeWire's own `pw-loopback` has as many there. Compare with it before
looking for the reason in the core.

`packaging/rpm.sh` builds the Fedora package. As long as there is no interface it
also contains `livepatch-window` ("LivePatch" in the app menu) and `livepatch-test`
for the terminal, both from `crates/lp-try`. They load a small patch and show its
levels, as ordinary clients of the core. They go when the interface takes over that
menu entry; the core and the protocol stay as they are. The window restarts a core
whose file an update has replaced (`is_outdated`). The package
does not start anything by itself.
