/* What this package is told to draw. Places are in units, counted from the gear's upper left corner. */
import type { LookName, Rgb } from './looks.ts';

export interface Control {
  /** Unique within its gear. */
  id: string;
  type: 'knob' | 'fader' | 'key' | 'foot';
  x: number;
  y: number;
  /** Radius of a knob, or half the width of a key. */
  r: number;
  /** Travel of a fader, or the height of a key. */
  length: number;
  /** Where it stands, 0 to 1. */
  value: number;
  /** Colour of a key that is on. */
  lit?: Rgb;
}
export interface Socket {
  id: string;
  /** On the edge, and the way it faces. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  output: boolean;
  /** Channels, where they are known: 1 is mono, 2 is stereo. */
  wide?: number;
}
export interface Word {
  text: string;
  x: number;
  y: number;
  /** Height of the letters. */
  size: number;
  font?: 'plain' | 'heavy';
  align?: 'left' | 'right';
  color: Rgb;
  /** What a double click on it renames. */
  names?: string;
}
/** A black glass with the levels of some channels behind it. */
export interface Meter {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  upright: boolean;
  /** Shows from the right how far something is turned down, not a level. */
  reduction?: boolean;
}
export interface Gear {
  id: string;
  form: 'pedal' | 'rack' | 'desk';
  look: LookName;
  x: number;
  y: number;
  w: number;
  h: number;
  controls: Control[];
  sockets: Socket[];
  words: Word[];
  meters: Meter[];
  /** Thin printed lines: x0, y0, x1, y1. */
  rules: [number, number, number, number][];
}
export interface Plug {
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: Rgb;
  /** 0 is straight. A right-angled one has its cable to the left (1) or the right (-1), seen along the plug. */
  turn: -1 | 0 | 1;
  /** Channels. One coloured band for mono, two for stereo, three for more. */
  wide: number;
  /** Above the bench, in millimetres. */
  high: number;
}
/** How high the face of each form lies, in millimetres. */
export const HIGH = { pedal: 34, rack: 30, desk: 30 };
