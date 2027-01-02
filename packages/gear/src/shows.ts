/* Pictures that move with the sound, painted by the graphics card behind the glass of a screen. What they are made of comes
   from the bench: some numbers, and the last moments of the sound as rows of a texture, of which only new ones are sent.
   A new one is another function here and another number in `SHOWS`. */
import { JACK } from './gear.ts';
import { MM, type Rgb } from './looks.ts';
import { look } from './paint.ts';
import { program, SIGHT, type Sight, type View } from './stage.ts';

/** Which picture, by its number in the shader. */
export const SHOWS = { hills: 0, tunnel: 1, mercury: 2, marbles: 3, waterfall: 4 } as const;
/** How many moments are kept. */
export const ROWS = 128;
export const BALLS = 12;
export interface Show {
  /** Unique on its bench. */
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** How high it lies, as in `Mark`. */
  high?: number;
  scene: number;
  /** Seconds that it has moved, and how strong the bass, the middle and the highs are, 0 to 1. */
  time: number;
  parts: [number, number, number];
  /** Of the whole picture. */
  color: Rgb;
  hue: number;
  /** A ring of `ROWS` rows with a number from 0 to 255 for each part of the sound, the lowest first. */
  rows: Uint8Array;
  /** How many rows there ever were. The fraction is how far it is to the next one. */
  head: number;
  /** For marbles: across and up, as shares of the height, and size. Then how high each of the pistons is. */
  balls?: [x: number, y: number, r: number][];
  pistons?: number[];
  /** What hangs above it. */
  over?: { x: number; y: number; w: number; h: number }[];
}
const OVER = 4;

const VERTEX = `uniform vec4 view, box; uniform vec2 size; out vec2 uv, there;
void main(){ vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); uv = vec2(c.x, 1. - c.y); there = box.xy + c * box.zw;
  vec2 q = (there - view.xy) * view.z / size * 2. - 1.; gl_Position = vec4(q.x, -q.y, 0., 1.); }`;
