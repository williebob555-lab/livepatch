/* CV into knobs, faders and switches. In the core a cable may end at any parameter, with an amount and limits. On the
   bench that parameter gets a small jack before the lower edge of the gear for as long as something is plugged in there,
   and it counts as a jack called `<block>:=<param>`. At the control itself stands only how far the CV can move it, and a dot where it is now. */
import { TURN, type Control, type Mark, type Rgb, type Word } from '@livepatch/gear';
import { toTravel, type Block, type Cable, type Edit, type Param, type Target } from '@livepatch/protocol';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { say, valueOf, width, type Piece } from './gear.ts';
import { typed } from './typed.ts';
import { inUnit, isUnit, specOf, targetName } from './unit.ts';
import { jackText, senderOf } from './wireless.ts';

const SIGN = ':=';
export interface Place {
  block: string;
  param: string;
}
export const cvJack = ({ block, param }: Place) => `${block}${SIGN}${param}`;
/** The parameter that a jack stands for, if it is no real one. */
export function cvOf(jack: string): Place | null {
  const at = jack.indexOf(SIGN);
  return at < 0 ? null : { block: jack.slice(0, at), param: jack.slice(at + SIGN.length) };
}
const isAt = (to: Target, { block, param }: Place) => 'param' in to && to.block === block && to.param === param;
/** The cables and wireless modules that move this parameter, the newest last. */
export const cvInto = (m: Mirror, at: Place): [string, Cable][] => Object.entries(m.patch.cables).filter(([, c]) => isAt(c.to, at) && (c.wireless || 'port' in c.from));

/** How far a new cable moves what it is plugged into: a quarter of the way to each side for an LFO, half of it for an
    envelope. What is switched on is switched off by it. */
export const USUAL = 0.5;
export function amountFor(m: Mirror, at: Place): number {
  const spec = specOf(m, at);
  const b = m.patch.blocks[at.block];
  return spec?.unit === 'switch' && b && valueOf(b, at.param, spec) >= 0.5 ? -USUAL : USUAL;
}

/** Before the lower edge of a piece, where the jacks of its CV stand, each with its name beside it. So neither plug nor
    cable covers a control, a scale or a name on the face. */
