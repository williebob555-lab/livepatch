// @ts-nocheck: geometry only, written before the package was TypeScript.
/* Solid parts for gear: materials, light, knobs, sockets and plugs.
   Lengths are millimetres. x runs right, y up off the bench, z down the screen.
   Nothing here knows about patches or sound.

   Modelled on: MOTU 828 (case, sockets), Strymon DIG (case, pointer knobs, footswitch, hex nuts),
   Neutrik NP2X-B (straight plug: 14.5 mm shell, 92 mm long). */
import * as THREE from 'three';

const { Vector2: V2, Vector3: V3 } = THREE;
const canvasOf = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); return c; };
const textureOf = (canvas, { color = true, repeat } = {}) => {
  const t = new THREE.CanvasTexture(canvas); if (color) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); } return t;
};
/** Fine grain as a normal map, tiled. */
export function grain(strength, size = 128, streak = false) {
  const h = new Float32Array(size * size); let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < size; y++) { const row = random(); for (let x = 0; x < size; x++) h[y * size + x] = streak ? row * .8 + random() * .2 : random(); }
  return textureOf(canvasOf(size, size, (pen) => {
    const image = pen.createImageData(size, size), at = (x, y) => h[((y + size) % size) * size + (x + size) % size];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const k = (y * size + x) * 4; image.data[k] = 128 + (at(x - 1, y) - at(x + 1, y)) * strength; image.data[k + 1] = 128 + (at(x, y - 1) - at(x, y + 1)) * strength; image.data[k + 2] = 255; image.data[k + 3] = 255; }
    pen.putImageData(image, 0, 0);
  }), { color: false });
}
const tiled = (texture, repeat) => { const t = texture.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); return t; };

let kit = null;
/** Every material once, shared by all gear. */
export function materials() {
  if (kit) return kit;
  const fine = grain(70), make = (color, roughness, metalness = 0, more = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
  const powder = tiled(fine, .06), sparkle = tiled(fine, .11);
  return kit = {
    plate: make('#1d2229', .52, .25, { normalMap: powder, normalScale: new V2(.35, .35) }),
    body: make('#1b1c1d', .6, .3), recess: make('#0a0b0c', .7), rubber: make('#141516', .78), dark: make('#26282a', .5, .2),
    gloss: make('#08090a', .16), chrome: make('#d9dde1', .14, 1), nickel: make('#b9bec4', .24, 1), gold: make('#e0b04a', .2, 1),
    silver: make('#c4cad0', .3, 1), silverTop: make('#cfd5da', .36, 1), white: make('#f3f4f4', .5), shell: make('#121315', .42, .35, { normalMap: powder, normalScale: new V2(.5, .5) }), brass: make('#b08a3c', .3, 1), pvc: make('#e9ecec', .45),
    anodised: (color) => make(color, .33, .95, { normalMap: sparkle, normalScale: new V2(.3, .3) }),
    plastic: (color) => make(color, .4),
  };
}

/* The lit bench is reflected too, in what does not face up. Without it upright sides are black when the camera leans. It
   comes with the lean, which the view matrix tells, so nothing changes seen from straight above. Low down there is less of
   it, because there the gear stands in its own way. */
const BENCH = `
  float benchLight() {
    float lean = sqrt(max(0., 1. - viewMatrix[1].z * viewMatrix[1].z)), high = cameraPosition.y - dot(viewMatrix[1].xyz, vViewPosition);
    return min(1., lean * 1.8) * mix(.55, 1., smoothstep(-2., 30., high));
  }`;
const pars = THREE.ShaderChunk.envmap_physical_pars_fragment;
const edited = pars
  .replace('vec3 getIBLIrradiance', `${BENCH}\n  vec3 getIBLIrradiance`)
  .replace('return PI * envMapColor.rgb * envMapIntensity;', 'return PI * (envMapColor.rgb * envMapIntensity + vec3(.2, .22, .26) * max(0., .5 - .5 * worldNormal.y) * benchLight());')
  .replace('return envMapColor.rgb * envMapIntensity;', 'return envMapColor.rgb * envMapIntensity + vec3(.46, .48, .52) * smoothstep(.3, -.45, (envMapRotation * reflectVec).y) * max(.1, 1. - 1.1 * reflectVec.x) * benchLight();');
if (edited.split('benchLight()').length !== 4) throw new Error('three.js has changed how it reflects.');
THREE.ShaderChunk.envmap_physical_pars_fragment = edited;

/** One lamp at the upper left that throws the shadows, and a room to be reflected. */
export function light(renderer, scene) {
  const room = new THREE.Scene(), glow = (color, power, w, h, at) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide })); m.position.set(...at); m.lookAt(0, 0, 0); room.add(m); };
  room.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 p; void main() { vec3 d = normalize(p); float up = smoothstep(-.3, 1., d.y); vec3 c = mix(vec3(.035, .04, .05), vec3(.34, .36, .39), up); c *= 1. - .35 * d.x - .3 * d.z; gl_FragColor = vec4(c, 1.); }' })));
  glow('#fff9f2', 15, 7, 3.2, [-5.5, 10, -8]); glow('#dfeaff', 4.5, 2.2, 9, [12, 6, 1]); glow('#ffffff', 2.4, 10, 1.6, [0, 7, 12]);
  const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(room, .015).texture; scene.environmentIntensity = .85; pmrem.dispose();
  const lamp = new THREE.DirectionalLight('#fff9f2', 2.8); lamp.position.set(-.37, .776, -.51).multiplyScalar(700); lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.radius = 3.2; lamp.shadow.normalBias = .25; lamp.shadow.bias = -.0004; Object.assign(lamp.shadow.camera, { left: -270, right: 270, top: 270, bottom: -270, near: 200, far: 1300 });
  scene.add(lamp, lamp.target); return lamp;
}