const FRAGMENT = `in vec2 uv, there; out vec4 o; uniform sampler2D rows; uniform vec4 box, view, parts, balls[${BALLS}], over[${OVER}]; uniform vec3 color; uniform float hue, head, high, pistons[${BALLS}]; uniform int scene; ${SIGHT}
const float ROWS = ${ROWS}., PI = 3.14159265;
float asp, px;
/** How strong this part of the sound was, so many rows ago. */
float was(float part, float age){ return texture(rows, vec2(clamp(part, .004, .996), (min(head - clamp(age, 0., ROWS - 3.), floor(head)) + .5) / ROWS)).r; }
vec3 tone(float t, float s, float v){ vec3 k = clamp(abs(fract(hue + t + vec3(0., 2. / 3., 1. / 3.)) * 6. - 3.) - 1., 0., 1.); return v * mix(vec3(1.), k, s); }

vec3 hills(){
  float most = 0.;
  vec2 sun = vec2((uv.x - .5) * asp, uv.y - .66); float r = .2 + .07 * parts.y, d = length(sun) - r;
  vec3 c = mix(tone(.02, .7, .13), tone(-.12, .8, .03), uv.y);
  // The sun, with a gap now and then toward its foot.
  float gaps = step(.5 - .55 * smoothstep(r * .5, -r, sun.y), .5 + .5 * sin(sun.y * 95.)) ;
  c = mix(c, mix(tone(.1, .75, 1.), tone(-.08, .8, 1.), smoothstep(-r, r, -sun.y)), clamp(.5 - d / px, 0., 1.) * max(gaps, step(.02, sun.y)));
  c += tone(0., .7, .22) * exp(-max(d, 0.) * 7.) * (.4 + .6 * parts.y);
  const float GAP = 4.; float first = floor(head / GAP) * GAP;
  for (int i = 0; i < 28; i++) {
    float age = head - (first - float(i) * GAP), far = age / (28. * GAP);
    if (far > 1.) break;
    float wide = mix(.5, 1.25, far) / .5, x = (uv.x - .5) * wide, part = abs(x) * 1.7;
    float base = .03 + .56 * pow(far, .72), tall = .34 * mix(1., .42, far);
    float fade = smoothstep(1., .75, part), h = was(part * .9, age) * fade * tall, near = was((part + .012) * .9, age) * fade * tall;
    float slope = (near - h) / .012 * 1.7 * wide / asp, top = base + h, gap = (top - uv.y) / sqrt(1. + slope * slope);
    if (gap > -px) {
      vec3 line = mix(tone(.0, .55, 1.), tone(-.22, .75, .75), far), body = tone(-.06, .75, .05 + .16 * h / tall) * (1. - far * .5);
      float wideness = max(px * .9, .006 * (1. - .6 * far));
      vec3 mine = mix(body, line * (.55 + .7 * h / tall), smoothstep(wideness + px, wideness - px, gap));
      c = mix(c, mine, clamp(gap / px + 1., 0., 1.));
      if (gap > 0.) break;
    }
  }
  return c;
}
vec3 tunnel(){
  vec2 p = (uv - .5) * vec2(asp, 1.) * 2.; float t = parts.x;
  vec2 bend = vec2(sin(t * .37), cos(t * .29)) * .3; p -= bend * exp(-length(p) * 1.2);
  float r = length(p), a = atan(p.y, p.x) + .25 * sin(t * .21) * 2. + .35 * r;
  // What sounds now is at the far end, and comes nearer.
  float c_ = .05, age = log(1. + r * 6.) / c_, step_ = 4.;
  float sides = 20., s = fract(a / (2. * PI)) * sides, seg = floor(s), part = abs(fract((seg + .5) / sides * 2.) * 2. - 1.);
  float at = (head - age) / step_, ring = floor(at), v = was(part, head - (ring + .5) * step_);
  float big = (1. + 6. * r) * c_ / 6., one = px * 2.;
  vec2 edge = vec2(min(fract(at), 1. - fract(at)) * step_ * big, min(fract(s), 1. - fract(s)) / sides * 2. * PI * r);
  float inside = smoothstep(.0, one * 1.5, min(edge.x, edge.y) - .006 - .018 * r);
  vec3 lit = tone(part * .22 + ring * .006, mix(.85, .35, v * v), v * v * 1.15 + .035);
  float bevel = 1. + .35 * smoothstep(.05 * r + .01, 0., min(edge.x, edge.y));
  vec3 c = mix(vec3(.012), lit * bevel, inside) * smoothstep(.02, .22, r);
  return c + tone(.1, .5, 1.) * (.04 + .6 * parts.y * parts.y) * exp(-r * 13.);
}
vec3 studio(vec3 n){
  // What a polished thing reflects: lamps in long boxes above and at the sides, and a dark floor.
  vec3 v = reflect(vec3(0., 0., -1.), n);
  float top = smoothstep(.25, .32, v.y) * smoothstep(.86, .78, v.y) * smoothstep(.75, .68, abs(v.x + .1)), side = smoothstep(.62, .68, v.x) * smoothstep(.98, .93, v.x), low = smoothstep(-.3, -.95, v.y);
  return tone(.0, .6, .1) + mix(tone(.02, .3, 1.), vec3(1.), .5) * top * 1.1 + tone(.12, .75, .9) * side + tone(-.1, .8, .75) * low + tone(.0, .7, .3) * smoothstep(-.2, .6, v.y);
}
vec3 mercury(){
  vec2 p = (uv - .5) * vec2(asp, 1.) * 2., g = vec2(0.); float t = parts.x, f = 0.;
  for (int i = 0; i < 9; i++) {
    float k = float(i), v = was((k + .5) / 9., 0.), turn = k * 2.4 + t * (.35 + .05 * k), far = i == 0 ? 0. : .42 + .11 * mod(k, 3.) + .28 * v;
    vec2 at = vec2(cos(turn) * far * min(asp, 1.9), sin(turn * 1.13 + k) * far * .82); float r = i == 0 ? .26 + .3 * parts.y : .1 + .2 * v;
    vec2 d = p - at; float q = dot(d, d) + 1e-4; f += r * r / q; g += -2. * d * r * r / (q * q);
  }
  float edge = (f - 1.) / max(length(g), .001), deep = clamp(1. - 1. / f, 0., 1.);
  vec3 n = normalize(vec3(-g / max(length(g), 1e-4) * sqrt(max(1. - deep, 0.)), sqrt(deep) + .02));
  vec3 back = tone(-.05, .8, .07) * (1.1 - .5 * length(p)) + tone(.0, .7, .12) * exp(min(edge, 0.) * 5.);
  return mix(back, studio(n) * (.45 + .55 * smoothstep(0., .25, deep)), clamp(edge / (px * 2.) + .5, 0., 1.));
}
vec3 marbles(){
  vec2 p = vec2(uv.x * asp, uv.y); vec3 c = mix(tone(.02, .65, .15), tone(-.08, .75, .04), uv.y);
  float each = asp / ${BALLS}., s = p.x / each; int k = int(clamp(s, 0., ${BALLS - 1}.)); float tall = pistons[k], x = (fract(s) - .5) * each, wide = each * .41;
  // A rod in its sleeve, and a plate on top.
  float round_ = sqrt(max(0., 1. - pow(x / (wide * .36), 2.)));
  if (abs(x) < wide * .36 && p.y < tall - .03) c = tone(0., .12, .1 + .55 * pow(round_, 2.) * (.6 + .4 * x / wide + .3));
  vec2 q = abs(vec2(x, p.y - tall + .018)) - vec2(wide, .018) + .009; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .009;
  float hue_ = float(k) / ${BALLS}. * .3 - .1;
  c = mix(c, tone(hue_, .8, .55 + .45 * smoothstep(tall - .03, tall, p.y)), clamp(.5 - d / px, 0., 1.));
  // The bed that they come out of.
  if (p.y < .05) c = mix(vec3(.05), vec3(.16), smoothstep(.03, .05, p.y));
  for (int i = 0; i < ${BALLS}; i++) {
    vec4 b = balls[i]; vec2 m = (p - b.xy) / b.z; float l = length(m), cover = clamp((1. - l) * b.z / px + .5, 0., 1.);
    if (cover <= 0.) continue;
    vec3 n = vec3(m, sqrt(max(0., 1. - l * l))); float h = float(i) / ${BALLS}. * .3 - .1;
    vec3 glass = tone(h, .85, .22 + .5 * pow(max(0., dot(n, normalize(vec3(.35, -.7, .4)))), 2.) + .35 * max(0., n.y));
    float twist = b.w + n.x * 1.5; float vein = smoothstep(.16, .08, abs(n.y * cos(twist) + n.x * sin(twist)) ) * n.z;
    glass = mix(glass, tone(h + .5, .25, 1.), vein * .75);
    glass += vec3(1.) * (smoothstep(.955, .975, dot(n, normalize(vec3(-.42, .55, .72)))) * .95) + tone(h, .4, .35) * pow(1. - n.z, 3.);
    c = mix(c, glass, cover);
  }
  return c;
}
vec3 waterfall(){
  float v = was(uv.x, (1. - uv.y) * (ROWS - 4.)); v = v * v * (1.3 - .3 * v);
  return mix(mix(vec3(.02, .025, .035), color * .75, smoothstep(0., .45, v)), mix(color, vec3(1.), .85), smoothstep(.4, 1., v));
}
void main(){
  if (behind(high)) discard;
  for (int i = 0; i < ${OVER}; i++) if (all(greaterThan(there, over[i].xy)) && all(lessThan(there, over[i].xy + over[i].zw))) discard;
  asp = box.z / box.w; px = 1. / (view.z * box.w);
  // The corners of the glass.
  vec2 q = abs(there - box.xy - box.zw * .5) - box.zw * .5 + 3.; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - 3., a = clamp(.5 - d * view.z, 0., 1.);
  vec3 c = scene == ${SHOWS.hills} ? hills() : scene == ${SHOWS.tunnel} ? tunnel() : scene == ${SHOWS.mercury} ? mercury() : scene == ${SHOWS.marbles} ? marbles() : waterfall();
  o = vec4(clamp(c, 0., 1.) * a, a); }`;

