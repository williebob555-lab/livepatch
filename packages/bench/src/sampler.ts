/* The Sampler: a recording that is played as a whole, in slices cut at its hits, or as a cloud of grains. All of it is on
   the screen, where a hand sets what is played, moves the cuts, and plays the slices. What the core tells is in `Trace`. */
import { rgb, type Mark, type Rgb, type Word } from '@livepatch/gear';
import type { Block, Edit } from '@livepatch/protocol';
import { asTape } from './bodies.ts';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { fitted, foot, GLASS_INK, gripsOf, heading, key, KINDS, knob, part, sides, valueOf, width, word, type Hold, type Piece } from './gear.ts';
import type { Box } from './screens.ts';
import { HIGH, jacksOf, moduleName } from './synth.ts';

export const SAMPLER = 'sampler';
export const MODES = ['Whole', 'Slices', 'Cloud'];
/** By the value of `cut`. */
export const CUTS = ['Hits', '4', '8', '16', '32', 'By hand'];
const [SLICES, CLOUD] = [1, 2];
const BY_HAND = 5;
/** Middle C: the recording at its own speed, or the first slice. */
const MIDDLE = 60;
const MOST_CUTS = 64;
const SPOTS = 32;
/** Where each part of what the core tells begins. */
const [HEAD, PLACES, BARS] = [3, 3 + MOST_CUTS, 3 + MOST_CUTS + 2 * SPOTS];
const [EMPTY, RECORDING, READING, MISSING] = [0, 2, 3, 4];
/** In seconds, as in the core. */
const LONGEST = 300;
const [WHITE, RED, GRID, AMBER]: [Rgb, Rgb, Rgb, Rgb] = [[1, 1, 1], rgb('#ff5a48'), rgb('#39424b'), rgb('#ffc93c')];
const TONES: [Rgb, Rgb] = [rgb('#b79bff'), rgb('#6fa8ff')];

/** The name of a recording, without what makes its file unique. */
export const nameOfSample = (file: string) => file.replace(/(-[0-9a-f]{8})?\.wav$/, '');
const sampleOf = (b: Block | undefined) => (b?.config?.['sample'] as string | undefined) || null;

// ---- files ------------------------------------------------------------------------

/** Gives the core a sound file. What it is called then goes into `sample` in the config. Null when that did not work, which has been said then. */
export async function readSound(m: Mirror, file: File): Promise<string | null> {
  let sound: AudioBuffer;
  try {
    sound = await new OfflineAudioContext(2, 1, 48_000).decodeAudioData(await file.arrayBuffer());
  } catch {
    m.complain(`${file.name} is no sound that LivePatch can read. WAV, FLAC, MP3 and Ogg files work.`);
    return null;
  }
  const [left, right] = [0, Math.min(1, sound.numberOfChannels - 1)].map((c) => sound.getChannelData(c).subarray(0, LONGEST * sound.sampleRate)) as [Float32Array, Float32Array];
  const sample = await m.sample(file.name.replace(/\.[^.]+$/, ''), sound.sampleRate, left, right);
  if (sample && sound.duration > LONGEST) m.complain(`${file.name} is longer than five minutes. The Sampler has the first five.`);
  return sample;
}
/** Puts another recording into a Sampler. What was set for the one before makes no sense on it. */
export const swap = (b: Block, id: string, sample: string | null): Edit[] => [
  { edit: 'setConfig', id, key: 'sample', value: sample },
  ...(b.config?.['cuts'] ? [{ edit: 'setConfig', id, key: 'cuts', value: null } as Edit] : []),
  ...['start', 'end', ...(b.params?.['cut'] === BY_HAND ? ['cut'] : [])].filter((param) => b.params?.[param] !== undefined).map((param): Edit => ({ edit: 'setParam', id, param, value: null })),
];
/** Samplers whose file is on its way to the core. */
const reading = new Set<string>();
export async function fill(m: Mirror, id: string, file: File): Promise<void> {
  reading.add(id);
  const sample = await readSound(m, file);
  reading.delete(id);
  const b = m.patch.blocks[id];
  if (sample && b) await m.edit(swap(b, id, sample));
}
export function pickFile(m: Mirror, id: string): void {
  const field = el('input', { type: 'file', accept: 'audio/*,.wav,.flac,.mp3,.ogg,.opus' });
  field.onchange = () => field.files?.[0] && void fill(m, id, field.files[0]);
  field.click();
}
export const samplerSettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const b = m.patch.blocks[id];
  if (!b) return [];
  const sample = sampleOf(b);
  const open = el('button', { textContent: sample ? 'Open another file' : 'Open a sound file' });
  open.onclick = () => pickFile(m, id);
  const out = el('button', { textContent: 'Empty it', disabled: !sample });
  out.onclick = () => void m.edit(swap(b, id, null));
  return [
    el('label', {}, 'Recording', el('output', { textContent: sample ? nameOfSample(sample) : 'None' })),
    el('div', { className: 'lp-row' }, open, out),
    el('small', { textContent: 'A sound file can also be dropped on the Sampler, or anywhere on the bench. Record takes what is plugged into its In jack, for up to a minute.' }),
  ];
};

