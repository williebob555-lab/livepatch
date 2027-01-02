/* The Mixer: what is where on its face. How the console is shaped is in the gear package. */
import { CHEEK, DEPTH, dress, faceArea, inkOn, LOOKS, MAIN, FOLD_KEY, MIX_KEY, MODULE_KEY, MODULES, PANEL, SCENE_KEY, readable, rgb, softOn, STRIP, THROW, type Rgb } from '@livepatch/gear';
import { toTravel, type Block, type Edit, type Mix, type Param } from '@livepatch/protocol';
import type { Room } from './block-settings.ts';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { pressed } from './keys.ts';
import { screenOf } from './screens.ts';
import { changed, fold, foldedIn, offered, put, shortOf } from './modules.ts';
import { TRAVEL_SECONDS } from './motors.ts';
import { drop, follow, followsOf, guess, MOST_SCENES, recall, safeIn, scenesOf, stands, store, swap } from './scenes.ts';
import { inVolts } from './units.ts';
import { senderOf } from './wireless.ts';
import { fitted, gripsOf, KINDS, lookOf, say, socket, valueOf, word, type Piece } from './gear.ts';

/** The faders show one mix at a time, and take its colour. */
const MIXES = ['#ffb020', '#46b4ff', '#ff74d4', '#54e08c', '#b592ff', '#ff7d5c', '#3fdcd0', '#d3dd45'].map(rgb);
export const MOST_MIXES = MIXES.length;
export const mixColor = (i: number): Rgb => MIXES[i % MIXES.length]!;
const WHITE = rgb('#ffffff');
const INK = rgb('#0e1116');
/** Usual colour of fader caps and knobs. */
const BLACK = '#25282d';
const GREY = rgb('#7c8590');
const MUTE = rgb('#ff4b3a');
const SOLO = rgb('#ffd02e');
/** Marks beside a fader, in decibels. */
const SCALE = [10, 5, 0, -5, -10, -20, -30, -50];
/** Marks on the meters, and where they stand: finer at the top, where it matters. */
const METER = [[0, 1], [-6, 0.86], [-12, 0.72], [-18, 0.58], [-24, 0.45], [-36, 0.25], [-50, 0.08], [-60, 0]] as const;
/** The same marks in volts. */
const meterMark = (d: number) => (inVolts() ? (d ? String(+(10 * 10 ** (d / 20)).toFixed(d < -30 ? 2 : 1)) : '10 V') : String(-d));
/** Marks beside a fader and around a gain knob, in percent. */
const SHARES = [300, 200, 100, 50, 25, 10, 3, 1];
const toDb = (percent: number) => 20 * Math.log10(percent / 100);
/** Marks around a gain knob. */
const GAIN = [-24, -12, 0, 12, 24];
const LIT = rgb('#f1f4f7');
const MARK = rgb('#b9c2cc');

/** Which mix the faders of each mixer show. It is only a way of looking at it, so it is no change to the patch. */
const shown = new Map<string, string>();
const showMix = (block: string, mix: string) => void shown.set(block, mix);
/** Channels that have a jack of their own, with their sound before pan and faders. */
const directIn = (b: Block) => (b.config?.['direct'] as string[] | undefined) ?? [];
/** Mixers whose next scene key stores, instead of recalling. */
const storing = new Set<string>();
/** Stops waiting for a scene key. True when it was. */
export function disarm(): boolean {
  const was = storing.size > 0;
  storing.clear();
  return was;
}
/** The channel whose modules were touched last. */
const last = new Map<string, { params: Block['params']; strip: string | null }>();
function looking(id: string, b: Block): string | null {
  const before = last.get(id);
  if (before?.params === b.params) return before?.strip ?? null;
  const touched = before && Object.keys({ ...before.params, ...b.params }).find((k) => /\/mod\./.test(k) && before.params?.[k] !== b.params?.[k]);
  const strip = touched ? touched.slice(6, touched.indexOf('/')) : (before?.strip ?? null);
  last.set(id, { params: b.params, strip });
  return strip;
}
export const shownMix = (block: string, b: Block): Mix | undefined => b.mixes?.find((q) => q.id === shown.get(block)) ?? b.mixes?.[0];

/** How wide the channels and how long the faders get, so that the face of a mixer has the shape of a window. `rows` is what its modules take. */
export function spread(strips: number, rows: number, w: number, h: number): { strip: number; bed: number } {
  const usual = faceArea({ w: 2 * CHEEK + STRIP * strips + MAIN, h: DEPTH + rows });
  return w / h > usual.w / usual.h ? { strip: ((usual.h * w) / h - MAIN) / Math.max(1, strips), bed: 0 } : { strip: STRIP, bed: (usual.w * h) / w - usual.h };
}
/** Two keys for a mixer that is alone in its window, in the place where the names of its jacks are on the bench. */
export function windowKeys(p: Piece, menu: () => void, undo: () => void): void {
  const store = p.controls.find((c) => c.id === 'store');
  if (!store) return;
  for (const [i, [name, go]] of ([['Menu', menu], ['Undo', undo]] as const).entries()) {
    const [x, y] = [p.w - CHEEK - 44, store.y + 41 * i];
    p.controls.push({ id: `window ${name}`, type: 'key', model: 'mixKey', x, y, r: MIX_KEY[0] / 2, length: MIX_KEY[1], value: 0 });
    p.actions.set(`window ${name}`, { does: 'view', go });
    p.words.push(word(p, name, x, y, 10, { color: WHITE }));
  }
}

