/* The Keyboard module: two octaves that are played with the mouse, or with the computer's keys while it listens to them. */
import { BLACK_KEY, KEY_BED, rgb, SINK, WHITE_KEY, type Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, heading, KINDS, knob, part, sides, valueOf, word, type Piece } from './gear.ts';
import { KEYPAD, padKey } from './logic.ts';
import { HIGH, jacksOf } from './synth.ts';

export const KEYBOARD = 'keyboard';
/** The key at the left, as a MIDI note, and how many there are. */
const LOWEST = 48;
const COUNT = 25;
const BLACKS = [1, 3, 6, 8, 10];
const isBlack = (key: number) => BLACKS.includes(key % 12);
/** The computer's keys from the left, by where they are on a keyboard with English letters. */
const TYPED: [code: string, print: string][] = [...'AWSEDFTGYHUJKOLP'].map((c): [string, string] => [`Key${c}`, c]);
TYPED.push(['Semicolon', ';']);
/** How hard a typed key is pressed. */
const FIRM = 100;

/** Everything on the keyboards in this window that is held down, by what holds it: a key of the computer, or the mouse. */
class Hands {
  private readonly held = new Map<string, { block: string; key: number }>();
  /** The keyboard that the computer's keys play. */
  private listening: string | null = null;
  private heard = '';
  /** The octave that was last typed, until the core has it. */
  private octave: number | null = null;

  constructor(private readonly m: Mirror) {}

