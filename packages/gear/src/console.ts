/* A mixing console as a solid thing: a raised meter bridge that leans to the front, a step down to a sloped surface with
   the knobs, another step into the bed with the faders, and a rounded rest for the hands. Every channel is a body of its
   own, so there is a real groove between two of them, and all stand between two cheeks. */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Form, Gear } from './gear.ts';
import { inkOn, MM, rgb, softOn, type Rgb } from './looks.ts';
import * as shapes from './shapes.ts';

/** Width of a cheek, and of one channel. */
export const CHEEK = 20;
export const STRIP = 80;
/** Width of the section at the right with the mixes. */
export const MAIN = 280;
/** Travel of its faders. */
export const THROW = 150;
/** From the back to the front. Rows of modules go in at `MODULES`, between the knobs and the names, and push the rest to the front. */
export const DEPTH = 500;
/** Usual colour of the channels. */
export const PANEL = '#2b3038';
export const MODULES = 234;
const LIP = 16;
const BRIDGE = 124;
const SURFACE = 274;
const REST = 470;
/** How round the front of the hand rest is. The name stands behind that. */
const EDGE = 6;
const STEP = 3;

/** How much longer the parts are than usual: the surface by `more`, for rows of modules, and the bed with the faders by `bed`. */
interface Longer {
  more: number;
  bed: number;
}
/** The face seen from the side: how far from the back in units, and how high in millimetres. */
const faceOf = ({ more, bed }: Longer): [number, number][] => [
  [0, 80],
  [LIP, 80],
  [BRIDGE - STEP, 56],
  [BRIDGE, 45],
  [SURFACE + more - STEP, 36],
  [SURFACE + more, 28],
  [REST + more + bed - STEP, 25],
  [REST + more + bed, 33],
  [DEPTH + more + bed, 33],
];
const longer = ({ h, bare }: Pick<Gear, 'h' | 'bare'>): Longer => {
  const bed = bare?.bed ?? 0;
  return { more: h - DEPTH - bed, bed };
};
/** The part of a console without cheeks that is its face: all but the rest for the hands. */
export const faceArea = (g: Pick<Gear, 'w' | 'h'>) => ({ x: CHEEK, y: 3, w: g.w - 2 * CHEEK, h: g.h - DEPTH + REST - STEP - 4 });
/** Height of the face at a depth, and how far it leans to the front there. */
export function consoleAt(y: number, by: Longer): { high: number; tilt: number } {
  const face = faceOf(by);
  let i = 1;
  while (i < face.length - 1 && y > face[i]![0]) i++;
  const [y0, h0] = face[i - 1]!;
  const [y1, h1] = face[i]!;
  const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
  return { high: h0 + (h1 - h0) * t, tilt: Math.atan2(h0 - h1, (y1 - y0) * MM) };
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const made = new THREE.Mesh(g, m);
  made.position.set(x, y, z);
  made.castShadow = made.receiveShadow = true;
  return made;
};
/** A slice of the console: the outline of its side, pulled `wide` millimetres to the right, with a rounded edge. */
function slice(line: [number, number][], wide: number, edge: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(line.map(([y, high]) => new THREE.Vector2(-y * MM, high)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: wide - 2 * edge, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: 3 });
  g.translate(0, 0, edge);
  g.rotateY(Math.PI / 2);
  return toCreasedNormals(g, 0.45);
}
/** Lies on the face at this depth. */
function seated<T extends THREE.Object3D>(one: T, by: Longer, x: number, y: number, up = 0): T {
  const { high, tilt } = consoleAt(y, by);
  one.position.set(x * MM, high + Math.cos(tilt) * up, y * MM + Math.sin(tilt) * up);
  one.rotation.x = tilt;
  return one;
}

const rubber = new THREE.MeshStandardMaterial({ color: '#15181c', roughness: 0.8 });
const glass = new THREE.MeshStandardMaterial({ color: '#04060a', roughness: 0.12, metalness: 0.2 });
const dark = new THREE.MeshStandardMaterial({ color: '#020304', roughness: 1 });
let grain: THREE.Texture | null = null;
const lacquers = new Map<string, THREE.MeshStandardMaterial>();
/** The lacquer of the channels, and a deeper one for the mixes. */
function lacquer(panel: string, main: boolean): THREE.Material {
  const key = `${panel} ${main}`;
  const known = lacquers.get(key);
  if (known) return known;
  if (!grain) {
    grain = shapes.grain(70);
    grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
    grain.repeat.set(0.07, 0.07);
  }
  const color = new THREE.Color(panel);
  if (main) color.multiplyScalar(inkOn(rgb(panel))[0] > 0.5 ? 0.4 : 0.8);
  const made = new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.35, normalMap: grain, normalScale: new THREE.Vector2(0.35, 0.35) });
  // While somebody looks for a colour there are many of them. An old one may still be on a mixer, so it is only forgotten.
  if (lacquers.size > 30) lacquers.delete(lacquers.keys().next().value!);
  lacquers.set(key, made);
  return made;
}