export const EDGE = 14;
const NAME = 9;
export interface Tab {
  jack: string;
  /** Below the middle of its control, if there is room. */
  want: number;
  name: string;
}
/** Where they stand from the left, in the order of their controls, without names over each other. */
export function tabs(all: Tab[], w: number): (Tab & { x: number })[] {
  const list = all.map((t) => ({ ...t, x: Math.max(16, t.want) })).sort((a, b) => a.x - b.x || (a.jack < b.jack ? -1 : 1));
  const wide = (t: Tab) => 34 + width(t.name, NAME, 'plain');
  list.forEach((t, i) => i && (t.x = Math.max(t.x, list[i - 1]!.x + wide(list[i - 1]!))));
  // Too far to the right, they move together to the left.
  let end = Math.max(w, 16 + list.reduce((sum, t) => sum + wide(t), 0) - 24);
  for (const t of [...list].reverse()) {
    t.x = Math.min(t.x, end + 14 - wide(t));
    end = t.x - 14;
  }
  return list;
}
export const nameTag = (t: Tab & { x: number }, h: number): Word => ({ text: t.name, x: t.x + 17, y: h + EDGE, size: NAME, align: 'left', color: [1, 1, 1] });
/** The control that turns this parameter. When none does now, the one that is nearest to it stands for it. */
export function controlFor(m: Mirror, list: Piece[], at: Place): { piece: Piece; control: Control | null; hidden: boolean } | null {
  for (const piece of list) {
    for (const control of piece.controls) {
      const a = piece.actions.get(control.id);
      if (a?.does === 'param' && [a, ...(a.also ?? [])].some((q) => q.block === at.block && q.param === at.param)) return { piece, control, hidden: false };
    }
  }
  // It is inside a custom block on this level, on no control of it: the cable goes to its screen.
  const piece = list.find((p) => p.blocks.includes(at.block) || (isUnit(p.kind) && inUnit(m, at.block, p.id)));
  if (!piece) return null;
  const find = (test: (id: string) => boolean) => piece.controls.find((c) => test(c.id)) ?? null;
  // A folded row of a mixer, or the level in a mix that its faders don't show.
  const module = at.param.match(/^(strip\.[^/]+\/mod\.[^/]+\/)/)?.[1];
  const send = at.param.match(/^(strip\.[^/]+\/)mix\./)?.[1];
  const mix = at.param.match(/^mix\.([^/]+)\//)?.[1];
  const control = module ? find((id) => id === `${module}on`) : send ? piece.controls.find((c) => c.type === 'fader' && c.id.startsWith(send)) ?? null : mix ? find((id) => id === `show ${mix}`) : null;
  return { piece, control, hidden: true };
}
/** How near a place on a piece is to one of its controls. Infinity: not on it. */
export function onControl(c: Control, x: number, y: number): number {
  const [dx, dy] = [Math.abs(x - c.x), Math.abs(y - c.y)];
  if (c.type === 'fader') return dx < c.r + 6 && dy < c.length / 2 + 12 ? dx : Infinity;
  if (c.type === 'key' || c.type === 'pedal') return dx < c.r + 3 && dy < c.length / 2 + 3 ? Math.hypot(dx, dy) : Infinity;
  const d = Math.hypot(dx, dy);
  return d < c.r + 9 ? d : Infinity;
}
/** A line around a control, to say that it is meant. */
export function around(c: Control): Pick<Mark, 'x' | 'y' | 'w' | 'h' | 'r'> {
  const [w, h, r] = c.type === 'fader' ? [c.r * 2 + 8, c.length + 26, 8] : c.type === 'key' || c.type === 'pedal' ? [c.r * 2 + 7, c.length + 7, 5] : [c.r * 2 + 9, c.r * 2 + 9, c.r + 4.5];
  return { x: c.x - w / 2, y: c.y - h / 2, w, h, r };
}

/** The edge of a switch itself. */
function inner(c: Control): Pick<Mark, 'x' | 'y' | 'w' | 'h' | 'r'> {
  const [w, h, r] = c.type === 'key' ? [c.r * 2 - 1, c.length - 1, 3] : [c.r * 2 + 1, c.r * 2 + 1, c.r + 0.5];
  return { x: c.x - w / 2, y: c.y - h / 2, w, h, r };
}
/** Half of the cap of a fader, seen from above. */
const CAP_HALF = 20;

/** What swings to one side only, and so what its cable can do. All else goes 5 V to both sides. */
const UPWARDS = new Set(['envelope out', 'midi-in gate', 'midi-in velocity', 'midi-in mod']);
function swing(m: Mirror, c: Cable): [number, number] {
  const from = c.wireless ? Object.values(m.patch.cables).find((q) => q.wireless === c.wireless && 'port' in q.from)?.from : c.from;
  if (!from || !('port' in from)) return [0, 0];
  return UPWARDS.has(`${m.patch.blocks[from.block]?.kind} ${from.port}`) ? [0, 1] : [-0.5, 0.5];
}
/** From where to where the CV can move a parameter that stands at `now`, as travel. */
export function reach(m: Mirror, at: Place, spec: Param, now: number): [number, number] {
  let [low, high] = [0, 0];
  for (const [, c] of cvInto(m, at)) {
    const [least, most] = [c.lowest === undefined ? -Infinity : toTravel(spec, c.lowest), c.highest === undefined ? Infinity : toTravel(spec, c.highest)];
    const ends = swing(m, c).map((v) => Math.min(most, Math.max(least, now + v * (c.amount ?? 1))) - now);
    low += Math.min(...ends);
    high += Math.max(...ends);
  }
  return [Math.max(0, Math.min(1, now + low)), Math.max(0, Math.min(1, now + high))];
}
/** The range at a control, and the dot in it, all within the outline of the control or the gap before its scale. It never
    gets thinner than a few pixels: zoomed out it grows over the rim of the knob, and never outwards over the scale.
    A dark edge parts it from any colour of panel. `live` is null while nothing sounds, `scale` is pixels for a unit. */
export function reachMarks(c: Control, [low, high]: [number, number], live: number | null, color: Rgb, scale: number): Mark[] {
  const all: Mark[] = [];
  const px = 1 / scale;
  const edge = Math.max(0.5, 0.9 * px);
  const DARK: Rgb = [0.03, 0.04, 0.05];
  const dot = (x: number, y: number, usual: number) => {
    // Not so large that a small knob disappears below it.
    const r = Math.max(usual, Math.min(3.4 * px, c.type === 'knob' ? c.r * 0.4 : 5.5));
    for (const [q, tint] of [[r + Math.max(1, 1.2 * px), DARK], [r, [1, 1, 1]]] as [number, Rgb][]) all.push({ kind: 'bar', x: x - q, y: y - q, w: 2 * q, h: 2 * q, r: q, color: tint });
  };
  if (c.type === 'knob') {
    const thick = Math.min(c.r * 0.6, Math.max(2.4, 3.6 * px));
    const far = c.r + 3.2 - thick / 2;
    const angle = (v: number) => (v * 2 - 1) * TURN;
    const [a, b] = [angle(low), angle(high)];
    const n = Math.max(1, Math.ceil((b - a) / 0.12));
    for (const [more, tint] of [[edge, DARK], [0, color]] as [number, Rgb][]) {
      for (let i = 0; i < n; i++) {
        const [t0, t1] = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n];
        const t = (t0 + t1) / 2;
        const w = (t1 - t0) * (far + thick / 2) + 0.4 + 2 * more;
        const h = thick + 2 * more;
        all.push({ kind: 'bar', x: c.x + Math.sin(t) * far - w / 2, y: c.y - Math.cos(t) * far - h / 2, w, h, r: 0.2, turn: t, color: tint });
      }
    }
    if (live !== null) dot(c.x + Math.sin(angle(live)) * far, c.y - Math.cos(angle(live)) * far, 2);
  } else if (c.type === 'fader' || c.type === 'pedal') {
    // In the slot of a fader, with its cap before it, and inside the edge of a pedal.
    const x = c.type === 'fader' ? c.x : c.x - c.r + 5;
    const at = (v: number) => c.y + (0.5 - v) * c.length;
    const w = Math.max(2.6, 3.6 * px);
    const bar = (top: number, foot: number) => {
      if (foot - top < 0.5) return;
      all.push({ kind: 'bar', x: x - w / 2 - edge, y: top - edge, w: w + 2 * edge, h: foot - top + 2 * edge, r: w / 2 + edge, color: DARK }, { kind: 'bar', x: x - w / 2, y: top, w, h: foot - top, r: w / 2, color });
    };
    if (c.type === 'fader') {
      bar(at(high), Math.min(at(low), at(c.value) - CAP_HALF));
      bar(Math.max(at(high), at(c.value) + CAP_HALF), at(low));
    } else bar(at(high), at(low));
    if (live !== null) dot(x, at(live), 2.4);
  } else all.push({ kind: 'ring', ...inner(c), color, line: live !== null && live >= 0.5 ? Math.max(1.8, 2.4 * px) : Math.max(0.7, 1.2 * px) });
  return all;
}

