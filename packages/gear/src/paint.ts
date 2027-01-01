/* Cables, words, levels and marks: all that lies flat over the gear, in the same picture. A cable is one strip whose
   shader works out its roundness, so it is sharp at any zoom. */
import { ShapeUtils, Vector2 } from 'three';
import { JACK, lift } from './gear.ts';
import type { Line } from './outline.ts';
import { MM, type Rgb } from './looks.ts';
import { CARRIED, SIGNAL, type Carries } from './signals.ts';
import { program, SIGHT, type Sight, type View } from './stage.ts';

export type Path = [number, number][];
export interface CableShape {
  path: Path;
  color: Rgb;
  /** In front of the others, and brighter. */
  front?: boolean;
  /** Between small jacks: 3.5 mm plugs have thinner cables. */
  thin?: boolean;
  /** A network cable: thicker, with a light stripe along each side. */
  net?: boolean;
  /** What goes through it. All but sound has sleeves in the color of that. */
  carries?: Carries;
  /** Where `Paint.glow` has how much goes through it now. */
  slot?: number;
}
export interface Mark {
  kind: 'ring' | 'bar';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Radius of its corners. */
  r?: number;
  color: Rgb;
  alpha?: number;
  /** Thickness of a ring. */
  line?: number;
  /** Turned around its middle, clockwise and in radians. */
  turn?: number;
  /** How high it lies, in millimetres. What is taller hides it when the camera leans. Without this nothing does. */
  high?: number;
}
/** Lettering at a place on the bench, `px` high on the screen. */
export interface Text {
  text: string;
  x: number;
  y: number;
  px: number;
  font?: 'plain' | 'heavy';
  align?: 'left' | 'right';
  /** What can be seen of it has its middle at `x` and `y`, in both directions. */
  middle?: boolean;
  color: Rgb;
  /** As in `Mark`. */
  high?: number;
}
export const CABLE_WIDTH = 11;
export const THIN_CABLE = 6.5;
const NET_WIDTH = 17;
/** The top of a cable on the bench, which is no lower than a plug where it comes out of one. */
const ON_BENCH = JACK + 6;
/** Above everything. */
const SKY = 1e4;

const VIEW = `uniform vec4 view; uniform vec2 size;
vec4 put(vec2 p){ vec2 q = (p - view.xy) * view.z / size * 2. - 1.; return vec4(q.x, -q.y, 0., 1.); }`;
const MARK_V = `layout(location=0) in vec2 corner; layout(location=1) in vec4 box; layout(location=2) in vec4 form; layout(location=3) in vec4 color;
${VIEW} out vec2 at; flat out vec4 B, F, C; flat out float px;
void main(){ vec2 h = box.zw * .5 + 3.; at = (corner * 2. - 1.) * h; B = box; F = form; C = color; px = 1. / view.z; float s = sin(form.w), c = cos(form.w); gl_Position = put(box.xy + box.zw * .5 + mat2(c, s, -s, c) * at); }`;
const MARK_F = `in vec2 at; flat in vec4 B, F, C; flat in float px; out vec4 o; ${SIGHT}
void main(){ if (behind(abs(F.x) - 1.)) discard; vec2 q = abs(at) - B.zw * .5 + F.y; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - F.y; if (F.x > 0.) d = abs(d) - max(F.z, px * .8);
  float a = clamp(.5 - d / px, 0., 1.) * C.a; o = vec4(C.rgb * a, a); }`;