/** What the solid parts are made of. The colours come later, so that a new colour needs no new shape. */
const FRAME = new THREE.MeshStandardMaterial();
const CHANNEL = new THREE.MeshStandardMaterial();
const MIXES = new THREE.MeshStandardMaterial();
const solids = new Map<string, THREE.Mesh[]>();
function solid(g: Gear): THREE.Mesh[] {
  const key = JSON.stringify([g.w, g.h, g.bare, g.panes, g.controls.map((c) => c.type === 'fader' && [c.x, c.y, c.length])]);
  let made = solids.get(key);
  if (!made) {
    made = build(g);
    if (solids.size > 5) solids.delete(solids.keys().next().value!);
    solids.set(key, made);
  }
  return made;
}
/** The console without what moves. `skin` is the finish of the cheeks and the hand rest. */
export function consoleBody(g: Gear, skin: THREE.Material): THREE.Object3D {
  const panel = g.panel ?? PANEL;
  const wear = new Map<THREE.Material, THREE.Material>([[FRAME, skin], [CHANNEL, lacquer(panel, false)], [MIXES, lacquer(panel, true)]]);
  const all = new THREE.Group();
  // Each has its own copy, because a stage frees the geometry of a body that it drops, and there can be two stages.
  for (const { geometry, material } of solid(g)) all.add(mesh(geometry.clone(), wear.get(material as THREE.Material) ?? (material as THREE.Material)));
  all.add(...scales(g));
  const ground = shapes.dim(g.w * MM + 90, g.h * MM + 90, (pen: CanvasRenderingContext2D) => shapes.halo(pen, g.w * MM - 4, g.h * MM - 4, 16, 0.85));
  ground.position.set((g.w * MM) / 2, 0.05, (g.h * MM) / 2);
  all.add(ground);
  return all;
}
function build(g: Gear): THREE.Mesh[] {
  const m = shapes.materials();
  const still = new THREE.Group();
  const by = longer(g);
  const { more } = by;
  const face = faceOf(by);
  const [surface, rest, depth] = [SURFACE + more, REST + more + by.bed, g.h];
  const each = g.bare?.strip ?? STRIP;
  const end = g.w - CHEEK - MAIN;
  const count = Math.round((end - CHEEK) / each);

  // What is seen in the grooves and below everything.
  const base = face.map(([y, high]): [number, number] => [Math.max(3, Math.min(depth - 3, y)), high - 4]);
  still.add(mesh(slice([[3, 3], ...base, [depth - 3, 3]], (g.w - 2 * CHEEK) * MM + 2, 0.2), rubber, CHEEK * MM - 1));
  for (const [x, z] of [[40, 40], [g.w - 40, 40], [40, depth - 40], [g.w - 40, depth - 40]] as const) still.add(mesh(new THREE.CylinderGeometry(9, 9, 3.4, 24), rubber, x * MM, 1.7, z * MM));

  const upper = face.filter(([y]) => y <= rest - STEP);
  const strip = (x: number, wide: number, main: boolean) => {
    const gap = 1.7;
    still.add(mesh(slice([[1, 5], [1, face[0]![1]], ...upper.slice(1), [rest - STEP, 5]], wide * MM - gap, 0.7), main ? MIXES : CHANNEL, x * MM + gap / 2));
  };
  for (let i = 0; i < count; i++) strip(CHEEK + each * i, each, false);
  strip(end, MAIN, true);

  // Air goes out through the back of the mixes, in two rows of slots.
  const vents = Math.floor((MAIN - 60) / 14);
  for (let i = 0; i < vents; i++) for (const y of [24, 48]) still.add(mesh(shapes.slab(3, 0.6, 16, 0.25, 0.1), dark, (end + MAIN / 2 + (i - (vents - 1) / 2) * 14) * MM, y, 0.5));

  // The rest for the hands, over the whole width: flat on top, where the name is printed, with a round edge in front of it.
  const hands: [number, number][] = [[rest, 5], [rest, 30]];
  for (let i = 0; i <= 8; i++) hands.push([rest + 4 - 4 * Math.cos((i / 8) * (Math.PI / 2)), 30 + 3 * Math.sin((i / 8) * (Math.PI / 2))]);
  for (let i = 0; i <= 10; i++) hands.push([depth - EDGE + EDGE * Math.sin((i / 10) * (Math.PI / 2)), 33 - EDGE + EDGE * Math.cos((i / 10) * (Math.PI / 2))]);
  hands.push([depth, 5]);
  still.add(mesh(slice(hands, (g.w - 2 * CHEEK) * MM + 1, 0.2), FRAME, CHEEK * MM - 0.5));

  // The cheeks stand above the face all along, and follow it in one line.
  // Even steps, or a long one would bulge.
  const long = Array.from({ length: Math.floor(more / 100) }, (_, i, all = Math.floor(more / 100) + 1): [number, number] => [BRIDGE + 40 + ((surface - BRIDGE - 50) * (i + 1)) / all, 57 - (10 * (i + 1)) / all]);
  const top = new THREE.SplineCurve([[-3, 78], [2, 86], [LIP + 8, 87], [BRIDGE - 20, 73], [BRIDGE + 40, 57], ...long, [surface - 10, 47], [surface + 80, 41], [rest - 20, 37.5], [depth - 9, 35.5], [depth, 31], [depth + 4, 16]].map(([y, high]) => new THREE.Vector2(y, high)));
  const cheek: [number, number][] = [[-1, 3], [-3, 6], ...top.getPoints(90 + 10 * long.length).map((q): [number, number] => [q.x, q.y]), [depth + 3, 3]];
  if (!g.bare) for (const x of [0, g.w - CHEEK]) still.add(mesh(slice(cheek, CHEEK * MM, 1.6), FRAME, x * MM));

  // Glass on the bridge in a frame, a plate for each name, and a slot below each fader.
  for (const q of g.panes ?? []) {
    const [w, h] = [q.w * MM, q.h * MM];
    const [x, y] = [q.x + q.w / 2, q.y + q.h / 2];
    still.add(seated(mesh(shapes.slab(w, h, 1.7, 2, 0.7, [shapes.hole(0, 0, w - 4, h - 4, 1)] as never[]), m.gloss), by, x, y), seated(mesh(shapes.slab(w - 3.4, h - 3.4, 0.4, 1, 0.1), glass), by, x, y));
  }
  for (const c of g.controls) {
    if (c.type !== 'fader') continue;
    const long = (c.length + 22) * MM;
    still.add(
      seated(mesh(shapes.slab(7, long + 3, 0.9, 3, 0.4, [shapes.hole(0, 0, 3, long, 1.5)] as never[]), m.gloss), by, c.x, c.y),
      seated(mesh(new THREE.PlaneGeometry(3.4, long).rotateX(-Math.PI / 2), dark), by, c.x, c.y, 0.12),
    );
  }
  return shapes.merged(still).children.slice() as THREE.Mesh[];
}

