/* The floor unit: a workspace of its own behind a screen. It is modelled part by part on photographs of a real Pod Go
   (356 x 225 x 95 mm): an almost level upper deck with the screen, five knobs under it and two encoders between keys; a
   footswitch deck whose round back edge stands above that and which falls to the player; a treadle that gets narrow
   beside the footswitches; and every jack in the back. */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Form, Gear, Seat } from './gear.ts';
import { MM, type Rgb } from './looks.ts';
import * as shapes from './shapes.ts';

export const UNIT = {
  w: 700,
  h: 440,
  /** The glass, as large as the real one. */
  screen: { x: 97, y: 27, w: 188, h: 106 },
  /** Here the upper deck ends, below the round back edge of the footswitch deck. */
  ridge: 207,
  /** The box around the treadle. */
  pedal: { x: 620, y: 268, w: 152, h: 336 },
};
const Z = (y: number) => y * MM;
/** A plane that falls to the front: from this place and height to that one, in units and millimetres. */
interface Slope {
  from: [number, number];
  to: [number, number];
}
/** The upper deck is almost level. The footswitch deck begins higher than that, and falls to the player. */
const UPPER: Slope = { from: [6, 48.4], to: [200, 47] };
const LOWER: Slope = { from: [226, 57], to: [424, 33.5] };
const highAt = ({ from, to }: Slope, y: number) => from[1] + ((to[1] - from[1]) * (y - from[0])) / (to[0] - from[0]);
const tiltOf = ({ from, to }: Slope) => Math.atan2(from[1] - to[1], Z(to[0] - from[0]));
/** The glass lies flush in the upper deck. */
const GLASS = 48.8;
/** The upper edge of the back panel, below where the case gets round. */
const EDGE = 46;
/** The top of the treadle in its middle, and how far it leans to the player half way through its travel. */
const TREAD = { high: 69, tilt: 0.13 };
/** The treadle from above, in units from the unit's upper left: wide at the toe, narrow beside the footswitches. */
const SOLE: [number, number][] = [[546, 100], [696, 100], [693, 436], [578, 436], [580, 247], [544, 209]];

/** How high the face lies at a place, and how far it leans towards the player. */
export function unitAt(x: number, y: number): Seat {
  const { screen: s, ridge, pedal } = UNIT;
  if (x > (y > 228 ? 578 : 544) && y > 100) return { high: TREAD.high + (pedal.y - y) * MM * Math.sin(TREAD.tilt), tilt: TREAD.tilt };
  if (x > s.x - 4 && x < s.x + s.w + 4 && y > s.y - 4 && y < s.y + s.h + 4) return { high: GLASS, tilt: 0 };
  const slope = y < ridge ? UPPER : LOWER;
  return { high: highAt(slope, y), tilt: tiltOf(slope) };
}

const solid = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
/** The outline of a side, in units from the back and millimetres of height, pulled to the right and rounded at both ends. */
function slice(line: THREE.Vector2[], x0: number, x1: number, edge: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(line.map((p) => new THREE.Vector2(-Z(p.x), p.y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: Z(x1 - x0) - 2 * edge, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: 4 });
  g.translate(0, 0, edge);
  g.rotateY(Math.PI / 2);
  g.translate(Z(x0), 0, 0);
  return toCreasedNormals(g, 0.6);
}
/** Lies on the face around this depth of a slope. */
function laid<T extends THREE.Object3D>(one: T, slope: Slope, x: number, y: number, up = 0): T {
  const tilt = tiltOf(slope);
  one.position.set(Z(x), highAt(slope, y) + Math.cos(tilt) * up, Z(y) + Math.sin(tilt) * up);
  one.rotation.x = tilt;
  return one;
}
const lathe = (points: [number, number][], steps = 48) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), steps);