/** A see-through second control where the CV has the value now, over the one that the hand set. Below it lies a faint
    line for how far it can go. */
export function ghost(c: Control, [low, high]: [number, number], live: number | null, color: Rgb, scale: number): Mark[] {
  const all: Mark[] = [];
  const px = 1 / scale;
  const DARK: Rgb = [0.03, 0.04, 0.05];
  if (c.type === 'knob') {
    const angle = (v: number) => (v * 2 - 1) * TURN;
    const far = c.r + 2;
    const thick = Math.max(1.4, 1.6 * px);
    const [a, b] = [angle(low), angle(high)];
    const n = Math.max(1, Math.ceil((b - a) / 0.12));
    for (let i = 0; i < n; i++) {
      const t = a + ((b - a) * (i + 0.5)) / n;
      const w = ((b - a) / n) * far;
      all.push({ kind: 'bar', x: c.x + Math.sin(t) * far - w / 2, y: c.y - Math.cos(t) * far - thick / 2, w, h: thick, turn: t, color, alpha: 0.6 });
    }
    if (live === null) return all;
    // Its own pointer, longer than the real one, on a cap of colored glass.
    const t = angle(live);
    const [from, to] = [c.r * 0.12, c.r + 3];
    const [mid, long] = [(from + to) / 2, to - from];
    all.push({ kind: 'bar', x: c.x - c.r * 0.82, y: c.y - c.r * 0.82, w: c.r * 1.64, h: c.r * 1.64, r: c.r * 0.82, color, alpha: 0.2 });
    for (const [more, tint, alpha] of [[Math.max(0.7, px), DARK, 0.7], [0, color, 0.95]] as [number, Rgb, number][]) {
      const w = Math.max(c.r * 0.26, 3 * px) + 2 * more;
      const h = long + 2 * more;
      all.push({ kind: 'bar', x: c.x + Math.sin(t) * mid - w / 2, y: c.y - Math.cos(t) * mid - h / 2, w, h, r: w / 2, turn: t, color: tint, alpha });
    }
  } else if (c.type === 'fader') {
    const at = (v: number) => c.y + (0.5 - v) * c.length;
    const w = Math.max(2, 2 * px);
    all.push({ kind: 'bar', x: c.x - w / 2, y: at(high), w, h: at(low) - at(high), r: w / 2, color, alpha: 0.45 });
    if (live === null) return all;
    const [W, H] = [23, 2 * CAP_HALF];
    const [x, y] = [c.x - W / 2, at(live) - H / 2];
    const line = Math.max(3, 2.6 * px);
    all.push(
      { kind: 'bar', x, y, w: W, h: H, r: 2.5, color, alpha: 0.3 },
      { kind: 'ring', x, y, w: W, h: H, r: 2.5, color, line: Math.max(1, 1.2 * px), alpha: 0.9 },
      { kind: 'bar', x: x - 1, y: at(live) - line / 2, w: W + 2, h: line, r: 0.5, color, alpha: 0.95 },
    );
  } else return reachMarks(c, [low, high], live, color, scale);
  return all;
}

