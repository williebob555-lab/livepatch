/* What each block looks like. Everything about its controls comes from the core's catalog. */
import { isPlace } from './workspaces.ts';
import { dress, edge, formOf, GRID, holds, LOOKS, rgb, trace, type Area, type Gear, type Line, type LookName, type Mark, type Rgb, type ShapePoint, type Show, type Socket, type Word } from '@livepatch/gear';
import { toTravel, type Block, type Device, type Kind as CoreKind, type Edit, type Param, type Source, type Target } from '@livepatch/protocol';
import { clockSettings, inputSettings, type Room } from './block-settings.ts';
import type { Mirror } from './core.ts';
import { nameOfScene } from './scenes.ts';
import { buildInputs, isApp, moreKey } from './inputs.ts';
import { buildMixer, mixerSettings } from './mixer.ts';
import { POD_GO } from './pod-go.ts';
import { SCREENS, screenOf, VOWELS, type Box, type Grip, type Screen } from './screens.ts';
import { bodyOf } from './bodies.ts';
import { SLOPES, TYPES } from './parametric.ts';
import { buildClouds, buildMaths, buildPamela, buildPlaits, buildRipples, buildSto, GOALS, MODELS, plaitsSettings, RATES, SCALES, WAVES } from './eurorack.ts';
import { CUTS, MODES, samplerSettings } from './sampler.ts';
import { GATES } from './logic.ts';
import { ANY, ROOTS, type Scene } from './modulation.ts';
import { SKINS, skinOf } from './skins.ts';
import { CHORDS, controlSettings, GRIDS, INVERSIONS, KEYS, midiClockSettings, midiOutSettings, ORDERS, polySettings, rollSettings } from './midi.ts';
import { keyboardSettings } from './synth.ts';
import { buildSpeakers, PANNER, roomOf, SPEAKERS, speakersSettings } from './surround.ts';
import { VIEWS } from './tuner.ts';
import { LAYOUTS, SCENES, STYLES } from './views.ts';
import { buildPortal, buildUnit, isUnit, signalOf } from './unit.ts';
import { carries } from './signals.ts';
import { inVolts, linearly } from './units.ts';
import { buildPack, channelsOnAir, WIRELESS } from './wireless.ts';

SKINS.set(POD_GO.id, POD_GO);