/** The printed marks around knobs and beside faders, each on the part of the face that it belongs to, and dimness at the feet. */
function scales(g: Gear): THREE.Object3D[] {
  const panel = rgb(g.panel ?? PANEL);
  const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;
  const [strong, soft] = [css(inkOn(panel)), css(softOn(panel))];
  const made: THREE.Object3D[] = [];
  const by = longer(g);
  const { more } = by;
  for (const [from, to] of [[BRIDGE, SURFACE + more - STEP], [SURFACE + more, REST + more + by.bed - STEP]] as const) {
    const middle = (from + to) / 2;
    const { tilt } = consoleAt(middle, by);
    const [w, h] = [g.w * MM, (to - from) * MM];
    const sharp = Math.min(9, 4000 / w, Math.sqrt(9e6 / (w * h)));
    const own = g.controls.filter((c) => c.y > from && c.y < to);
    const begin = (pen: CanvasRenderingContext2D) => {
      pen.scale(MM, MM);
      pen.translate(-g.w / 2, -middle);
    };
    const under = shapes.dim(w, h, (pen: CanvasRenderingContext2D) => {
      begin(pen);
      for (const c of own) if (c.type === 'knob') shapes.blob(pen, c.x + 1, c.y + 2, c.r * 1.4, 0.7);
      // Dimness below the step.
      const shade = pen.createLinearGradient(0, from, 0, from + 26);
      shade.addColorStop(0, `rgb(0 0 0 / ${inkOn(panel)[0] > 0.5 ? 0.55 : 0.25})`);
      shade.addColorStop(1, 'rgb(0 0 0 / 0)');
      pen.fillStyle = shade;
      pen.fillRect(CHEEK, from, g.w - 2 * CHEEK, 26);
    });
    const print = shapes.print(
      w,
      h,
      (pen: CanvasRenderingContext2D) => {
        begin(pen);
        pen.lineCap = 'round';
        const line = (x0: number, y0: number, x1: number, y1: number, wide: number, color: string) => {
          pen.lineWidth = wide;
          pen.strokeStyle = color;
          pen.beginPath();
          pen.moveTo(x0, y0);
          pen.lineTo(x1, y1);
          pen.stroke();
        };
        // A groove of ink between two rows of modules.
        for (const [x0, y0, x1, y1] of g.rules) if (y0 > from && y0 < to) line(x0, y0, x1, y1, 1, soft);
        for (const c of own) {
          if (c.type === 'knob') {
            // A knob with values around it has a long mark at each of them.
            const [steps, long] = c.marks ? [8, 2] : [10, 5];
            for (let i = 0; i <= steps; i++) {
              const a = ((2 * i) / steps - 1) * shapes.TURN;
              const r = c.r + (c.model === 'mini' ? 2 : 4);
              const out = r + (i % long ? 2.5 : 5) * (c.model === 'mini' ? 0.6 : 1);
              line(c.x + Math.sin(a) * r, c.y - Math.cos(a) * r, c.x + Math.sin(a) * out, c.y - Math.cos(a) * out, i % long ? 1.1 : 1.8, strong);
            }
          } else if (c.type === 'fader') {
            for (const mark of c.marks ?? []) {
              const y = c.y + (0.5 - mark) * c.length;
              const zero = Math.abs(mark - 0.75) < 0.001;
              line(c.x + 9, y, c.x + (zero ? 17 : 14), y, zero ? 2 : 1.1, zero ? strong : soft);
            }
          }
        }
      },
      { sharp },
    );
    for (const [one, up] of [[under, 0.05], [print, 0.1]] as const) {
      one.scale.z = 1 / Math.cos(tilt);
      made.push(seated(one, by, g.w / 2, middle, up));
    }
  }
  return made;
}

