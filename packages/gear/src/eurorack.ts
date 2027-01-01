/* Knobs, buttons and lamps like those on real Eurorack modules. Knobs are made for a radius of 10 mm, and smaller ones
   are the same only smaller, as in `Control`. What is white takes the colour that the control asks for. */
import * as THREE from 'three';
import type { Form } from './gear.ts';
import * as shapes from './shapes.ts';

type Built = THREE.Object3D & { moving?: THREE.Object3D };
const solid = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const lathe = (points: [number, number][], steps = 56) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), steps);
const paint = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
/** `#ffffff` would take the colour. */
const LINE = '#f4f6f6';

/** Something that turns, on the washer that stays. */
function turning(...all: THREE.Object3D[]): Built {
  const cap = new THREE.Group().add(...all);
  const one: Built = new THREE.Group().add(solid(lathe([[0, 0], [8, 0], [8, 0.5], [0, 0.5]]), paint('#0c0d0e', 0.7)), cap);
  one.moving = cap;
  return one;
}
/** Pressed into the side of a cylinder that narrows upwards: `count` flutes, `deep` as a share of the radius. */
function fluted(low: number, high: number, tall: number, count: number, deep: number, y = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, count * 10, 6, true);
  const p = g.attributes['position']!;
  for (let k = 0; k < p.count; k++) {
    const t = p.getY(k) + 0.5;
    const a = Math.atan2(p.getX(k), p.getZ(k));
    const r = (low + (high - low) * t) * (1 - deep * Math.max(0, Math.cos(a * count)) ** 2);
    p.setXYZ(k, Math.sin(a) * r, y + t * tall, Math.cos(a) * r);
  }
  g.computeVertexNormals();
  return g;
}

/** After the Rogan knobs of Mutable Instruments: a soft black skirt with a white line, and a coloured cap. */
function soft(): Built {
  const black = paint('#1d1f21', 0.82);
  return turning(
    solid(lathe([[0, 0.5], [9.7, 0.5], [10, 1], [9.9, 3], [9.1, 4.4], [7.9, 5.4], [7.5, 6.4], [7.2, 13], [6.9, 13.8], [6.2, 14.1], [0, 14.1]]), black),
    solid(lathe([[6.1, 13.9], [6, 14.5], [5.6, 14.75], [0, 14.45]]), paint('#ffffff', 0.5)),
    solid(shapes.slab(1.15, 2.7, 0.5, 0.3, 0.1), paint(LINE, 0.5), 0, 3.5, -8.1),
    solid(new THREE.BoxGeometry(1.1, 8.3, 0.5), paint(LINE, 0.5), 0, 9.6, -7.15),
  );
}
/** After those of Make Noise: black with flutes, and a white top with a black line. */
function ribbed(): Built {
  const black = paint('#17181a', 0.42);
  return turning(
    solid(lathe([[0, 0.5], [9.8, 0.5], [10, 0.9], [9.9, 2.6], [9, 3.6], [0, 3.6]]), black),
    solid(fluted(8.7, 7.9, 11, 12, 0.09, 3), black),
    solid(lathe([[7.9, 13.6], [7.5, 14.5], [6.9, 14.7], [0, 14.7]]), black),
    solid(lathe([[6.6, 14.6], [6.5, 15], [0, 15.1]]), paint('#ffffff', 0.4)),
    solid(new THREE.BoxGeometry(1.3, 0.5, 6.6), black, 0, 15, -3.4),
    solid(shapes.slab(1.3, 1.9, 0.5, 0.3, 0.1), paint(LINE, 0.5), 0, 3.3, -9),
  );
}
/** A small one with a line from its middle to the edge. Its top is white, or whatever is asked for. */
function trim(): Built {
  const black = paint('#1a1b1d', 0.6);
  return turning(
    solid(fluted(10, 9, 15, 18, 0.06, 0.5), black),
    solid(lathe([[9, 15.4], [8.4, 16.3], [0, 16.6]]), black),
    solid(new THREE.BoxGeometry(2.2, 0.7, 8.6), paint('#ffffff', 0.5), 0, 16.4, -4.6),
    solid(new THREE.BoxGeometry(2.2, 12, 0.7), paint('#ffffff', 0.5), 0, 10, -9.1),
  );
}
/** It turns without an end, so nothing on it points anywhere. */
function encoder(): Built {
  const black = paint('#1b1c1e', 0.66);
  return turning(
    solid(lathe([[0, 0.5], [9.8, 0.5], [10, 1], [9.8, 2.4], [0, 2.4]]), black),
    solid(fluted(9.4, 8.9, 11, 24, 0.06, 2), black),
    solid(lathe([[8.9, 12.8], [8.4, 13.9], [7.4, 14.2], [0, 14.2]]), black),
    solid(lathe([[7.3, 14], [7.1, 14.7], [6.4, 15], [0, 14.6]]), paint('#ffffff', 0.38)),
  );
}

const ring = () => solid(lathe([[3.9, 0], [3.9, 0.9], [3.4, 1.3], [2.95, 1.2], [2.9, 0]], 36), shapes.materials().nickel);
/** A round button in a metal ring. */
const button = () => new THREE.Group().add(ring(), solid(lathe([[2.75, 0], [2.75, 2.6], [2.4, 3.1], [0, 3.3]], 36), paint('#ffffff', 0.5)));
/** A large one of rubber, without a ring. */
const pad = () => new THREE.Group().add(solid(lathe([[5.6, 0], [5.5, 0.4], [0, 0.4]], 44), paint('#0c0d0e', 0.7)), solid(lathe([[4.9, 0.2], [4.9, 2.6], [4.3, 3.4], [0, 3.7]], 44), paint('#ffffff', 0.58)));
/** A lamp of 3 mm. It is as dark as its colour, and what shines is drawn over it. */
const lens = () => new THREE.Group().add(solid(lathe([[1.55, 0], [1.5, 0.7], [1.05, 1.35], [0, 1.6]], 24), paint('#ffffff', 0.18)));
/** A slide switch: its handle is in front, or at the back. */
const slide = (side: number) => () => new THREE.Group().add(
  solid(shapes.slab(4.6, 9.4, 0.5, 0.6, 0.15), paint('#0c0d0e', 0.7)),
  solid(new THREE.BoxGeometry(2.9, 2.6, 3.4), paint('#26282b', 0.6), 0, 1.6, side * 2),
  solid(new THREE.BoxGeometry(2.9, 0.1, 0.5), paint(LINE, 0.6), 0, 2.95, side * 2),
);

export const EURORACK: NonNullable<Form['parts']> = {
  soft: { make: soft, most: 200, tinted: true },
  ribbed: { make: ribbed, most: 120, tinted: true },
  trim: { make: trim, most: 200, tinted: true },
  encoder: { make: encoder, most: 40, tinted: true },
  button: { make: button, most: 160, tinted: true },
  pad: { make: pad, most: 60, tinted: true },
  lens: { make: lens, most: 600, tinted: true },
  slideUp: { make: slide(-1), most: 40, tinted: false },
  slideDown: { make: slide(1), most: 40, tinted: false },
  // Something to press that one does not see, such as half of a screen.
  bare: { make: () => new THREE.Group(), most: 200, tinted: false },
};