/** The blocks, in the order of the list to add from. */
export interface Kind {
  title: string;
  about: string;
  look: LookName;
  group: string;
  also: string;
  /** Fills the piece with what is on its face. Without it that comes from the core's catalog, as on a pedal. */
  build?(p: Piece, id: string, b: Block, m: Mirror): void;
  /** Makes its settings, again after every change of the patch. `room` gives the edits that make room for a larger block. */
  settings?(m: Mirror, id: string, room: Room): () => HTMLElement[];
}
export const KINDS: Record<string, Kind> = {
  'app-in': { title: 'Audio In', about: 'Sound from an app', look: 'green', group: 'Apps', also: 'application music game browser virtual output playback multi channel network dante ableton daw', settings: (...all) => inputSettings(...all) },
  'app-out': { title: 'App Mic', about: 'A microphone for an app', look: 'purple', group: 'Apps', also: 'application discord record microphone virtual input stream multi channel network dante ableton daw', settings: (...all) => inputSettings(...all) },
  'hardware-in': { title: '828 In', about: 'Inputs of the 828', look: 'rack', group: 'Hardware', also: 'motu microphone line device interface' },
  'hardware-out': { title: '828 Out', about: 'Outputs of the 828', look: 'rack', group: 'Hardware', also: 'motu speakers headphones monitor television device interface' },
  mixer: { title: 'Mixer', about: 'Levels, pan, mute and solo', look: 'crimson', group: 'Mixing', also: 'console fader channel sum', build: (...all) => buildMixer(...all), settings: (...all) => mixerSettings(...all) },
  wireless: { title: 'Wireless', about: 'Goes into any jack, and joins others on its channel', look: 'black', group: 'Mixing', also: 'module wifi radio transmitter receiver send return bus aux channel sync jack', build: (p, _, b) => buildPack(p, (b.config?.['channel'] as number | undefined) ?? 1, b.config?.['way'] as 'sends' | 'gets' | undefined, b.config?.['dx'] as number | undefined, b.config?.['dy'] as number | undefined, b.config?.['wide'] as number | undefined) },
  eq: { title: 'EQ', about: 'Low cut, low, mid and high', look: 'orange', group: 'Effects', also: 'equalizer tone filter bass treble' },
  'parametric-eq': { title: 'Parametric EQ', about: 'Eight bands to drag, over the sound itself', look: 'navy', group: 'Effects', also: 'equalizer tone filter bell shelf notch low high cut pass band q spectrum analyzer analyser pro pedal eurorack module' },
  compressor: { title: 'Compressor', about: 'Evens out loud and quiet', look: 'blue', group: 'Effects', also: 'dynamics loudness squash' },
  'noise-gate': { title: 'Noise Gate', about: 'Silence between the words', look: 'red', group: 'Effects', also: 'dynamics noise silence expander' },
  gain: { title: 'Gain', about: 'Louder or quieter, and adds up what goes in', look: 'teal', group: 'Mixing', also: 'volume level boost amplifier amp louder quieter attenuator trim combine sum merge pedal eurorack module' },
  delay: { title: 'Delay', about: 'Echoes that bend like tape', look: 'sky', group: 'Effects', also: 'echo repeat tape time slapback wobble feedback clock sync tempo rhythm dotted pedal eurorack module', settings: (m, id) => clockSettings(m, id) },
  reverb: { title: 'Reverb', about: 'A room of any size, or a frozen one', look: 'violet', group: 'Effects', also: 'room hall space ambience tail freeze hold drone pedal eurorack module' },
  looper: { title: 'Looper', about: 'Records a loop, and more on top of it', look: 'light', group: 'Effects', also: 'loop record overdub sample tape reverse half speed waveform pedal eurorack module' },
  wavefolder: { title: 'Wavefolder', about: 'Folds a wave until it growls', look: 'bronze', group: 'Effects', also: 'fold wave folder distortion west coast harmonics shaper saturation fuzz mangle pedal eurorack module' },
  vowel: { title: 'Vowel', about: 'Makes any sound say A, E, I, O, U', look: 'rose', group: 'Effects', also: 'formant filter talk box voice speech mouth wah vocal mangle pedal eurorack module' },
  shifter: { title: 'Frequency Shifter', about: 'Moves every tone by the same hertz, up or down', look: 'mint', group: 'Effects', also: 'bode shift hertz ring modulator bell metallic detune barber pole phaser mangle pedal eurorack module' },
  comb: { title: 'Comb', about: 'Rings at one note, like a string or a pipe', look: 'olive', group: 'Effects', also: 'comb filter resonator string pluck karplus strong flanger tune metallic mangle pedal eurorack module' },
  tuner: { title: 'Tuner', about: 'Which note it is, and how far off', look: 'navy', group: 'Effects', also: 'tune tuning pitch note cents hertz strobe needle chromatic guitar bass string a4 440 frequency cv mute pedal eurorack module' },
  scope: { title: 'Scope', about: 'Draws the wave of any sound or CV, and of a second one', look: 'fern', group: 'Visual', also: 'oscilloscope waveform wave volts trigger lissajous xy view visual visualizer visualization analyzer display screen meter lfo envelope pedal eurorack module' },
  spectrum: { title: 'Spectrum', about: 'How loud the lows, mids and highs are', look: 'lagoon', group: 'Visual', also: 'analyzer analyser frequency fft bars waterfall spectrogram sonogram hertz view visual visualizer visualization display screen pedal eurorack module' },
  'stereo-view': { title: 'Stereo View', about: 'How wide a sound is, and whether both sides go together', look: 'rust', group: 'Visual', also: 'goniometer vectorscope phase correlation mono width balance left right view visual visualizer visualization display screen meter pedal eurorack module' },
  visualizer: { title: 'Visualizer', about: 'Four scenes that dance to the music', look: 'dusk', group: 'Visual', also: 'visual visualization show lights animation picture hills tunnel mercury marbles milkdrop music beat screen pedal eurorack module' },
  speakers: { title: 'Speakers', about: 'Your room: each speaker in its place with its own output, and all of it on headphones', look: 'slate', group: 'Surround', also: 'surround sound room setup speaker layout arrangement monitor headphones binaural 5.1 7.1 atmos quad subwoofer bass management crossover delay align calibrate test output multi channel dante', build: (...all) => buildSpeakers(...all), settings: (...all) => speakersSettings(...all) },
  panner: { title: 'Panner', about: 'Puts a sound anywhere in the room, by hand or CV', look: 'amber', group: 'Surround', also: 'surround sound pan position place move room 3d spatial speaker 5.1 7.1 atmos quad xy orbit cv pedal eurorack module' },
  sampler: { title: 'Sampler', about: 'Plays a recording: whole, in slices, or as a cloud', look: 'violet', group: 'Synth', also: 'sample slice chop breakbeat drum loop granular grains cloud texture record wav file stretch one shot pedal eurorack module', settings: (m, id) => samplerSettings(m, id) },
  'midi-in': { title: 'MIDI In', about: 'Notes from a keyboard, as MIDI, and as pitch and gate', look: 'teal', group: 'Synth', also: 'keyboard keys keystep controller cv gate pitch note velocity', settings: (m, id) => keyboardSettings(m, id) },
  keyboard: { title: 'Keyboard', about: 'Notes from the mouse or the computer’s keys', look: 'black', group: 'Synth', also: 'piano keys midi play type note button pitch gate cv virtual' },
  poly: { title: 'Poly Synth', about: 'Plays whole chords from a MIDI cable', look: 'coral', group: 'Synth', also: 'polyphonic synthesizer midi chords keys pad brass strings bass pluck organ voices unison subtractive instrument pedal eurorack module', settings: (m, id) => polySettings(m, id) },
  'midi-cv': { title: 'MIDI to CV', about: 'Every part of a MIDI cable, as CV for any knob', look: 'teal', group: 'MIDI', also: 'convert split pitch gate velocity bend mod wheel pressure aftertouch control change cc controller knob keyboard module pedal eurorack', settings: (m, id) => controlSettings(m, id) },
  'cv-midi': { title: 'CV to MIDI', about: 'Turns pitch and gate into MIDI notes', look: 'teal', group: 'MIDI', also: 'convert pitch tracker sequencer gate velocity note midi out guitar bass module pedal eurorack' },
  'midi-out': { title: 'MIDI Out', about: 'Plays an instrument, or Ableton', look: 'teal', group: 'MIDI', also: 'hardware synth instrument drum machine daw ableton live app send usb port module pedal eurorack', settings: (m, id) => midiOutSettings(m, id) },
  clock: { title: 'Clock', about: 'One tempo for everything, its own or Ableton’s', look: 'cobalt', group: 'MIDI', also: 'tempo bpm sync midi clock ableton live daw follow lead transport start stop master reset beat metronome module pedal eurorack', settings: (m, id) => midiClockSettings(m, id) },
  arp: { title: 'Arpeggiator', about: 'Plays the notes of a chord one by one', look: 'cherry', group: 'MIDI', also: 'arp arpeggio up down random hold latch chord midi notes tempo clock module pedal eurorack' },
  chord: { title: 'Chord', about: 'Makes a chord of every key', look: 'aqua', group: 'MIDI', also: 'chords major minor seventh harmony harmonizer key scale strum inversion midi notes module pedal eurorack' },
  roll: { title: 'Piano Roll', about: 'Draw notes, or record them, and they go round', look: 'ultra', group: 'MIDI', also: 'sequencer midi clip pattern melody chords notes draw record loop ableton clock module pedal eurorack', settings: (m, id) => rollSettings(m, id) },
  oscillator: { title: 'Oscillator', about: 'A tone in four shapes', look: 'yellow', group: 'Synth', also: 'vco osc sine saw pulse square triangle tone sound source' },
  filter: { title: 'Filter', about: 'Takes away the highs, and can sing', look: 'indigo', group: 'Synth', also: 'vcf ladder low pass resonance cutoff moog' },
  envelope: { title: 'Envelope', about: 'How a note begins and ends', look: 'magenta', group: 'Synth', also: 'adsr attack decay sustain release eg gate cv' },
  vca: { title: 'VCA', about: 'Loudness by CV', look: 'lime', group: 'Synth', also: 'amplifier level gain volume tremolo cv' },
  lfo: { title: 'LFO', about: 'Slow movement for other knobs', look: 'ivory', group: 'Synth', also: 'modulation wobble vibrato random sample hold clock cv' },
  sequencer: { title: 'Sequencer', about: 'Plays eight notes round and round', look: 'orange', group: 'Synth', also: 'step sequence clock tempo bpm melody pattern arpeggio notes pitch gate reset cv' },
  noise: { title: 'Noise', about: 'White, pink and red', look: 'light', group: 'Synth', also: 'hiss wind random sound source brown' },
  'sample-hold': { title: 'Sample & Hold', about: 'Keeps a value until the next trigger', look: 'green', group: 'Synth', also: 's&h random steps trigger glide slew cv' },
  math: { title: 'Math', about: 'Adds, inverts, offsets and multiplies', look: 'blue', group: 'Synth', also: 'sum invert offset multiply ring modulator attenuverter voltage cv' },
  curves: { title: 'Curves', about: 'An LFO or envelope that you draw', look: 'blush', group: 'Synth', also: 'draw hand lfo envelope shape function wavetable automation loop clock sync modulation eg cv pedal eurorack module' },
  chance: { title: 'Chance', about: 'Lets some gates through, and not others', look: 'plum', group: 'Synth', also: 'random probability coin toss bernoulli gate trigger skip generative cv pedal eurorack module' },
  dice: { title: 'Dice', about: 'Another value at each trigger, or nearly the same again', look: 'red', group: 'Synth', also: 'random value roll generative turing machine loop sequence sample hold cv pedal eurorack module' },
  quantizer: { title: 'Quantizer', about: 'Brings any CV to the notes of a scale', look: 'sage', group: 'Synth', also: 'pitch quantize scale key root chord major minor pentatonic note tune generative 1v/oct cv pedal eurorack module' },
  xy: { title: 'XY Pad', about: 'One dot that blends up to eight sources', look: 'petrol', group: 'Synth', also: 'vector joystick morph crossfade fade blend pad mixer touch kaoss two cv modulation pedal eurorack module' },
  follower: { title: 'Follower', about: 'How loud a sound is, as CV', look: 'green', group: 'Synth', also: 'envelope follower detector level loudness sidechain duck gate trigger cv app music' },
  tracker: { title: 'Pitch Tracker', about: 'Plays a synth from a guitar, a bass or a voice', look: 'purple', group: 'Synth', also: 'pitch to cv 1v/oct volt per octave tracker follow guitar bass voice sing string note gate level live audio to midi snap quantize glide pedal eurorack module' },
  beat: { title: 'Beat', about: 'Hears the beat of a song, and gives a clock', look: 'crimson', group: 'Synth', also: 'bpm tempo beat detector tracker clock sync music song cv trigger' },
  maths: { title: 'Maths', about: 'After Make Noise: two slopes, and sums', look: 'maths', group: 'Eurorack', also: 'make noise function generator envelope slew lfo attenuverter mixer math or sum eor eoc module modular', build: (...all) => buildMaths(...all) },
  plaits: { title: 'Plaits', about: 'After Mutable Instruments: sixteen sounds', look: 'plaits', group: 'Eurorack', also: 'mutable instruments macro oscillator voice fm wavetable chord speech string modal drum kick snare hat module modular', build: (...all) => buildPlaits(...all), settings: (m, id) => plaitsSettings(m, id) },
  clouds: { title: 'Clouds', about: 'After Mutable Instruments: sound in grains', look: 'clouds', group: 'Eurorack', also: 'mutable instruments granular grains texture freeze reverb ambient stretch effect module modular', build: (...all) => buildClouds(...all) },
  sto: { title: 'STO', about: 'After Make Noise: a small oscillator', look: 'sto', group: 'Eurorack', also: 'make noise oscillator vco sine sub shape bass sync fm module modular', build: (...all) => buildSto(...all) },
  ripples: { title: 'Ripples', about: 'After Mutable Instruments: a liquid filter', look: 'ripples', group: 'Eurorack', also: 'mutable instruments filter vcf low band high pass resonance module modular', build: (...all) => buildRipples(...all) },
  pamela: { title: 'Pamela’s PRO Workout', about: 'After ALM: one clock, eight outputs', look: 'pamela', group: 'Eurorack', also: 'alm busy circuits clock trigger lfo euclid random divider multiplier sequence modulation module modular pams', build: (...all) => buildPamela(...all) },
  logic: { title: 'Logic', about: 'AND, OR, XOR and the others: two signals decide a third', look: 'blue', group: 'Logic', also: 'gate and or xor nand nor xnor not invert boolean digital binary computer trigger cv' },
  keypad: { title: 'Keypad', about: 'Digits, +, − and =, to press or to type', look: 'light', group: 'Logic', also: 'calculator number keys buttons input switch digit bcd binary computer' },
  display: { title: 'Display', about: 'One digit of seven segments', look: 'glow', group: 'Logic', also: '7 segment seven led number digit calculator hex bcd binary computer screen' },
  mix: { title: 'Mix', about: 'Three signals into one, sound or CV', look: 'orange', group: 'Mixing', also: 'mini mixer sum add combine merge attenuverter attenuator invert cv gain level pedal eurorack module' },
  group: { title: 'Custom Block', about: 'A workspace of its own, in a Pod Go', look: 'black', group: 'Custom', also: 'pod go pedalboard group custom block nested multi effects floor unit skin', build: (p, id, b, m) => buildUnit(p, id, b, m, saying(p)) },
  'group-in': { title: 'Portal In', about: 'Inside a custom block: one of its jacks', look: 'rack', group: 'Custom', also: 'group input jack effects return', build: (p, id, b, m) => buildPortal(p, id, b, m, saying(p)) },
  'group-out': { title: 'Portal Out', about: 'Inside a custom block: one of its jacks', look: 'rack', group: 'Custom', also: 'group output jack effects send main', build: (p, id, b, m) => buildPortal(p, id, b, m, saying(p)) },
};
/** Whether this core has such blocks. A wireless module is none to the core, but it is taken from the same list. */
export const knows = (m: Mirror, kind: string) => (kind === WIRELESS ? channelsOnAir(m) > 0 : !!m.kind(kind));
export const isHardware = (kind: string) => kind === 'hardware-in' || kind === 'hardware-out';
/** The 828 on the bench is one block of the core for each of its jacks, and an Audio In or App Mic one for each channel. `unit` holds them together. */
export const hasRows = (kind: string) => isHardware(kind) || isApp(kind);
export const unitOf = (id: string, b: Block) => (hasRows(b.kind) && lookOf(b).unit) || id;

