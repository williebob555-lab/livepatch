/* Faders and knobs with a motor. When a value jumps without a hand on its control (a scene, another mix, undo), the
   control travels to its new place. Values in the patch are always the new ones: this is only what is seen. The sound
   goes straight to its value, without the wobble. */
import type { Piece } from './gear.ts';

/** How long the sound takes over a whole travel. Over a shorter one the core takes less, as a motor does. */
export const TRAVEL_SECONDS = 0.26;
/** A smaller step does not travel. */
const STEP = 0.04;
/** Top speed in travels per second, most acceleration, how hard the motor pulls to its place and how well it is damped. */
const FADER = { speed: 4.5, force: 90, pull: 42, damping: 0.66 };
/** Knobs turn as small servos do, and stop without a wobble. */
const KNOB = { speed: 4.5, force: 90, pull: 38, damping: 1 };
/** How far a cap tips over while its motor brakes, in radians. */
const ROCK = 0.09;

interface Motor {
  now: number;
  to: number;
  speed: number;
  rock: number;
  /** Seconds until it starts. */
  wait: number;
  time: number;
  /** No two motors are quite the same: from -1 to 1, always the same for one of them. */
  own: number;
}
const ownOf = (key: string): number => {
  let n = 2166136261;
  for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 16777619);
  n = Math.imul(n ^ (n >>> 16), 2246822507);
  n = Math.imul(n ^ (n >>> 13), 3266489909);
  return ((n ^ (n >>> 16)) & 0xffff) / 32767.5 - 1;
};
const rests = (m: Motor) => m.now === m.to && !m.speed && !m.rock;

/** Moves it on by so many seconds. */
function drive(m: Motor, seconds: number, knob: boolean): void {
  const kind = knob ? KNOB : FADER;
  const speed = kind.speed * (1 + 0.08 * m.own);
  const force = kind.force * (1 - 0.06 * m.own);
  const pull = kind.pull * (1 + 0.05 * m.own);
  const step = 0.001;
  for (let left = seconds; left > 0 && !rests(m); left -= step) {
    if (m.wait > 0) {
      m.wait -= step;
      continue;
    }
    const off = m.to - m.now;
    const push = Math.max(-force, Math.min(force, pull * pull * off - 2 * kind.damping * pull * m.speed));
    const before = m.speed;
    m.speed = Math.max(-speed, Math.min(speed, m.speed + push * step));
    m.now += m.speed * step;
    // At either end of its slot it stops hard.
    if (m.now < 0 || m.now > 1) [m.now, m.speed] = [Math.max(0, Math.min(1, m.now)), 0];
    // The cap lags behind what its foot does.
    m.rock += (((m.speed - before) / step / kind.force) * ROCK - m.rock) * 0.09;
    if (Math.abs(off) < 0.0008 && Math.abs(m.speed) < 0.03 && Math.abs(m.rock) < 0.003) [m.now, m.speed, m.rock] = [m.to, 0, 0];
  }
}

export class Motors {
  private readonly known = new Map<string, Motor>();

  /** Puts every control where its motor has got to. True as long as one is moving. */
  run(list: Piece[], held: { piece: string; control: string }[], time: number): boolean {
    const seen = new Set<string>();
    let moving = false;
    for (const p of list) {
      for (const c of p.controls) {
        if (!c.motor) continue;
        const key = `${p.id} ${c.motor}`;
        seen.add(key);
        const m = this.known.get(key);
        if (!m || held.some((q) => q.piece === p.id && q.control === c.id)) {
          this.known.set(key, { now: c.value, to: c.value, speed: 0, rock: 0, wait: 0, time, own: m?.own ?? ownOf(key) });
          continue;
        }
        if (m.to !== c.value) {
          if (rests(m)) {
            if (Math.abs(m.now - c.value) < STEP) m.now = c.value;
            m.time = time;
            m.wait = 0.008 * (1 + m.own);
          }
          // One that is on its way goes on from there, with the speed that it has.
          m.to = c.value;
        }
        drive(m, Math.min(0.5, (time - m.time) / 1000), c.type === 'knob');
        m.time = time;
        c.value = m.now;
        if (c.type === 'fader') c.rock = m.rock;
        if (!rests(m)) moving = true;
      }
    }
    for (const key of this.known.keys()) if (!seen.has(key)) this.known.delete(key);
    return moving;
  }
}
