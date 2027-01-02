// Written by `cargo run -p lp-protocol --example typescript`. Do not edit.
// The explanations are in crates/lp-protocol.

export const PROTOCOL = 3;

export type Answer = { "answer": "welcome", protocol: number, catalog: Catalog, patch: Patch, revision: number, settings: Settings, devices: Array<Device>, cards: Array<Card>, apps: Array<Device>, programs: Array<Program>, shortcuts: Array<Shortcut>, keyboards: Array<Keyboard>, instruments: Array<Keyboard>, saved: Array<SavedWorkspace>, status: Status, layout: LevelsLayout, } | { "answer": "edited", revision: number, undo: Array<Edit>, } | { "answer": "loaded", revision: number, leftOut: Array<string>, } | { "answer": "opened", patch: Patch, leftOut: Array<string>, picture: string | null, } | { "answer": "sampled", sample: string, } | { "answer": "done" };

/**
 * A knob, key or pad of a MIDI controller that turns a parameter. A key or pad
 * puts it to the highest value while it is down, and to the lowest when it is up.
 */
export type Binding = { control: Control, block: string, param: string, 
/**
 * Where the parameter stands at either end of the knob, in its own unit.
 * `None`: the end of its range. Lowest above highest turns it around.
 */
lowest?: number, highest?: number, 
/**
 * Only for a switch: every press turns it to its other side, and letting go
 * does nothing. Otherwise it is on in the upper half of the knob.
 */
flips?: boolean, };

export type Block = { 
/**
 * A kind from the catalog.
 */
kind: string, 
/**
 * What the user calls it. For a block that opens a device, also the name
 * that other apps see.
 */
name: string, at: Point, 
/**
 * The group that it is in. `None`: it stands on the canvas itself.
 *
 * All blocks are in one list, with ids that are unique in the whole patch,
 * so everything reaches a block in a group the same way as any other. The
 * jacks of a group are the `group-in`, `group-out`, `group-midi-in` and
 * `group-midi-out` blocks in it, and their ids are the names of its ports.
 */
within?: string, 
/**
 * Only values that differ from the default, in the parameter's own unit.
 */
params?: { [key in string]: number }, 
/**
 * Settings that are not numbers to turn, such as which device.
 */
config?: Record<string, unknown>, 
/**
 * Channel strips, from left to right. Only for kinds that have them.
 */
strips?: Array<Strip>, 
/**
 * What the strips are mixed into. Only for kinds that have them.
 */
mixes?: Array<Mix>, 
/**
 * Effects dropped into the block. Every strip gets each of them, and the
 * order is the order that the sound goes through.
 */
modules?: Array<Module>, 
/**
 * The interface's own notes, such as size or folded rows. The core keeps
 * them and never looks inside.
 */
look?: unknown, };

/**
 * One cable carries any number of channels. An end that is not plugged in lies
 * somewhere on the canvas, and nothing sounds through the cable.
 */
export type Cable = { from: Source, to: Target, 
/**
 * Only for a cable that ends at a parameter: how far full CV moves it, as
 * a share of its travel. Negative turns the movement around.
 * A switch only takes the sign of it: it turns at 1 V.
 */
amount?: number, 
/**
 * As `amount`: this cable moves the parameter no lower and no higher than
 * this, in the parameter's own unit.
 */
lowest?: number, highest?: number, 
/**
 * As `amount`: this cable moves the parameter only to one side of where it
 * is set, and that place moves with the knob. A switch has none.
 */
only?: OneWay, 
/**
 * It is no cable but a wireless module, and this is its channel, from 1 to
 * [`Cable::WIRELESS`]. It is plugged in with one end at most, and that says
 * what it does: in an output it sends, in an input or at a parameter it receives. Everything
 * that is sent on a channel arrives at all who receive it, whatever group
 * they are in. The other end is where it lies while it is not plugged in.
 */
wireless?: number, look?: unknown, };

export type CableChannels = { cable: string, 
/**
 * 0 for MIDI.
 */
channels: number, 
/**
 * It closes a loop: what goes through it arrives 32 samples later.
 */
closesLoop: boolean, };

/**
 * A sound card, with everything on it that plays or records.
 */
export type Card = { 
/**
 * The same after it was plugged in again. Goes into [`Settings::leave`].
 */
id: string, name: string, 
/**
 * Whether LivePatch has it for itself. It can take a moment to get one.
 */
taken: boolean, 
/**
 * Samples per second that it can do. Empty for one that LivePatch never had.
 */
rates: Array<number>, };

