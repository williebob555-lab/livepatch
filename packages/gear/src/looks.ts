/* Sizes and finishes. All lengths are units of 0.508 mm. */
export const MM = 0.508;
/** Sockets and cables lie on this grid. */
export const GRID = 20;
/** A straight plug: how long it is, up to where its cable begins. */
export const PLUG = 98;
/** The same for a right-angled plug: out of the jack, and then along the cable. */
export const ANGLE = { out: 16, along: 81 };

export type Rgb = [number, number, number];
export interface Look {
  body: string;
  metal: boolean;
  /** Lettering, and the lettering of values. */
  ink: Rgb;
  soft: Rgb;
  knob: 'black' | 'white';
  /** Cables that start here have this colour, so one can see from afar where a sound comes from. */
  cable: Rgb;
}
export const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const WHITE = rgb('#ffffff');
const DARK = rgb('#121417');

export const LOOKS = {
  green: { body: '#138a58', metal: true, ink: WHITE, soft: rgb('#c9f5df'), knob: 'black', cable: rgb('#35d184') },
  purple: { body: '#7a35b0', metal: true, ink: WHITE, soft: rgb('#e6d0fa'), knob: 'black', cable: rgb('#b27cf0') },
  rack: { body: '#1d2229', metal: false, ink: WHITE, soft: rgb('#aab1b9'), knob: 'black', cable: rgb('#f5c02c') },
  light: { body: '#d9dcdc', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#eef0f2') },
  crimson: { body: '#a3101f', metal: true, ink: WHITE, soft: rgb('#ffd2cd'), knob: 'black', cable: rgb('#eef0f2') },
  orange: { body: '#e8701a', metal: true, ink: WHITE, soft: rgb('#ffe3cd'), knob: 'black', cable: rgb('#ff8f3a') },
  blue: { body: '#1488d8', metal: true, ink: WHITE, soft: rgb('#cfe6ff'), knob: 'black', cable: rgb('#4aa8ff') },
  red: { body: '#cf2f26', metal: true, ink: WHITE, soft: rgb('#ffd2cd'), knob: 'black', cable: rgb('#ff5a48') },
} satisfies Record<string, Look>;
export type LookName = keyof typeof LOOKS;

/** Finish and lettering for any body colour, so that its print stays readable. */
export function dress(body: string, metal: boolean): Look {
  const [r, g, b] = rgb(body);
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const pale = 0.299 * r + 0.587 * g + 0.114 * b > 0.6;
  const ink = pale ? DARK : WHITE;
  const mix = (c: Rgb, other: Rgb, share: number) => c.map((v, i) => v + (other[i]! - v) * share) as Rgb;
  // The cable has the same hue, but light enough to stand out from the mat.
  const cable: Rgb = most - least < 0.12 ? (pale ? [0.93, 0.94, 0.95] : [0.6, 0.64, 0.69]) : mix([r, g, b].map((v) => (v - least) / (most - least)) as Rgb, WHITE, 0.3);
  return { body, metal, ink, soft: mix(ink, [r, g, b], 0.22), knob: 'black', cable };
}
