/* What a jack or a cable carries, and how one sees that. What changes steadily has a round nut, and what is only on
   or off one with six sides. Sound has no color of its own, because most cables carry it. */
import { rgb, type Rgb } from './looks.ts';

export type Carries = 'audio' | 'cv' | 'pitch' | 'gate' | 'clock' | 'midi';
export const SIGNAL: Record<Carries, Rgb> = {
  audio: rgb('#eef1f4'),
  cv: rgb('#2fa8ff'),
  pitch: rgb('#2fd873'),
  gate: rgb('#ffd02e'),
  clock: rgb('#ff4f34'),
  midi: rgb('#c57bff'),
};
export const isSwitched = (c: Carries): boolean => c === 'gate' || c === 'clock';
/** The nut around a jack in a face, in units: from its hole to its edge. A round one is for what changes steadily, one
    with six sides for what is only on or off. It is anodized in the color of the signal, and plain steel for sound. */
export const NUT = { hole: 7.1, edge: 9.7 };
/** The plate that an output stands on, from the middle of its jack. */
export const PLATE = { half: 15, above: 22, below: 11.6 };
/** The dark eye with an arrow beside a jack in the side: how far in from the edge, and its radius. */
export const EYE = { in: 14.6, r: 4.9 };