/** What a person changed about how a block looks. It is in the block's `look`, which the core keeps. */
export interface Style {
  /** The body. */
  color?: string;
  /** Its other parts, by the ids in `Piece.coats`. */
  colors?: Record<string, string>;
  shape?: ShapePoint[];
  /** 1 is just large enough. */
  size?: number;
  labels?: Record<string, string>;
  /** Where parts of the face were put. */
  places?: Record<string, [number, number]>;
}
export interface Look {
  unit?: string;
  row?: number;
  /** By mixer, the strip or mix that the network cable last joined this channel with. */
  was?: Record<string, string>;
  /** Which of its bodies it wears, see `bodies.ts`. */
  body?: string;
  /** What a person calls the whole rack. */
  title?: string;
  style?: Style;
}
export const lookOf = (b: Block) => (b.look ?? {}) as Look;
/** What stands on a rack above its jacks. */
export const titleOf = (b: Block) => lookOf(b).title || KINDS[b.kind]!.title;

/** A name on a piece: of a block, or of a channel or mix in it, of the whole rack, or the print beside a control. */
export interface Name {
  block: string;
  strip?: string;
  mix?: string;
  title?: true;
  /** Which scene of a mixer, from 0. */
  scene?: number;
  label?: { id: string; usual: string };
}
/** What a name is now, how to change it, and what stands there without one. That is null where there has to be one. */
export function nameOf(m: Mirror, p: Piece, { block, strip, mix, title, label, scene }: Name): { now: string; usual: string | null; edits(name: string): Edit[] } {
  const b = m.patch.blocks[block]!;
  const looks = (change: (look: Look) => Look): Edit[] => p.blocks.map((id) => ({ edit: 'setLook', id, look: change(lookOf(m.patch.blocks[id]!)) }));
  if (strip) return { now: b.strips?.find((s) => s.id === strip)?.name ?? '', usual: p.words.find((w) => w.names === strip)?.text ?? '', edits: (name) => [{ edit: 'renameStrip', id: block, strip, name }] };
  if (mix) return { now: b.mixes?.find((q) => q.id === mix)?.name ?? '', usual: null, edits: (name) => [{ edit: 'renameMix', id: block, mix, name }] };
  if (scene !== undefined) return nameOfScene(block, b, scene);
  if (title) {
    const usual = KINDS[b.kind]!.title;
    return { now: titleOf(b), usual, edits: (name) => looks(({ title: _, ...look }) => (name && name !== usual ? { ...look, title: name } : look)) };
  }
  if (label) {
    const { id, usual } = label;
    return {
      now: p.style.labels?.[id] ?? usual,
      usual,
      edits: (name) => looks(({ style, ...look }) => {
        const { labels, ...others } = style ?? {};
        const { [id]: _, ...rest } = labels ?? {};
        const now = name && name !== usual ? { ...rest, [id]: name } : rest;
        const next = { ...others, ...(Object.keys(now).length ? { labels: now } : {}) };
        return Object.keys(next).length ? { ...look, style: next } : look;
      }),
    };
  }
  return { now: b.name, usual: null, edits: (name) => [{ edit: 'renameBlock', id: block, name }] };
}

/** What a control does, besides how it looks. */
export type Action =
  /** Turns this parameter, and others along with it. */
  | { does: 'param'; block: string; param: string; spec: Param; also?: { block: string; param: string; spec: Param }[];
      /** It acts as soon as it is pressed, and undo leaves it alone: the keys of a tape machine. */
      now?: boolean }
  /** Plays a note for as long as it is held. */
  | { does: 'play'; block: string; key: number }
  /** Opens the settings of the piece, for the 828 at this jack. */
  | { does: 'settings'; block?: string }
  /** Something else that a key does. `room` makes room for a piece that gets bigger. */
  | { does: 'view'; go(room: Room): void }
  /** A knob for something that is no parameter of a block. */
  | { does: 'hold'; hold: Hold }
  /** On a unit: go inside, choose what one control is for or look at all of them, and other knobs under the screen. */
  | { does: 'enter' }
  | { does: 'ties' }
  | { does: 'tie'; key: string }
  | { does: 'page'; by: number };