export type Catalog = { kinds: Array<Kind>, 
/**
 * How many wireless channels there are, see [`crate::Cable::wireless`].
 */
wireless: number, };

export type Control = { 
/**
 * The [`crate::Keyboard::id`] of the controller. Empty: any that is hardware.
 */
device: string, 
/**
 * 1 to 16.
 */
channel: number, sends: ControlSends, };

export type ControlSends = { "type": "controller", number: number, } | { "type": "note", key: number, } | { "type": "pitchBend" };

/**
 * How the travel of a knob, 0 to 1, maps to its range.
 */
export type Curve = { "type": "linear" } | { "type": "log" } | { "type": "power", exponent: number, };

/**
 * Hardware that PipeWire knows, with all its channels. Never our own devices.
 */
export type Device = { 
/**
 * Goes into the `device` setting of a hardware block.
 */
id: string, name: string, direction: DeviceDirection, 
/**
 * One name per channel.
 */
channels: Array<string>, isDefault: boolean, };

/**
 * As seen from the patch: an `input` brings sound in.
 */
export type DeviceDirection = "input" | "output";

export type Direction = "in" | "out";

/**
 * The only way a patch changes. Every edit has an inverse, which the core
 * returns, so the interface keeps an undo list without knowing the rules.
 */
export type Edit = { "edit": "addBlock", id: string, block: Block, } | { "edit": "removeBlock", id: string, } | { "edit": "setWithin", id: string, within: string | null, } | { "edit": "renameBlock", id: string, name: string, } | { "edit": "moveBlock", id: string, at: Point, } | { "edit": "setLook", id: string, look: unknown, } | { "edit": "setConfig", id: string, key: string, value: unknown, } | { "edit": "setParam", id: string, param: string, value: number | null, } | { "edit": "addCable", id: string, cable: Cable, } | { "edit": "removeCable", id: string, } | { "edit": "replug", id: string, from: Source, to: Target, } | { "edit": "setAmount", id: string, amount: number | null, } | { "edit": "setLimits", id: string, lowest: number | null, highest: number | null, only?: OneWay, } | { "edit": "setWireless", id: string, channel: number, } | { "edit": "addBinding", id: string, binding: Binding, } | { "edit": "removeBinding", id: string, } | { "edit": "addStrip", id: string, strip: Strip, index: number, } | { "edit": "removeStrip", id: string, strip: string, } | { "edit": "renameStrip", id: string, strip: string, name: string, } | { "edit": "moveStrip", id: string, strip: string, index: number, } | { "edit": "routeStrip", id: string, strip: string, mix: string, to: Array<number> | null, } | { "edit": "addMix", id: string, mix: Mix, index: number, } | { "edit": "removeMix", id: string, mix: string, } | { "edit": "renameMix", id: string, mix: string, name: string, } | { "edit": "setMixChannels", id: string, mix: string, channels: number, } | { "edit": "moveMix", id: string, mix: string, index: number, } | { "edit": "addModule", id: string, module: Module, index: number, } | { "edit": "removeModule", id: string, module: string, } | { "edit": "moveModule", id: string, module: string, index: number, };

/**
 * Sent to every connected interface without being asked for.
 */
export type Event = { "event": "edited", revision: number, edits: Array<Edit>, patch?: Patch, 
/**
 * How long the parameters are on their way, see [`Command::Edit`].
 */
seconds?: number, } | { "event": "loaded", revision: number, patch: Patch, } | { "event": "settings", settings: Settings, } | { "event": "saved", saved: Array<SavedWorkspace>, } | { "event": "devices", devices: Array<Device>, } | { "event": "cards", cards: Array<Card>, } | { "event": "apps", apps: Array<Device>, } | { "event": "programs", programs: Array<Program>, } | { "event": "shortcuts", shortcuts: Array<Shortcut>, } | { "event": "keyboards", keyboards: Array<Keyboard>, } | { "event": "instruments", instruments: Array<Keyboard>, } | { "event": "moved", control: Control, value: number, } | { "event": "status", status: Status, } | { "event": "layout", layout: LevelsLayout, };

export type Jack = { block: string, 
/**
 * A port of the block's kind, `strip.<id>/<port>` or `mix.<id>/<port>`. For
 * a group, the id of one of the jacks in it.
 */
port: string, };

