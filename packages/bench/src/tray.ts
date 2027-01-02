/* An extension that slides out of the lower edge of gear when CV goes into one of its controls. It has the jack of that CV,
   how far it moves the control, and its limits, so no menu has to be opened for them. Where something else stands
   right below, it stays in and only the jack is there, until a click takes it out over that. */
import { fromTravel, toTravel, type Cable, type Edit, type Param } from '@livepatch/protocol';
import { cvInto, cvJack, sourceText, USUAL, type Place } from './cv.ts';
import type { Mirror } from './core.ts';
import { fitted, say, socket, word, type Hold, type Piece } from './gear.ts';
import { specOf, targetName } from './unit.ts';

/** One for each cable: where its parts stand, for gear of any width. */
interface Cell {
  w: number;
  h: number;
  jack: [number, number];
  amount: [number, number];
  least: [number, number];
  most: [number, number];
  up: [number, number];
  down: [number, number];
  /** Names of the keys stand beside them, or below. */
  beside: boolean;
}
// The jack is where its cable, which hangs down, covers nothing.
const WIDE: Cell = { w: 196, h: 70, jack: [19, 45], amount: [54, 36], least: [88, 36], most: [117, 36], up: [141, 28], down: [141, 48], beside: true };
const MIDDLE: Cell = { w: 130, h: 98, jack: [19, 76], amount: [25, 36], least: [66, 36], most: [103, 36], up: [56, 68], down: [56, 85], beside: true };
const NARROW: Cell = { w: 76, h: 140, jack: [18, 119], amount: [38, 36], least: [20, 80], most: [56, 80], up: [41, 111], down: [41, 127], beside: true };
const SLIM: Cell = { w: 60, h: 168, jack: [30, 150], amount: [30, 36], least: [16, 80], most: [44, 80], up: [16, 112], down: [44, 112], beside: false };

export const trayId = (piece: string) => `${piece} tray`;
/** The gear that a tray belongs to, or the gear itself. */
export const ownerOf = (id: string) => id.replace(/ tray$/, '');
export interface Seat {
  place: Place;
  /** From the left, in the order that the trays have them. */
  want: number;
}

export function buildTray(m: Mirror, p: Piece, row: Seat[]): Piece {
  const cell = [WIDE, MIDDLE, NARROW].find((c) => c.w <= p.w) ?? SLIM;
  const columns = Math.max(1, Math.floor(p.w / cell.w));
  const t: Piece = {
    id: trayId(p.id), of: p, kind: 'tray', form: 'tray', look: p.look, x: p.x, y: p.y + p.h, w: p.w, h: 0, controls: [], sockets: [], words: [], meters: [], rules: [],
    blocks: [], actions: new Map(), names: new Map(), style: {}, coats: [], parts: new Map(), face: { x: 0, y: 0 }, tells: new Map(), trays: new Map(), ...(p.coat ? { coat: p.coat } : {}),
  };
  const cells = [...row].sort((a, b) => a.want - b.want).flatMap(({ place }) => {
    const all = cvInto(m, place);
    return (all.length ? all : [null]).map((cable, i) => ({ place, cable, first: !i }));
  });
  cells.forEach(({ place, cable, first }, n) => {
    const [x0, y0] = [(n % columns) * cell.w + (p.w - Math.min(columns, cells.length) * cell.w) / 2, Math.floor(n / columns) * cell.h];
    t.h = Math.max(t.h, y0 + cell.h);
    if (n % columns) t.rules.push([x0, y0 + 9, x0, y0 + cell.h - 9]);
    if (n >= columns) t.rules.push([x0 + 9, y0, x0 + cell.w - 9, y0]);
    const at = ([x, y]: [number, number]): [number, number] => [x0 + x, y0 + y];
    const spec = specOf(m, place);
    if (first) t.sockets.push({ ...socket(cvJack(place), ...at(cell.jack), 0, 0, false), front: true, carries: 'cv' });
    const from = cable ? sourceText(m, cable[1]) : '';
    t.words.push(fitted(word(t, `${first ? targetName(m, place) : '+'}${from && (cell.w >= MIDDLE.w || !first) ? ` ← ${from}` : ''}`, x0 + 9, y0 + 11, 8.5, { align: 'left' }), cell.w - 16, 6.5));
    if (cable && spec) controls(m, t, place, spec, cable, cell, at);
  });
  return t;
}