  get typing(): string | null {
    return this.listening && this.m.patch.blocks[this.listening] ? this.listening : null;
  }
  down(block: string, key: number): boolean {
    return [...this.held.values()].some((q) => q.block === block && q.key === key);
  }
  press(by: string, block: string, key: number, velocity: number): void {
    const now = this.held.get(by);
    if (now?.block === block && now.key === key) return;
    // Two fingers on one key are one press.
    const already = this.down(block, key);
    this.held.set(by, { block, key });
    if (!already) this.m.play(block, key, Math.max(1, Math.min(127, Math.round(velocity))));
    if (now) this.up(now);
  }
  release(by: string): boolean {
    const now = this.held.get(by);
    this.held.delete(by);
    if (now) this.up(now);
    return !!now;
  }
  releaseAll(): boolean {
    return [...this.held.keys()].map((by) => this.release(by)).some(Boolean);
  }
  private up({ block, key }: { block: string; key: number }): void {
    if (!this.down(block, key) && this.m.patch.blocks[block]) this.m.play(block, key, 0);
  }
  /** Turns the computer's keys on or off for a keyboard. */
  listen(block: string | null): void {
    for (const by of [...this.held.keys()]) if (by !== 'mouse') this.release(by);
    this.listening = block === this.listening ? null : block;
  }
  /** A key of the computer. True when it was meant for a keyboard or keypad, and for nothing else. */
  type(e: KeyboardEvent): boolean {
    const block = this.typing;
    if (!block || e.ctrlKey || e.altKey || e.metaKey || writes(e.target)) return false;
    if (this.m.patch.blocks[block]!.kind === KEYPAD) {
      const key = padKey(e.key);
      if (key >= 0 && !e.repeat) this.press(e.code, block, key, FIRM);
      return key >= 0;
    }
    const step = { KeyZ: -1, KeyX: 1 }[e.code];
    const at = TYPED.findIndex(([code]) => code === e.code);
    if (!step && at < 0) return false;
    if (e.repeat) return true;
    if (step) {
      const spec = this.m.kind(KEYBOARD)?.params.find((q) => q.id === 'octave');
      const b = this.m.patch.blocks[block]!;
      if (spec) {
        // The core has not answered yet when somebody presses twice.
        const to = Math.max(spec.min, Math.min(spec.max, (this.octave ?? Math.round(valueOf(b, 'octave', spec))) + step));
        this.octave = to;
        void this.m.edit([{ edit: 'setParam', id: block, param: 'octave', value: to }]).then(() => this.octave === to && (this.octave = null));
      }
    } else this.press(e.code, block, LOWEST + at, FIRM);
    return true;
  }
  /** Whether another key sounds than when this was last asked. */
  changed(): boolean {
    const now = Object.entries(this.m.patch.blocks).flatMap(([id, b]) => (b.kind === KEYBOARD || b.kind === KEYPAD ? [`${id} ${this.m.reading(id)}`] : [])).join();
    if (now === this.heard) return false;
    this.heard = now;
    return true;
  }
}
/** There is something to write in here, so letters are letters. */
const writes = (at: EventTarget | null) => at instanceof HTMLElement && (at.isContentEditable || at instanceof HTMLTextAreaElement || at instanceof HTMLSelectElement || (at instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range', 'color'].includes(at.type)));

const all = new WeakMap<Mirror, Hands>();
export function handsOf(m: Mirror): Hands {
  const hands = all.get(m) ?? new Hands(m);
  all.set(m, hands);
  return hands;
}

const IVORY = rgb('#efeee9');
const EBONY = rgb('#1c1d20');
const INK = rgb('#4a5157');
const PALE = rgb('#c3c7cb');
const W = 350;
const BED = WHITE_KEY[0] * 15;
/** The row above the keys: cables from there to the modules behind it leave the keys free. */
const JACKS = 78;
const JACK_PLACES: [string, number, number][] = [['midi', 220, JACKS], ['pitch', 256, JACKS], ['gate', 292, JACKS], ['velocity', 328, JACKS]];

/** The harder, the nearer to its front a key is pressed, as 1 to 127. */
export const force = (p: Piece, id: string, y: number): number => {
  const c = p.controls.find((q) => q.id === id);
  return c ? 45 + 82 * Math.max(0, Math.min(1, (y - p.y - c.y) / c.length + 0.5)) : FIRM;
};

/** As a pedal its name stands beside its knobs, and its jacks are in the side. */
export function buildKeyboard(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const [TOP, KNOBS, LEFT] = pedal ? [89, 38, 17] : [111, 58, (W - BED) / 2];
  const kind = m.kind(KEYBOARD);
  const hands = handsOf(m);
  if (pedal) {
    Object.assign(p, { w: 420, h: 240, round: 4.5 });
    heading(p, id, b.name, KINDS[b.kind]!.title, 206, 46, 190, 24);
    part(p, 'name', 'Name', [206, 46], [202, 22, 400, 62]);
    part(p, 'keys', 'Keys', [LEFT, TOP], [LEFT - 4, TOP - 4, LEFT + BED + 4, TOP + WHITE_KEY[1] + 4]);
    sides(p, id, kind, [['midi', 80], ['pitch', 120], ['gate', 160], ['velocity', 200]], 46);
  } else {
    Object.assign(p, { form: 'module', w: W, h: HIGH });
    p.names.set('name', { block: id });
    p.words.push(fitted(word(p, b.name, W / 2, 21, 17, { font: 'heavy', names: 'name', part: 'name' }), W - 60, 8));
  }
  p.plates = [{ model: 'keyBed', x: LEFT + BED / 2, y: TOP + WHITE_KEY[1] / 2, color: EBONY }];

  const typing = hands.typing === id;
  const sounds = m.reading(id);
  const keys = Array.from({ length: COUNT }, (_, i) => LOWEST + i);
  const whites = keys.filter((key) => !isBlack(key));
  // Black ones first: they lie over the others.
  for (const key of [...keys.filter(isBlack), ...whites]) {
    const black = isBlack(key);
    const left = LEFT + whites.filter((q) => q < key).length * WHITE_KEY[0];
    const [w, h] = black ? BLACK_KEY : WHITE_KEY;
    const x = black ? left : left + w / 2;
    const down = hands.down(id, key);
    const color: Rgb = down || sounds === key ? p.look.cable : black ? EBONY : IVORY;
    const name = `key ${key}`;
    p.controls.push({ id: name, type: 'key', model: black ? 'blackKey' : 'whiteKey', x, y: TOP + h / 2, r: w / 2, length: h, value: 1, lit: color, ...(down ? { sunk: SINK } : {}) });
    p.actions.set(name, { does: 'play', block: id, key });
    const letter = typing ? TYPED[key - LOWEST]?.[1] : undefined;
    if (letter) p.words.push(word(p, letter, x, TOP + h - (black ? 20 : 12), 10, { color: color === p.look.cable ? EBONY : black ? PALE : INK }));
  }

  for (const [param, x] of [['octave', 34], ['glide', 84]] as const) {
    const spec = kind?.params.find((q) => q.id === param);
    if (!spec) continue;
    knob(p, id, b, param, spec, x, KNOBS, 11, 44);
    part(p, param, p.style.labels?.[param] ?? spec.title, [x, KNOBS], [x - 20, KNOBS - 20, x + 20, KNOBS + 35]);
  }
  const button = (name: string, usual: string, x: number, on: boolean) => {
    p.controls.push({ id: name, type: 'key', x, y: KNOBS, r: 11, length: 21, value: on ? 1 : 0, lit: p.look.cable });
    p.names.set(`label ${name}`, { block: id, label: { id: name, usual } });
    p.words.push(fitted(word(p, p.style.labels?.[name] ?? usual, x, KNOBS + 23, 8.5, { names: `label ${name}` }), 40, 6.5));
  };
  const hold = kind?.params.find((q) => q.id === 'hold');
  if (hold) {
    button('hold', hold.title, 130, valueOf(b, 'hold', hold) >= 0.5);
    p.actions.set('hold', { does: 'param', block: id, param: 'hold', spec: hold });
  }
  button('type', 'Type', 172, typing);
  p.actions.set('type', { does: 'view', go: () => hands.listen(id) });
  if (typing) p.words.push(word(p, 'Z X: octave', 172, KNOBS + 33, 7.5, { color: p.look.soft }));
  if (!pedal) jacksOf(p, id, kind, JACK_PLACES);
}
