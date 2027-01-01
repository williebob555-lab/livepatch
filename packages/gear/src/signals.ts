/* What a jack or a cable carries, and how one sees that. What changes steadily has a round collar, and what is only on
   or off a square one. Sound has no color of its own, because most cables carry it. */
import { rgb, type Rgb } from './looks.ts';

export type Carries = 'audio' | 'cv' | 'pitch' | 'gate' | 'clock' | 'midi';
export const CARRIED: readonly Carries[] = ['audio', 'cv', 'pitch', 'gate', 'clock', 'midi'];
export const SIGNAL: Record<Carries, Rgb> = {
  audio: rgb('#eef1f4'),
  cv: rgb('#2fa8ff'),
  pitch: rgb('#2fd873'),
  gate: rgb('#ffd02e'),
  clock: rgb('#ff4f34'),
  midi: rgb('#c57bff'),
};
export const isSquare = (c: Carries): boolean => c === 'gate' || c === 'clock';
/** The collar around a jack in a face, in units: its hole, and its edge. */
export const COLLAR = { hole: 8, edge: 11.2 };
/** Half the size of the tag with the arrow beside a jack in the side. */
export const TAG = 4.8;