/** What a cable or module brings, in words. */
function sourceText(m: Mirror, c: Cable): string {
  if (c.wireless) return `Wireless ${c.wireless}${senderOf(m, c) ? `, ${senderOf(m, c)!.name}` : ''}`;
  if (!('port' in c.from)) return '';
  const { block, port } = c.from;
  const kind = m.kind(m.patch.blocks[block]?.kind ?? '');
  const title = (kind?.ports ?? []).filter((q) => q.direction === 'out').length > 1 ? kind!.ports.find((q) => q.id === port)?.title : '';
  return `${jackText(m, c.from)}${title ? `, ${title}` : ''}`;
}
/** The control in words, with the block that it is on. */
export function placeText(m: Mirror, at: Place): string {
  return `${targetName(m, at)} on ${m.patch.blocks[at.block]?.name ?? ''}`;
}
/** All that brings CV and is not plugged in here yet. */
function offers(m: Mirror, at: Place): { block: string; port: string; text: string }[] {
  const there = new Set(cvInto(m, at).flatMap(([, { from }]) => ('port' in from ? [`${from.block}:${from.port}`] : [])));
  return Object.entries(m.patch.blocks).flatMap(([block, b]: [string, Block]) =>
    (m.kind(b.kind)?.ports ?? [])
      .filter((q) => q.direction === 'out' && q.signal === 'cv' && !there.has(`${block}:${q.id}`))
      .map((q) => ({ block, port: q.id, text: sourceText(m, { from: { block, port: q.id }, to: { block, port: '' } }) })),
  );
}
export const plugCv = (m: Mirror, from: { block: string; port: string }, at: Place): Edit => ({ edit: 'addCable', id: newId('c'), cable: { from, to: { ...at }, amount: amountFor(m, at) } });