/* Shapes. */
const lathe = (points, steps = 40) => new THREE.LatheGeometry(points.map(([r, y]) => new V2(Math.max(r, 1e-3), y)), steps);
const mesh = (geometry, material, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m; };
const outline = (w, h, r, shape = new THREE.Shape()) => { const x = -w / 2, y = -h / 2; shape.moveTo(x + r, y); shape.lineTo(x + w - r, y); shape.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); shape.lineTo(x + w, y + h - r); shape.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2); shape.lineTo(x + r, y + h); shape.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); shape.lineTo(x, y + r); shape.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5); return shape; };
/** A slab lying on the bench, with rounded corners and a rounded upper edge. */
export function slab(w, h, high, corner, edge, holes = [], steps = 2) {
  const shape = outline(w - 2 * edge, h - 2 * edge, Math.max(.05, corner - edge)); shape.holes = holes;
  const g = new THREE.ExtrudeGeometry(shape, { depth: high - edge, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelSegments: steps, curveSegments: steps * 2 + 2 });
  g.rotateX(-Math.PI / 2); return g; // its top is at `high`
}
export const hole = (x, z, w, h, r) => { const p = new THREE.Path(); outline(w, h, r, p); const q = new THREE.Path(p.getPoints(10).map((v) => new V2(v.x + x, v.y - z))); return q; };
export const roundHole = (x, z, r) => { const p = new THREE.Path(); p.absarc(x, -z, r, 0, Math.PI * 2, true); return p; };
/** Lettering: drawn once with a pen in millimetres, lying just above a face. */
export function print(w, h, paint, { sharp = 10, lit = false } = {}) {
  const map = textureOf(canvasOf(Math.ceil(w * sharp), Math.ceil(h * sharp), (pen) => { pen.scale(sharp, sharp); pen.translate(w / 2, h / 2); paint(pen); })); map.generateMipmaps = true;
  const g = new THREE.PlaneGeometry(w, h); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, lit ? new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }) : new THREE.MeshStandardMaterial({ map, transparent: true, roughness: .55, depthWrite: false })); m.receiveShadow = !lit; m.renderOrder = lit ? 3 : 2; return m;
}
/** The dimness in corners and around feet that a single lamp does not give. */
export const dim = (w, h, paint) => { const m = print(w, h, paint, { sharp: 2 }); m.material = new THREE.MeshBasicMaterial({ map: m.material.map, transparent: true, depthWrite: false }); m.renderOrder = 1; return m; };
export const blob = (pen, x, z, r, strength) => { const g = pen.createRadialGradient(x, z, 0, x, z, r); g.addColorStop(0, `rgb(0 0 0 / ${strength})`); g.addColorStop(.55, `rgb(0 0 0 / ${strength * .75})`); g.addColorStop(1, 'rgb(0 0 0 / 0)'); pen.fillStyle = g; pen.fillRect(x - r, z - r, 2 * r, 2 * r); };
export const halo = (pen, w, h, spread, strength) => { pen.save(); pen.shadowColor = `rgb(0 0 0 / ${strength})`; pen.shadowBlur = spread * 2 * 2; pen.shadowOffsetX = 5000; pen.fillStyle = '#000'; pen.fillRect(-w / 2 - 2500, -h / 2, w, h); pen.restore(); };
export const write = (pen, text, x, y, size, { weight = 600, color = '#eceeee', align = 'center', family = 'Inter' } = {}) => { pen.font = `${weight} ${size}px "${family}", "Segoe UI", sans-serif`; pen.fillStyle = color; pen.textAlign = align; pen.textBaseline = 'middle'; pen.fillText(text, x, y); };