type Line = [number, number][];
/** The same outline, this much further in. Its points go clockwise as seen from above. */
function inset(line: Line, by: number): Line {
  return line.map((p, i) => {
    const [a, b] = [line[(i + line.length - 1) % line.length]!, line[(i + 1) % line.length]!];
    const way = (q: [number, number], r: [number, number]): [number, number] => {
      const far = Math.hypot(r[0] - q[0], r[1] - q[1]);
      return [(r[0] - q[0]) / far, (r[1] - q[1]) / far];
    };
    const [u, v] = [way(a, p), way(p, b)];
    const k = by / (1 + u[0] * v[0] + u[1] * v[1]);
    return [p[0] - (u[1] + v[1]) * k, p[1] + (u[0] + v[0]) * k];
  });
}
/** An outline with round corners, in millimetres around the middle of the treadle. */
function rounded(line: Line, r: number): THREE.Vector2[] {
  const mid = UNIT.pedal;
  const at = ([x, y]: [number, number]) => new THREE.Vector2(Z(x - mid.x), -Z(y - mid.y));
  const path = new THREE.Path();
  line.forEach((p, i) => {
    const [q, a, b] = [at(p), at(line[(i + line.length - 1) % line.length]!), at(line[(i + 1) % line.length]!)];
    const [from, to] = [a, b].map((o) => q.clone().add(o.clone().sub(q).setLength(Math.min(r, o.distanceTo(q) / 2.1))));
    if (i) path.lineTo(from!.x, from!.y);
    else path.moveTo(from!.x, from!.y);
    path.quadraticCurveTo(q.x, q.y, to!.x, to!.y);
  });
  path.closePath();
  return path.getPoints(6);
}
/** Such an outline as a plate between two heights, with an opening if there is one. */
function plate(line: Line, r: number, from: number, to: number, edge: number, open?: Line): THREE.BufferGeometry {
  const shape = new THREE.Shape(rounded(line, r));
  if (open) shape.holes = [new THREE.Path(rounded(open, Math.max(0.4, r - 1)).reverse())];
  const g = new THREE.ExtrudeGeometry(shape, { depth: to - from - 2 * edge, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: 3 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, from + edge, 0);
  return toCreasedNormals(g, edge > 0.3 ? 0.6 : 0.2);
}
/** How far the treadle leans to each side. */
export const ROCK = 0.075;
/** The plate that a foot stands on: a deep black frame with a bright edge, and eight fields of rubber in it that get
    longer towards the toe. What is white in it takes the colour of the case. */
export function treadle(): THREE.Group & { moving: THREE.Object3D } {
  const m = shapes.materials();
  const all = new THREE.Group();
  const rock = new THREE.Group();
  const bright = new THREE.MeshStandardMaterial({ color: '#e9edf0', roughness: 0.3, metalness: 0.75 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#25282b', roughness: 0.62 });
  rock.add(
    solid(plate(SOLE, 3.4, -13, -0.5, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, metalness: 0.2 })),
    solid(plate(inset(SOLE, 0.6), 3.2, -1, 0.3, 0.25, inset(SOLE, 4)), bright),
    solid(plate(inset(SOLE, 4), 2.4, -1, -0.3, 0.1), m.recess),
  );
  const rows = [106, 164, 221, 268, 313, 354, 390, 412, 431];
  const [right, wide, narrow] = [689, 551, 586];
  for (let i = 0; i + 1 < rows.length; i++) {
    const [a, b] = [rows[i]! + 1.4, rows[i + 1]! - 1.4];
    // The third field is the one where the treadle gets narrow.
    const left = (y: number) => (y < 211 ? wide : y > 248 ? narrow : wide + ((y - 211) * (narrow - wide)) / 37);
    const field: Line = [[left(a), a], [right, a], [right, b], [left(b), b]];
    for (const bend of [248, 211]) if (a < bend && b > bend) field.push([left(bend), bend]);
    rock.add(solid(plate(field, 1.2, -0.6, 0.5, 0.3), rubber));
    rock.add(solid(plate(inset(field, 3), 1, 0.2, 0.95, 0.3), rubber));
  }
  // The bolt that sets how hard it goes, and what it stands on.
  rock.add(solid(new THREE.CylinderGeometry(3, 3, 1.4, 20).rotateZ(Math.PI / 2), m.nickel, Z(694 - UNIT.pedal.x), -8, Z(100)));
  const one = shapes.merged(rock);
  all.add(one);
  return Object.assign(all, { moving: one });
}
/** A tall fluted knob in glossy black, with a white line. */
export function podKnob(): THREE.Group & { moving?: THREE.Object3D } {
  const knob = shapes.pointerKnob(10) as THREE.Group & { moving?: THREE.Object3D };
  for (const child of knob.children) child.scale.y *= 1.55;
  return knob;
}
/** A black key beside an encoder. It has its word on it. */
export function podKey(): THREE.Group {
  const all = new THREE.Group();
  all.add(solid(shapes.slab(17.6, 16, 0.5, 2, 0.15), shapes.materials().recess));
  all.add(solid(shapes.slab(16.6, 15, 2.4, 1.8, 0.7, [], 3), new THREE.MeshStandardMaterial({ color: '#16181a', roughness: 0.4 })));
  return all;
}
/** A small light in the deck. */
export function led(): THREE.Group {
  const all = new THREE.Group();
  all.add(new THREE.Mesh(shapes.slab(5, 1.7, 0.4, 0.8, 0.1), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })));
  return all;
}
/** A footswitch: a neck, and a round polished cap on it that is a little wider than high. */
export function stomp(): THREE.Group {
  const m = shapes.materials();
  const all = new THREE.Group();
  all.add(
    solid(lathe([[4, 1], [4, 9.6]]), m.chrome),
    solid(lathe([[0, 9], [4.7, 9], [5.4, 9.8], [5.5, 15.6], [5, 16.6], [4, 17], [0, 17.1]]), m.chrome),
  );
  return shapes.merged(all) as THREE.Group;
}
/** The clear collar of a footswitch, with light in it: a wide foot, and a smaller ring on that. */
export function collar(): THREE.Group {
  const all = new THREE.Group();
  const ring = lathe([[8.1, 0], [8.1, 2.2], [7.7, 2.7], [6.7, 2.8], [6.6, 2.81], [6.5, 5], [6.1, 5.4], [3.8, 5.4]], 44);
  // It is brightest at its foot, where the light is.
  const at = ring.getAttribute('position') as THREE.BufferAttribute;
  const shade = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) shade.fill(at.getY(i) < 2.805 ? 1 : 0.66, i * 3, i * 3 + 3);
  ring.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  all.add(new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true, toneMapped: false })));
  return all;
}
/** The light that such a collar throws on the deck. */
export function shine(): THREE.Group {
  const all = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const pen = c.getContext('2d')!;
  const g = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgb(255 255 255 / .75)');
  g.addColorStop(0.4, 'rgb(255 255 255 / .34)');
  g.addColorStop(1, 'rgb(255 255 255 / 0)');
  pen.fillStyle = g;
  pen.fillRect(0, 0, 64, 64);
  const lies = new THREE.PlaneGeometry(32, 32);
  lies.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(lies, new THREE.MeshBasicMaterial({ color: '#ffffff', map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
  mesh.position.y = 1.2;
  mesh.renderOrder = 3;
  all.add(mesh);
  return all;
}

const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;
/** Everything that stands still. */
export function unitBody(g: Gear, skin: THREE.Material): THREE.Object3D {
  const m = shapes.materials();
  const w = g.w * MM;
  const h = g.h * MM;
  const still = new THREE.Group();
  const { screen } = UNIT;

  // The upper part: an almost level deck, with the back panel folded down from it.
  const back0 = new THREE.Path();
  back0.moveTo(0.5, 37);
  back0.lineTo(0, 46);
  back0.quadraticCurveTo(0, 48.5, 5, 48.4);
  back0.lineTo(UPPER.to[0], UPPER.to[1]);
  back0.lineTo(232, 46.8);
  back0.lineTo(232, 37);
  still.add(solid(slice(back0.getPoints(8), 7, 693, 0.7), skin));
  // Its lower half is narrower, so the feet stand free below the corners.
  const panel = new THREE.Shape([[7, 38], [693, 38], [640, 7], [60, 7]].map(([x, y]) => new THREE.Vector2(Z(x!), y)));
  const lower = new THREE.ExtrudeGeometry(panel, { depth: Z(206), bevelEnabled: false });
  lower.translate(0, 0, 0.3);
  still.add(solid(lower, skin));
  // The footswitch deck: a folded sheet with a round back edge that stands above the upper deck, and a cheek at each end.
  const fold = (down: number) => {
    const side = new THREE.Path();
    side.moveTo(210, 30);
    side.lineTo(209, 50 - down);
    side.bezierCurveTo(209, 57 - down, 214, 59.6 - down, 226, 57 - down);
    side.lineTo(LOWER.to[0], LOWER.to[1] - down);
    side.bezierCurveTo(434, 32.2 - down, 440, 29 - down, 440, 24 - down);
    side.lineTo(439, 9);
    side.lineTo(424, 8);
    return side.getPoints(10);
  };
  still.add(solid(slice(fold(0), 5, 695, 0.6), skin));
  for (const x of [0, 694]) still.add(solid(slice(fold(1), x, x + 6, 0.8), skin));
  for (const [x, y, r, top] of [[34, 34, 12, 40], [666, 34, 12, 40], [34, 410, 7, 12], [666, 410, 7, 12]] as const) still.add(solid(lathe([[r, 0], [r, 5], [r - 0.6, 5.4], [r - 0.4, top]], 32), m.rubber, Z(x), 0, Z(y)));
  // What carries the treadle.
  still.add(solid(new THREE.BoxGeometry(Z(70), 30, Z(60)), m.body, Z(640), 42, Z(300)));

  // The glass lies in the deck, in a thin black frame.
  const [sx, sy] = [Z(screen.x + screen.w / 2), Z(screen.y + screen.h / 2)];
  still.add(solid(shapes.slab(Z(screen.w) + 2.6, Z(screen.h) + 2.6, GLASS - 44, 0.8, 0.2), m.gloss, sx, 44, sy));
  // What is in the back beside the jacks.
  const behind = (x: number, wide: number, tall: number, material: THREE.Material, out: number) => still.add(solid(new THREE.BoxGeometry(wide, tall, out), material, x * MM, 17, -out / 2 + 0.6));
  behind(120, 13, 12, m.nickel, 1.6);
  behind(120, 8.6, 7.6, m.recess, 1.9);
  behind(90, 9.5, 11, m.recess, 1.5);
  still.add(solid(new THREE.CylinderGeometry(1.1, 1.1, 1.4, 14).rotateX(Math.PI / 2), m.nickel, 90 * MM, 17, -1.2));
  behind(60, 10, 16, m.recess, 1.4);
  behind(60, 6, 11, m.dark, 3);

  const all = new THREE.Group();
  all.add(...shapes.merged(still).children.slice());

  /** Print on the upper deck, or in the back. Both are in units from the unit's left. */
  const strip = (wide: number, tall: number, draw: (pen: CanvasRenderingContext2D) => void) =>
    shapes.print(wide * MM, tall * MM, (pen: CanvasRenderingContext2D) => {
      pen.scale(MM, MM);
      pen.translate(-wide / 2, -tall / 2);
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      draw(pen);
    }, { sharp: 7 });
  const face = strip(560, UNIT.ridge, (pen) => {
    pen.strokeStyle = pen.fillStyle = css(g.look.ink);
    pen.lineCap = 'round';
    pen.lineWidth = 1.1;
    const lines = (...all: Line[]) => {
      for (const line of all) {
        pen.beginPath();
        line.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
        pen.stroke();
      }
    };
    const text = (what: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center') => {
      pen.font = `600 ${size}px "LivePatch Inter", sans-serif`;
      pen.textAlign = align;
      pen.fillText(what, x, y);
    };
    lines([[291, 81], [407, 81]]);
    // What two keys do together is written in a bracket below them.
    for (const [y, half] of [[72, 10], [135, 10]] as const) {
      lines([[334, y - 5], [337, y], [365 - half - 2, y]], [[365 + half + 2, y], [393, y], [396, y - 5]]);
    }
    text('SAVE', 365, 72, 6.4);
    // Louder to the right.
    pen.beginPath();
    pen.moveTo(453, 82);
    pen.lineTo(466, 77);
    pen.lineTo(466, 82);
    pen.fill();
    text('WAH', 448, 110, 6.2, 'right');
    text('EXP 1', 470, 110, 6.2, 'left');
    text('VOL', 448, 123, 6.2, 'right');
    text('EXP 2', 470, 123, 6.2, 'left');
  });
  laid(face, UPPER, 280, UNIT.ridge / 2, 0.12);
  const tall = 112;
  const back = strip(g.w, tall, (pen) => {
    // Its lower edge is the edge of the deck, and it is read by somebody who leans over the unit.
    const foot = tall - (EDGE - 17) / MM;
    const text = (what: string, x: number, y: number, size: number, most = 38) => {
      pen.font = `700 ${size}px "LivePatch Inter", sans-serif`;
      pen.fillText(what, x, y, most);
    };
    pen.fillStyle = css(g.look.soft);
    text('USB', 120, foot + 26, 8);
    text('DC IN', 90, foot + 26, 8);
    text('POWER', 60, foot + 26, 8);
    for (const s of g.sockets) {
      pen.fillStyle = css(s.color ?? g.look.ink);
      pen.globalAlpha = s.free ? 0.5 : 1;
      text((s.title ?? '').toUpperCase(), s.x, foot + 26, 8.5);
      pen.beginPath();
      const [y, k] = [foot + 35, s.output ? -4 : 4];
      pen.moveTo(s.x, y + k);
      pen.lineTo(s.x - 4.4, y - k);
      pen.lineTo(s.x + 4.4, y - k);
      pen.fill();
      pen.globalAlpha = 1;
    }
  });
  back.rotation.x = -Math.PI / 2;
  back.position.set(Z(g.w / 2), EDGE - (tall / 2) * MM, -0.1);
  const ground = shapes.dim(w + 70, h + 70, (pen: CanvasRenderingContext2D) => shapes.halo(pen, w - 4, h - 4, 12, 0.85));
  ground.position.set(w / 2, 0.05, h / 2);
  /** Dimness on a deck: below what stands on it, and in the fold between the decks. */
  const dim = (slope: Slope, y0: number, y1: number, draw: (pen: CanvasRenderingContext2D) => void) =>
    laid(shapes.dim(Z(g.w), Z(y1 - y0), (pen: CanvasRenderingContext2D) => {
      pen.scale(MM, MM);
      pen.translate(-g.w / 2, -(y0 + y1) / 2);
      draw(pen);
    }), slope, g.w / 2, (y0 + y1) / 2, 0.06);
  const under = dim(UPPER, 6, 208, (pen) => {
    const fold = pen.createLinearGradient(0, 184, 0, 208);
    fold.addColorStop(0, 'rgb(0 0 0 / 0)');
    fold.addColorStop(1, 'rgb(0 0 0 / 0.75)');
    pen.fillStyle = fold;
    pen.fillRect(8, 184, g.w - 16, 24);
    for (const c of g.controls) if (c.type === 'knob') shapes.blob(pen, c.x + 1, c.y + 2, c.r * 1.6, 0.8);
    shapes.blob(pen, 620, 170, 110, 0.6);
  });
  const below = dim(LOWER, 226, 424, (pen) => {
    for (const c of g.controls) if (c.type === 'foot') shapes.blob(pen, c.x + 2, c.y + 3, 26, 0.6);
    const near = pen.createLinearGradient(560, 0, 600, 0);
    near.addColorStop(0, 'rgb(0 0 0 / 0)');
    near.addColorStop(1, 'rgb(0 0 0 / 0.6)');
    pen.fillStyle = near;
    pen.fillRect(560, 232, 134, 192);
  });
  all.add(ground, under, below, face, back);
  return all;
}

/** The way in or out of a unit, seen from inside: a ring in the mat with light in it. */
export const PORTAL = { size: 120, high: 20 };
export function portalBody(g: Gear): THREE.Object3D {
  const m = shapes.materials();
  const mid = (PORTAL.size / 2) * MM;
  const still = new THREE.Group();
  const ring = new THREE.LatheGeometry([[17.5, 0], [17.5, 13], [19, 17.5], [21, 19.6], [23.5, 20], [26.5, 19.2], [28.6, 16.6], [29.4, 12], [29.6, 1.4], [28.6, 0]].reverse().map(([r, y]) => new THREE.Vector2(r!, y!)), 72);
  still.add(solid(ring, m.plate, mid, 0, mid));
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    still.add(solid(new THREE.CylinderGeometry(1.5, 1.5, 1, 6), m.chrome, mid + Math.cos(a) * 25.4, 19.7, mid + Math.sin(a) * 25.4));
  }
  const s = g.sockets[0];
  if (s) {
    // The jack sits in a block on the ring. Bare, it hangs off the round side, with a shadow of its own beside the ring's.
    const block = shapes.slab(12.4, 21, 23.5, 3, 1.4);
    still.add(solid(block, m.plate, mid + s.dx * 24.5, 0, mid));
  }
  const all = new THREE.Group();
  all.add(...shapes.merged(still).children.slice());
  const color = css(s?.color ?? g.look.cable);
  // It closes the ring, so that the tip of a plug is under it.
  const light = shapes.print(38, 38, (pen: CanvasRenderingContext2D) => {
    // Rings that run into the depth, or out of it.
    pen.fillStyle = '#04060a';
    pen.beginPath();
    pen.arc(0, 0, 18.4, 0, 7);
    pen.fill();
    pen.strokeStyle = color;
    for (let i = 0; i < 7; i++) {
      const r = 17.6 * 0.72 ** i;
      pen.globalAlpha = s?.output ? 0.95 - i * 0.11 : 0.28 + i * 0.1;
      pen.lineWidth = 1.7 * 0.78 ** i;
      pen.beginPath();
      pen.arc(0, 0, r, 0, 7);
      pen.stroke();
    }
    const glow = pen.createRadialGradient(0, 0, 0, 0, 0, 18.4);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgb(0 0 0 / 0)');
    pen.globalAlpha = 0.5;
    pen.fillStyle = glow;
    pen.beginPath();
    pen.arc(0, 0, 18.4, 0, 7);
    pen.fill();
  }, { lit: true });
  light.position.set(mid, 20.4, mid);
  const ground = shapes.dim(80, 80, (pen: CanvasRenderingContext2D) => {
    // Only close around the ring: the lamp's own shadow does the rest.
    const near = pen.createRadialGradient(0, 0, 27, 0, 0, 38);
    near.addColorStop(0, 'rgb(0 0 0 / 0.75)');
    near.addColorStop(0.4, 'rgb(0 0 0 / 0.28)');
    near.addColorStop(1, 'rgb(0 0 0 / 0)');
    pen.fillStyle = near;
    pen.fillRect(-40, -40, 80, 80);
  });
  ground.position.set(mid, 0.05, mid);
  all.add(ground, light);
  return all;
}

export const UNIT_FORM: Form = {
  high: 47,
  tall: 57,
  body: unitBody,
  at: (_, x, y) => unitAt(x, y),
  parts: {
    knob: { make: podKnob, most: 200, tinted: false },
    tab: { make: podKey, most: 120, tinted: false },
    led: { make: led, most: 60, tinted: true },
    stomp: { make: stomp, most: 200, tinted: false },
    treadle: { make: treadle, most: 24, tinted: true },
    collar: { make: collar, most: 200, tinted: true },
    shine: { make: shine, most: 200, tinted: true },
  },
};
export const PORTAL_FORM: Form = { high: PORTAL.high, body: portalBody };
