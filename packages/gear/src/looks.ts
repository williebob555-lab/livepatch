/* Sizes and finishes. All lengths are units of 0.508 mm. */
export const MM = 0.508;
/** Sockets and cables lie on this grid. */
export const GRID = 20;
/** A straight plug: how long it is, up to where its cable begins. */
export const PLUG = 98;
/** The same for a right-angled plug: out of the jack, and then along the cable. */
export const ANGLE = { out: 16, along: 81 };
/** Plugs that share a jack: flat heads on each other, each with a jack in its back. `out` is from the jack to the middle
    of the heads, `along` from there to where a cable begins, `short` the same in a face, and `high` how much each adds, in
    millimetres. From straight above one could not tell which is higher, so they are drawn as if seen a little from the
    front: what is higher stands farther up, by `lean`, and shows its front. `small` is the size of those in a face. */
export const STACK = { out: 27, along: 81, short: 32, high: 21, lean: 0.62, arm: 7.5, small: 0.56 };
/** How high a plug that stands alone in a face is, up to where its cable leaves, in millimetres. */
export const UPRIGHT = 46 * STACK.small;
/** How much farther up the cable of such a plug begins, in units. */
export const riseOf = (level: number, front = false) => ((front ? (level * STACK.high + STACK.arm) * STACK.small : level * STACK.high) * STACK.lean) / MM;
/** The Y where a cable branches off another, or joins it: from its middle to where that cable begins, and to
    where the one that it is on goes in and comes out, how far it turns
    away, and how much smaller it is between thin cables. */