const CABLE_V = `layout(location=0) in vec4 pos; layout(location=1) in vec4 tone; layout(location=2) in vec4 more;
${VIEW} uniform vec2 shift; uniform float grow; uniform sampler2D glow; out vec3 V; flat out vec4 T; out vec2 N; flat out float px, K, G;
void main(){ K = more.w; int slot = int(tone.a) / 2; G = texelFetch(glow, ivec2(slot % 256, slot / 256), 0).r; float w = max(more.z, 1.7 / view.z) * grow; V = vec3(more.x, more.y, w); T = vec4(tone.rgb, mod(tone.a, 2.)); N = pos.zw; px = 1. / view.z; gl_Position = put(pos.xy + pos.zw * more.y * (w * .5 + px) + shift); }`;
const CABLE_F = `in vec3 V; flat in vec4 T; in vec2 N; flat in float px, K, G; uniform float shade, high; out vec4 o; ${SIGHT}
const vec3 L = normalize(vec3(-.46, -.62, .64));
const vec3 SLEEVE[${CARRIED.length}] = vec3[](${CARRIED.map((c) => `vec3(${SIGNAL[c].map((v) => v.toFixed(3)).join(', ')})`).join(', ')});
void main(){ if (behind(high)) discard; float r = V.z * .5, d = abs(V.y) * (r + px);
  if (shade > 0.) { float a = (1. - smoothstep(r * .15, r + px, d)) * shade; o = vec4(0., 0., 0., a); return; }
  float y = clamp(V.y * (r + px) / r, -1., 1.); vec3 n = vec3(normalize(N) * y, sqrt(max(1. - y * y, 0.)));
  // Two chevrons every so often, printed on the jacket in the way the sound goes: white, or dark on a pale cable.
  float every = 96., m = mod(V.x, every) - every * .5, k = abs(y) * r * 1.15, chevron = min(abs(m + k), abs(m + 6.4 + k)) - 1.4;
  vec3 ink = dot(T.rgb, vec3(.3, .6, .1)) > .8 ? vec3(.2, .22, .25) : vec3(1.);
  vec3 b = T.rgb, lit = vec3(0.);
  // What is no sound has the chevrons on a sleeve, in the color of its jacks.
  if (K > 2.5) { vec3 tone = SLEEVE[int(K + .5) - 2]; float far = abs(m + 3.2 + .4 * r) - 5.5 - .6 * r, sleeve = clamp(.5 - far / px, 0., 1.);
    b = mix(b, vec3(.05, .06, .07), clamp(.5 - (far - 1.4) / px, 0., 1.)); b = mix(b, tone * (.62 + .38 * G), sleeve); lit = tone * sleeve * G * .3; ink = vec3(.05, .06, .07); }
  // They are bright while something goes through.
  b = mix(b, ink, (K > 2.5 ? .92 : mix(.5, 1., G)) * step(abs(y), .72) * clamp(.5 - chevron / px, 0., 1.));
  // A network cable has a light stripe along each side, so that it can be told from the others from afar.
  if (abs(K - 1.) < .5) b = mix(b, ink, .85 * clamp(.5 - (abs(abs(y) - .8) * r - 1.1) / px, 0., 1.));
  float s = pow(max(dot(n, normalize(L + vec3(0, 0, 1))), 0.), 30.); vec3 c = b * (.32 + .8 * max(dot(n, L), 0.) + T.a * .14) + .32 * s + lit;
  float a = clamp(.5 + (r - d) / px, 0., 1.); o = vec4(c * a, a); }`;
/** What cables pass behind: only the depth of it is drawn. */
const HIDE_V = `layout(location=0) in vec4 pos;
${VIEW} void main(){ gl_Position = put(pos.xy); gl_Position.z = -.5; }`;
const HIDE_F = `out vec4 o; void main(){ o = vec4(0.); }`;
const TEXT_V = `layout(location=0) in vec2 corner; layout(location=1) in vec4 anchor; layout(location=2) in vec4 uv; layout(location=3) in vec4 color;
${VIEW} out vec2 at; flat out vec4 C;
void main(){ vec2 p = floor((anchor.xy - view.xy) * view.z + anchor.zw + .5) + corner * uv.zw; at = uv.xy + corner * uv.zw; C = color; vec2 q = p / size * 2. - 1.; gl_Position = vec4(q.x, -q.y, 0., 1.); }`;
const TEXT_F = `in vec2 at; flat in vec4 C; uniform sampler2D page; out vec4 o; ${SIGHT}
void main(){ if (behind(C.a)) discard; float a = texelFetch(page, ivec2(at), 0).a; o = vec4(C.rgb * a, a); }`;

/** Tells a shader with `SIGHT` what the camera saw. That is in the second texture. `half` is half the height of the
    picture, in millimetres of the bench. */
export function look(gl: WebGL2RenderingContext, sight: WebGLUniformLocation | null, lean: WebGLUniformLocation | null, seen: Sight | null, half: number): void {
  gl.uniform1i(sight, 1);
  gl.uniform4f(lean, Math.sin(seen?.lean ?? 0), Math.cos(seen?.lean ?? 0), half, seen ? 1 : 0);
}
const FULL = 'page full';
interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  go: number;
  /** Where its ink is, from the place that it is written at. */
  ink: { left: number; right: number; up: number; down: number };
}
export const FONTS = { plain: '700 $px "LivePatch Inter", system-ui, sans-serif', heavy: '900 $px "LivePatch Archivo", system-ui, sans-serif' };

