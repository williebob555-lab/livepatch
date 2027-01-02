/* The gear in 3D, seen straight on. Parts that repeat are drawn together, and nothing is drawn again that did not
   change: a resting picture is kept and used again while only cables or levels move. */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Gear, Plug } from './gear.ts';
import { formOf, FORMS, JACK, ROUND, seatOf, TAB } from './gear.ts';
import { coated } from './console.ts';
import { blend, inkOn, MM, rgb, STACK, TEE, type Look, type Rgb } from './looks.ts';
import * as shapes from './shapes.ts';
import { COLLAR, isSquare, SIGNAL, TAG } from './signals.ts';
import { ROCK } from './unit.ts';

/** How far away the camera stands, and how far it sees, in millimetres. */
const [AWAY, FAR] = [1500, 4000];
/** How far up gear in the hand hangs, in millimetres. */
export const RAISED = 14;
export interface View {
  x: number;
  y: number;
  /** Pixels per unit. */
  scale: number;
  /** How far the camera leans, in radians. It leans to the front, or to the back when negative.
      Jacks and cables stay where they are, and what is higher moves up, by `lift`. */
  lean?: number;
}
/** What stands highest at each pixel of a picture from a leaning camera, as the depth that `SIGHT` reads. */
export interface Sight {
  depth: WebGLTexture;
  lean: number;
}
/** For shaders that draw flat things over the gear: whether something taller stands in front of a place this high, in
    millimetres. `lean` is the sine and cosine, half the height of the picture in millimetres, and whether it leans. */
export const SIGHT = `uniform highp sampler2D sight; uniform vec4 lean;
bool behind(float high){ if (lean.w < .5) return false; ivec2 all = textureSize(sight, 0);
  float d = 1. + texelFetch(sight, ivec2(gl_FragCoord.xy), 0).r * ${FAR - 1}., down = (1. - gl_FragCoord.y / float(all.y) * 2.) * lean.z;
  return ${JACK}. + (${AWAY}. - down * lean.x - d) * lean.y > high + 1.5; }`;
interface Place {
  x: number;
  y: number;
  z: number;
  turn?: number;
  /** Leans to the front, in radians. */
  tilt?: number;
  size?: number;
  color?: THREE.Color;
  /** For what wears the second colour, see `coated`. */
  coat?: THREE.Color;
  move?: THREE.Matrix4;
  /** Shows its front: what is higher than `from` stands farther back, by `lean`. */
  front?: { lean: number; from: number };
}
type Built = THREE.Object3D & { moving?: THREE.Object3D };

const base = new THREE.Matrix4();
const leaning = new THREE.Matrix4();
const inner = new THREE.Matrix4();
const whole = new THREE.Matrix4();
const scaling = new THREE.Vector3();
const motion = new THREE.Matrix4();
const color = new THREE.Color();
const second = new THREE.Color();
const BLACK = rgb('#25282d');
const tint = (c: Rgb) => color.setRGB(...c, THREE.SRGBColorSpace);

/** Many of one part, each with its own place, turn, size, and colour for what is white in it. */
class Lot {
  readonly group = new THREE.Group();
  private count = 0;
  private readonly rest?: THREE.Matrix4;
  private readonly parts: { mesh: THREE.InstancedMesh; moves: boolean; tinted: boolean; coated: boolean; own: THREE.Matrix4 }[] = [];

  constructor(one: Built, private readonly most: number, tinted = false) {
    one.updateMatrixWorld(true);
    const { moving } = one;
    const home = moving?.matrixWorld.clone().invert();
    this.rest = moving?.matrixWorld.clone();
    one.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      let moves = false;
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === moving) moves = true;
      const coated = o.material.userData.coat === true;
      const white = tinted && !coated && o.material.color?.getHexString() === 'ffffff';
      const mesh = new THREE.InstancedMesh(o.geometry, o.material, most);
      mesh.castShadow = o.castShadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = o.renderOrder;
      if (white || coated) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3).fill(1), 3);
      this.parts.push({ mesh, moves, tinted: white, coated, own: moves && home ? home.clone().multiply(o.matrixWorld) : o.matrixWorld.clone() });
      this.group.add(mesh);
    });
    this.end();
  }
  begin(): void {
    this.count = 0;
  }
  add({ x, y, z, turn = 0, tilt = 0, size = 1, color: c, coat, move, front }: Place): void {
    if (this.count >= this.most) return;
    const i = this.count++;
    base.makeRotationY(turn).scale(scaling.set(size, size, size));
    if (tilt) base.premultiply(leaning.makeRotationX(tilt));
    base.setPosition(x, y, z);
    if (front) base.premultiply(leaning.set(1, 0, 0, 0, 0, 1, 0, 0, 0, -front.lean, 1, front.lean * front.from, 0, 0, 0, 1));
    if (this.rest) {
      inner.copy(base).multiply(this.rest);
      if (move) inner.multiply(move);
    }
    for (const part of this.parts) {
      part.mesh.setMatrixAt(i, whole.multiplyMatrices(part.moves ? inner : base, part.own));
      if (part.tinted && c) part.mesh.setColorAt(i, c);
      if (part.coated && coat) part.mesh.setColorAt(i, coat);
    }
  }
  end(): void {
    this.group.visible = this.count > 0;
    for (const { mesh, tinted, coated } of this.parts) {
      mesh.count = this.count;
      mesh.instanceMatrix.needsUpdate = true;
      if ((tinted || coated) && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

/** Everything of one look: its body is made once, and drawn in one go wherever it stands. */
class Bodies {
  readonly group = new THREE.Group();
  private readonly parts: { mesh: THREE.InstancedMesh; own: THREE.Matrix4 }[] = [];
  private readonly places: [number, number, number][] = [];
  private shown = '';
  private room = 0;

  constructor(private readonly one: THREE.Object3D) {
    one.updateMatrixWorld(true);
  }
  begin(): void {
    this.places.length = 0;
  }
  add(x: number, y: number, z: number): void {
    this.places.push([x, y, z]);
  }
  end(): void {
    const now = this.places.join();
    if (now === this.shown) return;
    this.shown = now;
    if (this.places.length > this.room) this.make(this.places.length);
    for (const { mesh, own } of this.parts) {
      this.places.forEach((at, i) => mesh.setMatrixAt(i, whole.makeTranslation(...at).multiply(own)));
      mesh.count = this.places.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null;
    }
  }
  /** Room for a few more than asked for, so that adding blocks one by one seldom needs new room. */
  private make(count: number): void {
    this.room = count === 1 ? 1 : count + (count >> 1) + 2;
    this.clear();
    this.one.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mesh = new THREE.InstancedMesh(o.geometry, o.material, this.room);
      mesh.castShadow = o.castShadow;
      mesh.receiveShadow = o.receiveShadow;
      mesh.renderOrder = o.renderOrder;
      this.parts.push({ mesh, own: o.matrixWorld.clone() });
      this.group.add(mesh);
    });
  }
  private clear(): void {
    for (const { mesh } of this.parts) mesh.dispose();
    this.parts.length = 0;
    this.group.clear();
  }
  get used(): boolean {
    return this.places.length > 0;
  }
  drop(): void {
    this.clear();
    this.one.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      if (o.material.map) {
        o.material.map.dispose();
        o.material.dispose();
      }
    });
  }
}