/** What is plugged into a channel: it names the channel when nobody did, and gives it its colour. */
function source(m: Mirror, block: string, strip: string): Block | undefined {
  const c = Object.values(m.patch.cables).find(({ to }) => 'port' in to && to.block === block && to.port === `strip.${strip}/in`);
  if (c?.wireless) return senderOf(m, c);
  return c && 'block' in c.from ? m.patch.blocks[c.from.block] : undefined;
}
export const stripName = (m: Mirror, block: string, b: Block, i: number): string => {
  const s = b.strips![i]!;
  return s.name || source(m, block, s.id)?.name || `Channel ${i + 1}`;
};
const decibels = (s: Param, value: number) => say(s, value).replace('-', '−') + (s.lowest !== null && value <= s.min && !inVolts() ? ' dB' : '');

export function buildMixer(p: Piece, id: string, b: Block, m: Mirror): void {
  const kind = m.kind('mixer');
  const strips = b.strips ?? [];
  const mixes = (b.mixes ?? []).slice(0, MOST_MIXES);
  const mix = shownMix(id, b);
  const color = mixColor(Math.max(0, mixes.findIndex((q) => q.id === mix?.id)));
  // In a window of its own the channels are as wide and the faders as long as that allows.
  const each = p.bare?.strip ?? STRIP;
  const bed = p.bare?.bed ?? 0;
  const main = CHEEK + each * strips.length;
  // Modules stand in rows between the knobs and the names, and push what follows to the front.
  const folded = foldedIn(b);
  let more = 0;
  const lanes = (b.modules ?? []).map((module) => {
    const specs = m.kind(module.kind)?.params ?? [];
    const knobs = specs.filter((q) => q.id !== 'on');
    const open = !folded.includes(module.id);
    const lane = { ...module, specs, knobs, open, y: MODULES + more, h: open ? 20 + 40 * Math.ceil(knobs.length / 2) : 20 };
    more += lane.h;
    return lane;
  });
  if (more) more += 20;
  const { colors } = p.style;
  const panel = colors?.['panel'] ?? PANEL;
  const face = rgb(panel);
  const [STRONG, SOFT] = [inkOn(face), softOn(face)];
  const coat = rgb(colors?.['controls'] ?? BLACK);
  p.coats = [{ id: 'body', title: 'Frame', usual: LOOKS[KINDS['mixer']!.look].body }, { id: 'panel', title: 'Panel', usual: PANEL }, { id: 'controls', title: 'Caps and knobs', usual: BLACK }];
  Object.assign(p, { panel, coat, form: 'console', w: main + MAIN + CHEEK, h: DEPTH + more + bed, panes: [], drawn: [], grips: [], plates: [] });
  const find = (list: Param[] | undefined, name: string) => list?.find((q) => q.id === name);

  const kindOf = (name: string) => m.kind(name);
  /** Keys beside a fader stand farther apart when it is longer. */
  const beside = (y: number) => 300 + more + (y - 300) * Math.min(1.7, 1 + bed / THROW);
  const throws = THROW + bed;
  const middle = 370 + more + bed / 2;

  const fader = (path: string, s: Param | undefined, x: number) => {
    if (!s) return;
    const scale = inVolts() ? SHARES.map(toDb) : SCALE;
    const marks = scale.map((v) => toTravel(s, v));
    p.controls.push({ id: path, type: 'fader', model: 'cap', motor: `fader ${x}`, x, y: middle, r: 13, length: throws, value: toTravel(s, valueOf(b, path, s)), lit: readable(color, coat, 2), marks: [...marks, 0] });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    [...scale, -Infinity].forEach((v, i) => {
      p.words.push(word(p, inVolts() ? String(SHARES[i] ?? 0) : v === -Infinity ? '∞' : String(Math.abs(v)), x + 20, middle + (0.5 - (marks[i] ?? 0)) * throws, 8.5, { align: 'left', color: v === 0 ? STRONG : SOFT }));
    });
  };
  const knob = (path: string, s: Param | undefined, x: number, y: number, r: number, model?: string, around?: number[]) => {
    if (!s) return;
    const value = valueOf(b, path, s);
    p.controls.push({ id: path, type: 'knob', motor: path, x, y, r, length: 0, value: toTravel(s, value), ...(model ? { model } : {}), ...(around ? { marks: [around.length - 1] } : {}) });
    around?.forEach((v, i) => {
      // The outer two make room for the value below the knob.
      const a = ((2 * i) / (around.length - 1) - 1) * 2.36;
      const low = Math.abs(a) > 2;
      p.words.push(word(p, inVolts() ? String(Math.round(+(100 * 10 ** (v / 20)).toPrecision(2))) : v > 0 ? `+${v}` : String(v).replace('-', '−'), x + Math.sin(a) * (r + (low ? 23 : 16.5)), y - Math.cos(a) * (r + (low ? 9 : 13)), 8, { color: v ? SOFT : STRONG }));
    });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    // The label makes way for the value once somebody has turned the knob.
    const set = value !== s.default;
    p.words.push(word(p, set ? say(s, value).replace('-', '−') : s.title, x, y + r + (around ? 12 : 11), 9, { color: set ? STRONG : SOFT }));
  };
  const key = (path: string, s: Param | undefined, letter: string, x: number, y: number, lit: Rgb) => {
    if (!s) return;
    const on = valueOf(b, path, s) >= 0.5;
    p.controls.push({ id: path, type: 'key', x, y, r: 11, length: 21, value: on ? 1 : 0, lit });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    p.words.push(word(p, letter, x, y, 11, { color: on ? INK : WHITE }));
  };

  const directs = kind?.strip?.ports.some((q) => q.id === 'out') ? directIn(b) : [];
  const safe = safeIn(b);
  strips.forEach((s, i) => {
    const x = CHEEK + each * (i + 0.5);
    const path = `strip.${s.id}/`;
    const direct = directs.includes(s.id);
    p.sockets.push(socket(`${id}:${path}in`, direct ? x - 20 : x, 0, 0, -1, false));
    p.words.push(word(p, String(i + 1), direct ? x - 20 : x, 9, 9, { color: SOFT }));
    if (direct) {
      p.sockets.push(socket(`${id}:${path}out`, x + 20, 0, 0, -1, true));
      p.words.push(word(p, `${i + 1} OUT`, x + 20, 9, 8.5, { jack: true, color: SOFT }));
    }
    p.panes!.push({ x: x - 34, y: 22, w: 68, h: 94 });
    p.meters.push({ id: `strip.${s.id}`, x: x - 7, y: 38, w: 34, h: 74, upright: true, step: 3.7, scale: METER, clip: { x: x - 7, y: 28, w: 34, h: 5.5 } });
    for (const [mark, share] of METER.slice(0, -1)) p.words.push(word(p, meterMark(mark), x - 14, 38 + 74 * (1 - share), 8.5, { align: 'right', color: mark ? MARK : WHITE }));

    const params = kind?.strip?.params;
    knob(`${path}gain`, find(params, 'gain'), x, 156, 15, 'dial', GAIN);
    knob(`${path}pan`, find(params, 'pan'), x, 209, 11);

    for (const lane of lanes) {
      const at = `${path}mod.${lane.id}/`;
      const glow = dress(LOOKS[KINDS[lane.kind]!.look].body, true).cable;
      const on = find(lane.specs, 'on');
      const runs = !on || valueOf(b, `${at}on`, on) >= 0.5;
      const works = runs && changed(b, at, lane.kind, lane.specs);
      // Lit while it changes the sound. Its name is grey when it is switched off.
      p.controls.push({ id: `${at}on`, type: 'key', model: 'moduleKey', x, y: lane.y + 10, r: MODULE_KEY[0] / 2, length: MODULE_KEY[1], value: works ? 1 : 0, lit: glow });
      if (on) p.actions.set(`${at}on`, { does: 'param', block: id, param: `${at}on`, spec: on });
      p.words.push(word(p, runs ? shortOf(lane.kind) : `${shortOf(lane.kind)} off`, x, lane.y + 10, 8.5, { color: works ? INK : runs ? WHITE : GREY }));
      if (!lane.open) continue;
      lane.knobs.forEach((q, k) => {
        const [kx, ky] = [x + (k % 2 ? 19 : -19), lane.y + 34 + 40 * Math.floor(k / 2)];
        const value = valueOf(b, at + q.id, q);
        p.controls.push({ id: at + q.id, type: 'knob', model: 'mini', motor: at + q.id, x: kx, y: ky, r: 8.5, length: 0, value: toTravel(q, value) });
        p.actions.set(at + q.id, { does: 'param', block: id, param: at + q.id, spec: q });
        const set = value !== q.default;
        p.words.push(fitted(word(p, set ? say(q, value).replace('-', '−') : q.title, kx, ky + 18, 8, { color: set ? STRONG : SOFT }), 37, 6.5));
      });
      if (lane.kind === 'compressor') p.meters.push({ id: `strip.${s.id}/mod.${lane.id}`, x: x + 6, y: lane.y + 28 + 80, w: 26, h: 7, upright: false, reduction: true, step: 3.7 });
    }

    const from = source(m, id, s.id);
    const own = from && lookOf(from).style?.color;
    p.plates!.push({ model: 'plate', x, y: 251 + more, color: from ? (own ? dress(own, true).cable : LOOKS[KINDS[from.kind]?.look ?? 'light'].cable) : GREY });
    p.names.set(s.id, { block: id, strip: s.id });
    p.words.push(fitted(word(p, stripName(m, id, b, i), x, 245 + more, 11.5, { names: s.id, color: INK }), STRIP - 18, 8));
    const send = find(kind?.mix?.sends, 'level');
    if (mix && send) {
      const level = `${path}mix.${mix.id}/level`;
      fader(level, send, x + 7);
      p.words.push(word(p, decibels(send, valueOf(b, level, send)), x, 259 + more, 8.5, { color: INK }));
    }
    key(`${path}solo`, find(params, 'solo'), 'S', x - 22, beside(300), SOLO);
    key(`${path}mute`, find(params, 'mute'), 'M', x - 22, beside(330), MUTE);
    // Mute in the mix that the faders show, in its colour.
    const here = find(kind?.mix?.sends, 'mute');
    if (mix && here && mixes.length > 1) {
      key(`${path}mix.${mix.id}/mute`, here, 'M', x - 22, beside(374), color);
      p.words.push(word(p, 'all mixes', x - 23, beside(330) + 17, 7, { color: SOFT }), word(p, 'this mix', x - 23, beside(374) + 17, 7.5, { color: readable(color, face) }));
    }
    if (safe.includes(s.id)) p.words.push(word(p, 'SAFE', x - 22, beside(374) + 36, 8, { color: STRONG }));
  });

  // The network brings every channel of an Audio In at once, each into a strip of its own.
  p.sockets.push({ ...socket(`${id}:net`, 0, 360 + more, -1, 0, false), net: true });
  p.words.push(word(p, 'NET', CHEEK / 2, 334 + more, 8, { jack: true, color: p.look.ink }));
  // And takes a mix to each channel of an App Mic.
  p.sockets.push({ ...socket(`${id}:net-out`, p.w, 260 + more, 1, 0, true), net: true });
  p.words.push(word(p, 'NET', p.w - CHEEK / 2, 234 + more, 8, { jack: true, color: p.look.ink }));

  p.panes!.push({ x: main + 12, y: 22, w: MAIN - 24, h: 94 });
  const row = 74 / Math.max(3, mixes.length);
  const [from, long] = [main + 84, 148];
  // One scale for all mixes, below the last.
  for (const [mark, share] of METER.slice(0, -1)) p.words.push(word(p, meterMark(mark), from + long * share, 35 + row * mixes.length, 8.5, { color: mark ? MARK : WHITE }));
  mixes.forEach((q, i) => {
    p.names.set(`mix ${q.id}`, { block: id, mix: q.id });
    const y = 27 + row * (i + 0.5);
    const h = Math.min(16, row - 1.5);
    p.words.push(fitted(word(p, q.name, main + 20, y, Math.min(10, row), { names: `mix ${q.id}`, align: 'left', color: mixColor(i) }), 58, 7));
    const last = i === mixes.length - 1;
    p.meters.push({ id: `mix.${q.id}`, x: from, y: y - h / 2, w: long, h, upright: false, step: 3.7, scale: METER, unmarked: !last, clip: { x: from + long + 6, y: y - h / 2, w: 8, h } });
    const [kx, ky] = [main + 41 + 66 * (i % 4), 162 + 34 * Math.floor(i / 4)];
    const on = q.id === mix?.id;
    p.controls.push({ id: `show ${q.id}`, type: 'key', model: 'mixKey', x: kx, y: ky, r: MIX_KEY[0] / 2, length: MIX_KEY[1], value: on ? 1 : 0, lit: mixColor(i) });
    p.actions.set(`show ${q.id}`, { does: 'view', go: () => showMix(id, q.id) });
    p.words.push(fitted(word(p, q.name, kx, ky, 11, { names: `mix ${q.id}`, color: on ? INK : WHITE }), MIX_KEY[0] - 6, 8));
    // Four jacks are in the side, with their names on the face beside them, and the others at the back.
    if (i < 4) {
      const at = 300 + more + 40 * i;
      p.sockets.push(socket(`${id}:mix.${q.id}/out`, p.w, at, 1, 0, true));
      p.words.push(fitted(word(p, q.name, p.w - CHEEK - 8, at, 10, { jack: true, names: `mix ${q.id}`, align: 'right', color: readable(mixColor(i), face) }), 62, 7));
    } else {
      const at = main + 40 + 60 * (i - 4);
      p.sockets.push(socket(`${id}:mix.${q.id}/out`, at, 0, 0, -1, true));
      p.words.push(fitted(word(p, q.name, at, 9, 9, { jack: true, names: `mix ${q.id}`, color: readable(mixColor(i), face) }), 56, 7));
    }
  });
  p.words.push(word(p, 'Faders show', main + 41 - MIX_KEY[0] / 2, 139, 9, { align: 'left', color: SOFT }));

  const seen = strips.find((s) => s.id === looking(id, b)) ?? strips[0];
  lanes.forEach((lane, i) => {
    if (i || lane.y > MODULES) p.rules.push([CHEEK + 6, lane.y, main + MAIN - 6, lane.y]);
    // The name of the row folds it.
    const name = `fold ${lane.id}`;
    p.controls.push({ id: name, type: 'key', model: 'foldKey', x: main + 62, y: lane.y + 10, r: FOLD_KEY[0] / 2, length: FOLD_KEY[1], value: 0 });
    p.actions.set(name, {
      does: 'view',
      go: (room) => {
        const { edits, then } = fold(id, b, lane.id);
        void m.edit([...edits, ...(lane.open ? [] : room(p.id, [[id, then]]))]);
      },
    });
    p.words.push(word(p, `${lane.open ? '▾' : '▸'}  ${KINDS[lane.kind]!.title}`, main + 62, lane.y + 10, 9, { color: WHITE }));
    if (!lane.open || !seen) return;
    // What is set in the channel that was touched last, large enough to read.
    const high = lane.h - 30;
    p.panes!.push({ x: main + 12, y: lane.y + 24, w: MAIN - 24, h: high });
    const top = lane.y + 24;
    p.words.push(fitted(word(p, stripName(m, id, b, strips.indexOf(seen)), main + 20, top + 10, 10, { align: 'left', color: WHITE }), 92, 8));
    const read = (param: string) => {
      const spec = find(lane.specs, param);
      return spec ? valueOf(b, `strip.${seen.id}/mod.${lane.id}/${param}`, spec) : 1;
    };
    const box = { x: main + 20, y: top + 19, w: 92, h: high - 34 };
    const screen = screenOf(lane.kind, read, box, dress(LOOKS[KINDS[lane.kind]!.look].body, true).cable, m.status?.rate || undefined);
    if (screen) {
      p.drawn!.push(...screen.marks, ...screen.rings);
      p.grips!.push(...gripsOf(screen, box, id, b, lane.specs, 'screen', `strip.${seen.id}/mod.${lane.id}/`));
    }
    for (const { text, at } of screen?.scale ?? []) p.words.push(word(p, text, box.x + at * box.w - (at === 1 ? 2 : 0), top + high - 7.5, 7.5, { color: MARK }));
    lane.knobs.forEach((q, k) => {
      const value = valueOf(b, `strip.${seen.id}/mod.${lane.id}/${q.id}`, q);
      const y = lane.y + 24 + (high * (k + 0.5)) / lane.knobs.length * 0.9 + high * 0.05;
      p.words.push(word(p, q.title, main + 122, y, 10, { align: 'left', color: MARK }), word(p, say(q, value).replace('-', '−'), main + MAIN - 24, y, 10, { align: 'right', color: value === q.default ? MARK : WHITE }));
    });
  });

  // Scenes: one key each, and one that makes the next key store.
  const scenes = scenesOf(b);
  const armed = storing.has(id);
  const at = main + 142;
  const sceneKey = (name: string, text: string, y: number, on: boolean, lit: Rgb, color: Rgb, go: () => void) => {
    if (name !== 'store') p.names.set(name, { block: id, scene: +name.slice(6) - 1 });
    p.controls.push({ id: name, type: 'key', model: 'sceneKey', x: at, y, r: SCENE_KEY[0] / 2, length: SCENE_KEY[1], value: on ? 1 : 0, lit });
    p.actions.set(name, { does: 'view', go });
    p.words.push(fitted(word(p, text, at, y, 10, { ...(name === 'store' ? {} : { names: name }), color: on ? INK : color }), SCENE_KEY[0] - 8, 8));
  };
  p.words.push(word(p, 'Scenes', at, 231 + more, 9, { color: SOFT }));
  sceneKey('store', armed ? 'Store where?' : 'Store', 251 + more, armed, MUTE, WHITE, () => void (armed ? storing.delete(id) : storing.add(id)));
  for (let i = 0; i < MOST_SCENES; i++) {
    const s = scenes[i];
    sceneKey(`scene ${i + 1}`, s ? s.name : `${i + 1}`, 292 + more + (22.5 + Math.min(20, bed / 8)) * i, !!s && stands(b, s, kindOf), LIT, s ? WHITE : GREY, () => {
      if (s && !storing.has(id)) void m.edit(recall(id, b, s, kindOf), TRAVEL_SECONDS);
      else void m.edit([store(id, b, i, kindOf)]);
      storing.delete(id);
    });
  }
  if (mix) {
    const s = find(kind?.mix?.params, 'level');
    const path = `mix.${mix.id}/level`;
    fader(path, s, main + 46);
    p.plates!.push({ model: 'plate', x: main + 49, y: 251 + more, color });
    p.words.push(fitted(word(p, mix.name, main + 49, 245 + more, 11.5, { names: `mix ${mix.id}`, color: INK }), 62, 8));
    if (s) p.words.push(word(p, decibels(s, valueOf(b, path, s)), main + 49, 259 + more, 8.5, { color: INK }));
  }
  p.names.set('name', { block: id });
  p.words.push(fitted(word(p, b.name, CHEEK + 12, 484 + more + bed, 16, { color: p.look.ink, font: 'heavy', align: 'left', names: 'name' }), p.w - 80, 12));
}
/** What the menu offers on a control of a mixer, besides what every control has. */
export function mixerMenu(m: Mirror, id: string, b: Block, control: string): { text: string; go(): void }[] {
  const at = +(control.match(/^scene (\d+)$/)?.[1] ?? 0) - 1;
  if (at < 0) return [];
  const s = scenesOf(b)[at];
  return [
    { text: s ? `Store over ${s.name}` : 'Store here', go: () => void m.edit([store(id, b, at, (name) => m.kind(name))]) },
    ...(s ? [{ text: `Remove ${s.name}`, go: () => void m.edit(drop(id, b, at)) }] : []),
  ];
}
/** Channels and mixes of a mixer: how many there are, and their names. */
export function mixerSettings(m: Mirror, id: string, room: Room): () => HTMLElement[] {
  return () => {
    const b = m.patch.blocks[id];
    if (!b) return [];
    const strips = b.strips ?? [];
    const mixes = b.mixes ?? [];
    const act = (...edits: Edit[]) => void m.edit(edits);
    const button = (text: string, label: string, off: boolean, go: () => void) => {
      const made = el('button', { textContent: text, ariaLabel: label, title: label, disabled: off });
      made.onclick = go;
      return made;
    };
    const name = (value: string, instead: string, label: string, done: (name: string) => void) => {
      const field = el('input', { value, placeholder: instead, maxLength: 60, ariaLabel: label, spellcheck: false });
      field.onchange = () => done(field.value.trim());
      field.onkeydown = (e) => {
        if (e.key === 'Escape') field.value = value;
        else e.stopPropagation();
        if (e.key === 'Enter') field.blur();
      };
      return field;
    };
    const scenes = scenesOf(b);
    // Keys that recall a scene in every app. They are for one mixer.
    const others = Object.entries(m.patch.blocks).filter(([k, q]) => k !== id && scenesOf(q).some(Boolean));
    const mine = m.shortcuts.filter((s) => s.mixer === id);
    const keyOf = (action: string, title: string): HTMLElement[] => {
      const shortcut = mine.find((s) => s.action === action);
      if (!shortcut) return [];
      const made = el('button', { className: 'lp-key', textContent: shortcut.keys || 'No key', ariaLabel: `Key for ${title}`, title: 'Press this, then the new keys. Backspace takes the key away.' });
      const rest = () => {
        made.onkeydown = null;
        made.classList.remove('lp-on');
        made.textContent = shortcut.keys || 'No key';
      };
      made.onclick = () => {
        made.focus();
        made.classList.add('lp-on');
        made.textContent = 'Press keys…';
        made.onkeydown = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const bare = !e.ctrlKey && !e.altKey && !e.metaKey;
          if (e.key === 'Escape') return rest();
          const got = bare && (e.key === 'Backspace' || e.key === 'Delete') ? { keys: '' } : pressed(e);
          if (!got) return;
          if ('why' in got) return void (made.textContent = got.why);
          rest();
          if (got.keys !== shortcut.keys) void m.setShortcut(action, got.keys);
        };
      };
      made.onblur = rest;
      return [made];
    };
    const kept: HTMLElement[] = scenes.flatMap((s, i) =>
      s
        ? [el('div', { className: 'lp-row' }, name(s.name, `Scene ${i + 1}`, `Name of scene ${i + 1}`, (to) => act(swap(id, b, i, { ...s, name: to || `Scene ${i + 1}` }))), ...keyOf(`scene-${i + 1}`, s.name), button('×', `Remove ${s.name}`, false, () => act(...drop(id, b, i))))]
        : [],
    );
    if (kept.length) {
      for (const [action, title] of [['next', 'Next scene'], ['previous', 'Previous scene']] as const) {
        const key = keyOf(action, title);
        if (key.length) kept.push(el('div', { className: 'lp-row' }, el('span', { textContent: title }), ...key));
      }
      if (mine.length) kept.push(el('p', { className: 'lp-note', textContent: 'These keys work in every app, also with this window closed.' }));
      else if (m.shortcuts.length) {
        const take = () => act({ edit: 'setConfig', id, key: 'keys', value: true }, ...others.filter(([, q]) => q.config?.['keys']).map(([k]): Edit => ({ edit: 'setConfig', id: k, key: 'keys', value: null })));
        kept.push(button('Use the shortcuts for this mixer', `They are for ${m.patch.blocks[m.shortcuts[0]!.mixer]?.name} now`, false, take));
      }
    }
    const calls = kept.length && m.programs ? callSettings(m, id, b, act, button) : [];
    const modules = b.modules ?? [];
    const effects = [
      ...modules.map((q, i) =>
        el(
          'div',
          { className: 'lp-row' },
          el('span', { textContent: KINDS[q.kind]?.title ?? q.kind }),
          button('↑', `${KINDS[q.kind]?.title} earlier in the sound`, i === 0, () => act({ edit: 'moveModule', id, module: q.id, index: i - 1 })),
          button('↓', `${KINDS[q.kind]?.title} later in the sound`, i === modules.length - 1, () => act({ edit: 'moveModule', id, module: q.id, index: i + 1 })),
          button('×', `Remove the ${KINDS[q.kind]?.title}`, false, () => act({ edit: 'removeModule', id, module: q.id })),
        ),
      ),
      ...offered(m, b).map((kind) =>
        button(`Add ${KINDS[kind]!.title}`, `Every channel gets one. It does nothing until you turn something.`, false, () => {
          const { edits, then } = put(id, b, kind);
          act(...edits, ...room(id, [[id, then]]));
        }),
      ),
    ];
    const last = strips.length - 1;
    const count = el(
      'div',
      { className: 'lp-row lp-count' },
      el('strong', { textContent: 'Channels' }),
      button('−', 'Remove the last channel', last < 1, () => act({ edit: 'removeStrip', id, strip: strips[last]!.id })),
      el('output', { textContent: String(strips.length) }),
      button('+', 'Add a channel', strips.length >= 32, () => {
        const strip = { id: newId('s'), name: '' };
        act({ edit: 'addStrip', id, strip, index: strips.length }, ...room(id, [[id, { ...b, strips: [...strips, strip] }]]));
      }),
    );
    const outs = !!m.kind(b.kind)?.strip?.ports.some((q) => q.id === 'out');
    const ticks = (strip: string, called: string) =>
      ([['direct', 'Out', `${called} has a jack of its own, before pan and faders`, directIn(b)], ['safe', 'Safe', `Scenes leave ${called} alone`, safeIn(b)]] as const)
        .filter(([key]) => key !== 'direct' || outs)
        .map(([key, text, title, list]) => {
          const box = el('input', { type: 'checkbox', checked: list.includes(strip), ariaLabel: title });
          box.onchange = () => {
            const next = strips.map((q) => q.id).filter((q) => (q === strip ? box.checked : list.includes(q)));
            // The cables of a jack go with it.
            const loose = key === 'direct' && !box.checked ? Object.entries(m.patch.cables).filter(([, c]) => 'port' in c.from && c.from.block === id && c.from.port === `strip.${strip}/out`) : [];
            act(...loose.map(([cable]): Edit => ({ edit: 'removeCable', id: cable })), { edit: 'setConfig', id, key, value: next.length ? next : null });
          };
          return el('label', { className: 'lp-solo', title }, box, text);
        });
    const channels = strips.map((s, i) =>
      el('div', { className: 'lp-row' }, name(s.name, stripName(m, id, b, i), `Name of channel ${i + 1}`, (to) => act({ edit: 'renameStrip', id, strip: s.id, name: to })), ...ticks(s.id, stripName(m, id, b, i)), button('↑', `${stripName(m, id, b, i)} further left`, i === 0, () => act({ edit: 'moveStrip', id, strip: s.id, index: i - 1 })), button('↓', `${stripName(m, id, b, i)} further right`, i === last, () => act({ edit: 'moveStrip', id, strip: s.id, index: i + 1 })), button('×', `Remove ${stripName(m, id, b, i)}`, last < 1, () => act({ edit: 'removeStrip', id, strip: s.id }))),
    );
    const mixed = mixes.map((q) => {
      const path = `mix.${q.id}/solo`;
      const follows = el('input', { type: 'checkbox', checked: (b.params?.[path] ?? 0) >= 0.5 });
      follows.onchange = () => act({ edit: 'setParam', id, param: path, value: follows.checked ? 1 : 0 });
      return el(
        'div',
        { className: 'lp-row' },
        name(q.name, 'Mix', `Name of the mix ${q.name}`, (to) => to && act({ edit: 'renameMix', id, mix: q.id, name: to })),
        el('label', { className: 'lp-solo', title: 'The S keys change what is heard in this mix' }, follows, 'Solo'),
        button('×', `Remove ${q.name}`, mixes.length < 2, () => act({ edit: 'removeMix', id, mix: q.id })),
      );
    });
    const taken = new Set(mixes.map((q) => q.name));
    let n = mixes.length + 1;
    while (taken.has(`Mix ${n}`)) n++;
    const more = button('Add a mix', `A mixer has up to ${MOST_MIXES} mixes`, mixes.length >= MOST_MIXES, () => act({ edit: 'addMix', id, mix: { id: newId('m'), name: `Mix ${n}`, channels: 2 }, index: mixes.length }));
    return [el('div', { className: 'lp-mixer' }, count, el('div', { className: 'lp-rows' }, ...channels), ...(effects.length ? [el('strong', { textContent: 'In every channel' }), ...effects] : []), el('strong', { textContent: 'Mixes' }), ...mixed, more, ...(kept.length ? [el('strong', { textContent: 'Scenes' }), ...kept] : []), ...calls)];
  };
}
/** Which scene a call brings, and which one comes after it. */
function callSettings(m: Mirror, id: string, b: Block, act: (...edits: Edit[]) => void, button: (text: string, label: string, off: boolean, go: () => void) => HTMLElement): HTMLElement[] {
  const list = followsOf(b);
  const scenes = scenesOf(b).filter((s) => !!s);
  const discord = { id: 'discord', name: 'Discord' };
  const apps = [discord, ...m.programs!.filter((q) => q.id !== 'discord')];
  const free = apps.filter((q) => !list.some((f) => f.app === q.id));
  const pick = (label: string, options: { id: string; name: string }[], value: string, done: (id: string) => void) => {
    const made = el('select', { ariaLabel: label }, ...options.map((q) => el('option', { value: q.id, textContent: q.name })));
    made.value = value;
    made.onchange = () => done(made.value);
    return made;
  };
  const rows = list.flatMap((f, i) => {
    const change = (to: Partial<typeof f>) => act(follow(id, list.map((q, k) => (k === i ? { ...q, ...to } : q))));
    const others = [...(apps.some((q) => q.id === f.app) ? [] : [{ id: f.app, name: f.name }]), ...apps.filter((q) => q.id === f.app || free.includes(q))];
    const after = (then: string) => {
      const { then: _, ...rest } = f;
      act(follow(id, list.map((q, k) => (k === i ? (then ? { ...rest, then } : rest) : q))));
    };
    const calling = m.programs!.some((q) => q.id === f.app && q.calls);
    return [
      el('div', { className: 'lp-row' }, pick('App whose calls count', others, f.app, (app) => change({ app, name: others.find((q) => q.id === app)!.name })), el('span', { className: calling ? 'lp-calling' : '', textContent: calling ? 'On a call' : 'No call now' }), button('×', `Stop switching for ${f.name}`, false, () => act(follow(id, list.filter((_, k) => k !== i))))),
      el('label', { className: 'lp-when' }, 'During a call', pick(`Scene during a call in ${f.name}`, scenes, f.scene, (scene) => change({ scene }))),
      el('label', { className: 'lp-when' }, 'Afterwards', pick(`Scene after a call in ${f.name}`, [{ id: '', name: 'As it was before' }, ...scenes], f.then ?? '', after)),
    ];
  });
  const add = free[0] && button(list.length ? 'Add another app' : 'Switch scenes for Discord calls', 'The mixer changes its scene by itself when a call starts and when it ends', false, () => act(follow(id, [...list, guess(b, free[0]!)])));
  const note = el('p', { className: 'lp-note', textContent: 'It switches when a call starts and back a second after it ends, also with this window closed. If you pick another scene during the call, that one stays.' });
  return [el('strong', { textContent: 'Calls' }), ...rows, ...(list.length ? [note] : []), ...(add ? [add] : [])];
}
export const MIXER_STYLE = `
.lp-mixer { display: grid; gap: 7px; }
.lp-mixer .lp-row { align-items: center; }
.lp-mixer .lp-row > button { flex: none; width: 34px; padding: 5px 0; }
.lp-mixer .lp-count strong { flex: 1; }
.lp-mixer .lp-row > span { flex: 1; }
.lp-mixer .lp-row > .lp-key { width: 142px; font-variant-numeric: tabular-nums; }
.lp-mixer .lp-key.lp-on { outline: 2px solid #1f7ae0; }
.lp-mixer .lp-row > select { flex: 1; min-width: 0; }
.lp-mixer .lp-row > select + span { flex: none; opacity: .75; }
.lp-mixer .lp-row > span.lp-calling { opacity: 1; font-weight: 600; color: #35c27a; }
.lp-mixer .lp-when { display: grid; grid-template-columns: 110px 1fr; align-items: center; margin: 0; }
.lp-mixer .lp-note { margin: 0; opacity: .75; max-width: 320px; }
.lp-mixer output { width: 26px; text-align: center; font-variant-numeric: tabular-nums; }
.lp-mixer .lp-rows { display: grid; gap: 5px; max-height: 260px; overflow: auto; padding: 2px; margin: -2px; }
.lp-mixer .lp-solo { display: flex; align-items: center; gap: 5px; flex: none; margin: 0; }
.lp-mixer .lp-solo input { width: 16px; height: 16px; accent-color: #1f7ae0; }
`;
