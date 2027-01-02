/* What this package is told to draw. Places are in units, counted from the gear's upper left corner. */
import type { Material, Object3D } from 'three';
import { MM, type Look, type Rgb } from './looks.ts';
import type { Line } from './outline.ts';
import type { Mark } from './paint.ts';
import type { Carries } from './signals.ts';

export interface Control {
  /** Unique within its gear. */
  id: string;
  /** Moves together with everything else of the same part. */
  part?: string;
  type: 'knob' | 'fader' | 'key' | 'foot' | 'pedal';
  x: number;
  y: number;
  /** Radius of a knob, or half the width of a key. */
  r: number;
  /** Travel of a fader, or the height of a key. */
  length: number;
  /** Where it stands, 0 to 1. */
  value: number;
  /** Colour of a key that is on, of what is white in its model, or of the light around a footswitch that has one. */
  lit?: Rgb;
  /** One of the form's own parts, instead of the usual one of its type. */
  model?: string;
  /** How far a key is held down, in millimetres. */
  sunk?: number;
  /** How much larger it is than its model. */
  scale?: number;
  /** How far the cap of a fader tips to the front, in radians. */
  rock?: number;
  /** Has a motor of this name, which can stand for one parameter after another. */
  motor?: string;
  /** Where a fader has printed marks, 0 to 1. For a knob, how many equal steps there are between its marks. */
  marks?: number[];
}
export interface Socket {
  id: string;
  /** On the edge, and the way it faces. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  output: boolean;
  /** A small jack in the face, as on Eurorack. Then `dx` and `dy` are 0, and its plug stands up. */
  front?: boolean;
  /** It stands on a small tab before the lower edge, and not in the face. */
  tab?: boolean;
  /** Above the bench, in millimetres, if not the usual `JACK`. */
  high?: number;
  /** Lettering at a jack in the back, the colour of what goes through it, and whether nothing uses it yet. */
  title?: string;
  color?: Rgb;
  free?: boolean;
  /** From the jack back to where the face begins. The rest is a short neck. */
  neck?: number;
  /** Channels, where they are known: 1 is mono, 2 is stereo. */
  wide?: number;
  /** For a network cable, which carries many channels at once. */
  net?: boolean;
  /** What goes through it. Without this it has no collar, and its arrow no tag. */
  carries?: Carries;
  /** For a MIDI cable. */
  midi?: boolean;
}
export interface Word {
  text: string;
  x: number;
  y: number;
  /** Height of the letters. */
  size: number;
  font?: 'plain' | 'heavy';
  align?: 'left' | 'right';
  /** What can be seen of it has its middle at `x` and `y`, in both directions. */
  middle?: boolean;
  color: Rgb;
  part?: string;
  /** What a double click on it renames. */
  names?: string;
  /** It is the name of a jack, and only needed where that can be seen. */
  jack?: true;
}
/** A black glass with the levels of some channels behind it. */
export interface Meter {
  id: string;
  part?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  upright: boolean;
  /** Shows from the right how far something is turned down, not a level. */
  reduction?: boolean;
  /** Length of one of its lamps. */
  step?: number;
  /** Decibels with a printed mark, and where they stand, 0 to 1, from the loudest down. Such a meter also holds its peaks. */
  scale?: readonly (readonly [decibels: number, at: number])[];
  /** Its marks are not drawn, because another one's stand for it too. */
  unmarked?: boolean;
  /** The lamp that says that it was too loud. */
  clip?: { x: number; y: number; w: number; h: number };
}
/** Something printed on a face: a line through these places, a part of a circle, or a plate. With `wide` it is that wide a
    line, and without it is filled. Without a colour it has that of the lettering. */