const solid = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const turned = (one: THREE.Object3D, axis: 'x' | 'z', angle: number): Built => {
  const all: Built = new THREE.Group();
  one.rotation[axis] = angle;
  all.add(one);
  return all;
};
/** A key: a frame, and a cap whose colour says whether it is on. */
function keyCap(): Built {
  const all: Built = new THREE.Group();
  all.add(solid(shapes.slab(11.4, 9.4, 0.8, 2, 0.35), shapes.materials().recess));
  all.add(solid(shapes.slab(9.8, 7.8, 2.8, 1.5, 0.8), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 })));
  return all;
}
const boxes = new Map<string, THREE.Box3>();
/** The size of a part of a form, or of the usual key. */
function boxOf(g: Gear, model?: string): { box: THREE.Box3; own: boolean } {
  const form = [g.form, ...(g.form === 'pedal' ? ['module'] : [])].find((f) => model && FORMS.get(f)?.parts?.[model]);
  const name = form ? `${form} ${model}` : '';
  let box = boxes.get(name);
  if (!box) boxes.set(name, (box = new THREE.Box3().setFromObject(form ? FORMS.get(form)!.parts![model!]!.make() : keyCap())));
  return { box, own: !!form };
}
/** How far what one can write on stands above the face at this place, in millimetres: a key, or a plate. */
export function standing(g: Gear, x: number, y: number): number {
  let top = 0;
  for (const c of g.controls) {
    if (c.type !== 'key' || Math.abs(x - c.x) > c.r || Math.abs(y - c.y) > c.length / 2) continue;
    const { box, own } = boxOf(g, c.model);
    top = Math.max(top, box.max.y * (own ? (c.scale ?? 1) : (c.r * 2 * MM) / 9.8) - (c.sunk ?? 0));
  }
  for (const q of g.plates ?? []) {
    const { box, own } = boxOf(g, q.model);
    const [dx, dy] = [(x - q.x) * MM, (y - q.y) * MM];
    if (own && dx >= box.min.x && dx <= box.max.x && dy >= box.min.z && dy <= box.max.z) top = Math.max(top, box.max.y);
  }
  return top;
}
/** The bands that say how many channels there are. */
const bands = (wide: number) => Math.max(1, Math.min(3, wide));
/** Travel of a fader in units. */
export const FADER = 118;
const dimmed = (c: Rgb): Rgb => c.map((v) => 0.07 + v * 0.1) as Rgb;
/** A 3.5 mm jack and its plug, against a 6.3 mm one. */
const MINI = STACK.small;
/** A MIDI socket in a face, small enough for the collar around it to show. */
const MINI_MIDI = MINI * 0.82;
/** Only its depth counts. */
const PLAIN = new THREE.MeshBasicMaterial();
const RUBBER = new THREE.Color('#2c3034');