/** `moving` is what a hand moves. */
type Moving = THREE.Group & { moving?: THREE.Object3D };
/** A material that wears the colour of the knobs. The stage gives every one its own. */
function coatOf(from: { roughness: number; metalness: number }): THREE.MeshStandardMaterial {
  const made = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: from.roughness, metalness: from.metalness });
  made.userData['coat'] = true;
  return made;
}
/** White, which the stage tints. */
const lineOf = () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 });
/** The same part, but with everything glossy black in the colour of the knobs. */
export function coated<T extends THREE.Object3D>(one: T): T {
  const { gloss, white } = shapes.materials();
  const coat = coatOf(gloss);
  const line = lineOf();
  one.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material === gloss) o.material = coat;
    if (o.material === white) o.material = line;
  });
  return one;
}
const lathe = (points: [number, number][], steps = 48) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), steps);
/** A tall ribbed black knob on a skirt, with a white line. Radius 10. */
export function dial(): Moving {
  const m = shapes.materials();
  const all: Moving = new THREE.Group();
  all.add(mesh(lathe([[0, 0.1], [7, 0.1], [7, 1], [0, 1]]), m.recess));
  const black = coatOf({ roughness: 0.42, metalness: 0.1 });
  const line = lineOf();
  const cap = new THREE.Group();
  cap.position.y = 0.8;
  const side = new THREE.CylinderGeometry(8.1, 8.7, 12.5, 96, 1, true);
  const at = side.getAttribute('position') as THREE.BufferAttribute;
  // Fine ribs for the fingers.
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i);
    const z = at.getZ(i);
    const k = i % 2 ? 1 : 0.955;
    at.setXYZ(i, x * k, at.getY(i) + 8.2, z * k);
  }
  const ribs = side.toNonIndexed();
  ribs.computeVertexNormals();
  cap.add(
    mesh(lathe([[0, 0], [9.6, 0], [10, 0.5], [9.9, 1.4], [8.9, 2.2], [0, 2.4]]), black),
    mesh(ribs, black),
    mesh(lathe([[8.1, 14.3], [8, 15], [7.5, 15.5], [6.8, 15.6], [6.5, 15.3], [0, 15.1]]), black),
    mesh(new THREE.BoxGeometry(1.5, 0.5, 6.4), line, 0, 15.35, -4.6),
    mesh(new THREE.BoxGeometry(1.5, 13, 0.6), line, 0, 8.4, -8.35),
  );
  all.add(cap);
  all.moving = cap;
  return all;
}
/** A tall ribbed black fader cap, hollow for a finger. The line across takes the colour of the mix that it stands for. */
export function cap(): Moving {
  const m = shapes.materials();
  const all: Moving = new THREE.Group();
  const top = new THREE.Group();
  const [half, high] = [10.2, 15];
  const side = new THREE.Shape();
  side.moveTo(-half, 0);
  side.lineTo(-half + 1, high - 1.2);
  side.quadraticCurveTo(-half + 1.2, high, -half + 2.2, high);
  // Ribs run down into the hollow and up again.
  const y = (x: number) => high - 4.6 * Math.cos((x / (half - 2)) * (Math.PI / 2)) ** 0.8;
  const steps = 14;
  for (let i = 1; i < steps; i++) {
    const x = -half + 2.2 + ((2 * half - 4.4) * i) / steps;
    if (Math.abs(x) < 1.2) continue;
    side.lineTo(x - 0.4, y(x) + 0.25);
    side.lineTo(x, y(x) - 0.45);
    side.lineTo(x + 0.35, y(x) + 0.25);
  }
  side.lineTo(half - 2.2, high);
  side.quadraticCurveTo(half - 1.2, high, half - 1, high - 1.2);
  side.lineTo(half, 0);
  side.closePath();
  const body = new THREE.ExtrudeGeometry(side, { depth: 9.4, bevelEnabled: true, bevelThickness: 0.7, bevelSize: 0.5, bevelSegments: 2 });
  body.translate(0, 0, -4.7);
  body.rotateY(Math.PI / 2);
  const black = coatOf({ roughness: 0.38, metalness: 0.1 });
  const line = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 });
  top.add(mesh(new THREE.BoxGeometry(1.6, 6, 5), m.nickel, 0, 2, 0), mesh(body, black, 0, 3.6, 0), mesh(new THREE.BoxGeometry(11.5, 1.6, 2.6), line, 0, 3.6 + y(0) + 0.6, 0));
  all.add(top);
  all.moving = top;
  return all;
}
/** A lit plate for a name. White takes a colour. */
export function plate(): Moving {
  const all: Moving = new THREE.Group();
  const m = shapes.materials();
  all.add(mesh(shapes.slab(37, 17, 1.2, 1.6, 0.4), m.recess), mesh(shapes.slab(35, 15, 2, 1.2, 0.5), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42 })));
  return all;
}
/** A rubber key with a name on it, so wide and so high in units. */
const wideKey = (w: number, h: number) => (): Moving => {
  const all: Moving = new THREE.Group();
  const m = shapes.materials();
  all.add(mesh(shapes.slab(w * MM + 2, h * MM + 2, 1, 2, 0.4), m.recess), mesh(shapes.slab(w * MM, h * MM, 3.4, 1.8, 0.9), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 })));
  return all;
};
/** Width and height of the keys for the mixes and for the scenes. */
export const MIX_KEY = [60, 22] as const;
export const SCENE_KEY = [100, 17] as const;
/** The same for a module in one channel, and for its whole row. */
export const MODULE_KEY = [62, 13] as const;
export const FOLD_KEY = [100, 13] as const;
/** A small plain knob for modules, of which there can be hundreds. Radius 10. */
function mini(): Moving {
  const all: Moving = new THREE.Group();
  const cap = new THREE.Group();
  cap.add(
    mesh(lathe([[9.6, 0], [10, 0.6], [8.6, 2.2], [8, 11], [7.2, 12], [0, 12]], 28), coatOf({ roughness: 0.4, metalness: 0.1 })),
    mesh(new THREE.BoxGeometry(1.9, 0.5, 6.6), lineOf(), 0, 11.95, -4.2),
  );
  all.add(cap);
  all.moving = cap;
  return all;
}

/** The whole form, for the stage. `most` is how many of a part there can be on the bench. */
export const CONSOLE: Form = {
  high: 45,
  tall: faceOf({ more: 0, bed: 0 })[0]![1],
  body: consoleBody,
  at: (g, _, y) => consoleAt(y, longer(g)),
  parts: {
    dial: { make: dial, most: 200, tinted: true },
    cap: { make: cap, most: 200, tinted: true },
    mini: { make: mini, most: 1600, tinted: true },
    moduleKey: { make: wideKey(...MODULE_KEY), most: 330, tinted: true },
    foldKey: { make: wideKey(...FOLD_KEY), most: 60, tinted: true },
    plate: { make: plate, most: 200, tinted: true },
    mixKey: { make: wideKey(...MIX_KEY), most: 100, tinted: true },
    sceneKey: { make: wideKey(...SCENE_KEY), most: 120, tinted: true },
  },
};