export interface Piece extends Gear {
  /** It is the tray of this gear, see `tray.ts`, and goes along with it. */
  of?: Piece;
  /** Which parameter the CV moves that each control of a tray is for. */
  trays?: Map<string, { block: string; param: string }>;
  kind: string;
  blocks: string[];
  actions: Map<string, Action>;
  /** Places that show and rename a name. */
  names: Map<string, Name>;
  style: Style;
  /** The parts that can have a colour of their own. `body` is `Style.color`, the others are in `Style.colors`. */
  coats: { id: string; title: string; usual: string }[];
  /** The parts of the face that can be moved, with the room each one needs. */
  parts: Map<string, { title: string; at: [number, number]; needs: Area }>;
  /** While the pointer is in this place on it, or a cable in the hand comes near, the camera leans this far. */
  lean?: { near: Area; to: number };
  /** The dot on its screen that goes with the sound, and the picture it moves in. */
  dot?: Box & { part: string; floor: number; place: NonNullable<Screen['dot']> };
  /** What lights up on it at each step that the core says it is at. */
  stages?: (Mark & { part?: string })[][];
  /** What lights up on it for a number that the core says of its work, which is NaN while it says none. */
  lamps?(now: number): (Mark & { part?: string })[];
  /** Controls whose value is not printed on it. It is told beside them, while the pointer is there. */
  tells?: Map<string, string>;
  /** The picture of a loop, in the core's `Trace` of this block. What lies outside of `from` and `to`, 0 to 1, is not played. */
  wave?: Box & { part: string; block: string; from: number; to: number; color: Rgb };
  /** A picture that goes on by itself, from what the core tells of this block (`Trace`), with lettering. What it draws counts
      from the corner of its box. `past` is from the call before, `time` is in seconds, and `sample` is for a picture of the block. */
  moving?: Box & { part: string; block: string; sample: number[]; draw(told: Iterable<number> | undefined, time: number, past: unknown): Scene };
  /** The places on its screens that a hand can take. */
  grips?: Hold[];
  /** A place where a double click puts something new, from 0 to 1 from the lower left. It is null when there is no room, and `none` says so. */
  adds?: Box & { none: string; at(x: number, y: number): Edit[] | null };
  /** A place that does something as soon as it is pressed: a key that sounds while it is held, or something else when it is let go. */
  touches?: Box & { at(x: number): { key: number } | { go(): void } | null };
  /** For a parameter that has no control now: the one that stands for it. */
  stands?(param: string): string;
  /** Where the face lies in the body. */
  face: { x: number; y: number };
}
/** A grip on the screen of a piece, with the picture that it is on. */
export interface Hold extends Box {
  id: string;
  part: string;
  grip: Grip;
  /** What it sets, and what those parameters are now. */
  edits(x: number, y: number): Edit[];
  now(): Edit[];
  /** A hand took it. */
  pick?(): void;
  /** It can be taken anywhere on its picture, and goes to the hand at once. `path` is all that the hand did since then, from 0
      to 1 from the lower left, and `straight` asks for a line from its first place to the last. Always the same parameters. */
  draws?(path: [number, number][], straight: boolean): Edit[];
  /** What a double click does, instead of going back to the usual values. */
  twice?(): Edit[];
  /** What the wheel does over it, in notches. Without this it zooms, as everywhere. */
  wheel?(by: number): Edit[];
  /** What its menu has before that of the piece. */
  menu?(): { text: string; edits: Edit[] }[];
}
/** What a hand can take on a picture in this `box`. `path` comes before the names of its parameters, as in `strip.a/mod.b/`. */
export function gripsOf(screen: Screen, box: Box, block: string, b: Block, params: Param[], part: string, path = ''): Hold[] {
  const all = (values: Record<string, number>): Edit[] => Object.entries(values).flatMap(([param, value]) => {
    const spec = params.find((q) => q.id === param);
    return spec ? [{ edit: 'setParam', id: block, param: path + param, value: Math.max(spec.min, Math.min(spec.max, value)) }] : [];
  });
  return screen.grips.map((grip) => ({
    ...box, part, grip, id: path + grip.id,
    edits: (x, y) => all(grip.set(x, y)),
    now: () => all(Object.fromEntries(Object.keys(grip.set(...grip.at)).flatMap((param) => {
      const spec = params.find((q) => q.id === param);
      return spec ? [[param, valueOf(b, path + param, spec)]] : [];
    }))),
  }));
}
/** What moves by itself on a piece, as it looks at one moment: at rest, or while it hears its sample. */
export function still({ moving }: Piece, sounds: boolean): { marks: Mark[]; words: Word[]; shows: Show[] } {
  if (!moving) return { marks: [], words: [], shows: [] };
  const { marks, words, show } = moving.draw(sounds ? moving.sample : undefined, 0, undefined);
  const there = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: q.x + moving.x, y: q.y + moving.y });
  return { marks: marks.map(there), words: words.map(there), shows: show ? [{ ...there(show), id: 'still' }] : [] };
}
export interface End {
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** In a jack in a face: the plug stands up, and the cable leaves it this way. */
  front?: boolean;
  /** It shares its jack, and this is its place from below. `x` and `y` are the middle of the heads, `root` is the jack. */
  stack?: { level: number; root: { x: number; y: number; dx: number; dy: number } };
  /** It is at the Y on another cable, which goes this way there. */
  tee?: { side: -1 | 1; thin: boolean; dx: number; dy: number };
}

let pen: OffscreenCanvasRenderingContext2D | null = null;
export function width(text: string, size: number, font: 'plain' | 'heavy'): number {
  pen ??= new OffscreenCanvas(8, 8).getContext('2d');
  if (!pen) return text.length * size * 0.6;
  pen.font = font === 'heavy' ? '900 100px "LivePatch Archivo", sans-serif' : '700 100px "LivePatch Inter", sans-serif';
  return (pen.measureText(text).width * size) / 100;
}
/** The text, smaller or cut off when it does not fit. */
export function fitted(w: Word, most: number, least: number): Word {
  let { size, text } = w;
  const font = w.font ?? 'plain';
  while (size > least && width(text, size, font) > most) size -= 0.5;
  while (text.length > 2 && width(text, size, font) > most) text = `${text.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  return { ...w, size, text };
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Counted in semitones from middle C, which is C4. */
export const noteName = (value: number) => `${NOTES[((Math.round(value) % 12) + 12) % 12]}${4 + Math.floor(Math.round(value) / 12)}`;
/** The notes that the echoes of a clocked Delay come in, and how many beats each is. As in `delay.rs`. */
export const ECHOES: [name: string, beats: number][] = [
  ['1/32', 1 / 8], ['1/16 T', 1 / 6], ['1/16', 1 / 4], ['1/8 T', 1 / 3], ['1/16 D', 3 / 8], ['1/8', 1 / 2], ['1/4 T', 2 / 3], ['1/8 D', 3 / 4], ['1/4', 1], ['1/2 T', 4 / 3], ['1/4 D', 3 / 2], ['1/2', 2], ['1/2 D', 3], ['1/1', 4],
];
/** With a clock in it, a Delay takes its time from there. */
export const clocked = (m: Mirror, id: string) => Object.values(m.patch.cables).some((c) => 'port' in c.to && c.to.block === id && c.to.port === 'clock' && (c.wireless || 'port' in c.from));
/** A vowel, or the two that it lies between. */
const between = (value: number) => (Math.abs(value - Math.round(value)) < 0.05 ? VOWELS[Math.round(value)]! : `${VOWELS[Math.floor(value)]}–${VOWELS[Math.ceil(value)]}`);
export function say(p: Param, value: number): string {
  if (p.lowest !== null && value <= p.min) return p.lowest;
  const digits = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
  const sign = (v: number) => (p.min < 0 && p.max > 0 && +digits(v) > 0 ? '+' : '');
  switch (p.unit) {
    case 'decibels':
      if (inVolts()) return linearly(p, value);
      return `${sign(value)}${digits(value).replace('-0.0', '0.0')} dB`;
    case 'hertz':
      if (p.id === 'a4') return `${value.toFixed(1)} Hz`;
      if (p.id === 'fine') return `${sign(value)}${value.toFixed(1).replace('-0.0', '0.0')} Hz`;
      if (p.min < 0) return `${sign(value)}${value.toFixed(0).replace(/^-0$/, '0')} Hz`;
      return value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${value.toFixed(0)} Hz`;
    case 'seconds':
      return value >= 1 ? `${value.toFixed(1)} s` : `${(value * 1000).toFixed(value < 0.01 ? 1 : 0)} ms`;
    case 'ratio':
      return `${value.toFixed(1)}:1`;
    case 'metres':
      return `${sign(value)}${value.toFixed(2).replace(/^-0\.00$/, '0.00')} m`;
    case 'percent':
      if (p.id === 'pan') return Math.round(value) === 0 ? 'C' : `${Math.abs(value).toFixed(0)} ${value < 0 ? 'L' : 'R'}`;
      return `${value.toFixed(0)} %`;
    default:
      // It has no steps between.
      if (p.id === 'tempo') return `${Math.round(value)} BPM`;
      if (p.id === 'bpm') return value.toFixed(1);
      if (p.id === 'model') return MODELS[Math.round(value)] ?? '';
      if (p.id === 'threshold') return `${digits(value)} V`;
      if (p.id === 'clocks') return `${[1, 2, 4, 8, 24][Math.round(value)]} a beat`;
      if (p.id === 'speed') return ['Half', 'As heard', 'Double'][Math.round(value)] ?? '';
      if (p.id === 'vowel') return between(value);
      if (p.id === 'throat') return `${sign(value)}${digits(value).replace('-0.0', '0.0')} st`;
      if (p.id === 'note') return ECHOES[Math.round(value)]?.[0] ?? '';
      if (p.id === 'shape') return between4(value);
      if (p.id === 'second') return `${Math.round(value) > 0 ? '+' : ''}${Math.round(value) || 0} st`;
      if (p.id === 'detune') return `${value.toFixed(0)} ct`;
      if (p.id === 'voices') return String(Math.round(value));
      if (p.id === 'order') return ORDERS[Math.round(value)] ?? '';
      if (p.id === 'grid') return GRIDS[Math.round(value)]?.[0] ?? '';
      if (p.id === 'chord') return CHORDS[Math.round(value)]?.[0] ?? '';
      if (p.id === 'inversion') return INVERSIONS[Math.round(value)] ?? '';
      if (p.id === 'key') return KEYS[Math.round(value)] ?? '';
      if (/^(channel|octaves|bars|loudness|number\d)$/.test(p.id)) return String(Math.round(value));
      if (p.id === 'pulses') return `${Math.round(value)} a beat`;
      if (p.id === 'pitch') return `${sign(value)}${digits(value).replace('-0.0', '0.0')} st`;
      if (/^(rate|wave|scale|cv)\d$/.test(p.id)) return ({ rate: RATES, wave: WAVES, scale: SCALES, cv: GOALS })[p.id.slice(0, -1)]?.[Math.round(value)] ?? '';
      if (/^(steps|loop)\d$/.test(p.id)) return Math.round(value) ? String(Math.round(value)) : 'Off';
      if (/^(hits|rotate)\d$/.test(p.id)) return String(Math.round(value));
      if (/^type\d$/.test(p.id)) return TYPES[Math.round(value)] ?? '';
      if (/^slope\d$/.test(p.id)) return SLOPES[Math.round(value)] ?? '';
      if (/^q\d$/.test(p.id)) return value.toFixed(value < 10 ? 2 : 1);
      if (p.id === 'layout') return LAYOUTS[Math.round(value)] ?? '';
      if (p.id === 'style') return STYLES[Math.round(value)] ?? '';
      if (p.id === 'scene') return SCENES[Math.round(value)] ?? '';
      if (/^range[AB]$/.test(p.id)) return `±${value.toFixed(value < 1 ? 2 : 1)} V`;
      if (p.id === 'trigger') return `${sign(value)}${digits(value).replace('-0.0', '0.0')} V`;
      if (p.id === 'range' || p.id === 'zoom') return `${value.toFixed(0)} dB`;
      if (p.id === 'tilt') return `${value.toFixed(1)} dB/oct`;
      if (p.id === 'type') return GATES[Math.round(value)] ?? '';
      if (p.id === 'view') return VIEWS[Math.round(value)] ?? '';
      if (p.id === 'tolerance') return `±${value.toFixed(1)} ct`;
      if (p.id === 'transpose') return `${Math.round(value) > 0 ? '+' : ''}${Math.round(value) || 0} st`;
      if (p.id === 'steps' || p.id === 'loop') return String(Math.round(value));
      if (p.id === 'length') return Math.round(value) === 1 ? '1 tick' : `${Math.round(value)} ticks`;
      if (p.id === 'sides') return Math.round(value) >= ANY ? 'Any' : String(Math.round(value));
      if (p.id === 'root') return ROOTS[Math.round(value) % 12]!;
      if (/^(x|y|low|high|point\d+)$/.test(p.id)) return `${sign(value)}${digits(value).replace('-0.0', '0.0')} V`;
      if (p.id === 'offset') return `${sign(value)}${digits(value).replace('-0.0', '0.0')} V`;
      if (/^note\d+$/.test(p.id)) return noteName(value);
      if (p.id === 'mode') return MODES[Math.round(value)] ?? '';
      if (p.id === 'cut') return CUTS[Math.round(value)] ?? '';
      if (p.id === 'slice') return String(Math.round(value));
      if (p.id === 'octave') return `${Math.round(value) > 0 ? '+' : ''}${Math.round(value) || 0}`;
      return digits(value);
  }
}
const SHAPES = ['Sine', 'Triangle', 'Saw', 'Pulse'];
/** A shape, or the two that it is between. */
const between4 = (value: number) => (Math.abs(value - Math.round(value)) < 0.05 ? SHAPES[Math.round(value)]! : `${SHAPES[Math.floor(value)]!.slice(0, 3)}–${SHAPES[Math.ceil(value)]!.slice(0, 3)}`);
export const valueOf = (b: Block, path: string, spec: Param) => b.params?.[path] ?? spec.default;

