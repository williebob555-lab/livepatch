/* The keys of a small keyboard on a synth module. They stand in a dark bed, and one that is held goes down. */
import * as THREE from 'three';
import { EURORACK } from './eurorack.ts';
import { MODULE, type Form } from './gear.ts';
import { MM } from './looks.ts';
import * as shapes from './shapes.ts';

/** Width and length of a white key, of a black one, and of the bed with 15 white keys. */
export const WHITE_KEY = [21.2, 134] as const;
export const BLACK_KEY = [12.6, 82] as const;
export const KEY_BED = [WHITE_KEY[0] * 15 + 5, WHITE_KEY[1] + 5] as const;
/** How far a key goes down, in millimetres. */
export const SINK = 1.7;

const solid = (g: THREE.BufferGeometry, m: THREE.Material, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(0, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const paint = (roughness: number) => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness });
const group = (...all: THREE.Object3D[]) => new THREE.Group().add(...all);

const bed = () => group(solid(shapes.slab(KEY_BED[0] * MM, KEY_BED[1] * MM, 0.5, 1.2, 0.2), shapes.materials().recess));
const white = () => group(solid(shapes.slab(WHITE_KEY[0] * MM - 0.55, WHITE_KEY[1] * MM, 3.8, 0.8, 0.5, [], 3), paint(0.32)));
/** Its top is narrower than its foot, and slopes down at the front. */
function black(): THREE.Object3D {
  const [w, h] = [BLACK_KEY[0] * MM, BLACK_KEY[1] * MM];
  return group(solid(shapes.slab(w, h, 5, 0.7, 0.5), paint(0.5)), solid(shapes.slab(w - 1.5, h - 5, 7, 0.7, 0.6, [], 3), paint(0.36), 0, -2));
}

/** Keys of a calculator stand close together, `wide` of them in the room of one. Width and height of a cap, in units. */
export const PAD_KEY = [33, 27] as const;
const pad = (wide: number) => () => {
  const [w, h] = [(40 * wide - 40 + PAD_KEY[0]) * MM, PAD_KEY[1] * MM];
  return group(solid(shapes.slab(w + 1.6, h + 1.6, 0.8, 2, 0.35), shapes.materials().recess), solid(shapes.slab(w, h, 3.6, 1.7, 1, [], 3), paint(0.5)));
};

export const MODULE_FORM: Form = {
  high: MODULE,
  parts: {
    keyBed: { make: bed, most: 24, tinted: false },
    whiteKey: { make: white, most: 360, tinted: true },
    padKey: { make: pad(1), most: 240, tinted: true },
    widePad: { make: pad(2), most: 24, tinted: true },
    ...EURORACK,
    blackKey: { make: black, most: 240, tinted: true },
  },
};
