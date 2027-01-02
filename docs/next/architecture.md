# The new LivePatch: architecture

_Last verified: 2027-01-02._

LivePatch is being rebuilt as a native part of the Linux audio system. This file
fixes the structure and the boundaries, so that the parts can be built side by
side. The app in `src/`, `engine/`, `electron/` and `native/` is the current
Windows version. It stays as it is until the new one can replace it, and the new
one shares no code with it.

What gets built, and in which order, is agreed first. No block, control or
behaviour is added here because the old version had it.

## Layout

```
crates/                 Rust. Everything that touches sound.
  lp-protocol/          the patch document and all messages. Types only.
  lp-graph/             the audio graph. No I/O, no PipeWire, no threads.
  lp-start/             starts the newest version that works. Nothing else depends on it.
  lp-core/              the service: PipeWire, devices, the document, the socket.
packages/               TypeScript. Everything that can be seen.
  protocol/             generated from lp-protocol, and the framing.
  gear/                 draws blocks, controls, connectors and cables on the GPU.
  bench/                the canvas: camera, placing, plugging, selecting.
  panels/               Library, Customize and Settings, docked around the bench or in windows of their own.
apps/desktop/           Electron: the window, menus, packaging.
```

Dependencies point one way: `apps/desktop → panels → bench → gear` and
`bench → protocol`. `gear` knows nothing about patches or the core: it is told
what to draw and answers what is under the pointer.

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
- **No live sound passes through JavaScript.** The interface gets levels, never audio. The one exception is a file for the
  Sampler: the window decodes it and sends it over once, and the core keeps it.

## Talking to the core

The socket is `$XDG_RUNTIME_DIR/livepatch/core.sock`. `LIVEPATCH_SOCKET`
overrides it. Frames are described in `crates/lp-protocol/src/wire.rs`, and
`packages/protocol` reads and writes them.

1. `hello` is answered by `welcome` with everything that is needed to draw: the
   catalog, patch, devices, settings, status and the layout of the levels.
2. `edit` applies a list of edits, all or none, and answers with the edits that
   take them back. That is the whole undo system: keep the answers. While a knob
   is turned, send an edit per frame and keep only the first undo.
   `recallScene` makes such a list itself, from the scenes that the interface
   stored in the mixer's config, so that a scene can be recalled with no window
   open. `livepatch-core --scene [mixer] <scene>` sends it, for a keyboard
   shortcut. `scene` is an id, the number of a key from 1, `next` or `previous`.
   The core also asks KDE for keys that work in every app (`shortcuts.rs`, plain
   D-Bus to `org.kde.kglobalaccel`): one for each scene, next and previous, for the
   mixer with `keys` in its config, or else the first one with scenes. KDE keeps
   the keys, so `setShortcut` changes them there, and what is chosen in KDE's
   settings comes back as the event `shortcuts`. While the core is off, other apps
   get those keys. A core with `LIVEPATCH_SIMULATE` asks for none unless
   `LIVEPATCH_SHORTCUTS` is set. `crates/lp-core/tests/shortcuts.py` tests it
   against KDE's own service.
   While a mixer has scenes, the core also has an icon in the tray (`tray.rs`, a
   status notifier item with its menu, plain D-Bus too). The menu lists the scenes
   of every mixer and marks the one that it stands exactly in. "Open LivePatch"
   and "Open <mixer> in a window" go through `systemd-run --user`, because a child of
   the core would end together with it. A simulated core shows it only with `LIVEPATCH_TRAY`, and
   `crates/lp-core/tests/tray.py` tests it.
   A mixer can also follow the calls of apps (`calls.rs`), by the list `follow` in its
   config: the scene for a call in Discord, and the one for afterwards, or else back to
   how it was. Only the start and the end of a call change anything, so a scene picked by
   hand during it stays. An app is on a call while it records from anything but a copy of
   what plays, or plays as `WEBRTC VoiceEngine`, the name of Discord's own voice part. So
   a muted Discord still counts, and its message sounds do not. The registry of PipeWire
   does not say which program a stream is from, so `audio.rs` binds every stream for its
   `application.process.binary`. A call in Discord counts at once, one in another app
   after 0.5 s, because apps try the microphone, and it is over after 1 s without streams.
   It was 5 s first, which was far too long for somebody who waits for their music. What was before is kept in `calls.json`,
   for a core that is restarted during a call. The event `programs` tells windows who is
   on one. `crates/lp-core/tests/calls.py` tests it with streams that say what those of
   Discord say; it works with the real Discord, too.
   In launchers up to 0.2.3 every call of `livepatch-core` counts as a start, and
   the second one makes them give up a version on trial. The launcher is not
   part of an update. A command that has to work with those ends in
   `--put-back`, which they do not count, and the core ignores it there.
3. `levels` is answered with one binary frame. Ask again after drawing it. A
   slow window skips frames, and a hidden one that stops asking costs nothing.
   The numbers are the cables, then the meters (strips and mixes), then the
   readings (how much a compressor turns down, whether a gate is open, NaN while
   an effect rests), then where every parameter stands with its CV.
4. Events arrive without being asked for: `edited`, `loaded`, `devices`,
   `status`, `settings`, `layout`.

**The catalog is the only place with ranges, units and defaults.** The interface
generates its controls from it. Values travel in the parameter's own unit, and
`toTravel` / `fromTravel` turn them into the position of a knob. Whatever goes both ways
from 0 catches there while it is dragged (`packages/bench/src/detent.ts`). That follows from
the range in the catalog, so a new block gets it by itself. The sound does not know of it.

## The patch

- **A cable carries any number of channels**, as many as its source has. Several
  cables into one jack are mixed. One channel into many goes to all of them, many
  into one are averaged, and otherwise channel goes to channel.
- **Several channels in one Audio In or App Mic, and the network cable.** Both exist only
  in the interface (`packages/bench/src/inputs.ts`). To the core every channel is an
  `app-in` or `app-out` block, so each is a device with a name of its own, and
  `look.unit` and `look.row` hold them together, as with the jacks of the 828. The `+`
  on the block adds a channel. The network cable is one cable of the core for each
  channel, marked with `look.net`: from an Audio In into a strip of the mixer, and from
  a mix into an App Mic. They are drawn as one where both ends have a network jack
  (`<block>:net`, and `<mixer>:net-out`, which the core does not know), and one by one
  otherwise. So growing or combining blocks changes neither the sound nor the devices
  that were there, and apps keep playing where they did. An App Mic without a mix gets
  a new one with its name, and never the first mix by itself, which is the one for the
  speakers. `look.was` is the strip or mix that a channel had in each mixer, so that
  pulling the cable and plugging it in again puts every sound back in its place.
- **Any parameter takes CV.** A cable may end at a jack or at a parameter
  (`{ block, param }`), and `amount` is how far it moves it. No parameter needs a
  jack to be controllable. A switch turns at 1 V, whatever the amount, and only its
  sign counts: above 0 the CV switches it on, below 0 off. An LFO swings 5 V to both
  sides, so at half its travel, as for a knob, it would never have turned one.