export const TURN = 2.36; // how far a knob turns to each side
const shared = new Map(); const once = (key, build) => { if (!shared.has(key)) shared.set(key, build()); return shared.get(key); };

/** The DIG's knob: glossy black with seven flutes over a round skirt, and a white pointer. */
export function pointerKnob(r) {
  const m = materials(), knob = new THREE.Group(), body = r * .78, high = r * 1.02;
  knob.add(mesh(once(`pw${r}`, () => lathe([[0, .1], [r * .7, .1], [r * .7, .9], [0, .9]])), m.recess));
  const cap = new THREE.Group(); cap.position.y = .8; knob.add(cap);
  cap.add(mesh(once(`ps${r}`, () => lathe([[0, 0], [r * .97, 0], [r, .5], [r * .99, 1.3], [r * .82, 2.5], [0, 2.7]], 56)), m.gloss));
  cap.add(mesh(once(`pb${r}`, () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 112, 14, true), p = g.attributes.position, edge = g.userData.edge = []; // flutes are pressed into a cylinder that narrows upwards
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), z = p.getZ(k), t = p.getY(k) + .5, a = Math.atan2(x, -z), far = Math.hypot(x, z), flute = Math.max(0, -Math.cos(a * 7)) ** 1.6, round = t > .8 ? Math.sqrt(1 - ((t - .8) / .2) ** 2 * .3) : 1;
      const R = body * (1 - .1 * t - .15 * flute * (1 - .25 * t)) * round * far; p.setXYZ(k, Math.sin(a) * R, 2 + t * (high - 2), -Math.cos(a) * R); if (k <= 112) edge.push([Math.sin(a) * R, Math.cos(a) * R]);
    }
    g.computeVertexNormals(); return g;
  }), m.gloss));
  cap.add(mesh(once(`pt${r}`, () => { // the crown: slightly domed, and it takes the outline of the flutes
    const { edge } = shared.get(`pb${r}`).userData, at = [0, high + r * .09, 0], index = [], rows = 6; for (let j = 1; j <= rows; j++) for (const [x, z] of edge) { const s = j / rows, far = Math.hypot(x, z) * s / body; at.push(x * s, high + r * .09 * (1 - far * far), -z * s); }
    const n = edge.length; for (let k = 0; k < n - 1; k++) { index.push(0, k + 2, k + 1); for (let j = 0; j < rows - 1; j++) { const a = 1 + j * n + k, b = a + n; index.push(a, a + 1, b, b, a + 1, b + 1); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(index); g.computeVertexNormals(); if (g.attributes.normal.getY(0) < 0) { g.setIndex(index.map((_, i) => index[i - i % 3 + [0, 2, 1][i % 3]])); g.computeVertexNormals(); } return g;
  }), m.gloss));
  cap.add(mesh(once(`pp${r}`, () => new THREE.BoxGeometry(r * .12, .9, r * .56)), m.white, 0, high + .95, -r * .36), mesh(once(`pd${r}`, () => lathe([[0, 0], [r * .055, 0], [r * .055, .25], [0, .25]], 12)), m.white, 0, 1.75, -r * .9));
  knob.turn = (v) => { cap.rotation.y = -(v * 2 - 1) * TURN; }; knob.radius = r; knob.moving = cap; return knob;
}
/** A quarter-inch socket. `nut` is the DIG's hexagon, otherwise the 828's plain metal ring. */
export function socket(nut) {
  const m = materials(), all = new THREE.Group();
  if (nut) {
    all.add(mesh(once('jw', () => lathe([[0, 0], [9.4, 0], [9.4, .6], [9, .9], [0, .9]], 48)), m.rubber));
    all.add(mesh(once('jn', () => { const s = new THREE.Shape(); for (let k = 0; k < 6; k++) s[k ? 'lineTo' : 'moveTo'](7.3 * Math.cos(k * Math.PI / 3), 7.3 * Math.sin(k * Math.PI / 3)); s.holes = [roundHole(0, 0, 4.9)]; const g = new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: true, bevelThickness: .5, bevelSize: .5, bevelSegments: 2 }); g.rotateX(-Math.PI / 2); return g; }), m.chrome, 0, 1.2, 0));
  } else all.add(mesh(once('jr', () => lathe([[6.6, 0], [6.6, 1.3], [6.2, 1.8], [5.2, 1.8], [4.6, 1.1], [4.4, -4]], 48)), m.nickel));
  all.add(mesh(once('jt', () => lathe([[5, 2], [4.7, 3.6], [4.2, 3.6], [3.7, 3], [3.6, -3], [3.6, -12]], 40)), nut ? m.chrome : m.dark, 0, nut ? 0 : -2.6, 0));
  all.add(mesh(once('jh', () => lathe([[0, 0], [4.7, 0]].reverse())), m.recess, 0, nut ? .95 : .3, 0), mesh(once('jg', () => new THREE.BoxGeometry(1, .5, 1.6)), m.gold, 0, nut ? 1 : .35, 2.3)); return all;
}
/** The DIG's footswitch. */
export function footSwitch() {
  const m = materials(), all = new THREE.Group(), cap = mesh(once('f3', () => lathe([[0, 14.6], [4.2, 14.5], [4.75, 14], [4.75, 9.6], [4.2, 9.2], [2.9, 9], [2.9, 3]].reverse(), 40)), m.chrome);
  all.add(mesh(once('f1', () => lathe([[0, 0], [8.6, 0], [8.6, .7], [8, 1], [0, 1]], 44)), m.nickel), mesh(once('f2', () => { const g = new THREE.CylinderGeometry(7.7, 7.9, 3.2, 6); g.translate(0, 2.6, 0); return g.toNonIndexed(); }), m.chrome), mesh(once('f4', () => lathe([[5.6, 4], [5.6, 7.4], [5.1, 7.8], [3.2, 7.8]], 36)), m.nickel), cap);
  all.children[1].geometry.computeVertexNormals(); all.press = (down) => { cap.position.y = down ? -2.6 : 0; }; return all;
}
/** A jewel of light in a small bezel. */
export function lamp(color) {
  const m = materials(), lens = new THREE.MeshStandardMaterial({ color, emissive: color, roughness: .15 }), all = new THREE.Group(); all.add(mesh(once('l1', () => lathe([[2.4, 0], [2.4, .6], [1.9, .9], [1.7, .4]], 28)), m.chrome), mesh(once('l2', () => lathe([[1.7, .3], [1.55, 1], [.9, 1.6], [0, 1.8]], 24)), lens));
  const shine = new THREE.Mesh(once('l3', () => { const g = new THREE.PlaneGeometry(22, 22); g.rotateX(-Math.PI / 2); return g; }), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: once('l4', () => textureOf(canvasOf(64, 64, (pen) => { const g = pen.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgb(255 255 255 / .8)'); g.addColorStop(.25, 'rgb(255 255 255 / .22)'); g.addColorStop(1, 'rgb(255 255 255 / 0)'); pen.fillStyle = g; pen.fillRect(0, 0, 64, 64); }))) }));
  shine.position.y = 2; shine.renderOrder = 4; all.add(shine); all.set = (on) => { lens.emissiveIntensity = on ? .95 : .03; shine.visible = on; }; return all;
}
/** A 60 mm fader: a slot in the panel, and a cap with a white line. `set` takes 0 to 1. */
export function fader(tint = '#26282a', travel = 60) {
  const m = materials(), all = new THREE.Group(), cap = new THREE.Group(); all.add(mesh(once(`fs${travel}`, () => slab(5.4, travel + 14, .5, 2.4, .25, [hole(0, 0, 2, travel + 9, 1)])), m.rubber), mesh(once(`fd${travel}`, () => { const g = new THREE.PlaneGeometry(2.4, travel + 9); g.rotateX(-Math.PI / 2); return g; }), m.recess, 0, .06, 0), cap);
  cap.add(mesh(once('fp', () => new THREE.BoxGeometry(1.3, 5, 4)), m.nickel, 0, 1.5, 0), mesh(once('fc', () => { // seen from the side: high at both ends, with a hollow for the finger
    const s = new THREE.Shape(); s.moveTo(-10.5, 0); s.lineTo(-9.4, 9.6); s.quadraticCurveTo(-9.2, 10.4, -8.4, 10.3); s.quadraticCurveTo(0, 5.6, 8.4, 10.3); s.quadraticCurveTo(9.2, 10.4, 9.4, 9.6); s.lineTo(10.5, 0); s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: 9.6, bevelEnabled: true, bevelThickness: .7, bevelSize: .7, bevelSegments: 3, curveSegments: 14 }); g.translate(0, 0, -4.8); g.rotateY(Math.PI / 2); return g;
  }), new THREE.MeshStandardMaterial({ color: tint, roughness: .48 }), 0, 4.2, 0), mesh(once('fl', () => new THREE.BoxGeometry(10.8, .3, .9)), m.white, 0, 12.75, 0));
  all.set = (v) => { cap.position.z = (.5 - v) * travel; }; all.set(.75); all.moving = cap; return all;
}
/* How many rings part the tip from the sleeve: one for mono (TS), two for stereo (TRS). */
const contact = (m, wide) => {
  const all = new THREE.Group(); const low = wide > 1 ? -13.4 : -20.4;
  if (wide > 1) all.add(mesh(once('c4', () => lathe([[3.05, -14.6], [3.05, -13.4]], 28)), m.recess), mesh(once('c5', () => lathe([[3.1, -20.4], [3.1, -14.6]], 28)), m.gold));
  all.add(mesh(once(`c1${low}`, () => lathe([[3.1, 0], [3.1, low]].reverse(), 28)), m.gold), mesh(once('c2', () => lathe([[3.05, -21.6], [3.05, -20.4]], 28)), m.recess), mesh(once('c3', () => lathe([[0, -30.6], [.9, -30.2], [2.9, -27.6], [2.95, -26.8], [2.05, -24.6], [2.3, -23.4], [3.1, -22.6], [3.1, -21.6]], 28)), m.gold)); return all;
};
/* The tail of a plug, from y = 0 upwards: a ring in the cable's colour for each channel, up to three, chuck and the sleeve that bends. */
const relief = (m, tint, wide) => {
  const all = new THREE.Group(), color = m.plastic(tint), soft = new THREE.MeshStandardMaterial({ color: tint, roughness: .62 }), ribs = [[6.1, 7.4]]; for (let k = 0; k < 5; k++) { const y = 8 + k * 2.6, r = 5.4 - k * .42; ribs.push([r, y], [r, y + 1.5], [r - .75, y + 1.7], [r - .75, y + 2.5]); } ribs.push([3.3, 21.4], [3, 21.8], [0, 21.8]);
  all.add(mesh(once('r2', () => lathe([[7.2, 3.3], [7.1, 4], [6.2, 8], [5.6, 8.2]], 44)), m.shell), mesh(once('r3', () => lathe(ribs, 32)), soft));
  for (let k = 0; k < wide; k++) all.add(mesh(once('r1', () => lathe([[7.25, 0], [7.4, .4], [7.4, 2.9], [7.25, 3.3]], 44)), color, 0, -5.2 * k, 0)); all.ring = color; return all;
};
/** Straight: 43 mm of shell, then the relief. The cable leaves at `tail`, along the plug's own axis. */
export function straightPlug(tint, wide = 1) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, wide); end.position.y = 26; all.add(contact(m, wide), end);
  all.add(mesh(once('s1', () => { const g = lathe([[0, 0], [5, 0], [5, .9], [6.5, 1], [6.95, 1.7], [7.25, 14], [7.25, 19.4], [6.8, 19.8], [6.8, 20.6], [7.25, 21], [7.25, 22], [6.8, 22.4], [6.8, 23.2], [7.25, 23.6], [7.25, 26]], 48); return g; }), m.shell));
  all.ring = end.ring; return all;
}
/** Right-angled: a low head over the socket. The shell lies along +z, and so does the cable. */
export function anglePlug(tint, wide = 1) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, wide), arm = new THREE.Group(); arm.rotation.x = Math.PI / 2; arm.position.y = 8; end.position.y = 19; all.add(contact(m, wide), arm);
  all.add(mesh(once('a1', () => lathe([[0, 0], [5, 0], [5, .8], [7.4, .9], [7.9, 1.6], [7.9, 13.2], [7.2, 14.6], [5.6, 15.1], [5.4, 14.7], [0, 14.7]], 48)), m.shell));
  arm.add(mesh(once('a2', () => lathe([[0, 0], [6.6, 0], [6.6, 9], [7.25, 10], [7.25, 13], [6.8, 13.4], [6.8, 14.2], [7.25, 14.6], [7.25, 19]], 44)), m.shell), end); all.ring = end.ring; return all;
}
/** One of several in a jack: the same head, with a jack in its back for the next. `short` is the one for a face, where jacks are close. */
export function stackPlug(tint, wide = 1, short = false) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, wide), arm = new THREE.Group(); arm.rotation.x = Math.PI / 2; arm.position.y = 7.5; end.position.y = short ? 8.4 : 19; all.add(arm);
  if (short) end.scale.set(.8, .92, .8);
  all.add(mesh(once('k1', () => lathe([[0, 0], [8.4, 0], [8.8, .5], [8.8, 13], [8.2, 14], [6.6, 14.4], [6.6, 13.6], [4.6, 13.6]], 52)), m.shell), mesh(once('k2', () => lathe([[6.5, 13.4], [6.5, 14.7], [6, 15.1], [3.9, 15.1], [3.5, 14.6], [3.5, 6]], 44)), m.nickel), mesh(once('k3', () => lathe([[3.6, 9], [0, 9]], 32)), m.recess));
  // The metal of its own plug, between it and what it stands on.
  all.add(mesh(once('k7', () => lathe([[3.4, -8], [3.4, -1.2], [4.6, -1], [4.6, 0]], 32)), m.gold));
  // A seam in the cable's colour goes all around, so that one sees from above which head is whose.
  all.add(mesh(once('k4', () => lathe([[8.8, 9.6], [9.05, 10], [9.05, 11.8], [8.8, 12.2]], 52)), end.ring));
  arm.add(mesh(once(short ? 'k6' : 'k5', () => lathe(short ? [[0, 0], [5.8, 0], [5.8, 8.4]] : [[0, 0], [6.6, 0], [6.6, 9], [7.25, 10], [7.25, 13], [6.8, 13.4], [6.8, 14.2], [7.25, 14.6], [7.25, 19]], 44)), m.shell), end); return all;
}
/** From a jack in the side of a block to the lowest of these heads, along y. */
export function stackNeck(long) {
  const m = materials(), all = new THREE.Group(); all.add(contact(m, 2), mesh(once('kn', () => lathe([[0, 0], [5, 0], [5, .9], [6.2, 1], [6.4, 1.6], [6.4, long]], 40)), m.shell)); return all;
}
/** A moulded Y on a cable that lies along z. The other cable leaves to +x, turned by `angle`, `leg` millimetres from the middle. */
export function tee(tint, angle, leg, side) {
  const m = materials(), all = new THREE.Group(), color = m.plastic(tint), soft = new THREE.MeshStandardMaterial({ color: '#23272c', roughness: .55 });
  const body = mesh(once('y1', () => lathe([[2.9, -17], [3.7, -16.6], [4, -12], [5.6, -8], [6, -5], [6, 7], [5.6, 10], [4, 13], [3.7, 16.6], [2.9, 17]], 40)), soft); body.rotation.x = Math.PI / 2;
  const arm = new THREE.Group(); arm.rotation.set(Math.PI / 2, 0, -side * angle);
  arm.add(mesh(once(`y2${leg}`, () => lathe([[5.4, 0], [5.3, 9], [4.2, leg - 7], [3.8, leg - .4], [2.9, leg]], 40)), soft), mesh(once('y3', () => lathe([[5.1, 0], [5.4, .3], [5.4, 2.3], [5, 2.6]], 40)), color, 0, 10.5, 0));
  all.add(body, arm); return all;
}
/* The network connector, after Neutrik's etherCON: a square flange with a round mouth, and a plug with a square metal shell and a latch. */
export function netSocket() {
  const m = materials(), all = new THREE.Group();
  all.add(mesh(slab(25, 25, 2.6, 3, .6, [roundHole(0, 0, 9.4)]), m.nickel), mesh(lathe([[9.4, 2.6], [9.4, 4.4], [8.4, 4.8], [7.9, 4.2], [7.9, -2]], 44), m.shell), mesh(slab(15.6, 15.6, .6, 7, .1), m.recess));
  for (const [x, z] of [[-10, -10], [10, 10]]) all.add(mesh(lathe([[1.7, 2.6], [1.6, 3.3], [0, 3.5]].reverse(), 16), m.chrome, x, 0, z));
  return all;
}
/* `up` is where the latch is: away from the bench. */
const netShell = (m, long) => {
  const all = new THREE.Group();
  all.add(mesh(slab(17.5, 17.5, long, 3.6, 1), m.silver), mesh(slab(18.6, 18.6, 3, 4, .6), m.shell, 0, long - 7, 0));
  all.add(mesh(new THREE.BoxGeometry(7, long * .55, 1.6), m.shell, 0, long * .36, -9.2), mesh(new THREE.BoxGeometry(5, 2, 1.4), m.chrome, 0, 4, -10)); return all;
};
export function netPlug(tint) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, 1); end.position.y = 26; end.scale.set(1.15, 1, 1.15);
  all.add(netShell(m, 26), end, mesh(lathe([[0, -9], [7, -9], [7, 0]], 32), m.dark)); return all;
}
/** Right-angled: the same, on a square head. `side` is the way the cable goes, as with `anglePlug` turned that way. */
export function netAnglePlug(tint, side) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, 1), arm = new THREE.Group(), shell = netShell(m, 19);
  arm.rotation.z = -side * Math.PI / 2; arm.position.y = 9; end.position.y = 19; end.scale.set(1.15, 1, 1.15); arm.add(shell, end);
  all.add(mesh(slab(17.5, 17.5, 17.6, 3.6, 1), m.silver), arm, mesh(lathe([[0, -9], [7, -9], [7, 0]], 32), m.dark)); return all;
}
/* The MIDI connector: five pins in half a circle, in a round metal sleeve with a notch. */
const pins = (r) => [0, 1, 2, 3, 4].map((k) => { const a = k * Math.PI / 4; return [r * Math.cos(a), -r * Math.sin(a)]; });
/** As wide as a quarter-inch jack, so that it stands wherever that does. */
export function midiSocket() {
  const m = materials(), all = new THREE.Group();
  all.add(mesh(once('m1', () => lathe([[9.6, 0], [9.6, 1.4], [9.1, 2], [7.7, 2], [7.3, 1.6], [7.3, .2]], 52)), m.nickel), mesh(once('m2', () => lathe([[0, 0], [7.4, 0]].reverse().map(([x]) => [x, .7]), 44)), m.rubber));
  for (const [x, z] of pins(4.3)) all.add(mesh(once('m3', () => lathe([[1.35, 0], [1.3, .35], [.75, .4]], 18)), m.gold, x, .7, z + 1), mesh(once('m4', () => lathe([[.8, .1], [0, .1]], 14)), m.recess, x, .75, z + 1));
  all.add(mesh(once('m5', () => new THREE.BoxGeometry(2.6, .9, 1.4)), m.nickel, 0, 1.1, 6.6)); return all;
}
const midiContact = (m) => {
  const all = new THREE.Group(); all.add(mesh(once('m6', () => lathe([[6.3, -9], [6.7, -8.6], [6.7, 0]], 40)), m.nickel), mesh(once('m7', () => lathe([[0, -8], [6.3, -8]], 36)), m.recess));
  for (const [x, z] of pins(4.3)) all.add(mesh(once('m8', () => lathe([[0, -9], [.7, -8.6], [.7, 0]], 12)), m.gold, x, 0, z + 1)); return all;
};
/** Thicker than the plug of a jack, moulded, with grooves for the fingers. It lies like `straightPlug`. */
export function midiPlug(tint) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, 1); end.position.y = 26; end.scale.set(1.08, 1, 1.08);
  all.add(midiContact(m), end, mesh(once('m9', () => { const at = [[0, 0], [8.4, 0], [9, .7], [9, 8]]; for (let k = 0; k < 4; k++) { const y = 9 + k * 3; at.push([8.2, y], [8.2, y + 1.2], [9, y + 1.9], [9, y + 3]); } at.push([9, 22], [7.8, 26]); return lathe(at, 48); }), m.dark)); return all;
}
export function midiAnglePlug(tint) {
  const m = materials(), all = new THREE.Group(), end = relief(m, tint, 1), arm = new THREE.Group(); arm.rotation.x = Math.PI / 2; arm.position.y = 8.6; end.position.y = 19; end.scale.set(1.08, 1, 1.08);
  all.add(midiContact(m), arm, mesh(once('ma', () => lathe([[0, 0], [8.8, 0], [9.4, .7], [9.4, 14.4], [8.6, 15.8], [0, 16]], 52)), m.dark));
  arm.add(mesh(once('mb', () => lathe([[0, 0], [7.6, 0], [7.6, 9], [8, 10], [8, 17], [7.6, 19]], 44)), m.dark), end); return all;
}
/** Merges what stands still, so that it costs one draw for each material. */
export function merged(group) {
  const by = new Map(); group.updateMatrixWorld(true); const back = group.matrixWorld.clone().invert();
  group.traverse((o) => { if (!o.isMesh || o.isInstancedMesh) return; let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); g.applyMatrix4(back.clone().multiply(o.matrixWorld)); if (!by.has(o.material)) by.set(o.material, []); by.get(o.material).push(g); });
  const out = new THREE.Group();
  for (const [material, list] of by) {
    const n = list.reduce((a, g) => a + g.attributes.position.count, 0), g = new THREE.BufferGeometry();
    for (const [k, s] of [['position', 3], ['normal', 3], ['uv', 2]]) { const all = new Float32Array(n * s); let at = 0; for (const q of list) { if (q.attributes[k]) all.set(q.attributes[k].array, at); at += q.attributes.position.count * s; } g.setAttribute(k, new THREE.BufferAttribute(all, s)); }
    const one = new THREE.Mesh(g, material); one.castShadow = one.receiveShadow = true; out.add(one);
  }
  return out;
}
