/* The glass of a unit's screen. What is behind it was drawn before, at the very place where the screen is, so the last
   picture before going through it and the first one behind it are the same, pixel for pixel. In between one sees what a
   screen is made of: its pixels, its colours coming apart, the light on the glass, and a wave where one goes through. */
import { look } from './paint.ts';
import { program, SIGHT, type Sight } from './stage.ts';

/** On the canvas, in pixels from its upper left. */
export interface Pane {
  x: number;
  y: number;
  w: number;
  h: number;
}
const VERTEX = `uniform vec4 pane; uniform vec2 size; out vec2 at;
void main(){ vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); at = c; vec2 q = (pane.xy + c * pane.zw) / size * 2. - 1.; gl_Position = vec4(q.x, -q.y, 0., 1.); }`;
const FRAGMENT = `in vec2 at; uniform sampler2D page; uniform vec4 pane, over; uniform vec2 size, slip; uniform float near, cell, high; out vec4 o; ${SIGHT}
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
vec3 see(vec2 p){ vec2 lo = max(vec2(.5), vec2(pane.x, size.y - pane.y - pane.w) + .5 + slip), hi = min(size - .5, vec2(pane.x + pane.z, size.y - pane.y) - .5 + slip); return texture(page, clamp(p + slip, lo, hi) / size).rgb; }
void main(){
  vec2 here = gl_FragCoord.xy, flat_ = vec2(here.x, size.y - here.y);
  if (over.z > 0. && all(greaterThan(flat_, over.xy)) && all(lessThan(flat_, over.xy + over.zw))) discard;
  if (behind(high)) discard;
  if (near >= 1.) { o = vec4(see(here), 1.); return; }
  vec2 mid = at - .5; float wideness = pane.z / pane.w, far = length(mid * vec2(wideness, 1.));
  // The wave starts in the middle and is out of the picture on the other side.
  float go = smoothstep(.5, 1., near), front = go * 1.35 - .12, band = exp(-pow((far - front) * 9., 2.)) * sin(3.1416 * go);
  vec2 p = here + normalize(mid + 1e-5) * vec2(1., -1.) * band * pane.w * .035;
  float apart = (band * .012 + .0035 * sin(3.1416 * smoothstep(.25, 1., near))) * pane.z * (.3 + far);
  vec2 away = normalize(mid + 1e-5) * vec2(1., -1.) * apart;
  vec3 clear = vec3(see(p + away).r, see(p).g, see(p - away).b);
  // Its pixels are seen as soon as they are large enough, and dissolve one by one behind the wave.
  vec2 grid = vec2(at.x, 1. - at.y) * pane.zw / cell, id = floor(grid), in_ = fract(grid);
  vec2 origin = vec2(pane.x, size.y - pane.y - pane.w);
  vec3 dot_ = see(origin + (id + .5) * cell);
  vec3 stripe = smoothstep(.30, .12, abs(in_.x - vec3(.18, .5, .82)));
  float seam = smoothstep(.0, .14, in_.y) * smoothstep(1., .86, in_.y);
  vec3 lit = dot_ * mix(vec3(1.), stripe * 2.1 + .22, .8) * mix(1., .55 + .6 * seam, .9);
  float big = smoothstep(2.2, 4.5, cell), gone = step(hash(id), smoothstep(front - .02, front - .3, far) * step(.001, go) + smoothstep(.9, 1., near));
  vec3 c = mix(clear, lit, big * (1. - gone));
  c = mix(c, c * 1.12 + .012, 1. - near);
  // Light on the glass. It moves with the way in, and stays outside.
  float slant = at.x * .9 + at.y * .45 - near * 1.25;
  float shine = smoothstep(.02, .1, slant) * smoothstep(.4, .3, slant) + .55 * smoothstep(.46, .49, slant) * smoothstep(.6, .55, slant);
  c += vec3(.75, .87, 1.) * shine * (.035 + .14 * near) * (1. - smoothstep(.8, 1., near));
  c += vec3(.5, .8, 1.) * band * .22;
  // The glass lies just below its frame, which throws a thin shadow on it from the upper left.
  float shade = smoothstep(.02, .0, at.x * wideness) * .3 + smoothstep(.03, .0, at.y) * .35;
  c *= 1. - min(.75, shade) * (1. - smoothstep(.0, .8, near));
  vec2 rim = min(at, 1. - at) * vec2(wideness, 1.); float corner = min(rim.x, rim.y);
  c *= mix(1., smoothstep(-.03, .07, corner), 1. - near);
  o = vec4(c, 1.);
}`;

export class Glass {
  private readonly program: WebGLProgram;
  private readonly at: Record<string, WebGLUniformLocation | null> = {};
  private readonly none: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = program(gl, VERTEX, FRAGMENT);
    for (const name of ['pane', 'size', 'near', 'cell', 'over', 'slip', 'high', 'sight', 'lean']) this.at[name] = gl.getUniformLocation(this.program, name);
    this.none = gl.createVertexArray();
  }
  /** `near` is 0 for a screen on the bench and 1 right behind its glass, `cell` the size of its pixels. `over` is gear
      that hangs above it. `slip` is how far the picture was drawn from where the glass is seen, when the camera leans,
      and `seen` what the camera saw then, with how high the glass lies. */
  draw(page: WebGLTexture, pane: Pane, near: number, cell: number, w: number, h: number, over?: Pane, slip = 0, seen?: { sight: Sight | null; half: number; high: number }): void {
    const { gl, at } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    for (const what of [gl.DEPTH_TEST, gl.CULL_FACE, gl.BLEND, gl.SCISSOR_TEST, gl.STENCIL_TEST]) gl.disable(what);
    gl.useProgram(this.program);
    gl.uniform4f(at['pane']!, pane.x, pane.y, pane.w, pane.h);
    gl.uniform4f(at['over']!, over?.x ?? 0, over?.y ?? 0, over?.w ?? 0, over?.h ?? 0);
    gl.uniform2f(at['size']!, w, h);
    gl.uniform2f(at['slip']!, 0, slip);
    gl.uniform1f(at['near']!, near);
    gl.uniform1f(at['high']!, seen?.high ?? 0);
    look(gl, at['sight']!, at['lean']!, seen?.sight ?? null, seen?.half ?? 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, seen?.sight?.depth ?? page);
    gl.uniform1f(at['cell']!, cell);
    gl.bindVertexArray(this.none);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, page);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}
/** A piece of the canvas, kept as a texture as large as the canvas, so that places in both are the same. */
export class Page {
  readonly texture: WebGLTexture;
  private readonly frame: WebGLFramebuffer;
  private size = '';

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.texture = gl.createTexture();
    this.frame = gl.createFramebuffer();
  }
  take({ x, y, w, h }: Pane): void {
    const { gl } = this;
    const [W, H] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    if (this.size !== `${W} ${H}`) {
      this.size = `${W} ${H}`;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
    }
    const [x0, x1] = [Math.max(0, x), Math.min(W, x + w)];
    const [y0, y1] = [Math.max(0, H - y - h), Math.min(H, H - y)];
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.frame);
    if (x1 > x0 && y1 > y0) gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  close(): void {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteFramebuffer(this.frame);
  }
}