- **CV on the bench** (`bench/src/cv.ts`). A cable let go over a knob, fader or
  switch goes into its parameter, but its plug does not stay there: it stands on a
  small tab before the lower edge of the gear, with the parameter's name beside it
  (`tabs`). In 0.2.15 it stood beside the control, and covered the names, scales and
  controls around it. So nothing of CV may lie on a face, except the ghost (`ghost`):
  a see-through second pointer or fader cap in the colour of the cable, where the CV
  has the value now (`Mirror.moved`, from the levels), over a faint line for how far
  it can go. The solid control stays where the hand set it. The lines of a ghost keep
  a width of a few pixels at any zoom. A switch is lit while CV has it on.
  In the code the jack is called `<block>:=<param>`, and exists only as long as
  something is plugged in. The control keeps the value set by hand. The pointer on a
  plug rings its control, and on a control it lights its cables. A new cable gets an
  amount of 0.5, and -0.5 on a switch that is on. A parameter without a control in
  sight (a folded row, a level in a mix that the faders don't show, the inside of a
  custom block) has its tab too. Rows of synth modules stand 290 apart, 30 more than a
  module is high, so that the tabs have a rail to stand on.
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
- **Workspaces are groups without jacks** (`bench/src/workspaces.ts`), marked with
  `look.workspace: 'workspace'` and shown as tabs at the top of the window. All of them
  are in the one patch, so they play at once and the core needs to know nothing of them. The
  first workspace is the top level, which has no block, so older patches open in it
  unchanged. Once it is renamed, a group with `look.workspace: 'first'` holds its name.
  The order of the tabs is `at.x`. So a level (`floor.id`) that is not null can be
  the bench of a workspace: ask `unitAt` for the custom block that one is inside of,
  `isPlace` for what is no gear, and `allPieces` for the gear on every level. Sound goes
  between workspaces by wireless modules. Gear that moves to another one
  (`carryOver`) gets a pair of them for each cable that it would lose; MIDI can't
  go along. `Bench.openTab` opens a ready patch in a tab of its own, with new ids.
  Undo is one list for all of them and shows the workspace where it changed something, so
  use `Bench.step` and not `Mirror.step`. `packages/bench/tests/workspaces.js` tests this.
- **A mixer in a window of its own** (`panels/src/mixer-window.ts`). It is the same page with
  `?mixer=<id>`, or `?mixer=` for the one that was shown last, with a connection to the core of its own, so it
  works with the workspace closed and has its own undo. The bench draws it with `Only`: one
  piece, no cables and no jacks. It is for a small touchscreen, so nothing is around it, not even its own cheeks: `spread` makes the
  channels wider or the faders longer until the face has the shape of the window (`Gear.bare`), and `keepIn` fills the window with it.
  What a bar would have is behind the Menu key on its face (`windowKeys`, `Only.more`). Fingers after the first one each hold a control of
  their own (`fingers`), all in one `Mirror.hold`; two on no control zoom (`pinch`); `meant` finds the control next to a finger. Nothing about the
  bench can be changed there. What the mixer's size changes still makes room on the
  bench, so `makeWay` looks at the whole level for a moment (`wider`).
  In the app, `main.cjs` has at most one such window beside the workspace, and neither needs the other.
  `livepatch-window --mixer[=<id>]` opens it alone, also when the app runs already; `--workspace` adds the
  other. `packages/bench/tests/mixer-window.js` tests the page (built with `PANELS=1`), and
  `apps/desktop/test/windows.js` the windows of the real app.
- **Saved workspaces** (`crates/lp-core/src/saved.rs`, `bench/src/saved.ts`). The core keeps each
  as a file in `saved/` beside `patch.json`. The name of the file is the name of the workspace,
  and its content is a patch with a picture added, so it can be copied to another computer. The
  window takes the workspace out of the patch (`packed`) and puts it in again with ordinary
  edits (`fillWith`, `replaceWith`), so undo needs nothing special. Opening makes a file fit
  this version (`document::fit`), as loading does. Blocks keep their ids and names where those are
  free, so that apps find their devices again. A workspace goes by the name on its tab; which tab
  came from which file is only in localStorage (`livepatch.saved`), to ask before another
  one of the same name is replaced. `packages/bench/tests/saved.js` tests this.
- **A custom block is not its body.** What it is: the blocks inside it, its
  portals, and what its controls are for (`look.board`, under the names `k1`…,
  `s1`… and `pedal`). What it wears is a skin (`look.skin`, `bench/src/skins.ts`):
  where the screen, the jacks and the controls are. The Pod Go is the first. A
  portal's `look.port` is only the jack it would like; a skin without that one
  gives it another. So the skin can change and nothing inside does. Keep anything
  that belongs to one skin alone out of the patch and out of `unit.ts`.
- **Out of a custom block only on purpose.** Zooming in goes through the glass, but
  zooming out stops inside, at half the size where the glass would end or less
  (`zoom` in `bench/src/index.ts`). Leaving takes a second turn of the wheel that
  begins there. From so far out the glass would show less than one just saw, so
  on the way out it shows as much at first (`Floor.slack`) and shrinks back to normal.
  A piece that is still being carried has a glass too, but nothing may go through it
  (`isOpen`): the core doesn't know it. `bench/tests/custom-block-place.js` tests
  this, on a page built with `PANELS=1`.
- **Gear has to look right from a leaning camera too.** Upright sides see only the
  bench, so `gear/src/shapes.ts` adds its light to three's reflections (`BENCH`),
  by how far the camera leans: straight on, nothing changes. The room that is
  reflected turns along (`Stage.render`), or colours go pale in front and dark at the
  back. Check a new body at lean 0.85 and -0.85, and keep what stands up behind a
  name low, or it covers the name.