/**
 * A MIDI keyboard, or anything else that plays notes.
 */
export type Keyboard = { 
/**
 * Goes into the `keyboard` setting of a MIDI In block. Without one it hears all.
 */
id: string, name: string, };

export type Kind = { id: string, title: string, ports: Array<Port>, params: Array<Param>, 
/**
 * Its block name is a device that other apps see.
 */
namesDevice: boolean, 
/**
 * Can stand on the canvas.
 */
asBlock: boolean, 
/**
 * Can be dropped into a block with `strips`.
 */
asModule: boolean, 
/**
 * What each channel strip of this kind has. `null`: it has no strips.
 */
strip: StripKind | null, 
/**
 * What each mix of this kind has. `null`: it has no mixes.
 */
mix: MixKind | null, };

/**
 * The order of the numbers in a frame of levels: a peak for every channel of
 * every cable and of every meter, then the readings, then for every parameter
 * where it stands now with its CV, as travel from 0 to 1, then the traces, and last
 * the swings.
 */
export type LevelsLayout = { id: number, cables: Array<CableChannels>, meters: Array<Meter>, readings: Array<Reading>, 
/**
 * Only parameters that a CV cable moves.
 */
params: Array<ParamPlace>, traces: Array<Trace>, 
/**
 * Whether two numbers for each of `cables` follow: the lowest and the highest sample
 * since the last frame, in any of its channels and with the sign. NaN while nothing
 * sounds. A MIDI cable has 0 and 1 when something went through it, and else NaN.
 */
swings: boolean, };

/**
 * The end of a cable that is not plugged in.
 */
export type Loose = { loose: Point, 
/**
 * The group that it lies in.
 */
within?: string, };

/**
 * A level inside a block, there with or without a cable.
 */
export type Meter = { block: string, 
/**
 * `strip.<id>`: behind the strip's modules, in front of its pan and levels.
 * The strip's jack `out` has the same sound.
 * `mix.<id>`: what leaves the mix.
 */
path: string, channels: number, };

export type Mix = { id: string, name: string, channels: number, };

export type MixKind = { ports: Array<Port>, params: Array<Param>, 
/**
 * What every strip has once for each mix, such as its level in it.
 */
sends: Array<Param>, };

export type Module = { id: string, 
/**
 * A kind from the catalog with `asModule`.
 */
kind: string, };

export type OneWay = "up" | "down";

export type Param = { id: string, title: string, unit: Unit, min: number, max: number, default: number, curve: Curve, 
/**
 * What stands there in place of the number when it is all the way down, such
 * as `Off`.
 */
lowest: string | null, };

export type ParamPlace = { block: string, param: string, };

export type Patch = { 
/**
 * Always `livepatch`.
 */
format: string, version: number, blocks: { [key in string]: Block }, cables: { [key in string]: Cable }, 
/**
 * Which knob of a MIDI controller turns which parameter.
 */
bindings?: { [key in string]: Binding }, };

export type Point = { x: number, y: number, };

export type Port = { id: string, title: string, direction: Direction, signal: Signal, };

export type Problem = { code: ProblemCode, 
/**
 * For people, and it says what to do where that is known.
 */
message: string, 
/**
 * The block that it is about, if there is one.
 */
block?: string, };

export type ProblemCode = "badRequest" | "protocolMismatch" | "notFound" | "alreadyExists" | "invalid" | "loop" | "deviceMissing" | "tooManyChannels" | "noAudio";

/**
 * An app that plays or records.
 */
export type Program = { 
/**
 * Its program file in small letters. `discord` also for the other forms of Discord.
 */
id: string, name: string, 
/**
 * It uses a microphone, or plays the voices of a call.
 */
calls: boolean, };

/**
 * What an effect says about its work. NaN while it has nothing to do, because
 * it is off or at settings that change nothing. Otherwise for a compressor how
 * many decibels it turns down, for a noise gate 1 open and 0 closed, else 0.
 */
export type Reading = { block: string, 
/**
 * `strip.<id>/mod.<id>`, or empty for a block of its own.
 */
path: string, };

export type Reply = { id: number, ok: Answer, } | { id: number, error: Problem, };

/**
 * From the interface. The core answers every request with one [`Reply`].
 */