/** The 828's whole device in one direction, or the system's default when there is no 828. */
export function mainDevice(devices: Device[], input: boolean): Device | undefined {
  const list = devices.filter((d) => d.direction === (input ? 'input' : 'output'));
  const named = list.filter((d) => /828/.test(`${d.id} ${d.name}`)).sort((a, b) => b.channels.length - a.channels.length);
  return named[0] ?? list.find((d) => d.isDefault);
}
export const deviceOf = (b: Block, devices: Device[]) => {
  const id = b.config?.['device'];
  const input = b.kind === 'hardware-in';
  return id ? devices.find((d) => d.id === id) : devices.find((d) => d.isDefault && d.direction === (input ? 'input' : 'output'));
};
export const channelsOf = (b: Block) => (b.config?.['channels'] as number[] | undefined) ?? [1, 2];

/** Channels in a few letters: `1+2`, `3–8`, or how many they are. One that leads nowhere is a 0. */
export const spelled = (channels: number[]): string => {
  if (channels.length < 3) return channels.filter(Boolean).join('+');
  const [first] = channels;
  return first && channels.every((c, i) => c === first + i) ? `${first}–${channels[channels.length - 1]}` : `${channels.filter(Boolean).length} ch`;
};

/** The app that an Audio In or an App Mic is plugged straight into, and at which of its channels. Without one
    the block is a device that any app can pick. */
export const appOf = (b: Block) => (b.config?.['app'] as string | undefined) || null;
export const appChannelsOf = (b: Block) => (b.config?.['appChannels'] as number[] | undefined) ?? [1, 2];

type Plugged = Map<string, Mirror['patch']['cables']>;
/** The cables at each block. To ask for every jack in turn is slow with many cables. */
function plugged(m: Mirror): Plugged {
  const all: Plugged = new Map();
  for (const [id, c] of Object.entries(m.patch.cables)) for (const q of [c.from, c.to]) {
    if (!('port' in q)) continue;
    const those = all.get(q.block);
    if (those) those[id] = c;
    else all.set(q.block, { [id]: c });
  }
  return all;
}
/** The channels of a jack, where they are known. An effect and a strip have as many as what is plugged in. */
export function wideOf(m: Mirror, jack: string, near: Plugged = plugged(m)): number | undefined {
  const [id, port] = [jack.slice(0, jack.indexOf(':')), jack.slice(jack.indexOf(':') + 1)];
  const b = m.patch.blocks[id];
  if (!b) return undefined;
  if (b.kind === 'app-in' || b.kind === 'app-out') return appOf(b) ? appChannelsOf(b).length : (b.config?.['channels'] as number | undefined) ?? 2;
  if (b.kind === 'hardware-in' || b.kind === 'hardware-out') return channelsOf(b).length || undefined;
  if (b.kind === SPEAKERS && port !== 'in') return port === 'phones' ? 2 : b.mixes?.length || undefined;
  if (b.kind === PANNER && port === 'out') return roomOf(m, id)?.[1].mixes?.length ?? 2;
  const mix = b.mixes?.find((q) => port === `mix.${q.id}/out`);
  if (mix) return mix.channels;
  const strip = b.kind === 'mixer' || isUnit(b.kind) ? port : null;
  const at = (q: Source | Target) => 'port' in q && q.block === id && (strip === null || q.port === strip);
  const cables = Object.entries(near.get(id) ?? {});
  // A direct out has what goes into its channel.
  const inlet = strip?.endsWith('/out') ? strip.replace(/out$/, 'in') : strip;
  const into = cables.filter(([, { to }]) => 'port' in to && to.block === id && (strip === null || to.port === inlet));
  const wide = Math.max(0, ...(into.length ? into : cables.filter(([, c]) => at(c.from))).map(([k]) => m.wide.get(k) ?? 0));
  return wide || undefined;
}

/** Whether MIDI goes through this jack, `block:port`. A jack of a custom block is a portal inside it. */
export function isMidiJack(m: Mirror, jack: string): boolean {
  const [block, port] = [jack.slice(0, jack.indexOf(':')), jack.slice(jack.indexOf(':') + 1)];
  const portal = [m.patch.blocks[port], m.patch.blocks[block]].find((b) => b?.kind === 'group-in' || b?.kind === 'group-out');
  return (portal ? signalOf(portal) : m.kind(m.patch.blocks[block]?.kind ?? '')?.ports.find((q) => q.id === port)?.signal) === 'midi';
}