export const TEE = { leg: 42, body: 33, turn: 0.62, thin: 0.66 };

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
  black: { body: '#1b1c1e', metal: false, ink: WHITE, soft: rgb('#c3c7cb'), knob: 'black', cable: rgb('#f5c02c') },
  light: { body: '#d9dcdc', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#eef0f2') },
  crimson: { body: '#a3101f', metal: true, ink: WHITE, soft: rgb('#ffd2cd'), knob: 'black', cable: rgb('#eef0f2') },
  orange: { body: '#e8701a', metal: true, ink: WHITE, soft: rgb('#ffe3cd'), knob: 'black', cable: rgb('#ff8f3a') },
  blue: { body: '#1488d8', metal: true, ink: WHITE, soft: rgb('#cfe6ff'), knob: 'black', cable: rgb('#4aa8ff') },
  // Panels of synth modules.
  teal: { body: '#0d8f8a', metal: true, ink: WHITE, soft: rgb('#c4f3ee'), knob: 'black', cable: rgb('#2fd6cb') },
  coral: { body: '#f4553f', metal: true, ink: WHITE, soft: rgb('#ffe0d6'), knob: 'black', cable: rgb('#5fe0ff') },
  cobalt: { body: '#1f45d6', metal: true, ink: WHITE, soft: rgb('#d0dcff'), knob: 'black', cable: rgb('#6f9bff') },
  cherry: { body: '#d81b60', metal: true, ink: WHITE, soft: rgb('#ffd3e2'), knob: 'black', cable: rgb('#ff6ea3') },
  aqua: { body: '#3cc6c9', metal: false, ink: DARK, soft: rgb('#0d4547'), knob: 'black', cable: rgb('#6ff0ee') },
  ultra: { body: '#4b21c8', metal: true, ink: WHITE, soft: rgb('#ddd0ff'), knob: 'black', cable: rgb('#ffcf4a') },
  yellow: { body: '#eab308', metal: false, ink: DARK, soft: rgb('#4b3b06'), knob: 'black', cable: rgb('#ffd02e') },
  indigo: { body: '#3f46cf', metal: true, ink: WHITE, soft: rgb('#d5d8ff'), knob: 'black', cable: rgb('#8088ff') },
  magenta: { body: '#c22274', metal: true, ink: WHITE, soft: rgb('#ffd3e8'), knob: 'black', cable: rgb('#ff5fab') },
  lime: { body: '#5f9c1a', metal: true, ink: WHITE, soft: rgb('#e6f8cd'), knob: 'black', cable: rgb('#9be04a') },
  ivory: { body: '#ece5d3', metal: false, ink: DARK, soft: rgb('#5a5342'), knob: 'black', cable: rgb('#f6efdc') },
  // A digit that glows in a dark panel.
  glow: { body: '#1b1c1e', metal: false, ink: WHITE, soft: rgb('#c3c7cb'), knob: 'black', cable: rgb('#ff3b2f') },
  sky: { body: '#4db3d6', metal: false, ink: DARK, soft: rgb('#0f3442'), knob: 'black', cable: rgb('#7fdcf7') },
  violet: { body: '#7a55e0', metal: true, ink: WHITE, soft: rgb('#e3d8ff'), knob: 'black', cable: rgb('#a98bff') },
  // Those that mangle a sound.
  bronze: { body: '#9a5a22', metal: true, ink: WHITE, soft: rgb('#ffe2c4'), knob: 'black', cable: rgb('#f0a55c') },
  rose: { body: '#f0a3b6', metal: false, ink: DARK, soft: rgb('#54202f'), knob: 'black', cable: rgb('#ffb0c4') },
  mint: { body: '#8ed9bd', metal: false, ink: DARK, soft: rgb('#17453a'), knob: 'black', cable: rgb('#a2f2d5') },
  olive: { body: '#6a6c22', metal: true, ink: WHITE, soft: rgb('#eef0c8'), knob: 'black', cable: rgb('#d8dc62') },
  navy: { body: '#24406e', metal: true, ink: WHITE, soft: rgb('#c5d8f7'), knob: 'black', cable: rgb('#7fb4ff') },
  petrol: { body: '#0f5c73', metal: true, ink: WHITE, soft: rgb('#bfe6f2'), knob: 'black', cable: rgb('#3fc4ea') },
  blush: { body: '#ee9fb4', metal: false, ink: DARK, soft: rgb('#5a2434'), knob: 'black', cable: rgb('#ff6a9a') },
  plum: { body: '#5d2468', metal: true, ink: WHITE, soft: rgb('#efd0f6'), knob: 'black', cable: rgb('#e07cf5') },
  sage: { body: '#86d9b4', metal: false, ink: DARK, soft: rgb('#14493a'), knob: 'black', cable: rgb('#7ff0c0') },
  // Those that only show something. Each has the color of what is on its screen, but deeper.
  fern: { body: '#1f7a5c', metal: false, ink: WHITE, soft: rgb('#c8f2e0'), knob: 'black', cable: rgb('#62e6a7') },
  lagoon: { body: '#1f5f9e', metal: false, ink: WHITE, soft: rgb('#cbe5fb'), knob: 'black', cable: rgb('#5cc8ff') },
  rust: { body: '#a8501c', metal: false, ink: WHITE, soft: rgb('#ffe1c8'), knob: 'black', cable: rgb('#ffb54a') },
  dusk: { body: '#4a2d8f', metal: false, ink: WHITE, soft: rgb('#ddd0ff'), knob: 'black', cable: rgb('#ff6ad5') },
  // The room, and what goes around in it.
  slate: { body: '#33424c', metal: true, ink: WHITE, soft: rgb('#c6d5de'), knob: 'black', cable: rgb('#54e0b0') },
  amber: { body: '#f2a31b', metal: false, ink: DARK, soft: rgb('#4a3206'), knob: 'black', cable: rgb('#ffb638') },
  // Panels after real modules. All are pale, so their cables tell them apart.
  maths: { body: '#dfe0dd', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#ffd34a') },
  sto: { body: '#d3d5d4', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#ff9f5a') },
  plaits: { body: '#dddfe0', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#35cdbb') },
  clouds: { body: '#dddfe0', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#ff6a57') },
  ripples: { body: '#dddfe0', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#8fb4ff') },
  pamela: { body: '#f2f2ef', metal: false, ink: DARK, soft: rgb('#4a5157'), knob: 'black', cable: rgb('#5b94ff') },
  red: { body: '#cf2f26', metal: true, ink: WHITE, soft: rgb('#ffd2cd'), knob: 'black', cable: rgb('#ff5a48') },
} satisfies Record<string, Look>;
export type LookName = keyof typeof LOOKS;

const light = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How well two colours stand out from each other, 1 to 21. */
export const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
export const blend = (a: Rgb, b: Rgb, share: number): Rgb => a.map((v, i) => v + (b[i]! - v) * share) as Rgb;
/** Black or white, whichever reads better on this colour. */
export const inkOn = (c: Rgb): Rgb => (contrast(WHITE, c) >= contrast(DARK, c) ? WHITE : DARK);
/** The same, less strong where there is contrast to spare. */
export const softOn = (c: Rgb): Rgb => (contrast(inkOn(c), c) > 8 ? blend(inkOn(c), c, 0.2) : inkOn(c));
/** This colour where it can be read on that one, and otherwise black or white. */
export const readable = (c: Rgb, on: Rgb, least = 3): Rgb => (contrast(c, on) >= least ? c : inkOn(on));

/** Finish and lettering for any body colour, so that its print stays readable. */
export function dress(body: string, metal: boolean): Look {
  const [r, g, b] = rgb(body);
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  // White as long as it can be read, because the edges of a body are in the shade.
  const pale = contrast(WHITE, [r, g, b]) < 3;
  const ink = pale ? DARK : WHITE;
  const mix = (c: Rgb, other: Rgb, share: number) => c.map((v, i) => v + (other[i]! - v) * share) as Rgb;
  // The cable has the same hue, but light enough to stand out from the mat.
  const cable: Rgb = most - least < 0.12 ? (pale ? [0.93, 0.94, 0.95] : [0.6, 0.64, 0.69]) : mix([r, g, b].map((v) => (v - least) / (most - least)) as Rgb, WHITE, 0.3);
  return { body, metal, ink, soft: contrast(ink, [r, g, b]) > 6 ? mix(ink, [r, g, b], 0.22) : ink, knob: 'black', cable };
}