/** Letters, drawn once for each size, in whole pixels, so that small ones stay crisp. */
class Letters {
  private readonly size = 1024;
  private readonly pen: OffscreenCanvasRenderingContext2D;
  private readonly map = new Map<string, Glyph>();
  private x = 1;
  private y = 1;
  private row = 0;
  private fresh = true;
  readonly page: WebGLTexture;

  constructor(private readonly gl: WebGL2RenderingContext) {
    const pen = new OffscreenCanvas(this.size, this.size).getContext('2d', { willReadFrequently: true });
    if (!pen) throw new Error('No canvas for letters.');
    this.pen = pen;
    this.page = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.page);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.size, this.size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  clear(): void {
    this.map.clear();
    this.x = this.y = 1;
    this.row = 0;
    this.pen.clearRect(0, 0, this.size, this.size);
  }
  glyph(letter: string, px: number, font: 'plain' | 'heavy'): Glyph {
    const id = `${letter}${px}${font}`;
    const known = this.map.get(id);
    if (known) return known;
    const { pen } = this;
    pen.font = FONTS[font].replace('$', String(px));
    pen.fillStyle = '#fff';
    const size = pen.measureText(letter);
    const go = size.width;
    const ink = { left: -size.actualBoundingBoxLeft, right: size.actualBoundingBoxRight, up: size.actualBoundingBoxAscent, down: size.actualBoundingBoxDescent };
    const w = Math.ceil(go) + 3;
    const h = Math.ceil(px * 1.4) + 2;
    if (this.x + w > this.size) {
      this.x = 1;
      this.y += this.row + 1;
      this.row = 0;
    }
    if (this.y + h > this.size) throw new Error(FULL);
    pen.fillText(letter, this.x + 1, this.y + Math.round(px * 1.05));
    const made = { x: this.x, y: this.y, w, h, go, ink };
    this.x += w + 1;
    this.row = Math.max(this.row, h);
    this.map.set(id, made);
    this.fresh = true;
    return made;
  }
  load(): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.page);
    if (!this.fresh) return;
    this.fresh = false;
    const h = Math.min(this.size, this.y + this.row + 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.size, h, gl.RGBA, gl.UNSIGNED_BYTE, this.pen.getImageData(0, 0, this.size, h).data);
  }
}
const split = (text: string) => text.match(/\P{M}\p{M}*/gu) ?? [];

type List = 'hide' | 'screens' | 'levels' | 'words' | 'live' | 'cables' | 'over' | 'front' | 'marks';
export class Paint {
  private readonly lists = new Map<List, { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; step: number; count: number }>();
  private readonly programs: Record<'mark' | 'cable' | 'text' | 'hide', { program: WebGLProgram; at: Map<string, WebGLUniformLocation> }>;
  private readonly corners: WebGLBuffer;
  private readonly letters: Letters;
  private readonly glowing: WebGLTexture;
  /** What was written last. When the letters no longer fit they are all drawn anew, elsewhere, and then the other list has to be written again. */
  private readonly written = new Map<'words' | 'live', [Text[], number]>();

  constructor(private readonly gl: WebGL2RenderingContext) {
    const make = (vertex: string, fragment: string) => {
      const made = program(gl, vertex, fragment);
      const at = new Map<string, WebGLUniformLocation>();
      for (const name of ['glow', 'view', 'size', 'shade', 'shift', 'grow', 'sight', 'lean', 'high']) {
        const place = gl.getUniformLocation(made, name);
        if (place) at.set(name, place);
      }
      return { program: made, at };
    };
    this.programs = { mark: make(MARK_V, MARK_F), cable: make(CABLE_V, CABLE_F), text: make(TEXT_V, TEXT_F), hide: make(HIDE_V, HIDE_F) };
    this.corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.letters = new Letters(gl);
    this.glowing = gl.createTexture();
    this.glow(new Uint8Array(0));
  }

