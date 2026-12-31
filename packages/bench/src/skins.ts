/* A custom block is what is inside it, its portals and what its controls are for. A skin is only the body it wears:
   where the jacks, the controls and the screen are. The patch keeps nothing that belongs to one skin alone, so a block
   can change its skin and lose nothing. To add one, call `SKINS.set` with it; nothing else has to know. */
import type { LookName, Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import type { Piece } from './gear.ts';

export type Signal = 'audio' | 'cv';
/** One place for a jack. */
export interface Jack {
  id: string;
  title: string;
  /** On the edge of the body, and the way it faces. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** Without it the jack is spare: it takes either way, and is not seen until something uses it. */
  output?: boolean;
  color: string;
  signal?: Signal;
}
/** Something on the body that can be tied to settings inside. */
export interface Place {
  /** `k1`, `k2`… turn, `s1`, `s2`… switch, and `pedal` is a pedal. Every skin uses the same names. */
  key: string;
  title: string;
  /** A switch goes between off and on. The others go through the whole travel. */
  steps: boolean;
}
export type Say = (text: string, x: number, y: number, size: number, more?: { heavy?: boolean; align?: 'left' | 'right'; color?: Rgb; most?: number; names?: string }) => void;
export interface Skin {
  id: string;
  title: string;
  look: LookName;
  /** The glass one goes in through. */
  screen: { x: number; y: number; w: number; h: number };
  /** In the order in which new portals take them. */
  jacks: Jack[];
  /** How often its knobs can stand for others. */
  pages: number;
  /** The controls there are, with this page in front. */
  places(page: number): Place[];
  build(p: Piece, id: string, b: Block, m: Mirror, put: Say): void;
}
export const SKINS = new Map<string, Skin>();
/** What a new block wears, and one whose skin this version doesn't know. */
export const FIRST_SKIN = 'pod-go';
export const skinOf = (b: Block | undefined): Skin => SKINS.get((b?.look as { skin?: string } | undefined)?.skin ?? '') ?? SKINS.get(FIRST_SKIN)!;