/** What moves a parameter, how far, and what else could. Null when the parameter is gone. */
export function cvPanel(m: Mirror, at: Place, again: () => void): HTMLElement[] | null {
  const spec = specOf(m, at);
  if (!spec) return null;
  const act = async (...edits: Edit[]) => {
    await m.edit(edits);
    again();
  };
  const rows = cvInto(m, at).map(([id, c]) => {
    const name = sourceText(m, c);
    const out = el('button', { textContent: '×', ariaLabel: `Unplug ${name}`, title: 'Unplug' });
    out.onclick = () => void act({ edit: 'removeCable', id });
    const head = el('div', { className: 'lp-row' }, el('span', { textContent: name }), out);
    const amount = c.amount ?? 1;
    if (spec.unit === 'switch') {
      const way = (text: string, value: number) => {
        const button = el('button', { textContent: text, ariaPressed: String(amount < 0 === value < 0) });
        button.onclick = () => void act({ edit: 'setAmount', id, amount: value });
        return button;
      };
      return el('div', { className: 'lp-sway' }, head, el('div', { className: 'lp-row lp-two' }, way('Turns it on', USUAL), way('Turns it off', -USUAL)));
    }
    const shown = el('output', { textContent: `${Math.round(amount * 100)} %` });
    const slide = el('input', { type: 'range', min: '-100', max: '100', step: '1', value: String(Math.round(amount * 100)), ariaLabel: `How far ${name} moves it` });
    slide.oninput = () => {
      // It is easy to find the middle again, where nothing moves.
      const value = Math.abs(+slide.value) < 3 ? 0 : +slide.value;
      shown.textContent = `${value} %`;
      m.hold([{ edit: 'setAmount', id, amount: value / 100 }]);
    };
    slide.onchange = () => void m.release();
    slide.ondblclick = () => void act({ edit: 'setAmount', id, amount: USUAL });
    const limit = (which: 'lowest' | 'highest', text: string) => {
      const now = c[which];
      const field = el('input', { value: now === undefined ? '' : say(spec, now), placeholder: 'No limit', ariaLabel: `${text}, ${name}`, spellcheck: false });
      field.onchange = () => {
        const value = field.value.trim() ? typed(spec, field.value, say(spec, spec.default)) : null;
        const next = { lowest: c.lowest ?? null, highest: c.highest ?? null, [which]: value };
        // One that would lie on the wrong side of the other takes it along.
        if (value !== null && next.lowest !== null && next.highest !== null && next.lowest > next.highest) next[which === 'lowest' ? 'highest' : 'lowest'] = value;
        void act({ edit: 'setLimits', id, ...next });
      };
      field.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') field.blur();
        if (e.key === 'Escape') again();
      };
      return el('label', {}, text, field);
    };
    return el('div', { className: 'lp-sway' }, head, el('div', { className: 'lp-row' }, slide, shown), el('div', { className: 'lp-row lp-two' }, limit('lowest', 'Not below'), limit('highest', 'Not above')));
  });
  const more = offers(m, at).map(({ text, ...from }) => {
    const button = el('button', { textContent: text });
    button.onclick = () => void act(plugCv(m, from, at));
    return button;
  });
  return [
    el('strong', { textContent: placeText(m, at) }),
    ...(rows.length ? [el('span', { textContent: 'Moved by' }), ...rows] : []),
    ...(rows.length && spec.unit !== 'switch' ? [el('small', { textContent: 'Below 0 % it moves the other way. Ctrl and dragging the control does the same.' })] : []),
    ...(more.length ? [rows.length ? el('details', {}, el('summary', { textContent: 'Add another' }), el('div', { className: 'lp-ties' }, ...more)) : el('span', { textContent: 'Move it with' }), ...(rows.length ? [] : [el('div', { className: 'lp-ties' }, ...more)])] : rows.length ? [] : [el('small', { textContent: 'Nothing here gives CV yet. An LFO or an Envelope from the Library does, and any other output can be plugged in too.' })]),
  ];
}
export const CV_STYLE = `
.lp-bench summary { cursor: pointer; }
.lp-bench details[open] summary { margin-bottom: 6px; }
.lp-sway { display: grid; gap: 6px; padding: 8px; background: #0e1217; border-radius: 6px; }
.lp-sway .lp-row { align-items: center; }
.lp-sway .lp-row > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-sway .lp-row > button { flex: none; width: 34px; padding: 3px 0; }
.lp-sway .lp-two > * { flex: 1; min-width: 0; width: auto; }
.lp-bench .lp-sway input[type=range] { flex: 1; padding: 0; accent-color: #1f7ae0; }
.lp-sway output { width: 52px; text-align: right; font-variant-numeric: tabular-nums; }
`;