export class Stage {
  readonly gl: WebGL2RenderingContext;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, FAR);
  private readonly lamp: THREE.DirectionalLight;
  private readonly bodies = new Map<string, Bodies>();
  private readonly skins = new Map<string, THREE.Material>();
  private readonly controls: Record<'black' | 'white' | 'fader' | 'key' | 'foot' | 'lamp' | 'socket' | 'mini' | 'collar' | 'square' | 'tab' | 'upright', Lot>;
  /** The parts that forms bring along, by form and name. */
  private readonly own = new Map<string, Lot>();
  /** By the bands on them, and then by the way they turn. */
  private readonly plugged: Record<-1 | 0 | 1, Lot>[];
  /** The heads of plugs that share a jack, by their bands and in a face, and the Y of cables. */
  private readonly shares: { heads: Lot[]; small: Lot; neck: Lot; tees: Record<-1 | 1, Lot> };
  private readonly midi: { socket: Lot; mini: Lot; upright: Lot; plugs: Record<-1 | 0 | 1, Lot> };
  private readonly net: { socket: Lot; plugs: Record<-1 | 0 | 1, Lot> };
  private changed = true;
  private drawn = '';
  private kept = '';
  private plugs_ = '';
  private plugList: Plug[] = [];
  private leaning = 0;
  /** The size of the canvas, shared by all stages on it. */
  private readonly shared: { size: string };
  private cover?: { x: number; z: number; r: number };
  private copy?: { page: WebGLTexture; frame: WebGLFramebuffer; w: number; h: number; show: WebGLProgram; none: WebGLVertexArrayObject };

  private below: THREE.Object3D | null = null;
  /** What everything lies on: the dark mat inside of units, and the blue one everywhere else. */
  lay(dark: boolean): void {
    if (this.below?.userData['dark'] === dark) return;
    if (this.below) this.scene.remove(this.below);
    this.below = mat(dark);
    this.below.userData['dark'] = dark;
    this.scene.add(this.below);
  }
  /** A second stage on the same canvas shares its renderer. */
  constructor(on: HTMLCanvasElement | Stage) {
    const inside = on instanceof Stage;
    this.shared = inside ? on.shared : { size: '' };
    const r = (this.renderer = inside ? on.renderer : new THREE.WebGLRenderer({ canvas: on, antialias: true, powerPreference: 'low-power' }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    this.gl = r.getContext() as WebGL2RenderingContext;
    this.lamp = shapes.light(r, this.scene);
    this.lay(inside);
    this.controls = {
      black: new Lot(coated(shapes.pointerKnob(10)), 300, true),
      white: new Lot(shapes.pointerKnob(10), 1),
      fader: new Lot(shapes.fader('#23262a', FADER * MM), 80),
      key: new Lot(keyCap(), 240, true),
      foot: new Lot(shapes.footSwitch(), 60),
      lamp: new Lot(shapes.lamp('#ff9a2e'), 60),
      mini: new Lot(shapes.socket(false), 600),
      collar: new Lot(collar(false), 600, true),
      square: new Lot(collar(true), 600, true),
      tab: new Lot(solid(shapes.slab(11, 13, TAB, 2.6, 0.7), shapes.materials().shell), 300),
      upright: new Lot(shapes.straightPlug('#ffffff', 1), 400, true),
      socket: new Lot(turned(shapes.socket(true), 'z', -Math.PI / 2), 240),
    };
    const angled = (side: -1 | 1, plug: THREE.Object3D) => {
      const one = new THREE.Group();
      plug.rotation.y = (side * Math.PI) / 2;
      one.add(plug);
      return new Lot(turned(one, 'x', Math.PI / 2), 400, true);
    };
    this.plugged = [1, 2, 3].map((wide) => ({ [-1]: angled(-1, shapes.anglePlug('#ffffff', wide)), 0: new Lot(turned(shapes.straightPlug('#ffffff', wide), 'x', Math.PI / 2), 400, true), 1: angled(1, shapes.anglePlug('#ffffff', wide)) }));
    this.midi = {
      socket: new Lot(turned(shapes.midiSocket(), 'z', -Math.PI / 2), 80),
      mini: new Lot(shapes.midiSocket(), 80),
      upright: new Lot(shapes.midiPlug('#ffffff'), 80, true),
      plugs: { [-1]: angled(-1, shapes.midiAnglePlug('#ffffff')), 0: new Lot(turned(shapes.midiPlug('#ffffff'), 'x', Math.PI / 2), 80, true), 1: angled(1, shapes.midiAnglePlug('#ffffff')) },
    };
    const network = (one: THREE.Object3D) => new Lot(turned(one, 'x', Math.PI / 2), 40, true);
    this.net = { socket: new Lot(turned(shapes.netSocket(), 'z', -Math.PI / 2), 80), plugs: { [-1]: network(shapes.netAnglePlug('#ffffff', -1)), 0: network(shapes.netPlug('#ffffff')), 1: network(shapes.netAnglePlug('#ffffff', 1)) } };
    const tee = (side: -1 | 1) => new Lot(shapes.tee('#ffffff', TEE.turn, TEE.leg * MM, side), 200, true);
    this.shares = {
      heads: [1, 2, 3].map((wide) => new Lot(shapes.stackPlug('#ffffff', wide), 300, true)),
      small: new Lot(shapes.stackPlug('#ffffff', 1, true), 300, true),
      neck: new Lot(turned(shapes.stackNeck(STACK.out * MM), 'x', Math.PI / 2), 200),
      tees: { [-1]: tee(-1), 1: tee(1) },
    };
    for (const [form, { parts }] of FORMS) for (const [name, q] of Object.entries(parts ?? {})) this.own.set(`${form} ${name}`, new Lot(q.make(), q.most, q.tinted));
    for (const lot of [...Object.values(this.controls), ...this.own.values(), ...this.plugged.flatMap((q) => Object.values(q)), this.net.socket, ...Object.values(this.net.plugs), this.midi.socket, this.midi.mini, this.midi.upright, ...Object.values(this.midi.plugs), ...this.lotsOfShares()]) this.scene.add(lot.group);
  }

  /** A pedal can have the parts of a synth module, such as piano keys. */
  private readonly model = (g: Gear, name: string) => this.own.get(`${g.form} ${name}`) ?? (g.form === 'pedal' ? this.own.get(`module ${name}`) : undefined);
  /** What is `lifted` is in the hand, and hangs above the others. */
  gear(list: Gear[], lifted: ReadonlySet<string> = new Set()): void {
    const lots = [...Object.values(this.controls), ...this.own.values(), this.net.socket, this.midi.socket, this.midi.mini].filter((lot) => lot !== this.controls.upright);
    for (const lot of lots) lot.begin();
    for (const one of this.bodies.values()) one.begin();
    for (const g of list) {
      const up = lifted.has(g.id) ? RAISED : 0;
      this.body(g).add(g.x * MM, up, g.y * MM);
      const at = (x: number, y: number) => {
        const { high, tilt } = seatOf(g, x, y);
        return { x: (g.x + x) * MM, y: high + up, z: (g.y + y) * MM, tilt };
      };
      for (const q of g.plates ?? []) this.model(g, q.model)?.add({ ...at(q.x, q.y), color: tint(q.color) });
      const coat = second.setRGB(...(g.coat ?? BLACK), THREE.SRGBColorSpace);
      const line = inkOn(g.coat ?? BLACK);
      for (const c of g.controls) {
        const own = c.model ? this.model(g, c.model) : undefined;
        if (c.type === 'knob') {
          (own ?? this.controls.black).add({ ...at(c.x, c.y), size: (c.r * MM) / 10, color: tint(own && c.lit ? c.lit : line), coat, move: motion.makeRotationY(-(c.value * 2 - 1) * shapes.TURN) });
        } else if (c.type === 'fader') {
          if (own) own.add({ ...at(c.x, c.y), move: motion.makeRotationX(c.rock ?? 0).setPosition(0, 0, (0.5 - c.value) * c.length * MM), coat, ...(c.lit ? { color: tint(c.lit) } : {}) });
          else this.controls.fader.add({ ...at(c.x, c.y), move: motion.makeTranslation(0, 0, (0.75 - c.value) * FADER * MM) });
        } else if (c.type === 'key') {
          const seat = at(c.x, c.y);
          (own ?? this.controls.key).add({ ...seat, y: seat.y - (c.sunk ?? 0), size: own ? (c.scale ?? 1) : (c.r * 2 * MM) / 9.8, color: c.value && c.lit ? tint(c.lit) : RUBBER });
        } else if (c.type === 'pedal') {
          this.own.get('unit treadle')?.add({ ...at(c.x, c.y), color: tint(rgb(g.look.body)), move: motion.makeRotationX((0.5 - c.value) * 2 * ROCK) });
        } else if (c.lit) {
          this.own.get('unit stomp')?.add(at(c.x, c.y));
          this.own.get('unit collar')?.add({ ...at(c.x, c.y), color: tint(c.value ? c.lit : dimmed(c.lit)) });
          if (c.value) this.own.get('unit shine')?.add({ ...at(c.x, c.y), color: tint(c.lit) });
        } else {
          this.controls.foot.add(at(c.x, c.y));
          if (c.value) this.controls.lamp.add(at(c.x, c.y - 42));
        }
      }
      for (const s of g.sockets) if (s.tab) this.controls.tab.add({ x: (g.x + s.x) * MM, y: up, z: (g.y + s.y - 3) * MM });
      for (const s of g.sockets) if (s.front && !s.tab && s.carries) this.controls[isSquare(s.carries) ? 'square' : 'collar'].add({ ...at(s.x, s.y), color: tint(blend(SIGNAL[s.carries], [0, 0, 0], 0.24)) });
      for (const s of g.sockets) if (s.front) (s.midi ? this.midi.mini : this.controls.mini).add({ ...at(s.x, s.y), size: s.midi ? MINI_MIDI : MINI });
      else (s.net ? this.net.socket : s.midi ? this.midi.socket : this.controls.socket).add({ x: (g.x + s.x) * MM, y: (s.high ?? JACK) + up, z: (g.y + s.y) * MM, turn: Math.atan2(-s.dy, s.dx) });
    }
    for (const [key, one] of this.bodies) {
      if (one.used) one.end();
      else {
        this.scene.remove(one.group);
        one.drop();
        this.bodies.delete(key);
      }
    }
    for (const lot of lots) lot.end();
    this.changed = true;
  }
  private readonly lotsOfShares = () => [...this.shares.heads, this.shares.small, this.shares.neck, ...Object.values(this.shares.tees)];
  /** Plugs sit exactly where they are told. Nothing pulls them there. */
  plugs(list: Plug[]): void {
    const key = JSON.stringify([list, list.some((p) => p.stack) && this.leaning]);
    if (key === this.plugs_) return;
    this.plugs_ = key;
    this.plugList = list;
    const lots = [this.controls.upright, ...this.plugged.flatMap((q) => Object.values(q)), ...Object.values(this.net.plugs), this.midi.upright, ...Object.values(this.midi.plugs), ...this.lotsOfShares()];
    for (const lot of lots) lot.begin();
    for (const p of list) if (p.tee) this.shares.tees[p.tee.side].add({ x: p.x * MM, y: p.high, z: p.y * MM, turn: Math.atan2(p.dx, p.dy), size: p.tee.thin ? TEE.thin : 1, color: tint(p.color) });
    else if (p.stack) {
      const { level, root } = p.stack;
      // While the camera leans itself, less of it is left to do here.
      const front = { lean: STACK.lean - Math.tan(this.leaning), from: p.front ? p.high : JACK + p.high };
      const place = { front, x: p.x * MM, z: p.y * MM, turn: Math.atan2(p.dx, p.dy), color: tint(p.color) };
      if (p.front) this.shares.small.add({ ...place, y: p.high + level * STACK.high * MINI, size: MINI });
      else this.shares.heads[bands(p.wide) - 1]!.add({ ...place, y: JACK + p.high - STACK.arm + level * STACK.high });
      if (root) this.shares.neck.add({ x: root.x * MM, y: JACK + p.high, z: root.y * MM, turn: Math.atan2(root.dx, root.dy) });
    } else if (p.front) (p.midi ? this.midi.upright : this.controls.upright).add({ x: p.x * MM, y: p.high, z: p.y * MM, size: p.midi ? MINI_MIDI : MINI, color: tint(p.color) });
    else (p.net ? this.net.plugs : p.midi ? this.midi.plugs : this.plugged[bands(p.wide) - 1]!)[p.turn].add({ x: p.x * MM, y: JACK + p.high, z: p.y * MM, turn: Math.atan2(p.dx, p.dy), color: tint(p.color) });
    for (const lot of lots) lot.end();
    this.changed = true;
  }

  private body(g: Gear): Bodies {
    const key = JSON.stringify([g.form, g.round, g.look, g.pack, g.outline, g.sockets.map((s) => ({ ...s, id: 0 })), g.w, g.h, g.rules, g.art, g.plain, g.meters.map((m) => [m.x, m.y, m.w, m.h]), g.panes, g.panel, g.plates?.map((q) => [q.model, q.x, q.y]), g.controls.map((c) => [c.type, c.x, c.y, c.r, c.length, c.model, c.marks])]);
    let one = this.bodies.get(key);
    if (!one) {
      const own = formOf(g).body;
      one = new Bodies(own && !g.outline ? new THREE.Group().add(own(g, this.skin(g.look))) : body(g, this.skin(g.look)));
      this.bodies.set(key, one);
      this.scene.add(one.group);
    }
    return one;
  }
  private skin(look: Look): THREE.Material {
    const name = `${look.body} ${look.metal}`;
    let skin = this.skins.get(name);
    if (!skin) {
      const grain = shapes.grain(70);
      grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
      grain.repeat.set(0.08, 0.08);
      skin = new THREE.MeshStandardMaterial({ color: look.body, roughness: look.metal ? 0.36 : 0.5, metalness: look.metal ? 0.9 : 0.15, normalMap: grain, normalScale: new THREE.Vector2(0.3, 0.3) });
      this.skins.set(name, skin);
    }
    return skin;
  }

  /** Draws only this part of the canvas, in pixels from its upper left. Nothing of it is kept. */
  part(view: View, w: number, h: number, ratio: number, { x, y, w: pw, h: ph }: { x: number; y: number; w: number; h: number }): void {
    const { renderer: r } = this;
    this.kept = this.drawn = '';
    this.straighten(view);
    this.render(view, w, h, ratio, () => {
      r.setScissorTest(true);
      r.setScissor(x / ratio, h - (y + ph) / ratio, pw / ratio, ph / ratio);
    });
  }
  /** Plugs that share a jack lean too, as far as the camera does not. */
  private straighten({ lean = 0 }: View): void {
    if (this.leaning === lean) return;
    this.leaning = lean;
    this.plugs(this.plugList);
  }
  draw(view: View, w: number, h: number, ratio: number): void {
    this.straighten(view);
    const now = [view.x, view.y, view.scale, view.lean ?? 0, w, h, ratio].join();
    if (this.changed || now !== this.drawn) {
      this.drawn = now;
      this.kept = '';
      this.render(view, w, h, ratio);
    } else if (this.kept === now) this.again();
    else {
      // It stands still: keep this picture. Not before, because a copy is not free either.
      this.render(view, w, h, ratio);
      this.keep();
      this.kept = now;
    }
  }
  private target?: THREE.WebGLRenderTarget;
  private seen = false;
  /** What a leaning camera saw in the last picture. Straight from above nothing stands in front of anything. */
  sight({ lean = 0 }: View): Sight | null {
    if (!lean) return null;
    const { renderer: r, gl, scene } = this;
    const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    if (this.target && (this.target.width !== w || this.target.height !== h)) {
      this.target.dispose();
      this.target.depthTexture?.dispose();
      this.target = undefined;
    }
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.seen = false;
    }
    if (!this.seen) {
      this.seen = true;
      r.resetState();
      // Light and shadow, such as the glow of a lamp, hide nothing.
      const airy: THREE.Object3D[] = [];
      scene.traverseVisible((o) => {
        const { material } = o as THREE.Mesh;
        if (material && !Array.isArray(material) && !material.depthWrite) airy.push(o);
      });
      for (const o of airy) o.visible = false;
      scene.overrideMaterial = PLAIN;
      r.setRenderTarget(this.target);
      r.render(scene, this.camera);
      r.setRenderTarget(null);
      scene.overrideMaterial = null;
      for (const o of airy) o.visible = true;
      r.resetState();
    }
    const { __webglTexture: depth } = r.properties.get(this.target.depthTexture!) as { __webglTexture?: WebGLTexture };
    return depth ? { depth, lean } : null;
  }
  private render(view: View, w: number, h: number, ratio: number, limit?: () => void): void {
    const { renderer: r, camera, lamp } = this;
    r.resetState();
    this.seen = false;
    const size = [w, h, ratio].join();
    if (size !== this.shared.size) {
      this.shared.size = size;
      r.setPixelRatio(ratio);
      r.setSize(w, h, false);
    }
    const scale = view.scale / MM;
    const half = { x: w / 2 / scale, z: h / 2 / scale };
    const at = { x: view.x * MM + half.x, z: view.y * MM + half.z };
    // Leaning, the bench is seen shorter, and this much less of it is in the picture: so it stays where it was.
    const lean = view.lean ?? 0;
    const tall = half.z * Math.cos(lean);
    Object.assign(camera, { left: -half.x, right: half.x, top: tall, bottom: -tall });
    camera.updateProjectionMatrix();
    camera.position.set(at.x, JACK + AWAY * Math.cos(lean), at.z + AWAY * Math.sin(lean));
    camera.up.set(0, 0, -1);
    camera.lookAt(at.x, JACK, at.z);
    // The room turns along, or faces would change their colours with what they mirror.
    this.scene.environmentRotation.x = -lean;
    // Shadows cover more than the view, so that moving around seldom needs new ones.
    const need = Math.max(half.x, half.z) + 30;
    const c = this.cover;
    if (!c || need > c.r || need < c.r * 0.42 || Math.abs(at.x - c.x) + half.x > c.r || Math.abs(at.z - c.z) + half.z > c.r) {
      const q = need * 1.35;
      this.cover = { ...at, r: q };
      Object.assign(lamp.shadow.camera, { left: -q, right: q, top: q, bottom: -q });
      lamp.shadow.camera.updateProjectionMatrix();
      lamp.target.position.set(at.x, 0, at.z);
      lamp.position.set(-0.37, 0.776, -0.51).multiplyScalar(700).add(lamp.target.position);
      lamp.shadow.normalBias = 0.1 + q * 0.0008;
      lamp.updateMatrixWorld();
      lamp.target.updateMatrixWorld();
      this.changed = true;
    }
    if (this.changed) r.shadowMap.needsUpdate = true;
    this.changed = false;
    if (limit) limit();
    r.render(this.scene, camera);
    if (limit) r.setScissorTest(false);
    r.resetState();
  }
  private keep(): void {
    const { gl } = this;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    this.copy ??= { page: gl.createTexture(), frame: gl.createFramebuffer(), w: 0, h: 0, show: copier(gl), none: gl.createVertexArray() };
    const c = this.copy;
    if (c.w !== w || c.h !== h) {
      gl.bindTexture(gl.TEXTURE_2D, c.page);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, c.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.page, 0);
      Object.assign(c, { w, h });
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, c.frame);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  private again(): void {
    const { gl, copy } = this;
    if (!copy) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, copy.w, copy.h);
    for (const what of [gl.DEPTH_TEST, gl.CULL_FACE, gl.BLEND, gl.SCISSOR_TEST]) gl.disable(what);
    gl.useProgram(copy.show);
    gl.bindVertexArray(copy.none);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, copy.page);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  close(): void {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

export function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const made = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('The graphics card gave no shader.');
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? '');
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  return made;
}
const copier = (gl: WebGL2RenderingContext) =>
  program(
    gl,
    'void main(){ vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = vec4(p * 4. - 1., 0., 1.); }',
    'uniform sampler2D page; out vec4 o; void main(){ o = texelFetch(page, ivec2(gl_FragCoord.xy), 0); }',
  );

