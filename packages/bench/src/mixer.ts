/* The Mixer: what is where on its face. How the console is shaped is in the gear package. */
import { CHEEK, DEPTH, dress, inkOn, LOOKS, MAIN, MIX_KEY, PANEL, SCENE_KEY, readable, rgb, softOn, STRIP, THROW, type Rgb } from '@livepatch/gear';
import { toTravel, type Block, type Edit, type Mix, type Param } from '@livepatch/protocol';
import type { Room } from './block-settings.ts';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { TRAVEL_SECONDS } from './motors.ts';
import { MOST_SCENES, recall, scenesOf, stands, store } from './scenes.ts';
import { fitted, KINDS, lookOf, say, socket, valueOf, word, type Piece } from './gear.ts';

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
/** Marks around a gain knob. */
const GAIN = [-24, -12, 0, 12, 24];
const LIT = rgb('#f1f4f7');
const MARK = rgb('#b9c2cc');

/** Which mix the faders of each mixer show. It is only a way of looking at it, so it is no change to the patch. */
const shown = new Map<string, string>();
const showMix = (block: string, mix: string) => void shown.set(block, mix);
/** Mixers whose next scene key stores, instead of recalling. */
const storing = new Set<string>();
export const shownMix = (block: string, b: Block): Mix | undefined => b.mixes?.find((q) => q.id === shown.get(block)) ?? b.mixes?.[0];

/** What is plugged into a channel: it names the channel when nobody did, and gives it its colour. */
function source(m: Mirror, block: string, strip: string): Block | undefined {
  const c = Object.values(m.patch.cables).find(({ to }) => 'port' in to && to.block === block && to.port === `strip.${strip}/in`);
  return c && 'block' in c.from ? m.patch.blocks[c.from.block] : undefined;
}
export const stripName = (m: Mirror, block: string, b: Block, i: number): string => {
  const s = b.strips![i]!;
  return s.name || source(m, block, s.id)?.name || `Channel ${i + 1}`;
};
const decibels = (s: Param, value: number) => say(s, value).replace(/ dB$/, '').replace('-', '−');