// ---- the screen --------------------------------------------------------------------

/** What the core would tell of a short beat, for a picture in the Library. */
const SAMPLE = ((): number[] => {
  const hits = [0, 0.125, 0.25, 0.3125, 0.5, 0.625, 0.75, 0.875];
  const bars = Array.from({ length: 256 }, (_, i) => {
    const t = i / 256;
    const at = hits.findLastIndex((hit) => hit <= t);
    return [0.95, 0.35, 0.8, 0.3, 0.95, 0.4, 0.85, 0.5][at]! * Math.exp(-(t - hits[at]!) * 22) * (0.8 + 0.2 * Math.sin(i * 2.4));
  });
  return [1, 2, hits.length, ...Array.from({ length: MOST_CUTS }, (_, i) => hits[i] ?? 0), 0.29, 2, ...Array.from({ length: 2 * SPOTS - 2 }, (_, i) => (i % 2 ? 0 : -1)), ...bars];
})();

interface Told {
  state: number;
  seconds: number;
  cuts: number[];
  /** A place, and the side of a grain or 2 for a voice. */
  spots: [number, number][];
  bars: number[];
}
function hear(numbers: number[]): Told {
  const count = Math.max(0, Math.min(MOST_CUTS, Math.round(numbers[2] ?? 0)));
  const spots = Array.from({ length: SPOTS }, (_, i): [number, number] => [numbers[PLACES + 2 * i] ?? -1, numbers[PLACES + 2 * i + 1] ?? 0]);
  return { state: numbers[0] ?? EMPTY, seconds: numbers[1] ?? 0, cuts: numbers.slice(HEAD, HEAD + count), spots: spots.filter(([at]) => at >= 0), bars: numbers.slice(BARS) };
}
const long = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`);

function screen(p: Piece, id: string, b: Block, m: Mirror, pane: Box): void {
  const params = m.kind(SAMPLER)?.params ?? [];
  const read = (param: string) => {
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const box: Box = { x: pane.x + 7, y: pane.y + 5, w: pane.w - 14, h: pane.h - 10 };
  // The lettering is below the picture.
  const high = box.h - 13;
  const mode = Math.round(read('mode'));
  const [start, end] = [read('start') / 100, read('end') / 100];
  const [from, to] = [Math.min(start, end), Math.max(start, end)];
  const spot = from + (read('position') / 100) * (to - from);
  const sample = sampleOf(b);
  const X = (t: number) => t * box.w;

  const draw = (told: Iterable<number> | undefined): { marks: Mark[]; words: Omit<Word, 'part' | 'names'>[]; past: undefined; look: string } => {
    const { state, seconds, cuts, spots, bars } = hear(told ? [...told] : []);
    const busy = state === READING || reading.has(id);
    const making = state === RECORDING;
    const marks: Mark[] = [];
    const words: Omit<Word, 'part' | 'names'>[] = [];
    const say = (text: string, x: number, y: number, size: number, more: Partial<Word> = {}) => words.push({ text, x, y, size, color: GLASS_INK, ...more });
    const middle = high / 2;
    const slices = mode === SLICES && !making && seconds > 0 ? cuts : [];
    const within = (t: number) => slices.findLastIndex((cut) => cut <= t + 1e-4);
    const played = new Set(spots.flatMap(([at, side]) => (side === 2 ? [within(at)] : [])));
    if (seconds > 0 || making) {
      const n = Math.floor(box.w / 2.3);
      const step = box.w / n;
      for (const k of played) if (k >= 0) marks.push({ kind: 'bar', x: X(slices[k]!), y: 0, w: X((slices[k + 1] ?? to) - slices[k]!), h: high, color: TONES[k % 2]!, alpha: 0.22 });
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const loud = Math.max(0, ...bars.slice(Math.floor((i * bars.length) / n), Math.ceil(((i + 1) * bars.length) / n)));
        // Quiet parts are to be seen too.
        const tall = Math.max(1, Math.min(1, loud) ** 0.6 * (high - 6));
        const used = making || (t >= from && t <= to);
        const k = within(t);
        const color = making ? RED : !used ? GRID : k < 0 ? TONES[0] : played.has(k) ? WHITE : TONES[k % 2]!;
        marks.push({ kind: 'bar', x: i * step, y: middle - tall / 2, w: step - 0.7, h: tall, r: 0.7, color, alpha: mode === CLOUD && used && !making ? 0.45 : 1 });
      }
    }
    if (seconds > 0 && !making) {
      for (const cut of slices) marks.push({ kind: 'bar', x: X(cut) - 0.4, y: 0, w: 0.8, h: high, color: WHITE, alpha: 0.5 }, { kind: 'bar', x: X(cut) - 2.2, y: high - 4.4, w: 4.4, h: 4.4, r: 1, color: WHITE });
      if (mode === CLOUD) {
        marks.push({ kind: 'bar', x: X(spot) - 0.8, y: 0, w: 1.6, h: high, color: AMBER, alpha: 0.8 }, { kind: 'bar', x: X(spot) - 3, y: 0, w: 6, h: 6, r: 3, color: AMBER });
      }
      for (const end of [from, to]) marks.push({ kind: 'bar', x: X(end) - 0.6, y: 0, w: 1.2, h: high, color: WHITE, alpha: 0.9 }, { kind: 'bar', x: end === from ? X(end) : X(end) - 5, y: 0, w: 5, h: 5, r: 1, color: WHITE });
      for (const [at, side] of spots) {
        if (side === 2) marks.push({ kind: 'bar', x: X(at) - 0.8, y: 0, w: 1.6, h: high, r: 0.8, color: WHITE });
        else marks.push({ kind: 'bar', x: X(at) - 2.3, y: middle + side * (middle - 7) * 0.5 - 2.3, w: 4.6, h: 4.6, r: 2.3, color: WHITE, alpha: 0.9 });
      }
    }
    const low = box.h - 4;
    if (busy) say('Reading the file…', box.w / 2, middle, 10);
    else if (state === MISSING) {
      say('Its file is missing', box.w / 2, middle - 7, 10);
      say('Click to open it again', box.w / 2, middle + 8, 8);
    } else if (!seconds && !making) {
      say('Drop a sound here, or click to open one', box.w / 2, middle - 7, 9);
      say('Record takes what is plugged in', box.w / 2, middle + 8, 8);
    } else {
      const pieces = slices.length ? `${slices.length} slice${slices.length > 1 ? 's' : ''} · ` : '';
      const right = `${pieces}${long(seconds)}`;
      if (making) say('Recording', 0, low, 8, { align: 'left', color: RED });
      else if (sample) words.push(fitted({ text: nameOfSample(sample), x: 0, y: low, size: 8, align: 'left', color: GLASS_INK }, box.w - width(right, 8, 'plain') - 12, 7));
      say(right, box.w, low, 8, { align: 'right' });
    }
    const sum = bars.reduce((all, v, i) => (all + Math.round(v * 200) * (i + 1)) % 1e9, 0);
    return { marks, words, past: undefined, look: [state, busy, seconds.toFixed(2), sum, ...cuts.map((cut) => Math.round(cut * 2000)), ...spots.map(([at, side]) => `${Math.round(at * box.w * 2)}/${side.toFixed(1)}`)].join() };
  };
  p.panes = [{ part: 'screen', ...pane }];
  p.moving = { part: 'screen', ...box, block: id, sample: SAMPLE, draw };
  p.names.delete('screen');

  // What a hand can do there.
  const wave = { ...box, h: high };
  const { state, seconds, cuts } = hear([...(m.trace(id) ?? [])]);
  const there = seconds > 0 && state !== RECORDING;
  const clip = (t: number) => Math.max(0, Math.min(1, t));
  const grips = !there ? [] : gripsOf({ marks: [], scale: [], rings: [], grips: [
    { id: 'start', at: [start, 1], way: 'across', drawn: true, line: 5, set: (x) => ({ start: clip(x) * 100 }) },
    { id: 'end', at: [end, 1], way: 'across', drawn: true, line: 5, set: (x) => ({ end: clip(x) * 100 }) },
    ...(mode === CLOUD ? [{ id: 'position', at: [spot, 0.5] as [number, number], way: 'across' as const, drawn: true, line: 6, set: (x: number) => ({ position: to > from ? clip((clip(x) - from) / (to - from)) * 100 : 0 }) }] : []),
  ] }, wave, id, b, params, 'screen');
  // Cuts outside of what is played stay as they were.
  const own = (b.config?.['cuts'] as number[] | undefined) ?? [];
  const byHand = Math.round(read('cut')) === BY_HAND;
  const others = byHand ? own.filter((cut) => cut < from || cut > to) : [];
  const as = (list: number[]): Edit[] => [
    { edit: 'setConfig', id, key: 'cuts', value: [...new Set([...others, ...list].map((cut) => Math.round(cut * 1e6) / 1e6))].sort((a, b) => a - b) },
    { edit: 'setParam', id, param: 'cut', value: BY_HAND },
  ];
  const before = (): Edit[] => [{ edit: 'setConfig', id, key: 'cuts', value: own.length ? own : null }, { edit: 'setParam', id, param: 'cut', value: b.params?.['cut'] ?? null }];
  const least = 0.012 / Math.max(seconds, 0.1);
  if (mode === SLICES && there) {
    cuts.forEach((cut, i) => {
      // The first begins with what is played, and is moved by that.
      if (cut <= from + 1e-4) return;
      const [low, top] = [(cuts[i - 1] ?? from) + least, (cuts[i + 1] ?? to) - least];
      const hold: Hold = {
        ...wave, id: `cut ${i}`, part: 'screen',
        grip: { id: `cut ${i}`, at: [cut, 0], way: 'across', drawn: true, line: 4, set: () => ({}) },
        edits: (x) => as(cuts.map((other, k) => (k === i ? Math.max(low, Math.min(top, x)) : other))),
        now: before,
        twice: () => as(cuts.filter((_, k) => k !== i)),
      };
      grips.push(hold);
    });
  }
  p.grips = grips;
  p.adds = {
    ...wave, none: `There are ${MOST_CUTS} slices already. Double-click a cut to remove it.`,
    at: (x) => (mode !== SLICES || !there || x <= from || x >= to ? [] : cuts.length >= MOST_CUTS ? null : as([...cuts, x])),
  };
  const shift = Math.max(0, Math.round(read('slice')) - 1);
  p.touches = {
    ...wave,
    at: (x) => {
      if (reading.has(id) || state === READING || state === RECORDING) return null;
      if (!there) return { go: () => pickFile(m, id) };
      if (x < from || x > to) return null;
      if (mode !== SLICES || !cuts.length) return { key: MIDDLE };
      const slice = cuts.findLastIndex((cut) => cut <= x);
      return slice < 0 ? null : { key: MIDDLE + ((((slice - shift) % cuts.length) + cuts.length) % cuts.length) };
    },
  };
}

// ---- the faces -----------------------------------------------------------------------

/** What the first row is for, in each mode. */
const ROWS: string[][] = [
  ['start', 'end', '', 'loop', 'shot'],
  ['cut', 'hits', 'slice', 'loop', 'shot'],
  ['position', 'travel', 'size', 'density', 'spread'],
];
const ALWAYS = ['pitch', 'attack', 'release', 'level', 'reverse'];

interface Plan {
  pane: Box;
  /** Keys with their names beside them: how it plays, and in the module also Record and Play. */
  modes: { y: number; x: number; step: number };
  rows: [number, number];
  first: number;
  step: number;
  r: number;
}
const MODULE: Plan = { pane: { x: 10, y: 31, w: 300, h: 55 }, modes: { y: 101, x: 26, step: 61 }, rows: [128, 183], first: 44, step: 58, r: 10 };
const PEDAL: Plan = { pane: { x: 14, y: 14, w: 312, h: 104 }, modes: { y: 138, x: 82, step: 62 }, rows: [171, 229], first: 90, step: 46, r: 11 };

export function buildSampler(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const kind = m.kind(SAMPLER);
  const spec = (param: string) => kind?.params.find((q) => q.id === param);
  const { pane, modes, rows, first, step, r } = pedal ? PEDAL : MODULE;
  if (pedal) {
    Object.assign(p, { w: 340, h: 340, round: 4.5 });
    sides(p, id, kind, [['in', 140], ['midi', 180], ['gate', 220], ['pitch', 260], ['out', 140]], 32);
  } else {
    Object.assign(p, { form: 'module', w: 320, h: HIGH });
    moduleName(p, id, b.name);
  }
  screen(p, id, b, m, pane);
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);

  const chosen = spec('mode');
  const mode = chosen ? Math.round(valueOf(b, 'mode', chosen)) : 0;
  MODES.forEach((title, n) => {
    const [x, name] = [modes.x + n * modes.step, `mode ${n}`];
    p.controls.push({ id: name, part: 'modes', type: 'key', x, y: modes.y, r: 11, length: 21, value: n === mode ? 1 : 0, lit: p.look.cable });
    p.actions.set(name, { does: 'view', go: () => void (n !== mode && m.edit([{ edit: 'setParam', id, param: 'mode', value: n }])) });
    p.words.push(word(p, title, x + 15, modes.y, 8.5, { part: 'modes', align: 'left' }));
  });
  part(p, 'modes', 'How it plays', [modes.x, modes.y], [modes.x - 13, modes.y - 13, modes.x + 2 * modes.step + 46, modes.y + 13]);

  [ROWS[mode] ?? ROWS[0]!, ALWAYS].forEach((row, k) => row.forEach((param, i) => {
    const s = spec(param);
    if (!s) return;
    const [x, y] = [first + i * step, rows[k]!];
    if (s.unit === 'switch') key(p, id, b, s, x, y);
    else knob(p, id, b, param, s, x, y, r, step - 3);
    part(p, param, p.style.labels?.[param] ?? s.title, [x, y], [x - step / 2 + 1, y - r - 6, x + step / 2 - 1, y + r + 25]);
  }));
  p.stands = (param) => {
    const other = ROWS.findIndex((row) => row.includes(param));
    return other < 0 ? `mode ${mode}` : `mode ${other}`;
  };

  for (const [param, i] of [['record', 3], ['play', 4]] as const) {
    const s = spec(param);
    if (!s) continue;
    p.names.set(`label ${param}`, { block: id, label: { id: param, usual: s.title } });
    const say = (x: number, y: number, size: number, most: number, align?: 'left') => p.words.push(fitted(word(p, p.style.labels?.[param] ?? s.title, x, y, size, { part: param, names: `label ${param}`, ...(align ? { align } : {}) }), most, 6.5));
    if (pedal) {
      const x = 236 + (i - 3) * 64;
      foot(p, id, b, s, x, 307);
      say(x, 276, 9.5, 54);
    } else {
      const x = modes.x + i * modes.step;
      p.controls.push({ id: param, type: 'key', x, y: modes.y, r: 11, length: 21, value: valueOf(b, param, s) >= 0.5 ? 1 : 0 });
      p.actions.set(param, { does: 'param', block: id, param, spec: s });
      say(x + 15, modes.y, 8.5, modes.step - 28, 'left');
    }
    asTape(p, param);
  }
  if (!pedal) {
    jacksOf(p, id, kind, [['in', 32, 243], ['midi', 96, 243], ['gate', 160, 243], ['pitch', 224, 243], ['out', 288, 243]]);
    return;
  }
  const title = KINDS[SAMPLER]!.title;
  heading(p, id, b.name, title, 14, 312, 160, 24);
  part(p, 'name', 'Name', [14, 312], [11, 290, 16 + Math.min(160, width(b.name, 24, 'heavy')), 327]);
}