/** Every piece of gear on the bench, or inside one group. */
export function pieces(m: Mirror, within: string | null = null): Piece[] {
  const units = new Map<string, [string, Block][]>();
  for (const [id, b] of Object.entries(m.patch.blocks)) {
    if (!KINDS[b.kind] || (b.within ?? null) !== within || isPlace(b)) continue;
    const unit = unitOf(id, b);
    units.set(unit, [...(units.get(unit) ?? []), [id, b]]);
  }
  const all = [...units].map(([id, list]) => piece(m, id, list));
  const near = plugged(m);
  for (const s of all.flatMap((p) => p.sockets)) {
    if (s.net) continue;
    if (!s.midi) s.wide = wideOf(m, s.id, near);
    s.carries = carries(m, s.id);
  }
  return all;
}
/** The gear on all levels: every workspace, and the inside of every custom block. */
export const allPieces = (m: Mirror): Piece[] => [...new Set(Object.values(m.patch.blocks).map((b) => b.within ?? null))].flatMap((level) => pieces(m, level));
/** The piece of gear that these blocks are, also when they are not in the patch yet. */
export function piece(m: Mirror, id: string, blocks: [string, Block][], bare?: Piece['bare']): Piece {
  const row = (b: Block) => lookOf(b).row ?? 0;
  const list = [...blocks];
  list.sort((a, b) => row(a[1]) - row(b[1]) || (a[0] < b[0] ? -1 : 1));
  const [first, b] = list[0]!;
  const { title } = KINDS[b.kind]!;
  const look = isUnit(b.kind) ? skinOf(b).look : KINDS[b.kind]!.look;
  const style = lookOf(b).style ?? {};
  const p: Piece = {
    id, kind: b.kind, look: style.color ? dress(style.color, LOOKS[look].metal) : LOOKS[look], form: 'pedal', x: Math.round(b.at.x), y: Math.round(b.at.y), w: 200, h: 260,
    controls: [], sockets: [], words: [], meters: [], rules: [], blocks: list.map((q) => q[0]), actions: new Map(), names: new Map(), style, coats: [], parts: new Map(), face: { x: 0, y: 0 }, ...(bare ? { bare } : {}),
  };
  if (isHardware(b.kind)) rack(p, list, m);
  else if (isApp(b.kind) && list.length > 1) buildInputs(p, list, m);
  else if (bodyOf(b)) bodyOf(b)!.build(p, first, b, m);
  else if (KINDS[b.kind]!.build) KINDS[b.kind]!.build!(p, first, b, m);
  else pedal(p, first, b, m, title);
  if (!p.coats.length) {
    p.coats.push({ id: 'body', title: 'Case', usual: LOOKS[look].body });
    if (p.controls.some((c) => c.type === 'knob' && !c.model)) p.coats.push({ id: 'controls', title: 'Knobs', usual: '#25282d' });
  }
  for (const s of p.sockets) if (!s.net && isMidiJack(m, s.id)) s.midi = true;
  if (style.colors?.['controls']) p.coat = rgb(style.colors['controls']);
  finish(p);
  return p;
}