export function buildMixer(p: Piece, id: string, b: Block, m: Mirror): void {
  const kind = m.kind('mixer');
  const strips = b.strips ?? [];
  const mixes = (b.mixes ?? []).slice(0, MOST_MIXES);
  const mix = shownMix(id, b);
  const color = mixColor(Math.max(0, mixes.findIndex((q) => q.id === mix?.id)));
  const main = CHEEK + STRIP * strips.length;
  const { colors } = p.style;
  const panel = colors?.['panel'] ?? PANEL;
  const face = rgb(panel);
  const [STRONG, SOFT] = [inkOn(face), softOn(face)];
  const coat = rgb(colors?.['controls'] ?? BLACK);
  p.coats = [{ id: 'body', title: 'Frame', usual: LOOKS[KINDS['mixer']!.look].body }, { id: 'panel', title: 'Panel', usual: PANEL }, { id: 'controls', title: 'Caps and knobs', usual: BLACK }];
  Object.assign(p, { panel, coat, form: 'console', w: main + MAIN + CHEEK, h: DEPTH, panes: [], plates: [] });
  const find = (list: Param[] | undefined, name: string) => list?.find((q) => q.id === name);

  const fader = (path: string, s: Param | undefined, x: number) => {
    if (!s) return;
    const marks = SCALE.map((v) => toTravel(s, v));
    p.controls.push({ id: path, type: 'fader', model: 'cap', motor: `fader ${x}`, x, y: 370, r: 13, length: THROW, value: toTravel(s, valueOf(b, path, s)), lit: readable(color, coat, 2), marks: [...marks, 0] });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    [...SCALE, -Infinity].forEach((v, i) => {
      p.words.push(word(p, v === -Infinity ? '∞' : String(Math.abs(v)), x + 20, 370 + (0.5 - (marks[i] ?? 0)) * THROW, 8.5, { align: 'left', color: v === 0 ? STRONG : SOFT }));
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
      p.words.push(word(p, v > 0 ? `+${v}` : String(v).replace('-', '−'), x + Math.sin(a) * (r + (low ? 23 : 16.5)), y - Math.cos(a) * (r + (low ? 9 : 13)), 8, { color: v ? SOFT : STRONG }));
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

  strips.forEach((s, i) => {
    const x = CHEEK + STRIP * (i + 0.5);
    const path = `strip.${s.id}/`;
    p.sockets.push(socket(`${id}:${path}in`, x, 0, 0, -1, false));
    p.words.push(word(p, String(i + 1), x, 9, 9, { color: SOFT }));
    p.panes!.push({ x: x - 34, y: 22, w: 68, h: 94 });
    p.meters.push({ id: `strip.${s.id}`, x: x - 7, y: 38, w: 34, h: 74, upright: true, step: 3.7, scale: METER, clip: { x: x - 7, y: 28, w: 34, h: 5.5 } });
    for (const [mark, share] of METER.slice(0, -1)) p.words.push(word(p, String(-mark), x - 14, 38 + 74 * (1 - share), 8.5, { align: 'right', color: mark ? MARK : WHITE }));

    const params = kind?.strip?.params;
    knob(`${path}gain`, find(params, 'gain'), x, 156, 15, 'dial', GAIN);
    knob(`${path}pan`, find(params, 'pan'), x, 209, 11);

    const from = source(m, id, s.id);
    const own = from && lookOf(from).style?.color;
    p.plates!.push({ model: 'plate', x, y: 251, color: from ? (own ? dress(own, true).cable : LOOKS[KINDS[from.kind]?.look ?? 'light'].cable) : GREY });
    p.names.set(s.id, { block: id, strip: s.id });
    p.words.push(fitted(word(p, stripName(m, id, b, i), x, 245, 11.5, { names: s.id, color: INK }), STRIP - 18, 8));
    const send = find(kind?.mix?.sends, 'level');
    if (mix && send) {
      const level = `${path}mix.${mix.id}/level`;
      fader(level, send, x + 7);
      p.words.push(word(p, `${decibels(send, valueOf(b, level, send))} dB`, x, 259, 8.5, { color: INK }));
    }
    key(`${path}solo`, find(params, 'solo'), 'S', x - 22, 300, SOLO);
    key(`${path}mute`, find(params, 'mute'), 'M', x - 22, 330, MUTE);
  });

  p.panes!.push({ x: main + 12, y: 22, w: MAIN - 24, h: 94 });
  // One scale for all mixes, below them.
  const row = 74 / Math.max(3, mixes.length);
  const [from, long] = [main + 84, 148];
  for (const [mark, share] of METER.slice(0, -1)) p.words.push(word(p, String(-mark), from + long * share, 109, 8.5, { color: mark ? MARK : WHITE }));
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
      const at = 300 + 40 * i;
      p.sockets.push(socket(`${id}:mix.${q.id}/out`, p.w, at, 1, 0, true));
      p.words.push(fitted(word(p, q.name, p.w - CHEEK - 8, at, 10, { names: `mix ${q.id}`, align: 'right', color: readable(mixColor(i), face) }), 62, 7));
    } else {
      const at = main + 40 + 60 * (i - 4);
      p.sockets.push(socket(`${id}:mix.${q.id}/out`, at, 0, 0, -1, true));
      p.words.push(fitted(word(p, q.name, at, 9, 9, { names: `mix ${q.id}`, color: readable(mixColor(i), face) }), 56, 7));
    }
  });
  p.words.push(word(p, 'Faders show', main + 41 - MIX_KEY[0] / 2, 139, 9, { align: 'left', color: SOFT }));

  // Scenes: one key each, and one that makes the next key store.
  const scenes = scenesOf(b);
  const armed = storing.has(id);
  const at = main + 142;
  const sceneKey = (name: string, text: string, y: number, on: boolean, lit: Rgb, color: Rgb, go: () => void) => {
    p.controls.push({ id: name, type: 'key', model: 'sceneKey', x: at, y, r: SCENE_KEY[0] / 2, length: SCENE_KEY[1], value: on ? 1 : 0, lit });
    p.actions.set(name, { does: 'view', go });
    p.words.push(fitted(word(p, text, at, y, 10, { color: on ? INK : color }), SCENE_KEY[0] - 8, 8));
  };
  p.words.push(word(p, 'Scenes', at, 231, 9, { color: SOFT }));
  sceneKey('store', armed ? 'Store where?' : 'Store', 251, armed, MUTE, WHITE, () => void (armed ? storing.delete(id) : storing.add(id)));
  for (let i = 0; i < MOST_SCENES; i++) {
    const s = scenes[i];
    sceneKey(`scene ${i + 1}`, s ? s.name : `${i + 1}`, 292 + 22.5 * i, !!s && stands(b, s, kind), LIT, s ? WHITE : GREY, () => {
      if (s && !storing.has(id)) void m.edit(recall(id, b, s, kind), TRAVEL_SECONDS);
      else void m.edit([store(id, b, i, kind)]);
      storing.delete(id);
    });
  }
  if (mix) {
    const s = find(kind?.mix?.params, 'level');
    const path = `mix.${mix.id}/level`;
    fader(path, s, main + 46);
    p.plates!.push({ model: 'plate', x: main + 49, y: 251, color });
    p.words.push(fitted(word(p, mix.name, main + 49, 245, 11.5, { names: `mix ${mix.id}`, color: INK }), 62, 8));
    if (s) p.words.push(word(p, `${decibels(s, valueOf(b, path, s))} dB`, main + 49, 259, 8.5, { color: INK }));
  }
  p.names.set('name', { block: id });
  p.words.push(fitted(word(p, b.name, CHEEK + 12, 482, 17, { color: p.look.ink, font: 'heavy', align: 'left', names: 'name' }), p.w - 80, 12));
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
    const keep = (list: typeof scenes) => act({ edit: 'setConfig', id, key: 'scenes', value: list.some(Boolean) ? list : null });
    const kept = scenes.flatMap((s, i) =>
      s
        ? [el('div', { className: 'lp-row' }, name(s.name, `Scene ${i + 1}`, `Name of scene ${i + 1}`, (to) => keep(scenes.map((q) => (q === s ? { ...s, name: to || `Scene ${i + 1}` } : q)))), button('×', `Remove ${s.name}`, false, () => keep(scenes.map((q) => (q === s ? null : q)))))]
        : [],
    );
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
    const channels = strips.map((s, i) =>
      el('div', { className: 'lp-row' }, name(s.name, stripName(m, id, b, i), `Name of channel ${i + 1}`, (to) => act({ edit: 'renameStrip', id, strip: s.id, name: to })), button('×', `Remove ${stripName(m, id, b, i)}`, last < 1, () => act({ edit: 'removeStrip', id, strip: s.id }))),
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
    return [el('div', { className: 'lp-mixer' }, count, el('div', { className: 'lp-rows' }, ...channels), el('strong', { textContent: 'Mixes' }), ...mixed, more, ...(kept.length ? [el('strong', { textContent: 'Scenes' }), ...kept] : []))];
  };
}
export const MIXER_STYLE = `
.lp-mixer { display: grid; gap: 7px; }
.lp-mixer .lp-row { align-items: center; }
.lp-mixer .lp-row > button { flex: none; width: 34px; padding: 5px 0; }
.lp-mixer .lp-count strong { flex: 1; }
.lp-mixer output { width: 26px; text-align: center; font-variant-numeric: tabular-nums; }
.lp-mixer .lp-rows { display: grid; gap: 5px; max-height: 260px; overflow: auto; padding: 2px; margin: -2px; }
.lp-mixer .lp-solo { display: flex; align-items: center; gap: 5px; flex: none; margin: 0; }
.lp-mixer .lp-solo input { width: 16px; height: 16px; accent-color: #1f7ae0; }
`;
