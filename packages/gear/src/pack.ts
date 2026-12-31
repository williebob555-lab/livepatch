/* A wireless module: a small capsule on a jack, about as large as the transmitters that go into a guitar. */
import * as THREE from 'three';
import type { Form, Gear } from './gear.ts';
import { JACK, MODULE } from './gear.ts';
import { MM } from './looks.ts';
import * as shapes from './shapes.ts';

/** From its jack outwards, in units: how long it is, how wide, how far it stays away from the jack, and how long its plug is. */
export const PACK = { long: 80, wide: 36, gap: 30, plug: 77, glass: [25, 77] as const, high: 25 };

const solid = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const paints = new Map<string, THREE.Material>();
/** One paint for each colour, so that modules made anew leave none behind. */
const paintOf = (color: readonly [number, number, number]): THREE.Material => {
  let paint = paints.get(color.join());
  if (!paint) paints.set(color.join(), (paint = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...color, THREE.SRGBColorSpace), roughness: 0.4 })));
  return paint;
};
/** Built with its jack to the left, and then turned to where it is. */
function body(g: Gear, skin: THREE.Material): THREE.Object3D {
  const { long, wide, glass, high } = PACK;
  const [L, W] = [long * MM, wide * MM];
  const pack = g.pack!;
  const m = shapes.materials();
  const still = new THREE.Group();
  const mid = L / 2;
  still.add(
    solid(shapes.slab(L - 1.6, W - 1.6, high - 6, 6.5, 2.2, [], 4), m.rubber, mid, 2, 0),
    solid(shapes.slab(L, W, 9, 7, 2.6, [], 5), skin, mid, high - 9, 0),
    // A frame stands up around the glass.
    solid(shapes.slab((glass[1] - glass[0]) * MM + 1.6, W - 3.6, 0.9, 3.4, 0.4), m.dark, ((glass[0] + glass[1]) / 2) * MM, high - 0.2, 0),
    solid(shapes.slab((glass[1] - glass[0]) * MM, W - 5.2, 0.5, 2.8, 0.2), m.gloss, ((glass[0] + glass[1]) / 2) * MM, high + 0.5, 0),
  );
  const plug = (points: [number, number][], material: THREE.Material, x: number) => {
    const one = solid(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), 36), material, x, JACK, 0);
    one.rotation.z = Math.PI / 2;
    still.add(one);
  };
  // A sleeve with a band in the channel's colour for each channel of sound, up to three, as the plugs of the cables have.
  const rings = Math.max(1, Math.min(3, pack.wide));
  plug([[0, 0], [5.6, 0], [6.3, 0.6], [6.3, 6.8], [5.7, 7.4], [0, 7.4]], m.shell, 0.8);
  const paint = paintOf(pack.color);
  const band = rings > 2 ? 1.2 : 1.7;
  for (let i = 0; i < rings; i++) plug([[0, 0], [6.4, 0], [6.55, 0.2], [6.55, band - 0.2], [6.4, band], [0, band]], paint, -((i + 1) / (rings + 1)) * 6.4 + band / 2);
  // The plug itself. Dark rings part its contacts, as on a real one: one for mono, two for stereo.
  plug([[3.6, 0], [3.6, 26], [2.6, 27.4], [3.3, 29], [3.3, 30], [1, 33], [0, 33.2]], m.gold, -6);
  for (let i = 0; i < Math.min(2, rings); i++) plug([[0, 0], [3.75, 0], [3.75, 1.1], [0, 1.1]], m.recess, rings > 1 ? -7.9 - 2.4 * i : -9.1);
  const all = new THREE.Group();
  all.add(...shapes.merged(still).children.slice());

  const [r, gr, b] = pack.color.map((v) => Math.round(v * 255));
  const color = `rgb(${r} ${gr} ${b})`;
  const print = shapes.print(L, W, (pen: CanvasRenderingContext2D) => {
    pen.scale(MM, MM);
    pen.translate(-long / 2, 0);
    pen.fillStyle = pen.strokeStyle = color;
    pen.lineCap = 'round';
    const x = 13;
    if (!pack.way) {
      // In no jack yet: a ring.
      pen.lineWidth = 2;
      pen.beginPath();
      pen.arc(x, 0, 4, 0, 7);
      return pen.stroke();
    }
    // Which way the sound goes: out of the jack, or into it.
    const k = pack.way === 'sends' ? 1 : -1;
    pen.beginPath();
    pen.moveTo(x + 5.5 * k, 0);
    pen.lineTo(x - 4 * k, -6.5);
    pen.lineTo(x - 4 * k, 6.5);
    pen.fill();
  }, { sharp: 12 });
  print.position.set(mid, high + 0.06, 0);
  all.add(print);
  const ground = shapes.dim(L + 40, W + 40, (pen: CanvasRenderingContext2D) => shapes.halo(pen, L - 4, W - 4, 8, 0.75));
  ground.position.set(mid, 0.05, 0);
  all.add(ground);

  const { dx, dy } = pack;
  all.rotation.y = Math.atan2(-dy, dx);
  all.position.set((dx > 0 ? 0 : dx < 0 ? g.w : g.w / 2) * MM, 0, (dy > 0 ? 0 : dy < 0 ? g.h : g.h / 2) * MM);
  const turned = new THREE.Group();
  turned.add(all);
  return turned;
}

export const PACK_FORM: Form = { high: PACK.high + 1, body };

/** The same module for a jack in a face, where a long one would cover its neighbours: a round cap that stands on the jack. */
export const CAP = { size: 26, high: 9 };
function cap(g: Gear, skin: THREE.Material): THREE.Object3D {
  const r = (CAP.size / 2) * MM;
  const m = shapes.materials();
  const still = new THREE.Group();
  const turn = (points: [number, number][], material: THREE.Material) => {
    const one = new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(Math.max(x, 1e-3), y)), 48);
    still.add(solid(one, material, 0, baseOf(g), 0));
  };
  const { high } = CAP;
  const base = baseOf(g);
  turn([[r - 1.6, 0], [r - 1.2, 1.6], [r - 1.2, 2.2]], m.nickel);
  turn([[r - 1.2, 1.8], [r - 0.3, 2.2], [r, 3], [r, high - 1.6], [r - 0.5, high - 0.5], [r - 1.4, high], [r - 1.9, high - 0.5]], skin);
  turn([[r - 1.7, high - 0.6], [0, high - 0.6]], m.gloss);
  const all = new THREE.Group();
  all.add(...shapes.merged(still).children.slice());
  const [red, green, blue] = g.pack!.color.map((v) => Math.round(v * 255));
  // A ring of light around the number, in the colour of the channel.
  const print = shapes.print(2 * r, 2 * r, (pen: CanvasRenderingContext2D) => {
    pen.strokeStyle = `rgb(${red} ${green} ${blue})`;
    pen.lineWidth = 0.55;
    pen.beginPath();
    pen.arc(0, 0, r - 2.4, 0, 7);
    pen.stroke();
  }, { sharp: 20 });
  print.position.y = base + high - 0.5;
  all.add(print);
  all.position.set(r, 0, r);
  const seat = new THREE.Group();
  seat.add(all);
  return seat;
}
const baseOf = (g: Gear) => g.pack?.base ?? MODULE;
export const CAP_FORM: Form = { high: MODULE + CAP.high, body: cap, at: (g) => ({ high: baseOf(g) + CAP.high, tilt: 0 }) };