export type Art = { color?: Rgb; wide?: number; dots?: boolean } & (
  | { line: [x: number, y: number][] }
  /** From one angle to another, in radians and clockwise from above. */
  | { circle: [x: number, y: number, r: number]; from?: number; to?: number }
  | { plate: [x: number, y: number, w: number, h: number]; r?: number }
);
export interface Gear {
  id: string;
  /** One of `FORMS`. */
  form: string;
  look: Look;
  /** Its shape, when it is not the standard one of its form. */
  outline?: Line;
  /** Of a console that fills a window: it has no cheeks, its channels are this wide, and its faders this much longer. */
  bare?: { strip: number; bed: number };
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
  /** What else is printed on it. */
  art?: Art[];
  /** Nothing is printed around its knobs and jacks, because `art` has all of it, as on a module after a real one. */
  plain?: true;
  /** Colour of the part of the face that is not the body, as in `#rrggbb`. */
  panel?: string;
  /** Colour of knobs and fader caps. Without it they are black. */
  coat?: Rgb;
  /** How round a pedal is at its back and front edge, as a radius in millimetres, if not the usual `ROUND`. Nothing is printed on the bend. */
  round?: number;
  /** Glass that has more behind it than one meter. */
  panes?: { part?: string; x: number; y: number; w: number; h: number }[];
  /** What is drawn behind that glass and does not move with the sound. */
  drawn?: (Mark & { part?: string })[];
  /** Parts of the form that nobody turns, such as a coloured plate below a name. */
  plates?: { model: string; x: number; y: number; color: Rgb }[];
  /** Of a wireless module: the way its jack faces, what it does there, the colour of its channel, and how many channels of sound go through it. */
  pack?: { dx: number; dy: number; way: 'sends' | 'gets' | null; color: Rgb; wide: number;
    /** How high the face lies that it stands on, in millimetres, if not that of a synth module. */
    base?: number };
  /** A glass with a workspace behind it. */
  screen?: { x: number; y: number; w: number; h: number };
}
export interface Plug {
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: Rgb;
  /** 0 is straight. A right-angled one has its cable to the left (1) or the right (-1), seen along the plug. */
  turn: -1 | 0 | 1;
  /** It stands in a jack in a face, and `high` is how high that face is. */
  front?: boolean;
  /** Channels. One coloured band for mono, two for stereo, three for more. */
  wide: number;
  /** The plug of a network cable. */
  net?: boolean;
  /** The plug of a MIDI cable. */
  midi?: boolean;
  /** One of several in a jack, counted from the lowest, which has the jack at `root`. `dx` and `dy` are the way of its cable. */
  stack?: { level: number; root?: { x: number; y: number; dx: number; dy: number } };
  /** No plug, but the Y on another cable that this one begins or ends at. `dx` and `dy` are the way along that cable, and it
      leaves to the left (1) or the right (-1). */
  tee?: { side: -1 | 1; thin: boolean };
  /** Above the bench, in millimetres. */
  high: number;
}
/** How a face lies at one place: how high, in millimetres, and how far it leans to the front, in radians. */
export interface Seat {
  high: number;
  tilt: number;
}
export interface Form {
  /** How high its face lies, in millimetres. */
  high: number;
  /** How high its back edge is, if that is higher. It hides cables when the camera leans. */
  tall?: number;
  /** Its case, with its print, from its upper left corner and in millimetres. Without it the case is a standard one. */
  body?(g: Gear, skin: Material): Object3D;
  /** For a face that is not flat. */
  at?(g: Gear, x: number, y: number): Seat;
  /** Parts of its own that repeat, by name. What is white in a tinted one takes a colour.
      `most` is how many there can be on the bench. What it calls `moving` is what a hand moves. */
  parts?: Record<string, { make(): Object3D & { moving?: Object3D }; most: number; tinted: boolean }>;
}
/** How high the panel of a synth module lies. */
export const MODULE = 26;
/** How high a tray lies that slides out of gear. It is lower than any, so that it seems to come from under it. */
export const TRAY = 20;
/** The kinds of cases there are. Others can be added. */
export const FORMS = new Map<string, Form>([['pedal', { high: 34 }], ['rack', { high: 30 }], ['tray', { high: TRAY }], ['module', { high: MODULE }]]);
export const formOf = (g: Gear): Form => FORMS.get(g.form) ?? { high: 30 };
/** How high a tab at the lower edge of gear is, where CV for its controls goes in. */
export const TAB = 12;
export function seatOf(g: Gear, x: number, y: number): Seat {
  if (y > g.h) return { high: TAB, tilt: 0 };
  const form = formOf(g);
  return form.at?.(g, x, y) ?? { high: form.high, tilt: 0 };
}
/** How high the middle of a jack and of a cable lies, in millimetres. When the camera leans, all at this height stays
    where it is in the picture. */
export const JACK = 17;
/** Radius of the back and front edge of a pedal, in millimetres. */
export const ROUND = 11;
/** How far something this high moves up in the picture when the camera leans, in units. Lower things move down. */
export const lift = (high: number, lean = 0) => ((high - JACK) / MM) * Math.tan(lean);
