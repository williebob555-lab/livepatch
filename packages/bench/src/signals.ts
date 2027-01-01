/* What goes through a jack: sound, a pitch, a gate, a clock, MIDI, or any other control voltage. To the core all but MIDI
   are the same samples. The kinds are for people, so they are told apart here, by what a jack is called in the catalog. */
import { SIGNAL, type Carries, type Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { noteName } from './gear.ts';
import { signalOf } from './unit.ts';
import { loudness, volts } from './units.ts';

const PITCH = /^pitch(Cv)?\d*$/;
const CLOCK = /^(clock(Out)?|beat)\d*$/;
/** What is only on or off, or begins something when it goes up. */
const GATE = /^(gate|trigger|reset|freezeGate|runGate|subGate|sync|changed|yes|no|end|eor|eoc|lock|lit|plus|minus|equals|clear|bit)\d*$/;
/** Jacks that are for gates only on these blocks. */
const ONLY: Record<string, RegExp> = { logic: /./, chance: /./, lfo: /^square$/, maths: /^cycleCv\d$/ };

/** What the jack `port` of this block is for. */
export function carriedBy(m: Mirror, block: Block | undefined, port: string): Carries {
  if (!block) return 'audio';
  const spec = m.kind(block.kind)?.ports.find((p) => p.id === port);
  if (spec?.signal === 'midi') return 'midi';
  if (spec?.signal !== 'cv') return 'audio';
  if (PITCH.test(port)) return 'pitch';
  if (CLOCK.test(port)) return 'clock';
  return GATE.test(port) || ONLY[block.kind]?.test(port) ? 'gate' : 'cv';
}
/** The same for a jack as the bench calls it: `<block>:<port>`, or `<unit>:<portal>` on a custom block. */
export function carries(m: Mirror, jack: string): Carries {
  const at = jack.indexOf(':');
  const [id, port] = [jack.slice(0, at), jack.slice(at + 1)];
  const own = m.patch.blocks[id];
  const portal = own?.kind === 'group' ? m.patch.blocks[port] : own;
  if (portal?.kind.startsWith('group-midi')) return 'midi';
  if (portal?.kind.startsWith('group-')) return signalOf(portal);
  return carriedBy(m, own, port);
}

const TOLD: Record<Carries, [name: string, about: string]> = {
  audio: ['Sound', ''],
  cv: ['CV', 'A voltage that moves something'],
  pitch: ['Pitch, 1V/oct', 'One volt more is an octave up, and 0 V is C4'],
  gate: ['Gate', 'On above 1 V. A short one is a trigger'],
  clock: ['Clock', 'Pulses that keep the time'],
  midi: ['MIDI', 'Notes and knobs as messages'],
};
/** The lowest and the highest voltage in a cable since the time before, or null while nothing sounds. */
export type Swing = [number, number] | null;

/** How much goes through, from 0 to 1, for a light that shows it. `before` is what it was, and `last` the voltage then. */
export function brightness(kind: Carries, now: Swing, before: number, last: Swing): number {
  const fading = Math.max(0, before - 0.12);
  if (!now) return fading < 0.05 ? 0 : fading;
  const most = Math.max(Math.abs(now[0]), Math.abs(now[1]));
  switch (kind) {
    case 'audio':
      // From -50 dB up, as the ear has it.
      return Math.max(Math.min(1, Math.max(0, 1 + (20 * Math.log10(Math.max(most, 1e-6) / 10)) / 50)), fading);
    case 'cv':
      return Math.min(1, most / 5);
    case 'pitch':
      // It is always some note. A new one flashes.
      return last && Math.abs(now[1] - last[1]) > 0.04 ? 1 : Math.max(0.4, fading);
    case 'midi':
      return now[1] > 0 ? 1 : fading;
    default:
      return now[1] > 1 ? 1 : fading;
  }
}

/** How many of the last levels a picture shows: about three seconds. */
const PAST = 90;
/** What went through each cable lately. */
export class Past {
  private readonly all = new Map<string, Swing[]>();
  add(cable: string, now: Swing): void {
    const list = this.all.get(cable) ?? [];
    list.push(now);
    if (list.length > PAST) list.shift();
    this.all.set(cable, list);
  }
  keep(cables: { has(id: string): boolean }): void {
    for (const id of this.all.keys()) if (!cables.has(id)) this.all.delete(id);
  }
  of(cable: string): Swing[] {
    return this.all.get(cable) ?? [];
  }
}

/** What it is now, in words. */
export function reads(kind: Carries, past: Swing[]): string {
  const now = past.at(-1) ?? null;
  if (kind === 'midi') return '';
  if (!now) return 'Silent';
  const [low, high] = now;
  if (kind === 'audio') return loudness(Math.max(Math.abs(low), Math.abs(high)) / 10);
  if (kind === 'gate' || kind === 'clock') return high > 1 ? 'On' : 'Off';
  if (kind === 'cv') return volts((low + high) / 2);
  // Between two notes it holds both, which would read as one that nobody plays.
  const [from, to] = past.slice(-6).findLast((q) => q && q[1] - q[0] < 0.02) ?? now;
  const middle = (from + to) / 2;
  const cents = Math.round((middle * 12 - Math.round(middle * 12)) * 100);
  return `${noteName(middle * 12)}${cents ? ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)} ct` : ''} · ${volts(middle)}`;
}

const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;
export const SCOPE_STYLE = `
.lp-scope { position: absolute; left: 0; top: 0; width: 196px; display: grid; gap: 5px; padding: 8px 10px; border-radius: 8px; background: #12161cf2; border: 1px solid #3d4653; box-shadow: 0 8px 22px #0008; pointer-events: none; z-index: 1; }
.lp-scope > div { display: flex; align-items: center; gap: 7px; }
.lp-scope i { width: 10px; height: 10px; border-radius: 5px; flex: none; }
.lp-scope i.lp-square { border-radius: 2px; }
.lp-scope output { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 500; font-size: 12px; }
.lp-bench .lp-scope canvas { position: static; inset: auto; width: 174px; height: 42px; border-radius: 4px; background: #0a0d11; }
.lp-scope small { font-weight: 400; color: #b4bfcc; font-size: 12px; line-height: 1.3; }
`;
const [W, H] = [174, 42];
/** What goes through the jack or cable under the pointer: its kind, its value, and the last seconds as a picture. */
export class Scope {
  private readonly mark = el('i');
  private readonly name = el('strong');
  private readonly value = el('output');
  private readonly picture = el('canvas', { width: 2 * W, height: 2 * H });
  private readonly about = el('small');
  readonly element = el('div', { className: 'lp-scope' }, el('div', {}, this.mark, this.name, this.value), this.picture, this.about);

  /** It is only in the page while it shows. */
  constructor(private readonly root: HTMLElement) {}
  get shows(): boolean {
    return this.element.isConnected;
  }
  hide(): void {
    this.element.remove();
  }
  /** `past` is null where nothing is plugged in. The place is in the element around it, which is `w` by `h`. */
  show(kind: Carries, past: Swing[] | null, at: { x: number; y: number }, [w, h]: [number, number]): void {
    const { element, mark, name, value, picture, about } = this;
    if (!this.shows) this.root.append(element);
    mark.style.background = css(SIGNAL[kind]);
    mark.classList.toggle('lp-square', kind === 'gate' || kind === 'clock');
    [name.textContent, about.textContent] = TOLD[kind];
    about.hidden = !about.textContent;
    picture.hidden = !past;
    value.textContent = past ? reads(kind, past) : '';
    if (past) this.draw(kind, past);
    // Beside the pointer, on the side where there is room, so that it does not cover what it is about.
    const [long, high] = [element.offsetWidth, element.offsetHeight];
    const x = at.x + 26 + long > w ? at.x - 26 - long : at.x + 26;
    const y = at.y + 22 + high > h ? at.y - 22 - high : at.y + 22;
    element.style.translate = `${Math.round(Math.max(4, x))}px ${Math.round(Math.max(4, y))}px`;
  }
  private draw(kind: Carries, past: Swing[]): void {
    const pen = this.picture.getContext('2d');
    if (!pen) return;
    pen.setTransform(2, 0, 0, 2, 0, 0);
    pen.clearRect(0, 0, W, H);
    // Gates and clocks stand on the ground, and all else goes both ways from the middle.
    const upright = kind === 'gate' || kind === 'clock' || kind === 'midi';
    let most = kind === 'midi' ? 1 : kind === 'pitch' ? 1 : 5;
    for (const q of past) if (q) most = Math.max(most, Math.abs(q[0]), Math.abs(q[1]));
    if (kind === 'audio') most = Math.max(0.05, ...past.map((q) => (q ? Math.max(Math.abs(q[0]), Math.abs(q[1])) : 0)));
    const y = (v: number) => (upright ? H - 4 - (Math.max(0, v) / most) * (H - 9) : H / 2 - (v / most) * (H / 2 - 4));
    pen.fillStyle = '#2b333d';
    pen.fillRect(0, y(0) - 0.5, W, 1);
    pen.fillStyle = css(SIGNAL[kind]);
    const step = W / PAST;
    const from = PAST - past.length;
    let before: Swing = null;
    past.forEach((q, i) => {
      if (q) {
        // It reaches to the one before, so that steps are drawn as one line.
        const low = before ? Math.min(q[0], before[1]) : q[0];
        const high = before ? Math.max(q[1], before[0]) : q[1];
        const top = y(high) - 0.8;
        pen.fillRect((from + i) * step, top, step + 0.3, y(low) + 0.8 - top);
      }
      before = q;
    });
  }
}
