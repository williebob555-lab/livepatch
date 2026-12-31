/* A wireless module: a small capsule on a jack, about as large as the transmitters that go into a guitar. */
import * as THREE from 'three';
import type { Form, Gear } from './gear.ts';
import { JACK } from './gear.ts';
import { MM } from './looks.ts';
import * as shapes from './shapes.ts';

/** From its jack outwards, in units: how long it is, how wide, and how far it stays away from the jack. */
export const PACK = { long: 80, wide: 36, gap: 8, glass: [25, 77] as const, high: 25 };

const solid = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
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
  // The collar, and the tip that goes into the jack.
  plug([[0, 0], [5.6, 0], [6.4, 0.6], [6.4, 3.4], [5.4, 4], [0, 4]], m.nickel, 0.5);
  plug([[3.1, 0], [3.1, 17], [2.3, 18.4], [2.9, 20], [2.9, 21], [0.9, 24], [0, 24.2]], m.gold, -2.5);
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