- **The camera tilts, and the patch stays where it is** (`lean` in `bench/src/index.ts`,
  `tilt.ts`). A tilted picture is sheared, not shortened: everything at the height
  of jacks (`JACK`) keeps its place, and what is higher moves up by `lift`. So cables
  need no second layout, and every place on gear that is drawn or clicked goes through
  `up(piece, x, y)`. Words, lamps, screens and cables are drawn flat over the picture, so
  while it is tilted `Stage.sight` also draws the depth of everything, and their shaders
  (`SIGHT`) leave out what something taller hides. For that they say how `high` they
  lie, and that has to be the true height of the face (`seatOf`), or of the key or
  plate that they are written on (`standing`), or they vanish.
  Gear nearer to the camera is hit first (`nearest`), and plugs behind a raised face not
  at all (`screened`). Near a glass and on the way through it the camera is straight, and
  the inside of a unit is always seen straight from outside. A piece can still ask
  for a tilt of its own (`Piece.lean`, the Pod Go's back), which counts only while
  nobody has tilted the camera. `bench/tests/tilt.js` tests this.
- **Feedback is allowed.** In every circle one cable arrives 32 frames late
  (`LOOP_DELAY`), whatever the buffer size, so a patch sounds the same on every
  machine. `layout` says which one (`lags`). What goes round is held below +12 dB
  (`LOOP_CEILING`). That keeps a howl finite, not quiet. MIDI can not go in a circle.
- **MIDI** is a third signal beside audio and CV and only goes into MIDI jacks.
  Every message has its frame within the cycle, and effects get it at that frame.
  A cable that is pulled ends the notes that hang on it.
- **Hardware controls.** `bindings` ties a knob or a key of a MIDI device to a
  parameter, with the values at both ends. The core turns it (`controls.rs`), also
  without a window: the audio thread puts the messages into a ring and rings an
  eventfd, and the main thread makes an ordinary edit of them. So every window sees
  it, and it is no step to undo. Our node has 8 more MIDI ports for this, one per
  controller, apart from those of MIDI In. While a bound controller is plugged in,
  the node runs also when nothing sounds, because no MIDI arrives otherwise.
  CC 64 is the middle, and the step nearest to 0 is exactly 0. A window learns with
  the command `learn`, and nothing turns meanwhile.
- **A cable joins two jacks.** Only a cable in the hand has a loose end, and only a
  wireless module keeps one. The sound stops the moment a plug leaves its jack
  (`Mirror.lift`) and not when it is put down. `finish` joins that with what
  follows into one undo, and `putBack` ends it without a trace. A plug let go
  away from any jack ends its cable. The core still accepts loose ends, which
  versions up to 0.2.17 saved, and the bench removes them when it opens (`tidy`).
  What is in a jack is what a press there takes; Shift, or the plug's menu,
  begins another cable, and so does a drag from the middle of one.
  `packages/bench/tests/plugs.js` tests this.
- **Shared jacks are only a matter of looks** (`bench/src/share.ts`). To the core
  there are cables from jack to jack, and several into one input add up. A cable
  pulled out of another one, or dropped on it, keeps where in `look.taps`: the
  cable (`of`) and the share of its length (`at`). It is drawn with a Y there for as
  long as both are in the same jack, and otherwise its plug stands on the others in
  the jack (`STACK` in `gear/src/looks.ts`). Aim all cables before any plug is
  placed: a Y asks where its trunk is, and ids are random, so the trunk may come
  later. Getting this wrong opened a saved patch empty, about half the time.
- **One block may have several bodies** (`bench/src/bodies.ts`): every small block, so
  all but the Mixer, the custom block, and what goes in and out, is a pedal or a
  Eurorack module. `look.body` says which. A module's face is in `PANELS` (`synth.ts`), a pedal's in
  `FLOORS`, which takes its screen from `PANELS`, and effects share `glass`. Jacks in a side are named
  `jack <port>` among the parts of a face, and stand at least 40 apart, or plugs cover
  each other. `bench/tests/bodies.js` changes each block there and back. The kind, its
  parameters and the names of its jacks are the same in every body, so cables and
  settings stay when it changes. Read `BODIES` only inside functions, because
  `gear.ts` and `bodies.ts` import each other.
- **A wireless module is a cable with a channel** (`wireless`, 1 to 32) and at
  most one end in a jack: `from` a jack it sends, `to` a jack or a parameter it gets. Its other
  end is loose, and says where the module lies while it is in no jack. For each
  channel with somebody on both sides the compiler adds one node that passes
  everything on (`wireless N`), so any number may send and get, on any level of
  custom blocks. Sound and control signals pass unchanged; MIDI jacks refuse one. The catalog says how many
  channels the core knows (`wireless`), and an interface that finds 0 there, from
  an older core, offers no modules. The interface's part is `bench/src/wireless.ts`
  and draws each module as a piece of its own without blocks. On a jack in a
  face, and on the tab of a knob, fader or switch, it is a round cap (`CAP`), so that it covers
  no neighbour. Its plug has the bands and rings of its jack's width, as the plugs of
  cables have.
- **CV limits.** `lowest` and `highest` on a cable are the values, in the
  parameter's own unit, that it may not move the parameter beyond. `only` is `up` or `down`
  and keeps it to one side of where the parameter is set, which goes along when a hand
  turns it. That counts before the two limits: with the knob past a limit, such a cable
  moves nothing. Each cable is limited by itself, so a second one still adds to it.
- **The tray of CV** (`bench/src/tray.ts`). When CV goes into a knob, fader or switch, a tray
  slides out of the lower edge of its gear with the jack of that CV, the amount, Min, Max, and
  Up only and Down only (`only`). Every cable has a cell of its own, and the cells get narrower with
  the gear. A tray is a piece without blocks (`of` names its owner). Its jack moves into it, so
  what needs the gear that has the control takes `cv.piece`, not the piece of the socket. Nothing is
  pushed aside: with something right below, the tray stays in and the old tab is there, until a click on the
  control takes the tray out over its neighbours (`trayed`). `tests/tray.js` tests this.
- **Ways to what CV does** (`swayPanel`): a click on a control that CV moves, on its plug or
  on the name beside that, C over any control, or its menu. A second click closes the panel, so that
  a double click still sets a control back. `packages/bench/tests/cv-limits.js` tests this.
- **Wide mixes.** A mix has 1 to 64 channels. `routes` in a strip says to which of
  them each of its channels goes. Without a route it goes straight through. Pan
  works between exactly two channels.
- **Mixes.** A kind with `mix` has any number of them, each with an own jack
  (`mix.m1/out`), its own parameters (`mix.m1/level`), and a send in every strip
  (`strip.a/mix.m1/level`). Whether a mix follows the solo buttons is a parameter
  of the mix. The core has no main mix: which one is, is decided by who adds it.

- An edit with `seconds` lets its parameters travel, for the presets of a mixer.
  The audio thread moves them (`Way` in `lp-graph/src/params.rs`), so it goes on
  without a window, and a knob that is grabbed meanwhile leaves the others alone.
- **What the Mixer keeps in its `config`:** `scenes` (one for each key, null for an
  empty one), `safe` (ids of strips that no scene changes) and `direct` (ids of
  strips whose direct output has a jack on the face).
- `strip.<id>/out` is a direct output: behind the gain and the modules, in front of
  pan, mute, solo and all levels. It is the strip's last node, so without a cable
  it does not exist for the audio thread.

## Rules of the core

1. The audio callback allocates nothing, locks nothing and waits for nothing.
2. **No change may click.** Cables fade, values glide, and an effect is faded in
   and out when it starts or stops being needed.
3. **An effect at neutral settings does nothing**, not even a multiplication, and
   says so itself (`Processor::is_neutral`). Its first output then is its
   first input, and every other one is at 0. With a parameter under CV it is never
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
- **A renamed block** keeps its device for apps (`names.rs`): the node name stays
  what it was, and only the description changes. PipeWire shows a new description
  only for a new node, so a second one with the same node name is made, connected
  and given the apps, and then the first one goes. Nobody hears it. This goes by
  the block's name and not its id, so "Music" stays the same device in every patch.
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
- **`clock.name` belongs on every node of a card.** Without it PipeWire takes the
  card's inputs and outputs for two clocks and resamples all channels of one of
  them: wasted time everywhere, and permanent dropouts on a slow computer.
- KDE's volume menu hides devices with `node.virtual`, so ours say `false`.
- **The volume keys follow the sound** (`volume.rs`, the setting `followSound`, on at
  first). KDE's keys turn the system's default output and nothing else, so that one
  becomes the Audio In that plays: the one that began last, once it has sounded for 2
  seconds. When it is silent for 10 seconds while another one plays, that one gets
  the keys. One that somebody picked by hand keeps them until something begins to play.
  The level is what arrives at our inputs, divided by the volume of the device, and one
  that is muted keeps the keys, or nobody could unmute it.
  - Apps that follow the default output must not move with it. While another device
    stands in for the one that was picked (`Home`), they are sent to that one with
    `target.object` in PipeWire's metadata, **by its name and never by its number**.
    WirePlumber remembers a number for the app for ever, and a name not at all.
    An app is only sent once it is connected, because WirePlumber says before
    that where the app was last.
  - PipeWire 1.6.2 does not always tell a client what is in the metadata for a stream
    that has just begun (about 1 in 100). Such an app looked as if nobody had sent
    it anywhere, was sent away, and lost its device for good. So `ask` binds the
    metadata anew for each new stream, which says all again, before anything is done.
  - An app that asks for a device by itself needs that too. Once its device is the
    default, WirePlumber takes this for a wish to follow the default from then on
    (`linking.follow-default-target`), and the app wandered off with the next change.
  - `home.json` and the note `put-back-home` give the picked one back after a crash.
  - Apps with sockets of their own (DAWs) pick the default output by themselves when their
    driver starts. Without a block that they are plugged into, they get the one that plays.
- **Apps find their device again after a restart of the core.** One that plays on
  meanwhile still has the number of the device that is gone, so it fell back to the
  default output. `call_back` knows the old numbers from `devices.json` in the runtime
  folder. It waits until the new device is connected: WirePlumber forgets where an app
  belongs when it is sent to a device that it has not heard of yet (1 in 36 restarts).
- A card in a split ALSA profile (HiFi) has a whole device beside many small ones.
  Playing into the whole one goes past the volume set on the small one, so it can
  suddenly be louder. LivePatch always plays into the whole one.
- `node.always-process` is not looked at again until something else changes as
  well, so the latency changes with it.
- The first 64 channels in each direction are there from the start. More of them
  reopen the node, which interrupts the sound for a moment.

## Apps with sockets of their own (Ableton, other DAWs)

A DAW with an ASIO or JACK driver does not pick a device: it is a node with ports of
its own (`media.role` DSP, `media.category` Duplex). It gets nothing from our
devices, for reasons that are in the drivers:

- PipeASIO links itself only to the system's default sink and source. It leaves out
  classes with `Internal`, which our cards have, and ports with
  `port.monitor`. The sockets that an App Mic is recorded from are such ports, so Ableton had no
  input at all. Its own settings list only the exact class `Audio/Source`.
- WineASIO links itself only to ports that count as physical. Ours do not.

So LivePatch plugs them in. An `app-in` or `app-out` with `app` in its config (the
node name) makes no device. It is an `Endpoint::App`: `appChannels` says which of
the app's ports, counted from 1. `Welcome.apps` and `Event::Apps` list what runs.

- **PipeWire refuses a link when the app may not see the other end** ("Operation not
  permitted"), whoever asks for it. Since `Audio::hide` hides us and the cards, it
  makes an exception for the client of an app that a block is plugged into.
- What the app linked by itself to a device of ours or a card is removed from the
  ports that a block uses (`unplug_others`), or it would be heard twice.
- **`direct`** in the config links the app and a card without us in between, when one
  cable is all there is between the two. Our links stay beside it for the meters.
  While the app is away nothing is linked in its place: a way through us until it
  comes back would double its first moments. Switching `direct` is the one change
  that may click, since the sound moves to other links.
- **The delay.** Out of the app, through us and back into it takes one cycle (256
  samples at 96 kHz, 2.7 ms), as with a plain link, because PipeWire breaks every
  circle there. Out of simulated hardware and back in, it was two or three cycles
  through us, and one or two with `direct`. Which one depends on the order in which
  the links were made. A real card adds its own delay.
- **A link can keep PipeWire's mark for a circle that is gone** (`link.feedback`).
  PipeWire computes the ends of the link that closes a circle in reverse order, and
  decides that only once, when the link is made. If the circle is opened and a longer
  way between the same two is linked later, each node waits for another and all sound
  stops for good, although every link says "active". Seen in 13 of 39 starts of an app
  with `direct` and the outputs looped to the inputs. `Audio::drop_stale` makes such
  a link anew, which interrupts it for a moment.
- PipeASIO has 2 inputs and 2 outputs unless its settings say more, and the app takes
  a new number only when the driver is picked again.

## Taking the cards

While the core runs, nobody else has the sound cards (`cards.rs`, `put_back.rs`).

- It owns the D-Bus names `org.freedesktop.ReserveDevice1.AudioN`, as JACK does.
  WirePlumber then removes its devices of that card, and takes the card back when
  the name is free again. The bus frees it for a program that ends in any way,
  `kill -9` included, so no crash can leave the cards hidden.
- It opens the cards as PipeWire nodes of its own, with all channels they have at
  the current rate. Their class ends in `/Internal`, so the desktop does not list
  them. JACK and PipeWire apps would, so `Audio::hide` takes away their right to
  see them and our main node, client by client.
- `livepatch-core --put-back`, run by systemd after every end, gives back what
  does not come back by itself: a forced clock, and cards that were unplugged
  while they were ours. For those it restarts WirePlumber, which otherwise names
  them anew (`….2`), so that the desktop forgets its choices.
- WirePlumber sometimes misses that a name was freed while it asks for it itself.
  `--put-back` looks after that too.
- Bluetooth and network speakers have no card to take. They are only hidden from
  other apps, which get their sight back from `--put-back` too. An app that plays
  into one at that moment goes on with it, and one that has just started may see
  it for a moment.
- A program can open a card directly (`hw:`) while no cable leads to it.
- `Settings.leave` lists cards that other apps keep. Such a card is never taken, or
  given back within a second, and `Audio::hide` leaves its devices alone.
  `Event::Cards` and `Welcome.cards` list all cards and whether they are taken.
  Clients send the whole `Settings`: one without `leave` takes every card.

## Screens of effects

`packages/bench/src/screens.ts` draws what the EQ, Compressor and Noise Gate have on
their screens, from plain values by parameter id, so the same picture can go into a
pedal or a mixer. All follow one rule: a thin line for the sound as it comes in, a
strong one for what comes out, and what the effect changes filled between them.
Only a dot moves, from the levels of the cable that goes in and the effect's reading.
A constant stream of moving bars was too much to look at in an earlier design.

- The curves repeat the sums of `crates/lp-core/src/blocks`. Whoever changes one there
  changes it here too, or the screen shows something else than what is heard.
- What can be dragged on a screen are its `grips`. Each says where it is and which values
  bring it to another place, so the line goes through the hand. `gripsOf` in `gear.ts` ties
  them to the parameters of a block, and the bench does the rest. A grip may lie past the
  edge of the picture, for values that it has no room for: a drag counts from there.
- A new effect gets a screen with one entry in `SCREENS`.
- An effect that rests has no reading (`NaN`). The dot is then on the thin line.
- `packages/bench/tests/screens.js` tests them.

**The gate out of the Noise Gate** (`gate`, CV) is at 10 V from the first sample over the threshold until the hold is
over, and at 0 else. The release is not in it: that is the sound fading. It says nothing without a threshold, while the
block is switched off, and until the first sound, although the gate lets everything through then: an envelope
behind it would play a note whenever a patch is opened. At a depth of 0 the sound stays as it is and the gate out goes
on, so the block no longer rests there. Inside a mixer the module has no jack for it. `tests/gate-out.js` plugs it in.

## Parametric EQ

`parametric.rs` in `crates/lp-core/src/blocks`, measured by `crates/lp-core/tests/parametric.rs`, and its looks in
`packages/bench/src/parametric.ts`, tested by `packages/bench/tests/parametric.js` (`BODY=module` for the Eurorack module).
It stands beside the small EQ, whose filters it uses. It is no module of a mixer: 50 parameters have no room in a strip.

- **A band that goes on or off, or becomes another type or slope, fades** (10 ms). Frequency, gain and Q move while it
  sounds, but the Q at most one octave in 20 ms: what a narrow band holds is far too loud in a wide one, and clicked.
- **The curve repeats the sums of the core**, as on the other screens. Both tests have the same table of numbers.
- **The picture of the sound** is made only while somebody looks. `trace` is called then, and notes it, and until half a
  second later `is_neutral` says no, so that there is a picture also while nothing is changed. Closed, a flat EQ rests. The
  Fourier transform does one of its steps in each chunk.
- **The knobs are for one band at a time**, which is a view and not in the patch. `Piece.stands` says which key stands
  for a parameter without a knob, so that its CV cable has a place.
- **`Hold`** can also have a `pick` (a hand took it), `twice` (a double click), `wheel` and `menu`, and `Piece.adds` is a
  place where a double click puts something new. Any other screen can use them.

## Delay, Reverb and Looper

`delay.rs`, `reverb.rs` and `looper.rs` in `crates/lp-core/src/blocks`, measured by `crates/lp-core/tests/pedals.rs`.
Each is a pedal or a Eurorack module. They are no modules of a mixer, because they change the sound from the start.

- **Mix** is whole for both in the middle: up to there the dry sound stays as it is, and above it the effect does.
  At 100 % only the effect is left, which is what an offshoot back to the mixer needs.
- **The time of a delay moves like tape** (at most 0.7 frames in a frame), so that it bends and never clicks.
- **With a cable in its Clock jack a delay counts in notes** (`note`, from `NOTES`) and not in seconds. Both settings
  stay, and the window shows the one that counts. A beat is measured over all of its pulses (`pulses`, 4 as from the
  Sequencer), so that swing does not move the echoes, and a beat that differs by less than a frame for each pulse is the
  same one, or every echo would waver. After a pause the tempo stays. Echoes of more than 4 seconds are halved.
- **A frozen reverb keeps everything**, because its delays then have whole numbers of frames and nothing wears them off.
- **A looper must never be built anew**, or its loop is gone. It takes two channels whatever is plugged in
  (`Effect::takes`), since a node with another width is another node. Another sample rate, and a restart of the core,
  still empty it: the loop is in memory only, 60 seconds at most.
- **Record, Play and Clear are switches**, so CV and controllers can press them. Clear empties the loop whenever it
  changes, in either direction. In the window they act on the press and not on the release, and are no steps to undo
  (`Action.now`), or undo would start a recording.
- **Traces:** an effect can show what it holds (`Processor::trace`), once in a cycle while somebody looks. They come
  last in a frame of levels, so a window from before them still reads the rest. The looper's has its state, head, seconds and 128
  bars. `Piece.wave` draws it.
- `packages/bench/tests/pedals.js` drags on their screens and records a loop, with `BODY=module` as Eurorack modules.

## Sampler

`sampler.rs` in `crates/lp-core/src/blocks` plays, `crates/lp-core/src/samples.rs` has the tapes, the files and the search for
hits. Measured by `tests/sampler.rs`, by `tests/samples.py` through the socket, and its face by `packages/bench/tests/sampler.js`.

- **The config names the recording** (`sample`, a file in `<state>/samples`), and the service follows it after every edit
  (`follow_samples`). So undo, a saved workspace and a restart need nothing of their own. A file is named after its content,
  and `tidy` removes what no file in the state folder has named for a month, never sooner: undo may want it back.
- **The audio thread never waits for a file.** A new tape goes over in a queue (`Hand`), the voices fade out first, and the old
  tape comes back to be freed by the main thread. Until a file is read the one before goes on playing.
- **The tape outlives the processor.** It belongs to the effect (`Held`, reached with `Effect::holds`), because a change of rate
  builds the processor anew.
- **A recording is written on the tape that is there**, by the audio thread, with room for a minute that was taken before.
  `takes` counts up when one ends. The service looks for that whenever a window asks for levels, and twice a second
  without one, and a thread finds the hits and writes the file. That edit is no step to undo.
- **Slices and hits are shares of the recording**, so they are right at any rate. Hits are found where many bands get louder at
  once, and then placed to the millisecond where the sound is steepest. Looking past the end finds a false one.
- Loops and slices that follow each other take the part of a sample that they overshot along, or they drift off the beat.
- A file arrives as a frame of its own kind (`wire::SAMPLE`), which is why `MAX_FRAME` is above five minutes of sound.

## Wavefolder, Vowel, Frequency Shifter and Comb

`wavefolder.rs`, `vowel.rs`, `shifter.rs` and `comb.rs` in `crates/lp-core/src/blocks`, measured by
`crates/lp-core/tests/manglers.rs`. Each is a pedal or a Eurorack module, and no module of a mixer. Their screens are in
`screens.ts` and repeat the sums of the core, tested by `packages/bench/tests/manglers.js` (`BODY=module` for the modules).

- **The Wavefolder** turns the sound back at 5 volts, so a folded oscillator is as loud as a plain one. It takes the average of the
  fold between two samples, or its corners would make tones that nobody played. Direct current is taken out only when
  Symmetry is off its middle, so that an LFO can be folded too.
- **In the Vowel every second resonance is turned over.** Otherwise two neighbours cancel each other between them.
- **The Frequency Shifter** makes its filters for the rate that the core runs at: coefficients from a table for 44.1 kHz
  would lose the bass at 96 kHz. What goes the wrong way is 80 dB down from 40 Hz up. Its Mirror jack goes the other way.
  It is never neutral, since Mirror would be silent then.
- **The Comb is in tune** within a cent, because its length allows for the time that its tone filter takes. Its 1V/Oct jack counts from
  the Tune knob. With Ring below 0 it sounds an octave lower and hollow.
- Modules whose jacks are less than about 50 apart across a seam get a cable with a wide loop below them. Jacks 26 from
  both sides avoid it.

## Tuner

`tuner.rs` in `crates/lp-core/src/blocks`, measured in cents by `crates/lp-core/tests/tuner.rs`, and its
looks in `packages/bench/src/tuner.ts`, tested by `packages/bench/tests/tuner.js` (`BODY=module` for the Eurorack module).

- **The core tells four numbers** (`Processor::trace`): the pitch in hertz, how sure that is, and where A4 and the
  tolerance stand with their CV. The name of the note, the cents and the pictures come from those, so the
  screen and the Cents and Lock jacks can not disagree. Transpose, Flats and View are only kept by the core.
- **The first delay that fits, not the best one** (YIN), or a bass is read an octave too low. Eight periods later the
  same dip gives the last cents. The comparison is spread over all chunks, 12 looks in a second.
- **The first look at a new note still has the old one in it**, so nothing is smoothed until two looks agree. When
  they were smoothed at once, a new note began 14 cents off and crept to its place.
- Pitch keeps its last voltage in silence, so that a synth that follows does not slide away. 0 V is middle C whatever
  A4 is, because Pitch stands for hertz.
- It is never neutral, or it would not be called, and `KindOf::shows`, so one can tune with its output going nowhere.
- **`Piece.moving`** is for any screen that goes on by itself and has lettering that changes. It draws from the trace and from
  what it returned before. Its words are a list of their own (`live` in `Paint.words`), so the rest is not written anew
  for each frame. `look` has to say all that can be seen, or a change is not drawn. `still` draws it for the Library and Customize.

## Pitch Tracker

`tracker.rs` in `crates/lp-core/src/blocks`, for playing a synth from a string or a voice. Tested by
`crates/lp-core/tests/tracker.rs`, its looks (`packages/bench/src/tracker.ts`) by `packages/bench/tests/tracker.js`.
`crates/lp-core/examples/track.rs` plays recordings to it, which shows far more than made-up tones do.

- **Each period is compared over its own length only**, every millisecond, so a note is known after two periods of it.
  The Tuner compares over 43 ms for every note, which is exact and takes about 0.2 s.
- **Long periods are searched at a half and a quarter of the rate**, which took the cost from 8 to about 2 % of a core.
  The period found is then refined at the full rate, and for a held note a few periods later.
- **The gate opens with the pitch, not before it**, or each note would begin with the pitch of the last. A stroke (the
  level grows to 1.6 times) makes it forget all sound before, and shuts the gate until the new pitch is known.
- **A jump to an overtone or a part of the note needs 14 looks instead of 3**, and so does a period of which a half or
  a third fits nearly as well. That took away all false notes of the electric guitar and the bass.
- A period that fits exactly leaves 0. Comparing that with `<` against a share of itself skipped it, and a pure 150 Hz
  was heard as 50.
- Recordings of 71 single notes, and of phrases, in the middle: electric guitar 16 ms, bass 20 ms, acoustic guitar 36 ms. On the
  acoustic about one note in eight is first heard as another for 15 to 70 ms, because its body sounds before the string does.

## Blocks that only show something

Scope, Spectrum, Stereo View and Visualizer (`blocks/scope.rs`, `spectrum.rs`, `stereo.rs`, `visualizer.rs`, drawn by
`packages/bench/src/views.ts`). Sound goes through them unchanged.

- **They cost nothing unseen.** `views.rs` has `Watch`: each read of the trace lets the block measure for half a second more.
  Otherwise it is neutral, and the graph skips it. So there is no measuring without a window.
- **Measured in the core, drawn in the window.** The trace has the settings with their CV first, then readings, then the
  picture. The order is at the top of each file, and `views.ts` reads the same. `spectrum.rs` has the `Fourier` that the
  Parametric EQ uses too. A low column is narrower than what can be told apart, so it is read between two parts. Taking the
  loudest neighbour instead put a 55 Hz tone three columns too high.
- **The Scope** starts each picture where A rises through the trigger, between two samples, so a wave stands still. From
  0.1 s on it moves through instead. It tells no frequency while the waves differ in length, as in a note that glides.
- **The Visualizer** hears loudness relative to the loudest of the last seconds, so quiet music moves as much as loud music.
- **Scenes are painted by the graphics card** (`packages/gear/src/shows.ts`): one shader for all, built when the first one is
  seen. `Scene.show` asks for one. It lies above the screens and below the marks, and what hangs above it is left out.
- **`Scene.lively`** draws with every picture of the window instead of 30 times in a second. It has to end in silence, and a
  place outside the view doesn't count. `tests/views.js` checks that each scene comes to rest.
- What a screen remembers belongs to its kind too. Two workspaces can have different blocks of the same name, and the past of
  one broke the picture of the other.

## Surround

Speakers and Panner (`blocks/speakers.rs`, `panner.rs`, `head.rs`, drawn by `packages/bench/src/surround.ts`).

- **The speakers of a room are the mixes of its block**, in the order of the channels. So they have names, can be added and
  taken out, and share undo with everything else. Places are in metres from the middle of the room.
- **A Panner knows the room it plays into.** `compile.rs` follows its cable to the Speakers block and puts where each speaker
  is into a `Plan` that both threads read, so a dragged speaker needs no new graph. Without such a block it is stereo.
  It shares a sound by distance, with the same power everywhere, and leaves out subwoofers.
- **A channel of an 828 Out may be 0, which is nowhere.** The row is then as wide as the room, and a speaker without an output
  keeps its place in it. If all are 0, there is no endpoint. Without this, one speaker without an output shifted the rest.
- **The screen's settings make the row.** Picking an output for a speaker adds or changes one 828 Out with one cable, and a
  second row for headphones. Adding or taking out a speaker, or another arrangement, moves the channels along.
- **Nearer speakers wait for the farthest** ("Align"), so sound from all arrives together at the seat.
- **Headphones** hear each speaker through a measured head, with six first reflections. `data/head.bin` comes from subject
  1003 of IRCAM's LISTEN database, taken from the MIT licensed crate web-audio-api 1.2.0, and `data/head.py` makes it. It is
  for the right ear, and the left one is its mirror. Nobody's own head was measured, so front and back can be confused.
- **Headphones cost most of it**: 11.6 % of a core of the cloud container for 8 speakers at 96 kHz, against 2.6 % without them.
  Filters take eight taps at a time; one at a time cost 26 %.
- **A parameter passes through the values in between.** The test button's number is a speaker, so on the way to the fifth it
  played the third. It counts only when it has come to rest.
- A cable with more than two channels looks like a network cable, and so do its plugs and sockets.

## Modules of a synthesizer

MIDI In, MIDI Out, MIDI to CV, CV to MIDI, Clock, Arpeggiator, Chord, Piano Roll, Poly Synth, Keyboard, Sequencer, Oscillator, Noise, Filter, Envelope, VCA, LFO, Sample & Hold and Math (`crates/lp-core/src/blocks`, shared
parts in `modular.rs`; panels in `packages/bench/src/synth.ts` and `midi.ts`).

- **Volts:** a sample of 1.0 is 10 V. Pitch is one volt per octave (0.1), with 0 V at
  middle C. A gate is open above 1 V. Oscillators and LFOs swing by 5 V to both
  sides, an envelope goes from 0 to 10 V.
- **Size:** 10 units of the bench are 1 HP, and every module is 260 high (a
  real one of 3U is 253). Modules may touch each other, other gear may not.
- **Rack:** a module that lands near others falls in with their grid: rows of 260, steps
  of 1 HP, no gap of one step. An outline shows where it will stand. Shift while moving,
  or the switch in Settings (kept in `localStorage`), leaves it anywhere instead. The
  sums are in `packages/bench/src/rack.ts`.
- **Between two modules:** modules held over a row open it at the seam nearest to their
  middle (`openRow` in `rack.ts`, `gapFor` in `index.ts`), and the others slide aside. Until
  they are let go that is only seen (`aside`), and all sums go by where the others belong
  (`homes`), or the row would flee from the pointer. A hole that they left in the row closes
  before the row grows. With Shift, or off the rack, nobody moves. `tests/between.js` checks it.
- **Jacks in the face:** a socket with `front: true` has no direction (`dx` and `dy` 0).
  Its cable hangs over the gear and its plug stands upright. The plug is taken in the
  middle of the jack, a new cable begins on the ring around it.
- **Keyboards:** our node has 8 MIDI ports besides those for sound, one for each
  keyboard that is set on a MIDI In (`keyboard` in its config), and one for all of
  them where none is set. "All" is hardware only: what an app sends has to be picked.
  `channels()` in `audio.rs` leaves MIDI ports out, or they would shift the channels.
  When a keyboard goes, its port gets "all notes off", so that no note stays.
  A cable in the MIDI jack of a MIDI In takes the place of its keyboard.
- **The Sequencer** takes four steps per beat by its own clock, until a cable is in its
  Clock jack: then each pulse is a step, and the gate is as long as its share of the
  last one. A reset within 2 ms after a pulse belongs to that pulse, because both
  can come from one cable by different ways. Its reading is the step, which the bench
  lights up with `Piece.stages`, without building the gear anew.
- **An empty jack** is silent. An effect that does something else then asks
  `Inputs::is_wired`: Sample & Hold takes random voltages of its own without a cable.
- **Math** multiplies so that 10 V leave the other signal as it is.
- **The Keyboard module** is played in the window: with the mouse, or with the computer's
  keys while its Type button is lit (`packages/bench/src/piano.ts`). Those are taken
  before all shortcuts, but never with Ctrl, Alt or Meta, nor where somebody writes. Each
  key is a `play` command, which is no edit. The core notes which window holds a key, and
  lets go of it when that window closes. The notes go into the graph with `Graph::play`,
  at a port of the block's own (`port_of` in `midi.rs`), and are heard from the start of
  the next cycle. While nothing runs, a press is dropped, or it would sound much later.
  A note lasts at least 20 ms, because both ends of a click can come in one cycle.
- **MIDI cables** carry whole messages. MIDI In, MIDI to CV, Chord, the Piano Roll and the Arpeggiator have a MIDI output
  (port id `notes`). A processor counts its MIDI jacks apart from the others: `inputs.midi(0)` is the first
  MIDI jack and `inputs.get(0, _)` the first jack for CV, wherever they stand in the list of ports. What makes
  or changes notes sends them through `Sent` in `blocks/notes.rs`, which ends each of them.
- **The Piano Roll** keeps its notes in the config as `notes`, each `[key, start, length, velocity]` in 96ths of a beat. An
  edit of it is a small one and changes no wiring: the service puts the notes on a `Sheet` of atomics that the audio
  thread reads. What was recorded comes back through a queue, and becomes an edit like any other.
- **The Clock** counts 24 ticks a beat. Each pulse from outside says at which tick it is, and until the next one it goes on
  at the same tempo, but never past that pulse, so no tick comes twice or is lost.
- PipeWire 1.4 and later send MIDI as UMP packets, earlier ones as bytes. `midi.rs`
  reads both.
- **Apps and instruments** (`seq.rs`). Programs in Wine, such as Ableton, know only ALSA's sequencer and see no MIDI
  port of a PipeWire node. So LivePatch is a client there too, with a port `LivePatch` for both directions that is there
  as long as the core runs, since programs may look for ports only when they start. A MIDI Out without an instrument comes
  out of it. Each instrument in use has a port of ours that is hidden from others and connected to it, also again after
  it was unplugged. What goes out has the time when it is due, and the kernel sends it then: with cycles of
  21 ms a clock was 0.3 ms off in the middle (`tests/ports.rs`, in an emulated computer). `keyboard()` in `audio.rs` leaves
  our own port out, or "Any keyboard" would hear what we send. The simulated core opens no ports.
- `tests/ports.rs` needs `/dev/snd/seq`, which a container has not: the built test runs in QEMU with a kernel of Ubuntu,
  its modules `snd-seq` and `snd-hrtimer`, and busybox. Real hardware and Ableton itself were not tried yet.
- A block that makes sound by itself (`KindOf::sounds_alone`) keeps the node running
  while it reaches hardware, as a microphone does.
- `crates/lp-core/tests/controls.py` turns a parameter from a MIDI file through a real
  PipeWire. `packages/bench/tests/faster.js` learns in the window: the simulated core
  takes messages from the file that `LIVEPATCH_SIMULATE_MIDI` names. It also tests
  copying, cutting and duplicating.
- A block let go with its middle on a cable goes into it (`packages/bench/src/insert.ts`,
  `tests/insert.js`). It needs an unused way through: `in`, `in2`, `a`, `b` or `gate` to `out` or `sum`, or the
  first portals of a custom block, with the same kind of signal as the cable. A reset or
  pitch input is no way through. The amount and limits of a CV cable stay on the half
  that ends at the control. While a block is carried out of the Library no cable is laid
  around it, or none would ever run through its middle.
- The opposite: Alt while moving pulls blocks out of the cables that lead through them
  and joins what is left, Ctrl leaves the gap (`extract`). The sound changes at once, not
  at the drop, and one undo takes back the pull and the move. CV on knobs stays plugged
  in. What has no way through, such as an oscillator, is unplugged from everything by
  Ctrl and just moves with Alt. The cable that closed the gap does not take the block back
  in the same drag.
- `crates/lp-core/tests/keys.py` plays a synth from a MIDI file through a real PipeWire.
- `crates/lp-core/tests/synth.rs` checks pitch, times and aliasing, and writes a melody
  with `TUNE=<file>` (raw 32-bit float, mono, 48 kHz). `packages/bench/tests/synth.js`
  checks patching with the mouse, `piano.js` the Keyboard, and `sequence.js` the
  Sequencer and the modules beside it.

## Modules that move others

XY Pad, Curves, Chance, Dice and Quantizer: `xy.rs`, `curves.rs`, `chance.rs`, `dice.rs` and `quantizer.rs`, measured by
`crates/lp-core/tests/modulation.rs`. Both bodies of all five are in `packages/bench/src/modulation.ts`, tested by
`packages/bench/tests/modulation.js` (`BODY=pedal` for the pedals). Each file in Rust says at `trace` what its screen gets.

- **A screen that is drawn on** has a `Hold` with `draws`: it is taken anywhere in its box, on the press already, and gets the
  whole way of the hand each time. It must always set the same parameters, or one stroke would become several undos.
- **Curves** has 64 points, `point1` to `point64`. They have no controls, so Customize and the pins leave them out (`isPoint`).
  A default outside a parameter's limits is not caught anywhere, and then the first stroke changes points it never touched.
- **With a cable in its Clock** Curves counts pulses for a round (`length`) and shows that knob in the place of Time.
- **Dice** rolls whenever `roll` changes, either way, so the switch is no state. Its loop shows each throw in a fixed
  place, and the light goes through them.
- **The Quantizer's** `tone1` to `tone12` count from the root, and its keys are printed with real notes. So another root
  moves the scale and its name along.
- **The XY Pad** mixes with equal power, or sounds would dip in the middle. For CV, Sound has to be off: then the shares add up to one.
- **A double click on a screen** waits for `Mirror.release` before it edits. Otherwise the value in the hand stays on the screen
  although the core has the other one.

## Modules after real ones

Maths, STO, Plaits, Clouds, Ripples and Pamela's PRO Workout, and two of our own, Follower and Beat
(`crates/lp-core/src/blocks`; panels in `packages/bench/src/eurorack.ts`, the parts on them in `packages/gear/src/eurorack.ts`).
What they do is after their manuals, and no code of theirs is in here. Places on the panels were measured on pictures of them.

- **Only what the real one prints is on a panel.** So these modules are `plain`: no scales around the knobs, and no
  plates at the outputs but their own. The lines, arrows and plates of a maker are `Gear.art`. A value that is not printed is in
  `Piece.tells`, and is shown beside the pointer.
- **Lamps** are `Piece.lamps`, made from the reading of the core without building the gear anew. A kind that has them
  must be in `SAYS` in `compile.rs`, or its reading never leaves the core and its lamps stay dark.
- **An empty jack can mean something.** `Inputs::is_wired` and `Outputs::is_wired` say so: a patched output of Maths leaves the
  sum, its empty inputs 2 and 3 are 10 V and 5 V, and Plaits plays on without a trigger.
- **Plaits** has sixteen models in `models.rs`. Gate colour and Decay are in its settings, because the real one hides them
  behind its buttons.
- **Clouds** is the granular mode. The slots for saved sounds and the other modes are left out.
- **Pamela's** has eight outputs with fourteen settings each, all on its little screen: a lamp shows its output, and the left and the right
  half of the screen go through the settings. It works out its outputs at every fourth sample.
- **Beat** needs about three seconds. An even row of clicks fits itself three at a time as well as four, so 120 was once heard as 160:
  a beat with something at its half and quarters now counts for more. Its tests play songs and plain clocks.
- `crates/lp-core/tests/eurorack.rs` checks their sound, and `packages/bench/tests/eurorack.js` the panels: every jack, every
  setting, the room between them, buttons and lamps. `cargo run --release -p lp-core --example cost` measures them.
  At 96 kHz Clouds took the most, 6 % of one core.

## Logic, and patches that come with the app

Logic, Keypad and Display (`logic.rs`, `keypad.rs`, `display.rs` in `crates/lp-core/src/blocks`;
looks in `packages/bench/src/logic.ts`) work with the gates of the synth modules: above
1 V is on. They make no sound, so they alone would leave the node asleep. A kind that
shows something by itself says so (`KindOf::shows`), and then the node runs while a
window is open, and sleeps again when the last one closes.

- A kind with keys needs a port for them in `compile.rs` (`listens`), or its presses are dropped.
- The Keypad holds the digit's four bits until the next key. Each press lasts at least
  20 ms with a gap after it, and up to 16 wait in line, so quick typing loses nothing.
- **Ready patches** are in `packages/bench/presets`, listed in `src/presets.ts`, and stand in
  the Library under Patches. One opens with `Bench.openTab`, never in the workspace that is open.
- The Calculator has 74 blocks and 152 cables, made by `presets/calculator.mjs`.
  `crates/lp-core/tests/calculator.rs` tries all 200 sums of two digits, and
  `packages/panels/tests/preset.js` opens it in the window. It is also the big patch to measure with.

## Kinds of signal, and how much goes through

To the core a cable carries samples or MIDI, and nothing else. What a jack is *for* (sound, CV, 1V/oct, gate, clock, MIDI)
matters to people only, so `packages/bench/src/signals.ts` works it out from the port's id. A new port that is a gate, a
clock or a pitch needs an id that these patterns know (`gate`, `trigger`, `reset`, `clock`, `pitch` and so on), or a line
in `ONLY`; otherwise it shows as plain CV. Ports that take a pitch are titled "1V/Oct".

- Colors and shapes are in `packages/gear/src/signals.ts`. A jack in a face has an anodized nut: round for what changes
  steadily, with six sides for what is only on or off, plain steel for sound. A jack in a side has an arrow in that color
  in a small dark eye. Cables only have their usual chevrons, which brighten with the signal. Flat collars, and sleeves
  around cables, were tried first and looked stuck on.
- The levels frame has two more numbers for each cable at its end when `LevelsLayout.swings` is set: the lowest and the
  highest value since the frame before, NaN while nothing sounds. For MIDI the highest is 1 if there was a message.
- Each cable has a texel in `Paint.glow`, so lights change without building the cables again. Nested floors have a `Paint`
  each, so the places in it are kept per `Paint`.
- The card at the pointer never takes the mouse, and hides while something is dragged or a menu is open.

Levels in volts and percent (`units.ts`) are another way to write the same decibels. The core, the patch and the places of
knobs know nothing of it. What compares with the sound is a voltage (0 dB is 10 V), and what turns it up or down is a
share (0 dB is 100 %). Anything new that prints decibels has to ask `inVolts()`.

## Drawing big patches

- Bodies with the same look are one `Bodies` in `stage.ts`: made once, and drawn together
  wherever they stand. What shares one is its key, so whatever `body()` or a form paints has
  to be in that key, and nothing that differs from block to block without being seen, such as
  the id of a jack. The Calculator takes about 130 draw calls a frame, and 700 without this.
- While something is dragged, all cables are written anew for each frame. `Paint.cables`
  writes straight into one array: lists made per corner took a third of the frame.
- To ask for the channels of every jack, `pieces` sorts the cables by block once.
- Settings shows how much of its time a processor core spends on the sound (`Mirror.load`).

## Pressing faster than the core answers

A switch turns to the opposite of what it shows, so the window has to show a press
at once (`Mirror.press`). When it waited for the answer, two quick presses on Mute
could both ask for the same and leave the channel muted.

## Versions and updates

The `.rpm` puts one version into `/usr/lib/livepatch-core` and is installed by
hand once. Later ones come by themselves and need no password, because they go to
`~/.local/share/livepatch/versions`.

- `.github/workflows/release.yml` builds a release when `main` gets a version that
  is not out yet, and GitHub signs which workflow, on which branch, made the file.
  To release: change the version in `Cargo.toml`, `Cargo.lock`,
  `apps/desktop/package.json` and its lock file, and write
  `packaging/changes/<version>.md`, which people see in the app.
- `apps/desktop/update.ts` looks at the releases when the window opens and every
  six hours, takes only `linux-v…` ones, checks signature, builder and SHA-256
  before it unpacks anything, and never goes to an older version.
  It gives up after 30 seconds of silence, because a look that never ends blocks
  all later ones, and looks again 20 seconds after the computer wakes up.
- A look that somebody asked for also tries a version again that failed here before.
- Nothing that runs is touched. The new version starts with the next start of the
  core, at login or by the button.
- **The core never waits for another unit when it ends.** Its unit comes after
  `wireplumber.service`, so systemd holds back a restart of WirePlumber until the
  core has stopped. Waiting for that restart (`put_back`) blocked both until
  systemd aborted the core, twice 45 seconds on Fedora, with no sound and no
  window. It happened when a card had been unplugged since the login. Hence
  `--no-block`.
- The window tries for 5 seconds to be the only one, because one that was just
  closed takes a second to go.
- `/usr/bin/livepatch-core` and `livepatch-window` are both `crates/lp-start`. It
  starts the newest version, and gives one up for good if the core ends twice
  within five seconds, if it does not answer after the button, or if the window
  does not show the patch. Then the setup is as it was before. An update can not
  replace `lp-start` itself, so a mistake there needs a new `.rpm`.
- The page has its own address, `livepatch://app/`, so what it keeps in
  `localStorage` does not depend on the folder of a version.

Still open:

- `bindings` know no endless knobs that send
  steps instead of a place, and were never tried with a real controller.
- The node stops as soon as the last app stops, which would cut off the tail of
  a delay or reverb. To be solved with the first block that has one.
- Tested against simulated devices, with PipeWire 1.0.5, 1.4.7 and 1.6.2, and in
  short runs on a real MOTU 828 at 96 kHz with 1.6.9.

## Testing

The tone of the simulated card swells and fades on every channel and pauses for up
to 4 seconds. A test that listens for less can take that for a fault.

`cargo test --workspace` needs no audio system. `crates/lp-core/tests/system.py`
runs the core against a real PipeWire with a simulated 828, and `stress.py` next
to it makes random edits there for as long as it is told to, while it checks that
every output plays what it should. `abuse.py` does what no interface should:
nonsense, floods, damaged files, a full disk, a killed core. `cargo run --release
-p lp-core --example cost` measures what a mixer costs.

Without realtime priority, as in a container, gaps of one cycle appear every few
seconds. PipeWire's own `pw-loopback` has as many there. Compare with it before
looking for the reason in the core.

`daw.py` plugs two `pw-cat` that look like a DAW into blocks. The real driver can be
tested without a DAW: PipeASIO's own `asio_loopback.exe` under Wine sends numbered
samples and says whether they come back whole and how late. Give Wine a clean
environment (`env -i`), and look for a core left over from an aborted test first
(`pgrep -af livepatch-core`): two at once double the sound and shift channels.

`volume.py` plays and pauses apps and looks who gets the volume keys and where every app
goes. It needs WirePlumber 0.5, as 0.4 has other rules.

`takeover.py` checks the taking of cards. It needs a kernel with `snd-aloop` and a
WirePlumber of its own, so run it on a virtual computer. There, compare dropouts
with plain PipeWire on the same card at the same number of samples.

`LIVEPATCH_SIMULATE=1 livepatch-core` runs without PipeWire, with a made-up 828, to
work on the interface. `packages/protocol/dev-server.mjs` puts it in a browser.

`packaging/rpm.sh` builds the Fedora package: the core, its service, and the
window (Electron with `apps/desktop`). Installing starts nothing. Opening the
window starts the core and turns it on for every login, and restarts a core whose
file an update has replaced. "Turn LivePatch off" in its menu, or
`systemctl --user disable --now livepatch-core`, ends it and gives everything back.
A patch of the test packages before 0.2 (version 1) is put aside, not opened.