  /** How much goes through each cable now, 0 to 255, by its `slot`. So the cables themselves need not be made anew. */
  glow(now: Uint8Array): void {
    const { gl } = this;
    const rows = Math.max(1, Math.ceil(now.length / 256));
    const all = new Uint8Array(rows * 256);
    all.set(now);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.glowing);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, rows, 0, gl.RED, gl.UNSIGNED_BYTE, all);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
  }
  private fill(name: List, data: number[] | Float32Array, fields: number, corner: boolean): void {
    const { gl } = this;
    let list = this.lists.get(name);
    if (!list) {
      list = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), step: fields * 4, count: 0 };
      this.lists.set(name, list);
      gl.bindVertexArray(list.vao);
      let place = 0;
      if (corner) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place++, 2, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, list.buffer);
      for (let i = 0; i < fields; i++, place++) {
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, 4, gl.FLOAT, false, list.step * 4, i * 16);
        if (corner) gl.vertexAttribDivisor(place, 1);
      }
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, list.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.DYNAMIC_DRAW);
    list.count = data.length / list.step;
  }

  /** Gear that hides the cables which are not in front. */
  hide(list: { x: number; y: number; w: number; h: number; high: number; outline?: Line }[]): void {
    const data: number[] = [];
    for (const { x, y, w, h, high, outline } of list) {
      const line = (outline ?? [[0, 0], [w, 0], [w, h], [0, h]]).map(([px, py]) => new Vector2(px, py));
      for (const three of ShapeUtils.triangulateShape(line, [])) for (const i of three) data.push(x + line[i]!.x, y + line[i]!.y, high, 1);
    }
    this.fill('hide', data, 1, false);
  }
  cables(name: 'cables' | 'over' | 'front', list: CableShape[]): void {
    // Two corners at each point of a path, and six for each stretch between two. All of it is made anew while
    // anything moves, so it is written straight into place.
    const data = new Float32Array(list.reduce((n, { path }) => n + Math.max(0, path.length - 1), 0) * 6 * 12);
    let k = 0;
    for (const { path, color, front, thin, net, carries = 'audio', slot = 0 } of list) {
      const kind = net ? 1 : 2 + CARRIED.indexOf(carries);
      const wide = net ? NET_WIDTH : thin ? THIN_CABLE : CABLE_WIDTH;
      const corner = (x: number, y: number, nx: number, ny: number, far: number, side: number) => {
        data[k] = x;
        data[k + 1] = y;
        data[k + 2] = nx;
        data[k + 3] = ny;
        data[k + 4] = color[0];
        data[k + 5] = color[1];
        data[k + 6] = color[2];
        data[k + 7] = 2 * slot + (front ? 1 : 0);
        data[k + 8] = far;
        data[k + 9] = side;
        data[k + 10] = wide;
        data[k + 11] = kind;
        k += 12;
      };
      let [x0, y0, nx0, ny0, far0] = [0, 0, 0, 0, 0];
      for (let i = 0; i < path.length; i++) {
        const p = path[i]!;
        const a = path[i ? i - 1 : 0]!;
        const b = path[i + 1] ?? p;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = -(b[1] - a[1]) / l;
        const ny = (b[0] - a[0]) / l;
        const far = i ? far0 + Math.hypot(p[0] - a[0], p[1] - a[1]) : 0;
        if (i) {
          corner(x0, y0, nx0, ny0, far0, -1);
          corner(x0, y0, nx0, ny0, far0, 1);
          corner(p[0], p[1], nx, ny, far, -1);
          corner(x0, y0, nx0, ny0, far0, 1);
          corner(p[0], p[1], nx, ny, far, 1);
          corner(p[0], p[1], nx, ny, far, -1);
        }
        [x0, y0, nx0, ny0, far0] = [p[0], p[1], nx, ny, far];
      }
    }
    this.fill(name, data, 3, false);
  }
  marks(name: 'screens' | 'levels' | 'marks', list: Mark[]): void {
    const data: number[] = [];
    for (const m of list) data.push(m.x, m.y, m.w, m.h, (1 + (m.high ?? SKY)) * (m.kind === 'ring' ? 1 : -1), m.r ?? 0, m.line ?? 1, m.turn ?? 0, ...m.color, m.alpha ?? 1);
    this.fill(name, data, 3, true);
  }
  /** `live` is for lettering that changes with the sound, so that the rest stays as it is. */
  words(list: Text[], ratio: number, name: 'words' | 'live' = 'words'): void {
    this.written.set(name, [list, ratio]);
    if (this.write(name)) for (const other of this.written.keys()) if (other !== name) this.write(other);
  }
  /** Whether the letters had to be drawn anew. */
  private write(name: 'words' | 'live'): boolean {
    const [list, ratio] = this.written.get(name)!;
    for (let again = 0; again < 2; again++) {
      try {
        const data: number[] = [];
        for (const t of list) {
          if (t.px < 5) continue;
          const px = Math.max(5, Math.round(t.px * ratio));
          let glyphs: Glyph[];
          try {
            glyphs = split(t.text).map((letter) => this.letters.glyph(letter, px, t.font ?? 'plain'));
          } catch (e) {
            // On an empty page and still too large: better without this word than without a picture.
            if ((e as Error).message === FULL && again) continue;
            throw e;
          }
          const w = glyphs.reduce((sum, g) => sum + g.go, 0);
          let x = t.align === 'left' ? 0 : t.align === 'right' ? -w : -w / 2;
          let y = Math.round(px * 0.36);
          // Only the place as a whole is rounded, by the shader: rounding here too could put it a whole pixel off.
          let off = 0;
          const [first, last] = [glyphs[0], glyphs.at(-1)];
          if (t.middle && first && last) {
            off = -(first.ink.left + w - last.go + last.ink.right) / 2;
            x = 0;
            y = (Math.max(...glyphs.map((g) => g.ink.up)) - Math.max(...glyphs.map((g) => g.ink.down))) / 2;
          }
          for (const g of glyphs) {
            data.push(t.x, t.y, Math.round(x) + off - 1, y - Math.round(px * 1.05), g.x, g.y, g.w, g.h, ...t.color, t.high ?? SKY);
            x += g.go;
          }
        }
        this.fill(name, data, 3, true);
        return again > 0;
      } catch (e) {
        if ((e as Error).message !== FULL) throw e;
        this.letters.clear();
      }
    }
    return true;
  }

  /** `sight` is what the camera saw, when it leans. */
  draw(view: View, w: number, h: number, ratio: number, sight: Sight | null = null): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sight?.depth ?? this.letters.page);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    for (const what of [gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.SCISSOR_TEST]) gl.disable(what);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const use = (what: 'mark' | 'cable' | 'text' | 'hide') => {
      const p = this.programs[what];
      gl.useProgram(p.program);
      gl.uniform4f(p.at.get('view') ?? null, view.x, view.y, view.scale * ratio, 0);
      gl.uniform2f(p.at.get('size') ?? null, w, h);
      look(gl, p.at.get('sight') ?? null, p.at.get('lean') ?? null, sight, (h / 2 / view.scale / ratio) * MM);
      return p.at;
    };
    const boxes = (name: List, what: 'mark' | 'text') => {
      const list = this.lists.get(name);
      if (!list?.count) return;
      use(what);
      if (what === 'text') this.letters.load();
      gl.bindVertexArray(list.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.count);
    };
    const strips = (name: List, shade: number, shift: [number, number], grow: number, high = SKY) => {
      const list = this.lists.get(name);
      if (!list?.count) return;
      const at = use('cable');
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.glowing);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(at.get('glow') ?? null, 2);
      gl.uniform1f(at.get('shade') ?? null, shade);
      gl.uniform2f(at.get('shift') ?? null, ...shift);
      gl.uniform1f(at.get('grow') ?? null, grow);
      gl.uniform1f(at.get('high') ?? null, high);
      gl.bindVertexArray(list.vao);
      gl.drawArrays(gl.TRIANGLES, 0, list.count);
    };
    boxes('screens', 'mark');
    boxes('levels', 'mark');
    boxes('words', 'text');
    boxes('live', 'text');
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    const hiding = this.lists.get('hide');
    // A leaning camera knows what stands in front.
    if (hiding?.count && !sight) {
      use('hide');
      gl.bindVertexArray(hiding.vao);
      gl.drawArrays(gl.TRIANGLES, 0, hiding.count);
    }
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    const ground = 9 - lift(0, view.lean);
    strips('cables', 0.45, [6, ground], 1.5, 1);
    strips('cables', 0, [0, 0], 1, ON_BENCH);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    // Those from jacks in a face hang over the gear.
    strips('over', 0.4, [3, 5], 1.5);
    strips('over', 0, [0, 0], 1);
    strips('front', 0.45, [6, ground], 1.5);
    strips('front', 0, [0, 0], 1.06);
    boxes('marks', 'mark');
    gl.bindVertexArray(null);
  }
}
