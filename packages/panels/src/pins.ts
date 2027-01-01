/* Cards that stay in view while the bench moves under them: the levels of some gear, and its knobs if wanted. They snap to
   the corners of the bench and stack there, so they never cover each other. Taken over from LiveBench (packages/workspace/src/pins). */
import { el, isPoint, KINDS, allPieces, say, valueOf, type Bench, type Mirror, type Piece } from '@livepatch/bench';
import { fromTravel, toTravel, type Param } from '@livepatch/protocol';
import { iconButton } from './parts.ts';
import { keep, recall } from './store.ts';

const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
type Corner = (typeof CORNERS)[number];
interface Pin {
  /** Of the piece of gear. */
  id: string;
  corner: Corner;
  /** In pixels. Missing until a person has resized it. */
  width?: number;
  /** With its knobs. */
  whole?: boolean;
}
const LEAST = 150;
const USUAL = 240;
/** Gear of other patches stays in the list, so it must not grow for ever. */
const MOST = 60;
const isPin = (value: unknown): value is Pin => typeof (value as Pin | null)?.id === 'string' && CORNERS.includes((value as Pin).corner);

interface Card {
  element: HTMLElement;
  title: HTMLElement;
  whole: HTMLButtonElement;
  levels: HTMLElement;
  turns: HTMLElement;
  /** What it was made for. Made anew when this changes. */
  made: string;
  lamps: HTMLCanvasElement[];
  knobs: { path: string; block: string; spec: Param; range: HTMLInputElement; out: HTMLOutputElement }[];
}

export class Pins {
  readonly element = el('div', { className: 'pn-pin-area' });
  private readonly sides = { left: side('left'), right: side('right') };
  private list = recall<Pin[]>('pins', [], (value) => Array.isArray(value) && value.every(isPin));
  private readonly cards = new Map<string, Card>();
  private lifted = false;
  private readonly stop: () => void;

  constructor(private readonly bench: Bench) {
    this.element.append(this.sides.left, this.sides.right);
    this.stop = bench.on((what) => {
      if (what === 'patch' || what === 'values') this.show();
      else if (what === 'levels') this.light();
    });
  }
  close(): void {
    this.stop();
    this.element.remove();
  }
  has(id: string): boolean {
    return this.list.some((pin) => pin.id === id);
  }
  toggle(id: string): void {
    this.save(this.has(id) ? this.list.filter((pin) => pin.id !== id) : [...this.list, { id, corner: 'top-right' }]);
  }
  private change(id: string, changes: Partial<Pin>): void {
    this.save(this.list.map((pin) => (pin.id === id ? { ...pin, ...changes } : pin)));
  }
  /** Puts a card in a corner, before another one there or behind all of them. */
  private move(id: string, corner: Corner, before: string | null = null): void {
    const moved = this.list.find((pin) => pin.id === id);
    if (!moved || before === id) return;
    const others = this.list.filter((pin) => pin.id !== id);
    const at = others.findIndex((pin) => pin.id === before);
    others.splice(at < 0 ? others.length : at, 0, { ...moved, corner });
    this.save(others);
  }
  private save(list: Pin[]): void {
    this.list = list.slice(-MOST);
    keep('pins', this.list);
    this.show();
  }

