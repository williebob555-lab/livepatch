/* The Mixer: what is where on its face. How the console is shaped is in the gear package. */
import { CHEEK, consoleAt, DEPTH, dress, inkOn, LOOKS, MAIN, PANEL, readable, rgb, softOn, STRIP, THROW, type Rgb } from '@livepatch/gear';
import { toTravel, type Block, type Edit, type Mix, type Param } from '@livepatch/protocol';
import type { Room } from './block-settings.ts';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { fitted, KINDS, lookOf, say, socket, valueOf, word, type Piece } from './gear.ts';

/** The faders show one mix at a time, and take its colour. */
const MIXES = ['#ffb020', '#46b4ff', '#ff74d4', '#54e08c'].map(rgb);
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

/** Which mix the faders of each mixer show. It is only a way of looking at it, so it is no change to the patch. */
const shown = new Map<string, string>();
const showMix = (block: string, mix: string) => void shown.set(block, mix);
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
    p.controls.push({ id: path, type: 'fader', model: 'cap', x, y: 370, r: 13, length: THROW, value: toTravel(s, valueOf(b, path, s)), lit: readable(color, coat, 2), marks: [...marks, 0] });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    [...SCALE, -Infinity].forEach((v, i) => {
      p.words.push(word(p, v === -Infinity ? '∞' : String(Math.abs(v)), x + 20, 370 + (0.5 - (marks[i] ?? 0)) * THROW, 7, { align: 'left', color: v === 0 ? STRONG : SOFT }));
    });
  };
  const knob = (path: string, s: Param | undefined, x: number, y: number, r: number, model?: string) => {
    if (!s) return;
    const value = valueOf(b, path, s);
    p.controls.push({ id: path, type: 'knob', x, y, r, length: 0, value: toTravel(s, value), ...(model ? { model } : {}) });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    // The label makes way for the value once somebody has turned the knob.
    const set = value !== s.default;
    p.words.push(word(p, set ? say(s, value).replace('-', '−') : s.title, x, y + r + 11, 9, { color: set ? STRONG : SOFT }));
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
    p.meters.push({ id: `strip.${s.id}`, x: x - 9, y: 29, w: 34, h: 80, upright: true, step: 4 });
    for (const [text, share] of [['0', 1], ['20', 2 / 3], ['40', 1 / 3]] as const) p.words.push(word(p, text, x - 13, 29 + 80 * (1 - share) + 4, 7, { align: 'right', color: GREY }));

    const params = kind?.strip?.params;
    knob(`${path}gain`, find(params, 'gain'), x, 153, 15, 'dial');
    knob(`${path}pan`, find(params, 'pan'), x, 205, 11);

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
  const row = 80 / Math.max(2, mixes.length);
  mixes.forEach((q, i) => {
    const y = 29 + row * (i + 0.5);
    p.words.push(fitted(word(p, q.name, main + 20, y, 10, { align: 'left', color: mixColor(i) }), 54, 7));
    p.meters.push({ id: `mix.${q.id}`, x: main + 78, y: y - Math.min(9, row / 2 - 2), w: 82, h: Math.min(18, row - 4), upright: false, step: 4 });
    const [kx, ky] = [main + 49 + 82 * (i % 2), 166 + 38 * Math.floor(i / 2)];
    const on = q.id === mix?.id;
    p.controls.push({ id: `show ${q.id}`, type: 'key', model: 'wideKey', x: kx, y: ky, r: 34, length: 24, value: on ? 1 : 0, lit: mixColor(i) });
    p.actions.set(`show ${q.id}`, { does: 'view', go: () => showMix(id, q.id) });
    p.words.push(fitted(word(p, q.name, kx, ky, 11, { color: on ? INK : WHITE }), 62, 8));
    // The jack is in the side, and its name is on the face beside it.
    const at = 300 + 40 * i;
    p.sockets.push(socket(`${id}:mix.${q.id}/out`, p.w, at, 1, 0, true));
    p.words.push(fitted(word(p, q.name, p.w - CHEEK - 8, at, 10, { align: 'right', color: readable(mixColor(i), face) }), 66, 7));
  });
  p.words.push(word(p, 'Faders show', main + MAIN / 2, 139, 9, { color: SOFT }));
  if (mix) {
    const s = find(kind?.mix?.params, 'level');
    const path = `mix.${mix.id}/level`;
    fader(path, s, main + 46);
    p.plates!.push({ model: 'plate', x: main + 49, y: 251, color });
    p.words.push(fitted(word(p, mix.name, main + 49, 245, 11.5, { color: INK }), 62, 8));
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
    return [el('div', { className: 'lp-mixer' }, count, el('div', { className: 'lp-rows' }, ...channels), el('strong', { textContent: 'Mixes' }), ...mixed, more)];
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