export type Request = { id: number, } & ({ "command": "hello", protocol: number, } | { "command": "edit", edits: Array<Edit>, seconds?: number, } | { "command": "recallScene", block: string, scene: string, seconds?: number, } | { "command": "setShortcut", action: string, keys: string, } | { "command": "play", block: string, key: number, velocity: number, } | { "command": "learn", on: boolean, } | { "command": "load", patch: Patch, } | { "command": "saveWorkspace", name: string, patch: Patch, picture?: string, } | { "command": "openWorkspace", name: string, } | { "command": "renameWorkspace", name: string, to: string, } | { "command": "removeWorkspace", name: string, } | { "command": "setSettings", settings: Settings, } | { "command": "levels" } | { "command": "quit" });

/**
 * A workspace that was saved under a name.
 */
export type SavedWorkspace = { name: string, blocks: number, 
/**
 * What it looked like, as a data URL.
 */
picture: string | null, };

export type Settings = { 
/**
 * Samples per second for the whole system. `null`: leave it to PipeWire.
 */
rate: number | null, 
/**
 * Samples per cycle, which is the delay. `null`: leave it to PipeWire.
 */
quantum: number | null, 
/**
 * The [`Card::id`] of each sound card that LivePatch leaves to the desktop and
 * other apps. It takes all others for itself.
 */
leave: Array<string>, 
/**
 * The system's default output, which is what the volume keys of a keyboard turn,
 * is always the Audio In that plays.
 */
followSound: boolean, };

/**
 * A key that works in every app. There are none without KDE, and without a scene.
 */
export type Shortcut = { 
/**
 * `scene-1` for the first key of the mixer, `next` or `previous`.
 */
action: string, 
/**
 * The mixer whose scenes it recalls: the one with `keys` in its config, or
 * else the first with a scene.
 */
mixer: string, 
/**
 * Such as `Meta+Ctrl+1`. Empty: it has no key.
 */
keys: string, };

/**
 * Audio and CV are the same samples to the core, and go into each other's
 * jacks. The difference is for people: which plug and colour a cable has, and
 * what it is sensibly plugged into. MIDI is messages, and goes only into MIDI.
 */
export type Signal = "audio" | "cv" | "midi";

export type Source = Jack | Loose;

export type Status = { connected: boolean, 
/**
 * False while nothing plays or records. The core then uses no processor time.
 */
running: boolean, rate: number, quantum: number, 
/**
 * PipeWire uses no smaller buffer than this. 0: unknown.
 */
leastQuantum: number, 
/**
 * What it was told to use, by us or by somebody else. 0: nothing.
 */
forcedQuantum: number, 
/**
 * Cycles since the start that were not finished in time.
 */
overloads: number, 
/**
 * Cycles that PipeWire ran without us while there was sound: a gap each.
 * One can happen when a device is added to a running patch.
 */
skipped: number, 
/**
 * Why the patch could not be saved. The core goes on trying.
 */
unsaved?: string, problems: Array<Problem>, };

export type Strip = { id: string, 
/**
 * Empty: named after what is plugged in.
 */
name: string, 
/**
 * For a mix, where each channel of the strip goes in it: the first number
 * is for the first channel. Channels of a mix count from 1, and 0 is
 * nowhere. A strip with one channel goes to every channel in the list. A mix
 * that is not in here gets channel to channel, and one channel goes to the
 * first two.
 */
routes?: { [key in string]: Array<number> }, };

export type StripKind = { ports: Array<Port>, params: Array<Param>, };

export type Target = Jack | { block: string, param: string, } | Loose;

/**
 * What a block holds, as a picture. A looper has 3 numbers and then the loudest
 * sample in each of `count - 3` equal parts of its loop. The 3 are what it does (0 empty,
 * 1 stopped, 2 playing, 3 recording the loop, 4 adding to it), where it is in the loop, from 0 to
 * 1, and how many seconds the loop has.
 *
 * A sampler has what it does (0 empty, 1 ready, 2 recording, 3 reading its file, 4 its
 * file is missing), seconds, and how many slices there are. Then where each of 64 slices
 * begins, as a share of the recording. Then 32 pairs for what sounds: a place, or -1, and
 * for a grain its side from -1 to 1, for a whole voice 2. The rest is the picture.
 */
export type Trace = { block: string, count: number, };

export type Unit = "none" | "decibels" | "hertz" | "seconds" | "percent" | "ratio" | "metres" | "switch";