  private show(): void {
    const { mirror } = this.bench;
    if (!mirror || this.lifted) return;
    if (!this.list.length && !this.cards.size) return;
    const gear = new Map(allPieces(mirror).map((p) => [p.id, p]));
    const shown = this.list.filter(({ id }) => gear.get(id)?.meters.length);
    for (const [id, card] of this.cards) {
      if (shown.some((pin) => pin.id === id)) continue;
      card.element.remove();
      this.cards.delete(id);
    }
    for (const pin of shown) this.fill(pin, gear.get(pin.id)!, mirror);
    // Both corners of a side share one column, so that they make room for each other.
    for (const name of ['left', 'right'] as const) {
      const at = (corner: Corner) => shown.filter((pin) => pin.corner === corner).map((pin) => this.cards.get(pin.id)!.element);
      const wanted = [...at(`top-${name}`), this.sides[name].querySelector('.pn-pins-middle')!, ...at(`bottom-${name}`).reverse()];
      if (wanted.length !== this.sides[name].children.length || wanted.some((e, i) => this.sides[name].children[i] !== e)) this.sides[name].replaceChildren(...wanted);
    }
    this.light();
  }
  private fill(pin: Pin, p: Piece, mirror: Mirror): void {
    const card = this.cards.get(pin.id) ?? this.make(pin.id);
    this.cards.set(pin.id, card);
    const block = mirror.patch.blocks[p.blocks[0]!]!;
    card.title.textContent = p.blocks.length > 1 ? KINDS[p.kind]!.title : block.name;
    card.element.ariaLabel = `${card.title.textContent}, kept in view`;
    card.element.dataset['corner'] = pin.corner;
    card.element.style.setProperty('--pin-width', `${pin.width ?? USUAL}px`);
    const kind = mirror.kind(p.kind);
    const turns = [
      ...(kind?.params ?? []).map((spec) => ({ path: spec.id, label: p.style.labels?.[spec.id] ?? spec.title, spec })),
      ...(block.mixes ?? []).flatMap((mix) => (kind?.mix?.params ?? []).map((spec) => ({ path: `mix.${mix.id}/${spec.id}`, label: `${mix.name} ${spec.title.toLowerCase()}`, spec }))),
    ].filter(({ spec }) => spec.unit !== 'switch' && !isPoint(spec.id));
    const label = (meter: string): string => {
      const strip = block.strips?.findIndex((s) => meter === `strip.${s.id}`) ?? -1;
      if (strip >= 0) return p.words.find((w) => w.names === block.strips![strip]!.id)?.text || `In ${strip + 1}`;
      return block.mixes?.find((m) => meter === `mix.${m.id}`)?.name ?? (mirror.patch.blocks[meter]?.name || (meter === 'reduction' ? 'Reduction' : meter === 'gate' ? 'Open' : 'Level'));
    };
    const labels = p.meters.map((m) => label(m.id));
    const made = JSON.stringify([labels, pin.whole && turns.map((t) => [t.path, t.label])]);
    card.whole.hidden = !turns.length;
    card.whole.ariaPressed = String(!!pin.whole);
    if (made !== card.made) {
      card.made = made;
      card.lamps = labels.map(() => el('canvas'));
      card.levels.replaceChildren(...labels.map((text, i) => el('div', { className: 'pn-level' }, el('span', { textContent: text, title: text }), card.lamps[i]!)));
      card.knobs = !pin.whole ? [] : turns.map(({ path, spec, label: name }) => {
        const range = el('input', { type: 'range', min: '0', max: '1', step: '0.001', ariaLabel: name });
        range.oninput = () => this.bench.mirror?.hold([{ edit: 'setParam', id: p.blocks[0]!, param: path, value: fromTravel(spec, +range.value) }]);
        range.onchange = () => void this.bench.mirror?.release();
        range.ondblclick = () => void this.bench.mirror?.edit([{ edit: 'setParam', id: p.blocks[0]!, param: path, value: null }]);
        return { path, spec, block: p.blocks[0]!, range, out: el('output') };
      });
      card.turns.hidden = !card.knobs.length;
      card.turns.replaceChildren(...card.knobs.map(({ range, out }) => el('label', { className: 'pn-turn' }, el('span', { textContent: range.ariaLabel ?? '' }), range, out)));
    }
    for (const { path, spec, range, out } of card.knobs) {
      const value = valueOf(block, path, spec);
      range.value = String(toTravel(spec, value));
      out.textContent = say(spec, value);
    }
  }
  private make(id: string): Card {
    const title = el('span');
    const whole = iconButton('controls', 'With its knobs', () => this.change(id, { whole: !this.list.find((pin) => pin.id === id)?.whole }));
    const grip = el('header', { className: 'pn-pin-grip', tabIndex: 0, title: 'Drag it to a corner' }, title, whole, iconButton('close', 'No longer in view', () => this.toggle(id)));
    const levels = el('div', { className: 'pn-pin-body', title: 'Show it on the bench' });
    levels.onclick = () => this.bench.show(id);
    const turns = el('div', { className: 'pn-pin-turns', hidden: true });
    const corner = el('span', { className: 'pn-pin-resize', title: 'Drag to resize' });
    const element = el('section', { className: 'pn-pin' }, grip, levels, turns, corner);
    element.dataset['pin'] = id;
    grip.addEventListener('pointerdown', (e) => this.lift(e, id, grip));
    grip.addEventListener('keydown', (e) => {
      const to = e.target === grip ? neighbour(this.list.find((pin) => pin.id === id)!.corner, e.key) : null;
      if (!to) return;
      e.preventDefault();
      this.move(id, to);
      grip.focus();
    });
    corner.addEventListener('pointerdown', (e) => this.resize(e, id, corner));
    return { element, title, whole, levels, turns, made: '', lamps: [], knobs: [] };
  }

  /** Draws what the meters on the bench show. */
  private light(): void {
    const ratio = Math.min(2, devicePixelRatio || 1);
    for (const [id, card] of this.cards) {
      const all = this.bench.levels(id);
      card.lamps.forEach((canvas, i) => {
        const shown = all[i];
        const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
        if (!shown || !w) return;
        const { meter, rows } = shown;
        const n = meter.id === 'gate' ? 1 : Math.max(1, Math.round(canvas.clientWidth / 6));
        const lit = rows.map((v) => Math.round(v * n));
        const key = [w, h, ...lit].join();
        if (canvas.dataset['shown'] === key) return;
        canvas.dataset['shown'] = key;
        Object.assign(canvas, { width: w, height: h });
        const pen = canvas.getContext('2d')!;
        const [step, tall] = [w / n, h / rows.length];
        rows.forEach((_, row) => {
          for (let k = 0; k < n; k++) {
            const share = (k + 1) / n;
            const on = k < lit[row]!;
            pen.fillStyle = !on ? '#2a3036' : meter.reduction ? '#ff9a2e' : meter.id === 'gate' || share <= 0.8 ? '#3ddc84' : share > 0.99 ? '#ff4a3a' : '#ffc93c';
            pen.fillRect(k * step, row * tall, Math.max(1, step - ratio), Math.max(1, tall - (rows.length > 1 ? ratio : 0)));
          }
        });
      });
    }
  }