/** The blue cutting mat that everything lies on. Inside of a unit it is dark, like a screen. */
function mat(inside: boolean): THREE.Mesh {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, color: '#ffffff' });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.)).xz;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vSpot;
        float rule(float x, float every, float w) { float d = abs(fract(x / every + .5) - .5) * every, e = fwidth(x) * .75; return smoothstep(w + e, w - e, d) * min(1., w / e); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        { float line = max(rule(vSpot.x, 101.6, .25), rule(vSpot.y, 101.6, .25)); vec2 d = (fract(vSpot / 12.7 + .5) - .5) * 12.7; float e = fwidth(vSpot.x);
          float dots = smoothstep(.6 + e, .6 - e, length(d)) * min(1., .6 / e); diffuseColor.rgb = mix(${inside ? 'vec3(.0065, .0105, .0135), vec3(.022, .066, .074)' : 'vec3(.012, .058, .165), vec3(.05, .15, .34)'}, max(line, dots * .8)); }`,
      );
  };
  m.customProgramCacheKey = () => (inside ? 'inside' : 'bench');
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), m);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}

/** Where the shell of a pedal begins. */
const BASE = 6.2;
/** What a pedal stands on: a plate in its colour with a dark seam above it, and rubber below. */
const footing = (w: number, h: number, skin: THREE.Material) => {
  const { rubber } = shapes.materials();
  return [solid(shapes.slab(w - 0.8, h - 0.8, 2.8, 0.8, 0.3), skin, w / 2, 2, h / 2), solid(shapes.slab(w - 1, h - 1, 1.8, 0.8, 0.1), rubber, w / 2, 4.7, h / 2), solid(shapes.slab(w - 6, h - 6, 3, 2, 0.5), rubber, w / 2, 0, h / 2)];
};

/** A flat collar around a jack in a face, with a dark rim, so that it can be told from any panel. */
function collar(square: boolean): THREE.Group {
  const plate = (half: number, high: number, color: THREE.Material) => {
    const r = half * MM;
    const shape = new THREE.Shape();
    if (square) {
      const c = r * 0.24;
      shape.moveTo(-r + c, -r).lineTo(r - c, -r).quadraticCurveTo(r, -r, r, -r + c).lineTo(r, r - c).quadraticCurveTo(r, r, r - c, r).lineTo(-r + c, r).quadraticCurveTo(-r, r, -r, r - c).lineTo(-r, -r + c).quadraticCurveTo(-r, -r, -r + c, -r);
    } else shape.absarc(0, 0, r, 0, 2 * Math.PI, false);
    shape.holes.push(new THREE.Path().absarc(0, 0, COLLAR.hole * MM, 0, 2 * Math.PI, true));
    const made = new THREE.ExtrudeGeometry(shape, { depth: high, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.15, bevelOffset: -0.15, bevelSegments: 2, curveSegments: 28 });
    made.rotateX(-Math.PI / 2);
    return solid(made, color, 0, 0, 0);
  };
  const edge = square ? COLLAR.edge - 0.6 : COLLAR.edge;
  return new THREE.Group().add(plate(edge + 1.1, 0.12, shapes.materials().rubber), plate(edge, 0.45, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 })));
}

/** What does not move on a piece of gear: its case, the glass of its meters, and its print. */
function body(g: Gear, skin: THREE.Material): THREE.Group {
  const w = g.w * MM;
  const h = g.h * MM;
  const top = formOf(g).high;
  const m = shapes.materials();
  const still = new THREE.Group();
  const all = new THREE.Group();
  if (g.outline) {
    // One solid block, milled along the outline.
    const shape = new THREE.Shape(g.outline.map(([x, y]) => new THREE.Vector2(x * MM, -y * MM)));
    const cut = new THREE.ExtrudeGeometry(shape, { depth: top - 13, bevelEnabled: true, bevelThickness: 5, bevelSize: 4.2, bevelOffset: -4.2, bevelSegments: 7 });
    cut.rotateX(-Math.PI / 2);
    cut.translate(0, 8, 0);
    // Round over the edge, but sharp where the outline has a corner.
    const block = toCreasedNormals(cut, 0.42);
    const foot = new THREE.ExtrudeGeometry(shape, { depth: 1.4, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelOffset: -3.5 });
    foot.rotateX(-Math.PI / 2);
    still.add(solid(block, skin), solid(foot, m.rubber));
    for (const s of g.sockets) {
      if (!s.neck) continue;
      const long = (s.neck + 24) * MM;
      still.add(solid(shapes.slab(s.dx ? long : 19, s.dx ? 19 : long, 21, 1.5, 0.8), skin, s.x * MM - (s.dx * long) / 2, 6.5, s.y * MM - (s.dy * long) / 2));
    }
  } else if (g.form === 'pedal') {
    // Folded aluminium: straight sides, and long round edges above and below.
    const a = h / 2;
    const r = g.round ?? ROUND;
    const side = new THREE.Shape();
    side.moveTo(-a + 0.6, BASE);
    side.lineTo(-a, BASE + 0.7);
    side.lineTo(-a, top - r);
    side.absarc(-a + r, top - r, r, Math.PI, Math.PI / 2, true);
    side.lineTo(a - r, top);
    side.absarc(a - r, top - r, r, Math.PI / 2, 0, true);
    side.lineTo(a, BASE + 0.7);
    side.lineTo(a - 0.6, BASE);
    side.closePath();
    const shell = new THREE.ExtrudeGeometry(side, { depth: w - 1.4, bevelEnabled: true, bevelThickness: 0.7, bevelSize: 0.7, bevelSegments: 3, curveSegments: 14 });
    shell.translate(0, -0.7, -(w - 1.4) / 2);
    shell.rotateY(-Math.PI / 2);
    still.add(solid(shell, skin, w / 2, 0, h / 2), ...footing(w, h, skin));
  } else if (g.form === 'tray') {
    // A drawer: its back edge goes in under the gear that it belongs to, or ends there when it lies above all else.
    const back = g.round === 0 ? 0 : 6;
    still.add(solid(shapes.slab(w - 3, h + back, 5, 2.2, 0.8), skin, w / 2, top - 5, (h - back) / 2), solid(shapes.slab(w - 6, h + back - 2, top - 6, 1.6, 0.4), m.dark, w / 2, 1.4, (h - back) / 2));
  } else if (g.form === 'module') {
    // A thin panel over the case that holds it, screwed to a metal rail at each end. A row of them looks like a rack.
    still.add(solid(shapes.slab(w - 0.2, h - 1.2, top - 9.4, 0.6, 0.3), m.dark, w / 2, 1.4, h / 2), solid(shapes.slab(w - 0.7, h - 0.7, 2.6, 0.5, 0.45), skin, w / 2, top - 2.6, h / 2));
    still.add(solid(shapes.slab(w - 4, h - 4, 2, 0.6, 0.3), m.recess, w / 2, 0, h / 2), solid(new THREE.BoxGeometry(w - 0.4, 5.4, h - 2), m.recess, w / 2, top - 5.4, h / 2));
    for (const z of [2.8, h - 2.8]) for (const y of [top - 7.4, top - 3.9]) still.add(solid(new THREE.BoxGeometry(w - 0.2, 2, 4.6), m.nickel, w / 2, y, z));
    for (const x of w > 45 ? [4.4, w - 4.4] : [w / 2]) {
      for (const y of [2.1, h - 2.1]) {
        still.add(solid(new THREE.CylinderGeometry(1.6, 1.75, 0.9, 24), m.nickel, x, top + 0.4, y));
        const slot = solid(new THREE.BoxGeometry(2.3, 0.1, 0.45), m.recess, x, top + 0.88, y);
        slot.rotation.y = x + y;
        still.add(slot);
      }
    }
  } else {
    still.add(solid(shapes.slab(w - 5, h - 5, top - 6, 3, 1), m.body, w / 2, 2, h / 2), solid(shapes.slab(w, h, 4, 3, 1), skin, w / 2, top - 4, h / 2), solid(shapes.slab(w - 12, h - 12, 3, 3, 0.5), m.rubber, w / 2, 0, h / 2));
    // Air goes through slots in the front and the back.
    const count = Math.floor((w - 24) / 9);
    for (let i = 0; i < count; i++) for (const z of [2.4, h - 2.4]) still.add(solid(shapes.slab(5.6, 0.5, 9, 0.2, 0.05), m.recess, w / 2 + (i - (count - 1) / 2) * 9, 9, z));
  }
  // A screen lies deep in a frame that stands up from the case.
  const rim = g.form === 'module' ? 1.9 : 2.6; // A module has its name right behind it.
  for (const q of g.panes ?? []) {
    const [pw, ph, x, y] = [q.w * MM, q.h * MM, (q.x + q.w / 2) * MM, (q.y + q.h / 2) * MM];
    still.add(solid(shapes.slab(pw + 1, ph + 1, 0.4, 1, 0.1), m.gloss, x, top - 0.1, y), solid(shapes.slab(pw + 5, ph + 5, rim, 2.6, 0.9, [shapes.hole(0, 0, pw + 1.8, ph + 1.8, 1.8)] as never[], 3), m.dark, x, top - 0.1, y));
  }
  const framed = (q: { x: number; y: number }) => g.panes?.some((f) => q.x >= f.x && q.y >= f.y && q.x < f.x + f.w && q.y < f.y + f.h);
  for (const q of g.meters) if (!framed(q)) still.add(solid(shapes.slab((q.w + 8) * MM, (q.h + 8) * MM, 0.7, 1.4, 0.3), m.gloss, (q.x + q.w / 2) * MM, top - 0.1, (q.y + q.h / 2) * MM));
  all.add(...shapes.merged(still).children.slice());

  const pen0 = (pen: CanvasRenderingContext2D) => {
    pen.scale(MM, MM);
    pen.translate(-g.w / 2, -g.h / 2);
  };
  const ink = g.look.ink.map((v) => Math.round(v * 255)).join(' ');
  const print = shapes.print(
    w,
    h,
    (pen: CanvasRenderingContext2D) => {
      pen0(pen);
      pen.lineCap = 'round';
      pen.strokeStyle = pen.fillStyle = `rgb(${ink})`;
      const line = (x0: number, y0: number, x1: number, y1: number, wide: number) => {
        pen.lineWidth = wide;
        pen.beginPath();
        pen.moveTo(x0, y0);
        pen.lineTo(x1, y1);
        pen.stroke();
      };
      for (const a of g.art ?? []) {
        pen.strokeStyle = pen.fillStyle = a.color ? `rgb(${a.color.map((v) => Math.round(v * 255)).join(' ')})` : `rgb(${ink})`;
        pen.lineWidth = a.wide ?? 0;
        pen.setLineDash(a.dots ? [0, (a.wide ?? 1) * 2.4] : []);
        pen.beginPath();
        if ('line' in a) a.line.forEach(([x, y]) => pen.lineTo(x, y));
        else if ('circle' in a) pen.arc(...a.circle, (a.from ?? 0) - Math.PI / 2, (a.to ?? 2 * Math.PI) - Math.PI / 2);
        else pen.roundRect(...a.plate, a.r ?? 0);
        if (a.wide) pen.stroke();
        else pen.fill();
      }
      pen.setLineDash([]);
      pen.strokeStyle = pen.fillStyle = `rgb(${ink})`;
      if (!g.plain) for (const c of g.controls) {
        for (let i = 0; i <= 10; i++) {
          const long = i % 5 === 0;
          if (c.type === 'knob') {
            const a = (i / 5 - 1) * shapes.TURN;
            const r0 = c.r + 4;
            const r1 = r0 + (long ? 5 : 3);
            line(c.x + Math.sin(a) * r0, c.y - Math.cos(a) * r0, c.x + Math.sin(a) * r1, c.y - Math.cos(a) * r1, long ? 1.7 : 1.1);
          } else if (c.type === 'fader') {
            const y = c.y + (0.5 - i / 10) * FADER;
            for (const s of [-1, 1]) line(c.x + s * 9, y, c.x + s * (long ? 17 : 14), y, long ? 1.5 : 1);
          }
        }
      }
      for (const [x0, y0, x1, y1] of g.rules) line(x0, y0, x1, y1, 1);
      // As on Eurorack, outputs stand on a plate of the lettering's colour.
      for (const s of g.sockets) {
        if (!s.front || !s.output || g.plain) continue;
        pen.beginPath();
        pen.roundRect(s.x - 16.5, s.y - 22, 33, 30.5, 4);
        pen.fill();
      }
      for (const s of g.sockets) {
        if (s.front) continue;
        // An arrow at every socket: which way the sound goes. Before it as many bars as the plug has bands.
        const back = 15 + (s.neck ?? 0);
        for (let i = 0; i < (s.wide ? bands(s.wide) : 0); i++) {
          const near = (s.neck ?? 0) + 3.1 + 3.4 * i;
          const [bx, by] = [s.x - s.dx * near, s.y - s.dy * near];
          pen.fillRect(bx - (s.dx ? 0.9 : 5), by - (s.dx ? 5 : 0.9), s.dx ? 1.8 : 10, s.dx ? 10 : 1.8);
        }
        const [ox, oy] = [s.x - s.dx * back, s.y - s.dy * back];
        const k = s.output ? 1 : -1;
        const size = s.carries ? 2.7 : 4;
        const [ux, uy] = [s.dx * k * size, s.dy * k * size];
        if (s.carries) {
          // It is dark, on a tag with the shape and color of what goes through.
          for (const [half, color] of [[TAG + 0.9, [0.05, 0.06, 0.07]], [TAG, SIGNAL[s.carries]]] as [number, Rgb][]) {
            pen.fillStyle = `rgb(${color.map((v) => Math.round(v * 255)).join(' ')})`;
            pen.beginPath();
            pen.roundRect(ox - half, oy - half, 2 * half, 2 * half, isSquare(s.carries) ? 2 : half);
            pen.fill();
          }
          pen.fillStyle = 'rgb(18 20 23)';
        }
        pen.beginPath();
        pen.moveTo(ox + ux, oy + uy);
        pen.lineTo(ox - ux - uy * 1.1, oy - uy + ux * 1.1);
        pen.lineTo(ox - ux + uy * 1.1, oy - uy - ux * 1.1);
        pen.fill();
        pen.fillStyle = `rgb(${ink})`;
      }
    },
    { sharp: 9 },
  );
  print.position.set(w / 2, top + 0.06, h / 2);
  const under = shapes.dim(w, h, (pen: CanvasRenderingContext2D) => {
    pen0(pen);
    for (const c of g.controls) if (c.type === 'knob' || c.type === 'foot') shapes.blob(pen, c.x + 1, c.y + 2, c.r * 1.3, 0.7);
  });
  under.position.set(w / 2, top + 0.03, h / 2);
  const ground = shapes.dim(w + 70, h + 70, (pen: CanvasRenderingContext2D) => {
    if (!g.outline) return shapes.halo(pen, w - 4, h - 4, 10, 0.8);
    pen0(pen);
    pen.shadowColor = 'rgb(0 0 0 / 0.8)';
    pen.shadowBlur = 40;
    pen.beginPath();
    for (const [x, y] of g.outline) pen.lineTo(x, y);
    pen.fill();
  });
  ground.position.set(w / 2, 0.05, h / 2);
  all.add(ground, under, print);
  return all;
}
