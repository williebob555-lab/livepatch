/* How the picked block looks: its shape, its colour, its lettering and where its controls are. */
import { fitPoints, formOf, Paint, rgb, SHAPES, simplify, Stage, trace, type Mark, type ShapePoint } from '@livepatch/gear';
import { el, fits, isPoint, jackPart, KINDS, lookOf, nameOf, allPieces, still, type Bench, type Mirror, type Piece, type Style } from '@livepatch/bench';
import type { Edit } from '@livepatch/protocol';
import { keep, recall } from './store.ts';

const COLORS = ['#138a58', '#0f8f94', '#1488d8', '#2f4fc4', '#7a35b0', '#c2307c', '#cf2f26', '#e8701a', '#e0a80c', '#d9dcdc', '#6b7480', '#1d2229'];
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag: string, props: Record<string, string | number>, ...children: Node[]): SVGElement {
  const made = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props)) made.setAttribute(k, String(v));
  made.append(...children);
  return made;
}
const path = (points: ShapePoint[], w: number, h: number) => `M${trace(points, w, h).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`;
const SQUARE: ShapePoint[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
/** Shapes that a person drew and kept, on this computer. */
const own = () => recall<{ name: string; points: ShapePoint[] }[]>('shapes', [], (list) => Array.isArray(list) && list.every((s) => Array.isArray(s?.points) && s.points.length > 2));
const section = (title: string, ...children: Node[]) => el('section', {}, el('h3', { className: 'pn-section-title', textContent: title }), ...children);

export class Customize {
  readonly element = el('div', { className: 'pn-panel pn-customize' });
  /** The panel has another size, or came into view. */
  readonly laid: () => void;
  readonly close: () => void;
  constructor(bench: Bench) {
    ({ laid: this.laid, close: this.close } = start(this.element, bench));
  }
}

/** A case that is modelled as a whole, like the Mixer's, has only one shape. */
/** A rack module keeps its shape too: it stands side by side with others. */
const fixed = (p: Piece) => !!formOf(p).body || p.form === 'module';

function start(root: HTMLElement, bench: Bench): { laid(): void; close(): void } {
  const canvas = el('canvas');
  const over = svg('svg', { class: 'pn-over' });
  const hint = el('p', { className: 'pn-help' });
  const none = el('p', { className: 'pn-none', textContent: 'Click a block on the bench to change how it looks.' });
  const heading = el('h2');
  /** What the block itself lets one set, such as the channels of the Mixer. */
  const settingsBox = el('section', { className: 'pn-block-settings' });
  const looks = el('div');
  const side = el('div', { className: 'pn-form' }, heading, settingsBox, looks);
  const mode = (textContent: string, title: string) => el('button', { type: 'button', textContent, title });
  const [move, bendIt, draw] = [mode('Controls', 'Move the controls and jacks'), mode('Shape', 'Change the outline'), mode('Draw', 'Draw a new outline')];
  const bar = el('div', { className: 'pn-modes' }, el('div', { className: 'pn-segments' }, move, bendIt, draw));
  const left = el('div', { className: 'pn-easel' }, canvas, over, bar, hint);
  root.append(el('div', {}, left, side), none);

  const stage = new Stage(canvas);
  const paint = new Paint(stage.gl);
  let closed = false;
  let picked: string | null = bench.picked();
  let p: Piece | undefined;
  let doing: 'move' | 'shape' | 'draw' = 'move';
  let view = { x: 0, y: 0, scale: 1 };
  let hand: { part: string; from: [number, number]; at: [number, number] } | { corner: number; points: ShapePoint[] } | { line: [number, number][] } | null = null;
  let cancel: (() => void) | null = null;
  let panel = '';
  /** The gear that the fields are for. */
  let shown = '';
  let settings: { of: string; mirror: Mirror; close?(): void } | null = null;

  const stop = bench.on((what) => {
    if (what === 'picked') {
      const id = bench.picked();
      // Nothing picked: the last one stays, so that it can still be changed.
      if (!id || id === picked) return;
      picked = id;
      doing = 'move';
      hand = null;
    } else if (what !== 'patch' && what !== 'values') return;
    touch();
  });

  // ---------------------------------------------------------------- changes
  const edits = (change: Partial<Style>): Edit[] => {
    const { mirror } = bench;
    if (!p || !mirror) return [];
    const style: Style = { ...p.style, ...change };
    for (const k of Object.keys(style) as (keyof Style)[]) {
      const v = style[k];
      if (v === undefined || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) delete style[k];
    }
    return p.blocks.map((id) => {
      const { style: _, ...look } = lookOf(mirror.patch.blocks[id]!);
      return { edit: 'setLook', id, look: Object.keys(style).length ? { ...look, style } : look };
    });
  };
  const change = (c: Partial<Style>) => void bench.mirror?.edit(edits(c));
  const live = (c: Partial<Style>) => bench.mirror?.hold(edits(c));
  const done = () => void bench.mirror?.release();
  const points = (): ShapePoint[] => p?.style.shape ?? SQUARE;

  // ---------------------------------------------------------------- picture
  function touch(): void {
    if (cancel || closed || !root.isConnected) return;
    // The panel may be in a window of its own, which has its own frames.
    const its = root.ownerDocument.defaultView ?? window;
    const id = its.requestAnimationFrame(frame);
    cancel = () => its.cancelAnimationFrame(id);
  }
  function frame(): void {
    cancel = null;
    const { mirror } = bench;
    p = picked && mirror ? allPieces(mirror).find((q) => q.id === picked || q.blocks.includes(picked!)) : undefined;
    none.hidden = !!p;
    const w = left.clientWidth;
    const h = left.clientHeight;
    if (!w || !h) return;
    if (p) Object.assign(p, { x: 0, y: 0 });
    if (p && !(hand && 'part' in hand)) {
      const scale = Math.min(2.4, (w - 90) / p.w, (h - 110) / p.h);
      view = { x: p.w / 2 - w / 2 / scale, y: p.h / 2 - (h / 2 + 4) / scale, scale };
    }
    const ratio = Math.min(2, root.ownerDocument.defaultView?.devicePixelRatio || 1);
    stage.gear(p ? [p] : []);
    const dark: Mark[] = (p?.meters ?? []).flatMap((m) => {
      const n = Math.max(1, m.id === 'gate' ? 1 : Math.round((m.upright ? m.h : m.w) / (m.step ?? 8)));
      return Array.from({ length: n }, (_, i): Mark => {
        const step = (m.upright ? m.h : m.w) / n;
        return { kind: 'bar', x: m.x + (m.upright ? 0 : i * step + 0.8), y: m.y + (m.upright ? i * step + 0.8 : 0), w: m.upright ? m.w : step - 1.6, h: m.upright ? step - 1.6 : m.h, r: 1, color: rgb('#2a3036') };
      });
    });
    paint.marks('screens', p?.drawn ?? []);
    const screen = p ? still(p, false) : { marks: [], words: [], shows: [] };
    paint.shows(screen.shows);
    paint.marks('levels', [...dark, ...screen.marks]);
    paint.words([...(p?.words ?? []), ...screen.words].map((t) => ({ ...t, px: t.size * view.scale })), ratio);
    stage.draw(view, w, h, ratio);
    paint.draw(view, canvas.width, canvas.height, ratio);
    handles();
    sidebar();
  }
  const X = (x: number) => (x - view.x) * view.scale;
  const Y = (y: number) => (y - view.y) * view.scale;

  /** What can be taken hold of, over the picture. */
  function handles(): void {
    over.replaceChildren();
    bar.hidden = hint.hidden = !p || fixed(p);
    if (!p || fixed(p)) return;
    const canMove = p.parts.size > 0;
    move.disabled = !canMove;
    if (doing === 'move' && !canMove) doing = 'shape';
    for (const [b, m] of [[move, 'move'], [bendIt, 'shape'], [draw, 'draw']] as const) b.ariaPressed = String(doing === m);
    if (doing === 'move') {
      hint.textContent = 'Drag a control, the name or a jack. Double-click puts it back.';
      for (const [id, { title, needs: [x0, y0, x1, y1] }] of p.parts) {
        const r = svg('rect', { x: X(x0 + p.face.x), y: Y(y0 + p.face.y), width: (x1 - x0) * view.scale, height: (y1 - y0) * view.scale, rx: 6, class: 'pn-part', 'data-part': id }, svg('title', {}));
        r.firstChild!.textContent = title;
        over.append(r);
      }
      for (const s of p.sockets) {
        const x = s.x - s.dx * ((s.neck ?? 0) + 40);
        over.append(svg('rect', { x: X(Math.min(x, s.x)), y: Y(s.y - 14), width: Math.abs(x - s.x) * view.scale, height: 28 * view.scale, rx: 6, class: 'pn-part', 'data-part': jackPart(s) }));
      }
    } else if (doing === 'shape') {
      hint.textContent = 'Drag a corner. Click the line to add one. Double-click a corner to round it, right-click to remove it.';
      const list = hand && 'corner' in hand ? hand.points : points();
      const move = `translate(${X(0)} ${Y(0)})`;
      const d = path(list, p.w * view.scale, p.h * view.scale);
      over.append(svg('path', { d, transform: move, class: 'pn-line' }), svg('path', { d, transform: move, class: 'pn-grab', 'data-line': 1 }));
      list.forEach((q, i) => over.append(svg('circle', { cx: X(q.x * p!.w), cy: Y(q.y * p!.h), r: 7, class: q.c ? 'pn-corner pn-round' : 'pn-corner', 'data-corner': i })));
    } else {
      hint.textContent = 'Draw the shape in one stroke.';
      over.append(svg('rect', { x: 0, y: 0, width: '100%', height: '100%', class: 'pn-sheet' }));
      if (hand && 'line' in hand) over.append(svg('path', { d: `M${hand.line.map(([x, y]) => `${X(x)},${Y(y)}`).join('L')}`, class: 'pn-line' }));
    }
  }

  // ------------------------------------------------------------------ hands
  const at = (e: MouseEvent): [number, number] => {
    const r = left.getBoundingClientRect();
    return [view.x + (e.clientX - r.left) / view.scale, view.y + (e.clientY - r.top) / view.scale];
  };
  const about = (e: Event, what: string) => (e.target as Element).getAttribute(`data-${what}`);
  const set = (list: ShapePoint[]) => change({ shape: fitPoints(list) });
  over.addEventListener('pointerdown', (e) => {
    if (!p || (e as PointerEvent).button) return;
    const here = at(e as PointerEvent);
    const [name, corner] = [about(e, 'part'), about(e, 'corner')];
    if (name) {
      const jack = p.sockets.find((s) => name === jackPart(s));
      const home: [number, number] = jack ? [0, jack.y - p.face.y] : p.parts.get(name)!.at;
      hand = { part: name, from: [here[0] - home[0], here[1] - home[1]], at: home };
    } else if (corner) hand = { corner: +corner, points: points().map((q) => ({ ...q })) };
    else if (about(e, 'line')) {
      // A new corner between the two whose stretch of line was clicked.
      const list = points().map((q) => ({ ...q }));
      const spot = { x: here[0] / p.w, y: here[1] / p.h };
      let [best, least] = [0, Infinity];
      list.forEach((a, i) => {
        const b = list[(i + 1) % list.length]!;
        const [vx, vy] = [(b.x - a.x) * p!.w, (b.y - a.y) * p!.h];
        const t = Math.max(0, Math.min(1, ((spot.x - a.x) * p!.w * vx + (spot.y - a.y) * p!.h * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot((spot.x - a.x) * p!.w - vx * t, (spot.y - a.y) * p!.h - vy * t);
        if (d < least) [best, least] = [i, d];
      });
      list.splice(best + 1, 0, spot);
      hand = { corner: best + 1, points: list };
    } else if (doing === 'draw') hand = { line: [here] };
    if (hand) left.setPointerCapture((e as PointerEvent).pointerId);
    touch();
  });
  left.addEventListener('pointermove', (e) => {
    if (!hand || !p) return;
    const [x, y] = at(e);
    if ('part' in hand) {
      const to: [number, number] = [Math.round((x - hand.from[0]) / 5) * 5, Math.round((y - hand.from[1]) / 5) * 5];
      if ((to[0] === hand.at[0] && to[1] === hand.at[1]) || (!hand.part.startsWith('jack ') && !fits(p, hand.part, to))) return;
      hand.at = to;
      live({ places: { ...p.style.places, [hand.part]: to } });
    } else if ('corner' in hand) {
      const q = hand.points[hand.corner]!;
      const stick = (v: number) => ([0, 0.5, 1].find((s) => Math.abs(v - s) < 0.018) ?? v);
      Object.assign(q, { x: stick(x / p.w), y: stick(y / p.h) });
      touch();
    } else {
      const last = hand.line[hand.line.length - 1]!;
      if (Math.hypot(x - last[0], y - last[1]) > 3 / view.scale) hand.line.push([x, y]);
      touch();
    }
  });
  left.addEventListener('pointerup', () => {
    const h = hand;
    hand = null;
    if (!h) return;
    if ('part' in h) done();
    else if ('corner' in h) {
      if (JSON.stringify(h.points) !== JSON.stringify(points())) set(h.points);
    } else if (h.line.length > 8) {
      const line = simplify(h.line, 5);
      const [a, b] = [line[0]!, line[line.length - 1]!];
      if (line.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 25) line.pop();
      const list = line.map(([x, y], i) => {
        // Where the line turns only a little, it was meant to be round.
        const [p0, p1] = [line[(i + line.length - 1) % line.length]!, line[(i + 1) % line.length]!];
        const turn = Math.abs(Math.atan2((x - p0[0]) * (p1[1] - y) - (y - p0[1]) * (p1[0] - x), (x - p0[0]) * (p1[0] - x) + (y - p0[1]) * (p1[1] - y)));
        return { x, y, ...(turn < 0.9 ? { c: true } : {}) };
      });
      if (list.length > 2) {
        doing = 'shape';
        set(list);
      }
    }
    touch();
  });
  left.addEventListener('pointercancel', () => {
    if (hand && 'part' in hand) done();
    hand = null;
    touch();
  });
  over.addEventListener('dblclick', (e) => {
    if (!p) return;
    const [name, corner] = [about(e, 'part'), about(e, 'corner')];
    if (name) {
      const { [name]: _, ...places } = p.style.places ?? {};
      change({ places });
    } else if (corner) set(points().map((q, i) => (i === +corner ? { x: q.x, y: q.y, ...(q.c ? {} : { c: true }) } : q)));
  });
  over.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const corner = about(e, 'corner');
    if (corner && points().length > 3) set(points().filter((_, i) => i !== +corner));
  });
  for (const [b, m] of [[move, 'move'], [bendIt, 'shape'], [draw, 'draw']] as const) {
    b.onclick = () => {
      doing = m;
      touch();
    };
  }

  // --------------------------------------------------------------- the side
  function sidebar(): void {
    const { mirror } = bench;
    if (!p || !mirror) return;
    const { blocks } = p;
    const block = mirror.patch.blocks[blocks[0]!]!;
    heading.textContent = blocks.length > 1 ? KINDS[p.kind]!.title : block.name;
    if (settings?.of !== p.id || settings.mirror !== mirror) {
      settings?.close?.();
      const its = bench.settings(p.id);
      settings = { of: p.id, mirror, ...(its ? { close: its.close } : {}) };
      settingsBox.replaceChildren(...(its ? [el('h3', { className: 'pn-section-title', textContent: 'Settings' }), its.element] : []));
      settingsBox.hidden = !its;
    }
    const now = JSON.stringify([p.id, block.name, p.style, own()]);
    // What is being typed or dragged must not be replaced, also when an earlier change arrives only now.
    const busy = root.ownerDocument.activeElement;
    if (now === panel || (shown === p.id && busy instanceof HTMLInputElement && looks.contains(busy))) return;
    const top = shown === p.id ? side.scrollTop : 0;
    panel = now;
    shown = p.id;
    const { style } = p;
    const kind = KINDS[p.kind]!;
    const shape = JSON.stringify(style.shape ?? null);
    const tile = (name: string, list: ShapePoint[] | null) => {
      const button = el('button', { type: 'button', title: name, ariaLabel: name, ariaPressed: String(JSON.stringify(list) === shape) });
      button.append(svg('svg', { viewBox: '-3 -3 46 54' }, svg('path', { d: path(list ?? SQUARE, 40, 48) })));
      button.onclick = () => {
        change({ shape: list ?? undefined });
      };
      return button;
    };
    const mine = own();
    const shapes = el('div', { className: 'pn-shapes' }, ...SHAPES.map((s) => tile(s.name, s.points)), ...mine.map((s) => tile(s.name, s.points)));
    const known = [...SHAPES, ...mine].some((s) => JSON.stringify(s.points) === shape);
    const isMine = mine.some((s) => JSON.stringify(s.points) === shape);
    const keeper = el('button', { type: 'button', className: 'pn-button', textContent: isMine ? 'Forget this shape' : 'Keep this shape', hidden: known && !isMine });
    keeper.onclick = () => {
      const rest = mine.filter((s) => JSON.stringify(s.points) !== shape);
      keep('shapes', isMine || !style.shape ? rest : [...rest, { name: `My shape ${rest.length + 1}`, points: style.shape }]);
      touch();
    };
    const size = el('input', { type: 'range', min: '1', max: '2', step: '0.05', value: String(style.size ?? 1) });
    size.oninput = () => live({ size: +size.value > 1 ? +size.value : undefined });
    size.onchange = done;
    // Each part that takes a colour of its own. The standard one is not saved, so that it can change with the app.
    const painted = (id: string, usual: string, color: string): Partial<Style> => {
      const now = color === usual ? undefined : color;
      if (id === 'body') return { color: now };
      const { [id]: _, ...rest } = p!.style.colors ?? {};
      return { colors: now ? { ...rest, [id]: now } : rest };
    };
    const swatches = ({ id, title, usual }: Piece['coats'][number]) => {
      const is = (id === 'body' ? style.color : style.colors?.[id]) ?? usual;
      const row = el('div', { className: 'pn-colors', role: 'group', ariaLabel: title }, ...[...new Set([usual, ...COLORS])].map((c) => {
        const button = el('button', { type: 'button', title: c === usual ? 'Standard' : c, ariaLabel: c === usual ? 'Standard' : c, ariaPressed: String(c === is) });
        button.style.background = c;
        button.onclick = () => {
          change(painted(id, usual, c));
        };
        return button;
      }));
      const any = el('input', { type: 'color', value: is, title: 'Any color', ariaLabel: `Any color for ${title}` });
      any.oninput = () => live(painted(id, usual, any.value));
      any.onchange = done;
      row.append(any);
      row.dataset['part'] = id;
      return p!.coats.length > 1 ? [el('h4', { textContent: title }), row] : [row];
    };
    const field = (label: string, value: string, usual: string, save: (text: string) => void) => {
      const input = el('input', { className: 'pn-field', value, placeholder: usual, maxLength: 40, spellcheck: false });
      input.onchange = () => save(input.value.trim());
      input.onkeydown = (e) => {
        if (e.key === 'Enter') input.blur();
      };
      return el('label', {}, el('span', { textContent: label }), input);
    };
    const titles: [string, string][] = p.form !== 'pedal' ? [] : [
      ...(mirror.kind(p.kind)?.params ?? []).filter((q) => q.unit !== 'switch' && !isPoint(q.id)).map((q): [string, string] => [q.id, q.title]),
      ...p.sockets.flatMap((s): [string, string][] => {
        const label = p!.names.get(`label ${jackPart(s)}`)?.label;
        return label ? [[label.id, label.usual]] : [];
      }),
    ];
    const { now: called, usual: standard, edits: renamed } = nameOf(bench.mirror!, p, p.names.get('title') ?? { block: blocks[0]! });
    const names = [field('Name', called, standard ?? kind.title, (name) => (name || standard !== null) && void bench.mirror?.edit(renamed(name)))];
    // A rack with one jack has two names: its own and that of the jack.
    if (p.names.has('title') && p.blocks.length === 1) names.push(field('Jack', block.name, block.name, (name) => name && void bench.mirror?.edit([{ edit: 'renameBlock', id: blocks[0]!, name }])));
    const labels = titles.map(([id, usual]) => field(usual, style.labels?.[id] ?? '', usual, (text) => {
      const { [id]: _, ...rest } = p!.style.labels ?? {};
      change({ labels: text && text !== usual ? { ...rest, [id]: text } : rest });
    }));
    const reset = el('button', { type: 'button', className: 'pn-button', textContent: 'Back to the standard look', disabled: !Object.keys(style).length });
    reset.onclick = () => change({ color: undefined, colors: undefined, shape: undefined, size: undefined, labels: undefined, places: undefined });
    looks.replaceChildren(
      ...(fixed(p) ? [] : [section('Shape', shapes, keeper, el('label', {}, el('span', { textContent: 'Room' }), size))]),
      section('Color', ...p.coats.flatMap(swatches)),
      ...(names.length || labels.length ? [section('Labels', ...names, ...labels)] : []),
      el('section', {}, reset),
    );
    side.scrollTop = top;
  }
  side.addEventListener('focusout', () => setTimeout(touch));
  touch();
  return {
    laid: touch,
    close: () => {
      closed = true;
      cancel?.();
      settings?.close?.();
      stop();
      stage.close();
      root.remove();
    },
  };
}