  private lift(down: PointerEvent, id: string, grip: HTMLElement): void {
    const card = this.cards.get(id)?.element;
    if (down.button !== 0 || !card || (down.target as Element).closest('button')) return;
    grip.setPointerCapture(down.pointerId);
    const its = card.getBoundingClientRect();
    const around = this.element.getBoundingClientRect();
    const others = this.list.flatMap((pin) => {
      const other = this.cards.get(pin.id)?.element;
      return !other || pin.id === id ? [] : [{ ...pin, element: other, box: other.getBoundingClientRect() }];
    });
    const gap = el('div', { className: 'pn-pin-gap' });
    Object.assign(gap.style, { width: `${its.width}px`, height: `${its.height}px` });
    let to: { corner: Corner; before: string | null } | null = null;
    const move = (e: PointerEvent) => {
      const by = { x: e.clientX - down.clientX, y: e.clientY - down.clientY };
      if (!to && Math.hypot(by.x, by.y) < 4) return;
      if (!to) {
        this.lifted = true;
        card.dataset['lifted'] = '';
        Object.assign(card.style, { left: `${its.x - around.x}px`, top: `${its.y - around.y}px`, width: `${its.width}px` });
      }
      card.style.translate = `${by.x}px ${by.y}px`;
      const middle = { x: its.x + its.width / 2 + by.x, y: its.y + its.height / 2 + by.y };
      const corner = cornerAt(middle, around);
      const there = others.filter((pin) => pin.corner === corner);
      const isTop = corner.startsWith('top');
      const next = there.find(({ box }) => (isTop ? middle.y < box.y + box.height / 2 : middle.y > box.y + box.height / 2));
      const before = next?.id ?? null;
      if (to?.corner === corner && to.before === before) return;
      to = { corner, before };
      const column = this.sides[corner.endsWith('left') ? 'left' : 'right'];
      const last = next ? null : there[there.length - 1]?.element;
      // The first card of a corner is the one at the edge of the bench, so at the bottom they are listed from below.
      if (next) next.element[isTop ? 'before' : 'after'](gap);
      else if (last) last[isTop ? 'after' : 'before'](gap);
      else if (isTop) column.prepend(gap);
      else column.append(gap);
    };
    const stop = (e: Event) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', stop);
      grip.removeEventListener('pointercancel', stop);
      gap.remove();
      delete card.dataset['lifted'];
      for (const name of ['left', 'top', 'width', 'translate']) card.style.removeProperty(name);
      this.lifted = false;
      if (to && e.type === 'pointerup') this.move(id, to.corner, to.before);
      this.show();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', stop);
    grip.addEventListener('pointercancel', stop);
  }
  private resize(down: PointerEvent, id: string, grip: HTMLElement): void {
    const card = this.cards.get(id)?.element;
    if (down.button !== 0 || !card) return;
    down.preventDefault();
    grip.setPointerCapture(down.pointerId);
    const from = card.offsetWidth;
    const way = card.dataset['corner']!.endsWith('left') ? 1 : -1;
    const move = (e: PointerEvent) => this.change(id, { width: Math.round(Math.min(this.element.clientWidth * 0.7, Math.max(LEAST, from + (e.clientX - down.clientX) * way))) });
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', stop);
      grip.removeEventListener('pointercancel', stop);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', stop);
    grip.addEventListener('pointercancel', stop);
  }
}

function side(name: 'left' | 'right'): HTMLElement {
  const column = el('div', { className: 'pn-pins' }, el('span', { className: 'pn-pins-middle' }));
  column.dataset['side'] = name;
  return column;
}
/** The corner that a point is nearest to. */
function cornerAt(at: { x: number; y: number }, area: DOMRect): Corner {
  return `${at.y < area.y + area.height / 2 ? 'top' : 'bottom'}-${at.x < area.x + area.width / 2 ? 'left' : 'right'}`;
}
/** The corner that an arrow key leads to, if there is one that way. */
function neighbour(corner: Corner, key: string): Corner | null {
  const [vertical, horizontal] = corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
  if (key === 'ArrowUp' && vertical === 'bottom') return `top-${horizontal}`;
  if (key === 'ArrowDown' && vertical === 'top') return `bottom-${horizontal}`;
  if (key === 'ArrowLeft' && horizontal === 'right') return `${vertical}-left`;
  if (key === 'ArrowRight' && horizontal === 'left') return `${vertical}-right`;
  return null;
}