const moved = ([x0, y0, x1, y1]: Area, dx: number, dy: number): Area => [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
const apart = (a: Area, b: Area) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
/** Names a part, and says how much room it needs. */
export function part(p: Piece, id: string, title: string, at: [number, number], needs: Area): void {
  p.parts.set(id, { title, at, needs });
}
/** Everything about a jack in the edge at this height, with the face `off` from the corner of the body. */
function seat(s: Socket, line: Line, x: number, y: number): Socket {
  if (s.dx) {
    const at = Math.round(y / GRID) * GRID;
    const e = edge(line, at, s.dx, 0, 18);
    const out = (s.dx > 0 ? Math.ceil(e.out / GRID - 0.01) : Math.floor(e.out / GRID + 0.01)) * GRID;
    return { ...s, x: out, y: at, neck: Math.abs(out - e.in) };
  }
  const at = Math.round(x / GRID) * GRID;
  const e = edge(line, at, 0, s.dy, 18);
  const out = (s.dy > 0 ? Math.ceil(e.out / GRID - 0.01) : Math.floor(e.out / GRID + 0.01)) * GRID;
  return { ...s, x: at, y: out, neck: Math.abs(out - e.in) };
}
/** What a jack is called among the parts of a face. */
export const jackPart = (s: Socket) => `jack ${s.id.slice(s.id.indexOf(':') + 1)}`;
/** The room for the lettering of a jack in the side. */
function lettering(p: Piece, s: Socket): Area {
  const x = s.x - s.dx * (s.neck ?? 0);
  const name = p.words.find((w) => w.part === jackPart(s));
  const long = Math.max(39, name ? 22 + width(name.text, name.size, 'plain') : 0);
  return s.dx > 0 ? [x - long, s.y - 9, x - 2, s.y + 9] : [x + 2, s.y - 9, x + long, s.y + 9];
}
const box = (w: number, h: number): Line => [[0, 0], [w, 0], [w, h], [0, h]];
const EDGE = 7;
const grow = (a: Area): Area => [a[0] - EDGE, a[1] - EDGE, a[2] + EDGE, a[3] + EDGE];
/** The smallest body of this shape that holds the whole face, for each face seen before. */
const bodies = new Map<string, { w: number; h: number; x: number; y: number }>();
function bodyFor(p: Piece, shape: ShapePoint[]): { w: number; h: number; x: number; y: number } {
  const needs = p.parts.size ? [...p.parts.values()].map((q) => q.needs) : [[8, 8, p.w - 8, p.h - 8] as Area];
  const key = JSON.stringify([shape, p.style.size, needs, p.w, p.h]);
  const known = bodies.get(key);
  if (known) return known;
  let found = { w: p.w * 4, h: p.h * 4, x: p.w * 1.5, y: p.h * 1.5 };
  search: for (let scale = Math.max(1, p.style.size ?? 1); scale < 4; scale += 0.04) {
    const w = Math.round((p.w * scale) / GRID) * GRID;
    const h = Math.round((p.h * scale) / GRID) * GRID;
    const line = trace(shape, w, h);
    const [mx, my] = [(w - p.w) / 2, (h - p.h) / 2];
    for (let d = 0; d <= Math.max(mx, my) + 5; d += 5) {
      for (const [x, y] of [[mx, my + d], [mx, my - d], [mx + d, my], [mx - d, my]] as const) {
        if (x < 0 || y < 0 || x > 2 * mx || y > 2 * my) continue;
        if (!needs.every((a) => holds(line, grow(moved(a, x, y))))) continue;
        if (p.parts.size && p.sockets.some((s) => s.dx && needs.some((a) => !apart(lettering(p, seat(s, line, 0, s.y + y)), moved(a, x, y))))) continue;
        found = { w, h, x, y };
        break search;
      }
    }
  }
  if (bodies.size > 200) bodies.clear();
  bodies.set(key, found);
  return found;
}
/** Can this part stand here? The place is on the face, as in `Style.places`. */
export function fits(p: Piece, id: string, at: [number, number]): boolean {
  const self = p.parts.get(id);
  if (!self) return false;
  const line = p.outline ?? box(p.w, p.h);
  const here = moved(self.needs, at[0] - self.at[0] + p.face.x, at[1] - self.at[1] + p.face.y);
  if (!holds(line, grow(here).map((v, i) => (i < 2 ? v + 0.01 : v - 0.01)) as Area)) return false;
  return p.sockets.every((s) => !s.dx || apart(lettering(p, s), here)) && [...p.parts].every(([other, q]) => other === id || apart(moved(q.needs, p.face.x, p.face.y), here));
}
/** Puts the face into its body: the shape around it, parts where a person wants them, and the jacks into the edge. */
function finish(p: Piece): void {
  const { style } = p;
  // A case of its own form keeps its shape.
  if (formOf(p).body || p.form === 'module' || (!style.shape && !style.size && !style.places)) return;
  const shape = style.shape ?? box(1, 1).map(([x, y]) => ({ x, y }));
  const body = bodyFor(p, shape);
  const line = trace(shape, body.w, body.h);
  Object.assign(p, { w: body.w, h: body.h, face: { x: body.x, y: body.y } });
  if (style.shape) p.outline = line;
  const all = (): { part?: string; x: number; y: number }[] => [...p.words, ...p.controls, ...p.meters, ...(p.panes ?? []), ...(p.drawn ?? []), ...(p.stages ?? []).flat(), ...(p.dot ? [p.dot] : []), ...(p.wave ? [p.wave] : []), ...(p.moving ? [p.moving] : []), ...(p.adds ? [p.adds] : []), ...(p.touches ? [p.touches] : []), ...(p.grips ?? [])];
  for (const q of all()) Object.assign(q, { x: q.x + body.x, y: q.y + body.y });
  p.rules = p.rules.map(([a, b, c, d]) => [a + body.x, b + body.y, c + body.x, d + body.y]);
  // Jacks first, because the lettering of the others must stay clear of them.
  const there: Socket[] = [];
  p.sockets = p.sockets.map((s, i) => {
    const own = style.places?.[jackPart(s)];
    const put = (y: number) => seat(s, line, s.x + body.x, y + body.y);
    const home = put(s.y);
    const other = own && own[1] + body.y > 24 && own[1] + body.y < body.h - 24 ? put(own[1]) : home;
    // Two plugs need room beside each other.
    const beside = [...there, ...p.sockets.slice(i + 1).map((q) => seat(q, line, q.x + body.x, q.y + body.y))].every((q) => q.dx !== other.dx || Math.abs(q.y - other.y) >= 2 * GRID);
    const free = beside && [...p.parts.values()].every((q) => apart(lettering(p, other), moved(q.needs, body.x, body.y)));
    const now = p.form === 'pedal' && free ? other : home;
    there.push(now);
    return now;
  });
  for (const w of p.words) {
    const s = w.part?.startsWith('jack ') ? p.sockets.find((q) => w.part === jackPart(q)) : null;
    if (s) Object.assign(w, { x: s.x - s.dx * ((s.neck ?? 0) + 21), y: s.y });
  }
  for (const [id, q] of p.parts) {
    const at = style.places?.[id];
    if (!at || !fits(p, id, at)) continue;
    const [dx, dy] = [at[0] - q.at[0], at[1] - q.at[1]];
    for (const one of all()) if (one.part === id) Object.assign(one, { x: one.x + dx, y: one.y + dy });
    p.parts.set(id, { ...q, at, needs: moved(q.needs, dx, dy) });
  }
}
export const word = (p: Piece, text: string, x: number, y: number, size: number, more: Partial<Word> = {}): Word => ({ text, x, y, size, color: p.look.ink, ...more });
export const socket = (id: string, x: number, y: number, dx: number, dy: number, output: boolean): Socket => ({ id, x, y, dx, dy, output });
/** Puts words on a face of its own: as large as there is room for. */
const saying = (p: Piece) => (text: string, x: number, y: number, size: number, { heavy = false, most = 300, ...more }: Partial<Word> & { heavy?: boolean; most?: number } = {}) =>
  void p.words.push(fitted(word(p, text, x, y, size, { ...(heavy ? { font: 'heavy' as const } : {}), ...more }), most, size * 0.8));
/** The block's own name, large. What kind it is stands above it, if the name does not say so. */
export function heading(p: Piece, block: string, name: string, title: string, x: number, y: number, most: number, size: number): void {
  p.names.set('name', { block });
  p.words.push(fitted(word(p, name, x, y, size, { font: 'heavy', align: 'left', names: 'name', part: 'name' }), most, 12));
  if (!name.toLowerCase().startsWith(title.toLowerCase())) p.words.push(word(p, title, x, y - size * 0.5 - 8, 9.5, { align: 'left', part: 'name', color: p.look.soft }));
}
/** Jacks in the sides, inputs left and outputs right, each with its name beside it on the face. */
export function sides(p: Piece, id: string, kind: CoreKind | undefined, places: [port: string, y: number][], most = 24): void {
  for (const [port, y] of places) {
    const spec = kind?.ports.find((q) => q.id === port);
    if (!spec) continue;
    const out = spec.direction === 'out';
    const key = `jack ${port}`;
    const usual = (spec.title || port).toUpperCase();
    p.sockets.push(socket(`${id}:${port}`, out ? p.w : 0, y, out ? 1 : -1, 0, out));
    p.names.set(`label ${key}`, { block: id, label: { id: key, usual } });
    p.words.push(fitted(word(p, p.style.labels?.[key] ?? usual, out ? p.w - 21 : 21, y, 8.5, { part: key, align: out ? 'right' : 'left', names: `label ${key}` }), most, 6));
  }
}
/** A footswitch for this parameter, with its lamp above it. */
export function foot(p: Piece, block: string, b: Block, spec: Param, x: number, y: number, r = 18): void {
  p.controls.push({ id: spec.id, part: spec.id, type: 'foot', x, y, r, length: 0, value: valueOf(b, spec.id, spec) >= 0.5 ? 1 : 0 });
  p.actions.set(spec.id, { does: 'param', block, param: spec.id, spec });
  part(p, spec.id, spec.id === 'on' ? 'On and off' : spec.title, [x, y], [x - r - 2, y - r - 23, x + r + 2, y + r + 2]);
}
export function knob(p: Piece, block: string, b: Block, path: string, spec: Param, x: number, y: number, r: number, most = 60): void {
  const value = valueOf(b, path, spec);
  p.controls.push({ id: path, part: path, type: 'knob', x, y, r, length: 0, value: toTravel(spec, value) });
  p.actions.set(path, { does: 'param', block, param: path, spec });
  p.names.set(`label ${path}`, { block, label: { id: path, usual: spec.title } });
  // Close together, the lettering is a little smaller.
  const [size, first, next] = most < 60 ? [8.5, 12, 21.5] : [9.5, 13, 24];
  p.words.push(fitted(word(p, p.style.labels?.[path] ?? spec.title, x, y + r + first, size, { part: path, names: `label ${path}` }), most, 6.5), fitted(word(p, say(spec, value), x, y + r + next, size, { part: path, color: p.look.soft }), most, 6.5));
}

/** A switch as a small key, with its name below it. */
export function key(p: Piece, block: string, b: Block, spec: Param, x: number, y: number, lit: Rgb = p.look.cable): void {
  p.controls.push({ id: spec.id, part: spec.id, type: 'key', x, y, r: 11, length: 21, value: valueOf(b, spec.id, spec) >= 0.5 ? 1 : 0, lit });
  p.actions.set(spec.id, { does: 'param', block, param: spec.id, spec });
  p.names.set(`label ${spec.id}`, { block, label: { id: spec.id, usual: spec.title } });
  p.words.push(fitted(word(p, p.style.labels?.[spec.id] ?? spec.title, x, y + 21, 8.5, { part: spec.id, names: `label ${spec.id}` }), 40, 6.5));
}
export function pedal(p: Piece, id: string, b: Block, m: Mirror, title: string): void {
  const kind = m.kind(b.kind);
  const app = isApp(b.kind);
  if (app) p.h = 160;
  const middle = app ? 60 : 140;
  // Jacks beside the two for the sound are lower, with their own names.
  const more = (kind?.ports ?? []).filter((q) => q.id !== 'in' && q.id !== 'out');
  sides(p, id, kind, more.map((q) => [q.id, middle + 40]), 34);
  for (const port of kind?.ports ?? []) {
    if (more.includes(port)) continue;
    const out = port.direction === 'out';
    p.sockets.push(socket(`${id}:${port.id}`, out ? p.w : 0, middle, out ? 1 : -1, 0, out));
    const [jack, usual] = out ? ['jack out', 'OUT'] : ['jack in', 'IN'];
    p.names.set(`label ${jack}`, { block: id, label: { id: jack!, usual: usual! } });
    p.words.push(fitted(word(p, p.style.labels?.[jack!] ?? usual!, out ? p.w - 21 : 21, middle, 8.5, { part: jack!, align: out ? 'right' : 'left', names: `label ${jack}` }), 18, 6));
  }
  if (app) {
    p.meters.push({ id: 'level', part: 'level', x: b.kind === 'app-in' ? 20 : 52, y: 42, w: 128, h: 36, upright: false });
    heading(p, id, b.name, title, 16, 122, 168, 26);
    moreKey(p, m, 172, 92, 12);
    part(p, 'more', 'One more channel', [172, 92], [159, 79, 185, 105]);
    const x = b.kind === 'app-in' ? 20 : 52;
    part(p, 'level', 'Level', [x, 42], [x - 5, 37, x + 133, 83]);
    part(p, 'name', 'Name', [16, 122], [12, 94, 188, 138]);
    return;
  }
  if (SCREENS[b.kind]) return effect(p, id, b, m, title);
  const knobs = (kind?.params ?? []).filter((q) => q.unit !== 'switch');
  const top = Math.ceil(knobs.length / 2);
  knobs.forEach((spec, i) => {
    const upper = i < top;
    const n = upper ? top : knobs.length - top;
    const k = upper ? i : i - top;
    const pitch = 62;
    knob(p, id, b, spec.id, spec, 100 + (k - (n - 1) / 2) * pitch, upper ? 40 : 140, 20);
    const [x, y] = [100 + (k - (n - 1) / 2) * pitch, upper ? 40 : 140];
    part(p, spec.id, p.style.labels?.[spec.id] ?? spec.title, [x, y], [x - 30, y - 30, x + 30, y + 50]);
  });
  const on = kind?.params.find((q) => q.id === 'on');
  if (on) foot(p, id, b, on, 166, 232);
  heading(p, id, b.name, title, 14, 214, 122, 25);
  part(p, 'name', 'Name', [14, 214], [11, 191, 137, 230]);
}

/** The screen of an effect: its picture, what hands can take there, and what follows the sound. */
export function glass(p: Piece, id: string, b: Block, m: Mirror, pane: Box): void {
  const params = m.kind(b.kind)?.params ?? [];
  // What follows the sound stands beside the picture.
  const side = b.kind === 'compressor' ? 'reduction' : b.kind === 'noise-gate' ? 'gate' : null;
  const box: Box = { x: pane.x + 7, y: pane.y + 6, w: pane.w - 14 - (side ? 44 : 0), h: pane.h - 21 };
  const beat = b.kind === 'delay' && clocked(m, id);
  const read = (param: string) => {
    if (param === 'clocked') return beat ? 1 : 0;
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 1;
  };
  const screen = screenOf(b.kind, read, box, p.look.cable, m.status?.rate || undefined)!;
  p.panes = [{ part: 'screen', ...pane }];
  p.drawn = [...screen.marks, ...screen.rings].map((q) => ({ ...q, part: 'screen' }));
  const say = (text: string, x: number, y: number) => p.words.push(word(p, text, x, y, 7.5, { part: 'screen', color: GLASS_INK }));
  for (const { text, at } of screen.scale) say(text, box.x + at * box.w - (at === 1 ? 2 : 0), pane.y + pane.h - 7.5);
  p.grips = gripsOf(screen, box, id, b, params, 'screen');
  if (b.kind === 'looper') {
    const [start, end] = [read('start') / 100, read('end') / 100];
    p.wave = { part: 'screen', ...box, block: id, from: Math.min(start, end), to: Math.max(start, end), color: AMBER };
  }
  if (screen.dot) p.dot = { part: 'screen', ...box, floor: screen.floor ?? -60, place: screen.dot };
  const middle = pane.x + pane.w - 23;
  if (side === 'reduction') {
    p.meters.push({ id: side, part: 'screen', x: middle - 13, y: box.y, w: 14, h: box.h, upright: true, reduction: true, step: 4.2 });
    for (const down of [0, 12, 24]) say(inVolts() ? String(Math.round(100 * 10 ** (-down / 20))) : down ? `−${down}` : '0', middle + 11, box.y + 3 + ((box.h - 6) * down) / 24);
    say(inVolts() ? '%' : 'dB', middle - 6, pane.y + pane.h - 7.5);
  } else if (side === 'gate') {
    p.meters.push({ id: side, part: 'screen', x: middle - 7, y: box.y + box.h / 2 - 12, w: 14, h: 14, upright: true });
    say('Open', middle, box.y + box.h / 2 + 12);
  }
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
}
/** An effect with a screen: its picture above, small knobs in two rows, and the name beside the switch. It is as large as
    a pedal without one, and its jacks are at the same height, so it fits where that was. */
export const PANE: Box = { x: 14, y: 14, w: 172, h: 80 };
const [ROWS, SMALL, PITCH] = [[118, 176], 11, 42];
function effect(p: Piece, id: string, b: Block, m: Mirror, title: string): void {
  const params = m.kind(b.kind)?.params ?? [];
  const on = params.find((q) => q.id === 'on');
  // The face is flat from above the screen to below the name.
  p.round = 4.5;
  glass(p, id, b, m, PANE);
  // A Delay has one knob for its time: a note with a clock, and seconds without. What the clock is, is in its settings.
  const beat = clocked(m, id);
  const note = params.find((q) => q.id === 'note');
  const knobs = params.filter((q) => q.unit !== 'switch' && q.id !== 'note' && q.id !== 'pulses').map((q) => (beat && q.id === 'time' ? note ?? q : q));
  const top = Math.ceil(knobs.length / 2);
  // The lower row leaves room for the name of a second jack at its left.
  const aside = m.kind(b.kind)?.ports.some((q) => q.direction === 'in' && q.id !== 'in') ? 16 : 0;
  const first = 100 - ((top - 1) / 2) * PITCH;
  knobs.forEach((spec, i) => {
    const x = first + (i < top ? i : i - top) * PITCH + (i < top ? 0 : aside);
    const y = ROWS[i < top ? 0 : 1]!;
    knob(p, id, b, spec.id, spec, x, y, SMALL, PITCH - 2);
    part(p, spec.id, p.style.labels?.[spec.id] ?? spec.title, [x, y], [x - PITCH / 2, y - 20, x + PITCH / 2, y + 35]);
  });
  // Its other switches, in the places that the knobs leave.
  params.filter((q) => q.unit === 'switch' && q.id !== 'on').forEach((spec, i) => {
    const x = first + (knobs.length - top + i) * PITCH;
    key(p, id, b, spec, x, ROWS[1]!);
    part(p, spec.id, p.style.labels?.[spec.id] ?? spec.title, [x, ROWS[1]!], [x - PITCH / 2, ROWS[1]! - 20, x + PITCH / 2, ROWS[1]! + 35]);
  });
  // Below a CV jack it is smaller, so that its lamp does not look like the lamp of that jack.
  const [y, r] = p.sockets.filter((q) => q.output).length > 1 ? [237, 13] : [232, 18];
  if (on) foot(p, id, b, on, 166, y, r);
  heading(p, id, b.name, title, 14, 236, 122, 22);
  // What kind it is, clear of the values above.
  for (const w of p.words) if (w.part === 'name' && w.y < 220) w.y = 219;
  part(p, 'name', 'Name', [14, 236], [11, 213, 137, 250]);
}
export const GLASS_INK = rgb('#8b95a0');
const AMBER = rgb('#ffb02e');

/** The 828: a row for each jack in use, with its name, the channels behind it and its level. */
function rack(p: Piece, list: [string, Block][], m: Mirror): void {
  const input = p.kind === 'hardware-in';
  const [HEAD, ROW] = [60, 40];
  Object.assign(p, { form: 'rack', w: 340, h: HEAD + ROW * list.length + 12 });
  const [first, b] = list[0]!;
  const device = deviceOf(b, m.devices);
  const other = !device || !/828/.test(`${device.id} ${device.name}`);
  p.names.set('title', { block: first, title: true });
  p.words.push(fitted(word(p, lookOf(b).title || titleOf(b).toUpperCase(), input ? 18 : p.w - 18, 31, 22, { font: 'heavy', align: input ? 'left' : 'right', names: 'title' }), other ? 150 : p.w - 36, 12));
  if (other) {
    p.words.push(fitted(word(p, device ? device.name : 'Not connected', input ? p.w - 18 : 18, 31, 10, { align: input ? 'right' : 'left', color: device ? p.look.soft : rgb('#ff8a7a') }), 170, 9));
  }
  list.forEach(([id, b], i) => {
    const y = HEAD + ROW * i + 20;
    const flip = (x: number) => (input ? x : p.w - x);
    p.rules.push([12, y - 20, p.w - 12, y - 20]);
    p.sockets.push(socket(`${id}:${input ? 'out' : 'in'}`, input ? p.w : 0, y, input ? 1 : -1, 0, input));
    p.names.set(id, { block: id });
    p.words.push(fitted(word(p, b.name, flip(18), y, 13, { align: input ? 'left' : 'right', names: id }), 122, 10));
    const channels = channelsOf(b);
    p.controls.push({ id: `ch ${id}`, type: 'key', x: flip(172), y, r: 18, length: 29, value: 0 });
    p.actions.set(`ch ${id}`, { does: 'settings', block: id });
    p.words.push(word(p, spelled(channels) || 'pick', flip(172), y, 11, { color: rgb('#ffffff') }));
    p.meters.push({ id, x: input ? 208 : p.w - 208 - 96, y: y - 7, w: 96, h: 14, upright: false });
  });
}