function controls(m: Mirror, t: Piece, place: Place, spec: Param, [id, c]: [string, Cable], cell: Cell, at: (xy: [number, number]) => [number, number]): void {
  const mine = (part: string) => {
    t.trays!.set(`${id} ${part}`, place);
    return `${id} ${part}`;
  };
  const key = (part: string, text: string, xy: [number, number], on: boolean, edits: () => Edit[]) => {
    const [x, y] = at(xy);
    const control = mine(part);
    t.controls.push({ id: control, type: 'key', x, y, r: 7, length: 12, value: on ? 1 : 0, lit: t.look.cable });
    t.actions.set(control, { does: 'view', go: () => void m.edit(edits()) });
    t.words.push(word(t, text, cell.beside ? x + 10 : x, cell.beside ? y : y + 14, 7.5, cell.beside ? { align: 'left' } : {}));
  };
  const amount = c.amount ?? 1;
  if (spec.unit === 'switch') {
    key('up', cell.w > NARROW.w ? 'Turns it on' : 'On', cell === WIDE ? cell.least : cell.up, amount >= 0, () => [{ edit: 'setAmount', id, amount: USUAL }]);
    key('down', cell.w > NARROW.w ? 'Turns it off' : 'Off', cell === WIDE ? [cell.least[0], 54] : cell.down, amount < 0, () => [{ edit: 'setAmount', id, amount: -USUAL }]);
    return;
  }
  const knob = (part: string, text: string, xy: [number, number], r: number, value: number, told: string, hold: Pick<Hold, 'edits' | 'now' | 'twice'> & { zero?: number }) => {
    const [x, y] = at(xy);
    const control = mine(part);
    const { zero, ...rest } = hold;
    t.controls.push({ id: control, type: 'knob', x, y, r, length: 0, value });
    t.actions.set(control, { does: 'hold', hold: { x: 0, y: 0, w: 1, h: 1, id: control, part: '', ...rest, grip: { id: control, at: [0, value], way: 'up', set: () => ({}), ...(zero === undefined ? {} : { zero: () => zero }) } } });
    t.tells!.set(control, told);
    t.words.push(word(t, text, x, y + r + 9, 7.5));
  };
  const amountTo = (v: number): Edit[] => [{ edit: 'setAmount', id, amount: Math.round((v * 2 - 1) * 100) / 100 }];
  knob('amount', `${Math.round(amount * 100)} %`, cell.amount, 10, (amount + 1) / 2, `Moves it ${Math.round(amount * 100)} %`, { zero: 0.5, edits: (_, y) => amountTo(y), now: () => [{ edit: 'setAmount', id, amount }], twice: () => [{ edit: 'setAmount', id, amount: USUAL }] });
  const limits = (change: { lowest?: number | null; highest?: number | null; only?: 'up' | 'down' | null } = {}): Edit => {
    const next = { lowest: c.lowest ?? null, highest: c.highest ?? null, only: c.only ?? null, ...change };
    return { edit: 'setLimits', id, lowest: next.lowest, highest: next.highest, ...(next.only ? { only: next.only } : {}) };
  };
  // All the way down there is no lowest one, and all the way up no highest. One that meets the other takes it along.
  const [least, most] = [c.lowest === undefined ? 0 : toTravel(spec, c.lowest), c.highest === undefined ? 1 : toTravel(spec, c.highest)];
  const ends = (low: number, high: number): Edit[] => [limits({ lowest: low <= 0.001 ? null : fromTravel(spec, low), highest: high >= 0.999 ? null : fromTravel(spec, high) })];
  knob('least', 'Min', cell.least, 7, least, c.lowest === undefined ? 'No lowest value' : `Not below ${say(spec, c.lowest)}`, { edits: (_, y) => ends(y, Math.max(y, most)), now: () => [limits()], twice: () => [limits({ lowest: null })] });
  knob('most', 'Max', cell.most, 7, most, c.highest === undefined ? 'No highest value' : `Not above ${say(spec, c.highest)}`, { edits: (_, y) => ends(Math.min(y, least), y), now: () => [limits()], twice: () => [limits({ highest: null })] });
  key('up', cell.w > NARROW.w ? 'Up only' : 'Up', cell.up, c.only === 'up', () => [limits({ only: c.only === 'up' ? null : 'up' })]);
  key('down', cell.w > NARROW.w ? 'Down only' : 'Down', cell.down, c.only === 'down', () => [limits({ only: c.only === 'down' ? null : 'down' })]);
}