interface Kept {
  texture: WebGLTexture;
  columns: number;
  /** The rows that it has. */
  head: number;
}
export class Shows {
  private made: { program: WebGLProgram; at: Map<string, WebGLUniformLocation | null>; none: WebGLVertexArrayObject } | null = null;
  private readonly kept = new Map<string, Kept>();
  private list: Show[] = [];

  constructor(private readonly gl: WebGL2RenderingContext) {}
  set(list: Show[]): void {
    this.list = list;
    for (const [id, { texture }] of this.kept) {
      if (list.some((s) => s.id === id)) continue;
      this.gl.deleteTexture(texture);
      this.kept.delete(id);
    }
  }
  /** The shader is only made once there is something for it, as most patches have none. */
  private ready(): NonNullable<Shows['made']> {
    if (this.made) return this.made;
    const { gl } = this;
    const made = program(gl, VERTEX, FRAGMENT);
    const names = ['view', 'size', 'box', 'parts', 'balls', 'over', 'color', 'hue', 'head', 'high', 'pistons', 'scene', 'rows', 'sight', 'lean'];
    return (this.made = { program: made, at: new Map(names.map((name) => [name, gl.getUniformLocation(made, name)])), none: gl.createVertexArray() });
  }
  /** Takes over the rows that are new, in the texture that is bound then. */
  private load({ id, rows, head }: Show): void {
    const { gl } = this;
    const columns = rows.length / ROWS;
    const now = Math.floor(head);
    let kept = this.kept.get(id);
    if (kept && kept.columns !== columns) {
      gl.deleteTexture(kept.texture);
      kept = undefined;
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (!kept) {
      kept = { texture: gl.createTexture(), columns, head: -Infinity };
      this.kept.set(id, kept);
      gl.bindTexture(gl.TEXTURE_2D, kept.texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, columns, ROWS);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.REPEAT]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
    } else gl.bindTexture(gl.TEXTURE_2D, kept.texture);
    const put = (row: number, count: number) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, columns, count, gl.RED, gl.UNSIGNED_BYTE, rows, row * columns);
    if (now < kept.head || now - kept.head >= ROWS) put(0, ROWS);
    // The newest one may have changed since.
    else for (let i = kept.head; i <= now; i++) put(i % ROWS, 1);
    kept.head = now;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }
  /** Called by `Paint`, which has set the rest up. */
  draw(view: View, w: number, h: number, ratio: number, sight: Sight | null): void {
    if (!this.list.length) return;
    const { gl } = this;
    const { program: made, at, none } = this.ready();
    const of = (name: string) => at.get(name) ?? null;
    gl.useProgram(made);
    gl.bindVertexArray(none);
    const scale = view.scale * ratio;
    gl.uniform4f(of('view'), view.x, view.y, scale, 0);
    gl.uniform2f(of('size'), w, h);
    gl.uniform1i(of('rows'), 0);
    look(gl, of('sight'), of('lean'), sight, (h / 2 / scale) * MM);
    for (const s of this.list) {
      if ((s.x + s.w - view.x) * scale < 0 || (s.y + s.h - view.y) * scale < 0 || (s.x - view.x) * scale > w || (s.y - view.y) * scale > h) continue;
      this.load(s);
      gl.uniform4f(of('box'), s.x, s.y, s.w, s.h);
      gl.uniform4f(of('parts'), s.time, ...s.parts);
      gl.uniform3f(of('color'), ...s.color);
      gl.uniform1f(of('hue'), s.hue);
      // Only where it is in the ring counts, and a small number keeps its fraction.
      gl.uniform1f(of('head'), (s.head % ROWS) + ROWS);
      gl.uniform1f(of('high'), s.high ?? JACK * 1000);
      gl.uniform1i(of('scene'), s.scene);
      const balls = new Float32Array(4 * BALLS);
      s.balls?.slice(0, BALLS).forEach(([x, y, r], i) => balls.set([x, y, r, x / r], 4 * i));
      gl.uniform4fv(of('balls'), balls);
      gl.uniform1fv(of('pistons'), Float32Array.from({ length: BALLS }, (_, i) => s.pistons?.[i] ?? 0));
      const over = new Float32Array(4 * OVER);
      s.over?.slice(0, OVER).forEach((q, i) => over.set([q.x, q.y, q.w, q.h], 4 * i));
      gl.uniform4fv(of('over'), over);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}
