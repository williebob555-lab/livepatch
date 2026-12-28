/* The workspace: what is on the bench, and the hands that change it. It draws only when something changed. */
import { formOf, GRID, inside, lift, Paint, seatOf, Stage, rgb, type CableShape, type Mark, type Meter, type Path, type Plug, type Socket, type Text } from '@livepatch/gear';
import { fromTravel, toTravel, type Block, type Core, type Edit, type Source, type Target } from '@livepatch/protocol';
import { Calm } from './calm.ts';
import { Chrome, type Item } from './chrome.ts';
import { fresh, nextJack, unused } from './blocks.ts';
import { condition, Mirror, newId } from './core.ts';
import { blockSettings, hasSettings, type Settings } from './block-settings.ts';
import { isHardware, KINDS, piece, pieces, valueOf, type Action, type End, type Piece } from './gear.ts';
import { Lay, limb, type Box, type Strand, type Turn } from './lie.ts';
import { load } from './fonts.ts';

export { blockSettings } from './block-settings.ts';
export { fresh } from './blocks.ts';
export { el } from './chrome.ts';
export { condition, Mirror } from './core.ts';
export { load } from './fonts.ts';
export { fits, isHardware, KINDS, lookOf, piece, pieces, say, valueOf, type Look, type Piece, type Style } from './gear.ts';

/** Where an end of a cable is: in a jack, called `<block>:<port>`, or lying somewhere. */
type Spot = { jack: string } | { x: number; y: number };
type Side = 'from' | 'to';
interface Wire {
  from: Spot;
  to: Spot;
}
interface Point {
  x: number;
  y: number;
}
type Hand =
  | { type: 'pan'; last: Point; button: number }
  | { type: 'gear'; piece: Piece; off: Point }
  | { type: 'value'; action: Extract<Action, { does: 'param' }>; control: string; travel: number; fader: number; last: Point; was: number }
  | { type: 'cable'; id: string; wire: Wire; side: Side; at: Point; fresh: boolean; target: string | null }
  | { type: 'press'; go(): void };
type Under =
  | { on: 'plug'; id: string; side: Side }
  | { on: 'socket'; jack: string; socket: Socket }
  | { on: 'control'; piece: Piece; id: string }
  | { on: 'gear'; piece: Piece }
  | { on: 'cable'; id: string };

const WHITE = rgb('#ffffff');
/** What stays free before a jack: enough for a right-angled plug, and for a new block enough for a straight one. */
const ROOM = 75;
const WIDE = 160;
const GREY = rgb('#9aa4b0');
const FIRST = 'livepatch.first-patch';
/** `returning`: what is held over the `bay` changed. */
export type News = 'patch' | 'values' | 'status' | 'settings' | 'picked' | 'levels' | 'returning';
/** What the panels around the bench can do with it. */
export interface Bench {
  /** The copy of the patch that the bench works on, with its undo. Null until it has started. */
  readonly mirror: Mirror | null;
  /** The gear that is picked. */
  picked(): string | null;
  onPicked(hear: (id: string | null) => void): () => void;
  /** Gear that is held over the `bay`, and will be removed when it is let go. */
  readonly returning: Piece | null;
  /** Where gear can be dropped to remove it. */
  bay: HTMLElement | null;
  /** Puts a new block there, or in the middle. Places are in pixels of the page. */
  add(kind: string, at?: Point): void;
  /** Shows a new block in the hand, until it is added or the place is null. */
  carry(kind: string, at: Point | null): void;
  /** Picks gear and brings it into view. */
  show(id: string): void;
  fit(): void;
  /** What each meter of some gear shows, from 0 to 1. */
  levels(id: string): { meter: Meter; rows: number[] }[];
  /** What can be set about a block besides its controls. It keeps itself up to date, until `close`. */
  settings(id: string): { element: HTMLElement; close(): void } | null;
  /** Which group the bench shows the inside of. */
  readonly level: string | null;
  enter(group: string | null): void;
  on(listener: (what: News) => void): () => void;
  close(): void;
}
/** What is there around the bench. Without it, the bench has a bar of its own. */
export interface Around {
  open(panel: 'library' | 'customize'): void;
  /** Keeps the levels of some gear in view, or no longer. */
  pin(id: string): void;
  isPinned(id: string): boolean;
}
type Inside = Omit<Bench, 'bay' | 'on' | 'onPicked'>;

/** Fills `host` with the workspace. */
export function openBench(host: HTMLElement, core: Core, around?: Around): Bench {
  let closed = false;
  let now: Inside | null = null;
  const listeners = new Set<(what: News) => void>();
  const tell = (what: News) => {
    for (const listener of [...listeners]) listener(what);
  };
  const begin = () => {
    now = start(host, core, bench, tell, around, () => {
      now?.close();
      now = null;
      setTimeout(() => closed || begin(), 500);
    });
  };
  const bench: Bench = {
    get mirror() {
      return now?.mirror ?? null;
    },
    picked: () => now?.picked() ?? null,
    onPicked: (hear) => bench.on((what) => what === 'picked' && hear(bench.picked())),
    get returning() {
      return now?.returning ?? null;
    },
    bay: null,
    add: (kind, at) => now?.add(kind, at),
    carry: (kind, at) => now?.carry(kind, at),
    show: (id) => now?.show(id),
    fit: () => now?.fit(),
    levels: (id) => now?.levels(id) ?? [],
    settings: (id) => now?.settings(id) ?? null,
    get level() {
      return now?.level ?? null;
    },
    enter: (group) => now?.enter(group),
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      closed = true;
      now?.close();
      now = null;
    },
  };
  void load().then(() => closed || begin());
  return bench;
}

function start(host: HTMLElement, core: Core, outside: Bench, news: (what: News) => void, around: Around | undefined, again: () => void): Inside {
  const chrome = new Chrome(host, (kind, at) => void add(kind, at), !around);
  /** What the bar covers. */
  const top = around ? 0 : 44;
  const { canvas } = chrome;
  const stage = new Stage(canvas);
  const paint = new Paint(stage.gl);
  const calm = new Calm();
  const view = { x: 0, y: 0, scale: 1, lean: 0 };
  const gone = new AbortController();
  const { signal } = gone;

  /** The group whose inside is shown. */
  let level: string | null = null;
  let list: Piece[] = [];
  const sockets = new Map<string, { piece: Piece; socket: Socket }>();
  let wires = new Map<string, Wire>();
  /** What was let go and is on its way to the core. It is shown as it will be. */
  const moving = new Map<string, Point>();
  const rewired = new Map<string, Wire>();
  let resting = new Map<string, Path>();
  const layer = new Lay();
  let laid = '';
  let hand: Hand | null = null;
  let hover: Under | null = null;
  let picked: Under | null = null;
  let mouse: Point = { x: 0, y: 0 };
  let seen = false;
  const dirty = { gear: true, cables: true, words: true, marks: true };

  const mirror = new Mirror(
    core,
    (what) => {
      if (what === 'status') tellStatus();
      else touch('gear', 'words', 'marks', ...(what === 'patch' ? (['cables'] as const) : []));
      if (what === 'patch') arrived();
      if (what === 'patch' || what === 'values') for (const s of open) s.refresh();
      void hear();
      news(what);
    },
    (message) => chrome.say(message),
  );

  /** Settings that are being shown somewhere. */
  const open = new Set<Settings>();
  /** A new block that has not been put down yet. */
  let carried: Piece | null = null;
  let returning: Piece | null = null;
  let told: string | null = null;
  /** The panels follow what is picked here. */
  function tellPicked(): void {
    const id = picked?.on === 'gear' ? picked.piece.id : null;
    if (id === told) return;
    told = id;
    news('picked');
  }

  // ------------------------------------------------------------------ picture
  let queued = 0;
  let then = 0;
  let slow = 0;
  let coarse = 1;
  let sharpen = 0;
  function touch(...what: (keyof typeof dirty)[]): void {
    for (const k of what) dirty[k] = true;
    if (!queued && !document.hidden && !signal.aborted) queued = requestAnimationFrame(frame);
  }
  function frame(now: number): void {
    queued = 0;
    const gap = now - then;
    then = now;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    pace(gap);
    const ratio = Math.min(2, devicePixelRatio || 1) * coarse;
    lean(Math.min(0.05, gap / 1000));
    build(Math.min(0.05, gap / 1000), ratio);
    stage.draw(view, w, h, ratio);
    paint.draw(view, canvas.width, canvas.height, ratio);
    if (calm.awake) touch('cables');
  }
  /** The camera leans when a piece asks for it, to show what a straight look down hides. */
  function lean(seconds: number): void {
    const cable = hand?.type === 'cable';
    if (!hand || cable) {
      const p = bench(mouse);
      const more = cable ? 80 : 12;
      const asks = list.find(({ x, y, lean }) => lean && over && p.x > x + lean.near[0] - more && p.x < x + lean.near[2] + more && p.y > y + lean.near[1] - more && p.y < y + lean.near[3] + more);
      wanted = asks?.lean?.to ?? 0;
    }
    if (view.lean === wanted) return;
    view.lean += (wanted - view.lean) * (1 - Math.exp(-11 * seconds));
    if (Math.abs(wanted - view.lean) < 0.001) view.lean = wanted;
    touch('words', 'marks', 'cables');
  }
  let wanted = 0;
  /** The pointer is over the bench. */
  let over = false;
  /** How far up a place on a piece is in the picture. */
  const up = (p: Piece, x: number, y: number) => lift(seatOf(p, x, y).high, view.lean);

  /** If the computer can't keep up while something moves, the picture gets coarser until it stands still again. */
  function pace(gap: number): void {
    const moving = hand || calm.awake;
    if (gap > 26 && gap < 300 && moving) slow++;
    else if (gap < 20) slow = Math.max(0, slow - 1);
    if (slow > 8 && coarse === 1) {
      coarse = 0.7;
      dirty.words = true;
    }
    if (coarse === 1 || (!moving && sharpen)) return;
    clearTimeout(sharpen);
    sharpen = window.setTimeout(() => {
      sharpen = 0;
      coarse = 1;
      slow = 4;
      touch('words');
    }, 250);
  }

  /** Takes the patch apart into gear and cables, as they are to be seen now. */
  function survey(): void {
    list = pieces(mirror, level);
    if (carried) list.push(carried);
    sockets.clear();
    for (const p of list) {
      const at = hand?.type === 'gear' && hand.piece.id === p.id ? hand.piece : moving.get(p.id);
      if (at) Object.assign(p, { x: at.x, y: at.y });
      for (const socket of p.sockets) sockets.set(socket.id, { piece: p, socket });
    }
    wires = new Map();
    const spot = (s: Source | Target): Spot | null => {
      if ('loose' in s) return s.loose;
      const jack = 'port' in s ? `${s.block}:${s.port}` : '';
      return sockets.has(jack) ? { jack } : null;
    };
    for (const [id, c] of Object.entries(mirror.patch.cables)) {
      const from = spot(c.from);
      const to = spot(c.to);
      if (from && to) wires.set(id, { from, to });
    }
    for (const [id, wire] of rewired) wires.set(id, wire);
    if (hand?.type === 'cable') wires.set(hand.id, hand.wire);
  }
  const place = (s: Spot): Point => {
    if (!('jack' in s)) return s;
    const q = sockets.get(s.jack);
    return q ? { x: q.piece.x + q.socket.x, y: q.piece.y + q.socket.y } : { x: 0, y: 0 };
  };
  const other = (side: Side): Side => (side === 'from' ? 'to' : 'from');
  /** An end with the way its plug points. A plug in a jack points where the jack does. */
  function end(id: string, side: Side): End {
    const wire = wires.get(id)!;
    const spot = wire[side];
    const at = place(spot);
    if ('jack' in spot) {
      const s = sockets.get(spot.jack)?.socket;
      return { ...at, dx: s?.dx ?? 1, dy: s?.dy ?? 0 };
    }
    const far = place(wire[other(side)]);
    const dx = far.x - at.x;
    const dy = far.y - at.y;
    const l = Math.hypot(dx, dy) || 1;
    return { ...at, dx: dx / l, dy: dy / l };
  }
  /** Lays the cables anew when gear or plugs are elsewhere than before. With something in the hand only its own move. */
  function route(): void {
    const strands: Strand[] = [...wires].map(([id, { from, to }]) => ({ id, from: end(id, 'from'), to: end(id, 'to'), ...('jack' in from ? { a: from.jack } : {}), ...('jack' in to ? { b: to.jack } : {}) }));
    const boxes = list.map(({ x, y, w, h, outline }) => ({ x, y, w, h, outline }));
    const held = hand?.type === 'gear' || hand?.type === 'cable';
    const key = JSON.stringify([held, boxes, strands]);
    if (key === laid) return;
    laid = key;
    const own = new Set(strands.filter((s) => !held || loosened(s.id) || !resting.has(s.id)).map((s) => s.id));
    const jacks = new Map([...sockets].map(([id, { piece, socket }]): [string, End] => [id, { x: piece.x + socket.x, y: piece.y + socket.y, dx: socket.dx, dy: socket.dy }]));
    const next = layer.lay(boxes, jacks, strands, own, held);
    resting = new Map([...next].map(([id, { path }]) => [id, path]));
  }
  const loosened = (id: string) => {
    if (hand?.type === 'cable') return hand.id === id;
    if (hand?.type !== 'gear') return false;
    const { piece } = hand;
    const wire = wires.get(id)!;
    return [wire.from, wire.to].some((s) => 'jack' in s && sockets.get(s.jack)?.piece.id === piece.id);
  };
  const wide = (id: string, wire: Wire) => mirror.wide.get(id) ?? ('jack' in wire.from ? sockets.get(wire.from.jack)?.socket.wide : undefined) ?? 1;
  const tone = (wire: Wire) => {
    const from = 'jack' in wire.from ? sockets.get(wire.from.jack) : null;
    return from ? from.piece.look.cable : GREY;
  };
  /** The cables of what is under the pointer or picked. */
  function lit(id: string): boolean {
    if (hand?.type === 'cable') return hand.id === id;
    const what = hand?.type === 'gear' ? ({ on: 'gear', piece: hand.piece } as const) : hand ? null : hover && hover.on !== 'control' && hover.on !== 'gear' ? hover : picked;
    if (!what) return false;
    if (what.on === 'cable' || what.on === 'plug') return what.id === id;
    const wire = wires.get(id)!;
    return [wire.from, wire.to].some((s) => 'jack' in s && (what.on === 'socket' ? s.jack === what.jack : what.on === 'gear' && sockets.get(s.jack)?.piece.id === what.piece.id));
  }

  function build(seconds: number, ratio: number): void {
    const lifted = hand?.type === 'gear' ? hand.piece.id : carried?.id;
    if (dirty.gear || dirty.cables) survey();
    if (dirty.gear) {
      stage.gear(list, lifted);
      paint.hide(list.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h, high: formOf(p).tall ?? formOf(p).high, outline: p.outline })));
    }
    if (dirty.cables || dirty.gear) {
      route();
      const plugs: Plug[] = [];
      const taken = new Set<string>();
      calm.keep(new Set(wires.keys()));
      for (const [id, wire] of wires) {
        const a = end(id, 'from');
        const b = end(id, 'to');
        const rest = resting.get(id);
        if (rest) calm.aim(id, rest);
        for (const [side, e] of [['from', a], ['to', b]] as const) {
          const spot = wire[side];
          const jack = 'jack' in spot ? spot.jack : null;
          if (jack && taken.has(jack)) continue;
          if (jack) taken.add(jack);
          const high = jack && lifted === sockets.get(jack)?.piece.id ? 14 : 0;
          plugs.push({ ...e, turn: jack ? layer.turn(jack) : 0, wide: wide(id, wire), color: tone(wire), // A loose one lies on the bench. While the camera leans it stays with its cable instead.
            high: jack ? high : view.lean ? 0 : hand?.type === 'cable' && hand.id === id && hand.side === side ? 14 : -8,
          });
        }
      }
      calm.step(seconds);
      stage.plugs(plugs);
    }
    if (dirty.cables || dirty.gear || dirty.marks) {
      const rest: CableShape[] = [];
      const front: CableShape[] = [];
      for (const [id, wire] of wires) (lit(id) ? front : rest).push({ path: calm.shape(id), color: tone(wire), front: lit(id) });
      paint.cables('cables', rest);
      paint.cables('front', front);
    }
    if (dirty.gear || dirty.words) paint.words(words(), ratio);
    if (dirty.gear || dirty.marks || dirty.cables) paint.marks('marks', marks());
    if (dirty.marks) tellPicked();
    if (dirty.gear) shown.clear();
    levels();
    dirty.gear = dirty.cables = dirty.words = dirty.marks = false;
  }
  /** Gear in the hand covers what lies below it. */
  function covered(p: Piece, x: number, y: number): boolean {
    if (hand?.type !== 'gear' || p.id === hand.piece.id) return false;
    const q = hand.piece;
    return x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h;
  }
  function words(): Text[] {
    return list.flatMap((p) =>
      p.words
        .filter((t) => !covered(p, p.x + t.x, p.y + t.y))
        .map((t) => ({ text: t.text, x: p.x + t.x, y: p.y + t.y - up(p, t.x, t.y), px: t.size * view.scale, font: t.font, align: t.align, color: t.color })),
    );
  }
  function marks(): Mark[] {
    const all: Mark[] = [];
    const around = (p: Piece) => all.push({ kind: 'ring', x: p.x - 6, y: p.y - 6 - up(p, p.w / 2, p.h / 2), w: p.w + 12, h: p.h + 12, r: 8, color: WHITE, line: 1.6 });
    const ring = (jack: string, line: number) => {
      const q = sockets.get(jack);
      if (!q) return;
      const x = q.piece.x + q.socket.x + q.socket.dx * 6;
      const y = q.piece.y + q.socket.y + q.socket.dy * 6;
      all.push({ kind: 'ring', x: x - 21, y: y - 21, w: 42, h: 42, r: 21, color: WHITE, line });
    };
    if (picked?.on === 'gear' && hand?.type !== 'gear') {
      const p = list.find((q) => picked?.on === 'gear' && q.id === picked.piece.id);
      if (p) around(p);
    }
    if (hand?.type === 'cable') {
      // Where it could go.
      for (const [jack, { socket }] of sockets) if (socket.output === (hand.side === 'from') && jack !== hand.target) ring(jack, 0.8);
      if (hand.target) ring(hand.target, 2.6);
    } else if (!hand && hover?.on === 'socket') ring(hover.jack, 1.6);
    return all;
  }

  // ------------------------------------------------------------------- levels
  let hearing = false;
  /** How many lamps are lit in each row of each meter, and where its level stands. */
  const shown = new Map<string, { lamps: number; level: number }>();
  let lamps: Mark[] = [];
  async function hear(): Promise<void> {
    if (hearing || document.hidden || signal.aborted || !mirror.up) return;
    hearing = true;
    while (!document.hidden && !signal.aborted && mirror.up && mirror.status?.running && (await mirror.listen())) {
      touch();
      news('levels');
      await new Promise((go) => setTimeout(go, 33));
    }
    hearing = false;
    mirror.levels = new Float32Array(0);
    if (shown.size) touch();
    news('levels');
    // Between two layouts there are no levels for a moment.
    if (mirror.up && mirror.status?.running && !document.hidden) setTimeout(() => void hear(), 200);
  }
  function rows(p: Piece, m: Meter): number[] {
    if (m.reduction) return [Math.min(1, (mirror.reading(p.blocks[0]!) || 0) / 24)];
    if (m.id === 'gate') return [mirror.reading(p.blocks[0]!) > 0.5 ? 1 : 0];
    let peaks: number[] = [];
    if (p.kind === 'mixer') peaks = mirror.peaks(`${p.blocks[0]} ${m.id}`);
    else {
      const block = m.id === 'level' ? p.blocks[0] : m.id;
      for (const [id, wire] of wires) {
        if (![wire.from, wire.to].some((s) => 'jack' in s && s.jack.startsWith(`${block}:`))) continue;
        mirror.peaks(id).forEach((v, i) => (peaks[i] = Math.max(peaks[i] ?? 0, v)));
      }
    }
    if (!peaks.length) return [0];
    return peaks.slice(0, 8).map((v) => Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(v, 1e-6))) / 60)));
  }
  let leaned = 0;
  function levels(): void {
    const fresh: Mark[] = [];
    let changed = dirty.gear || view.lean !== wanted || leaned !== view.lean;
    leaned = view.lean;
    for (const p of list) {
      for (const m of p.meters) {
        const all = rows(p, m);
        const raised = up(p, m.x + m.w / 2, m.y + m.h / 2);
        const long = m.upright ? m.h : m.w;
        const n = Math.max(1, m.id === 'gate' ? 1 : Math.round(long / (m.step ?? 8)));
        const wide = (m.upright ? m.w : m.h) / all.length;
        const thick = Math.min(wide - (all.length > 1 ? 2 : 0), 14);
        all.forEach((value, i) => {
          const key = `${p.id} ${m.id} ${i}`;
          const before = shown.get(key);
          const level = Math.max(value, (before?.level ?? 0) - 0.03);
          const count = Math.round(level * n);
          if (before?.lamps !== count) changed = true;
          shown.set(key, { lamps: count, level });
          const across = wide * (i + 0.5) - thick / 2;
          for (let k = 0; k < n; k++) {
            const on = k < count;
            const step = long / n;
            const share = (k + 1) / n;
            const color = m.reduction ? '#ff9a2e' : share > 0.99 && m.id !== 'gate' ? '#ff4a3a' : share > 0.8 && m.id !== 'gate' ? '#ffc93c' : '#3ddc84';
            const along = m.upright || m.reduction ? long - (k + 1) * step + 0.8 : k * step + 0.8;
            const [x, y, w, h] = m.upright ? [across, along, thick, step - 1.6] : [along, across, step - 1.6, thick];
            if (!covered(p, p.x + m.x + x, p.y + m.y + y)) fresh.push({ kind: 'bar', x: p.x + m.x + x, y: p.y + m.y + y - raised, w, h, r: 1, color: rgb(on ? color : '#2a3036') });
          }
        });
      }
    }
    if (!changed && lamps.length === fresh.length) return;
    lamps = fresh;
    paint.marks('levels', lamps);
  }

  function tellStatus(): void {
    const { text, bad } = condition(mirror);
    chrome.tell(text, bad);
  }

  // -------------------------------------------------------------- the view
  const bench = (p: Point): Point => ({ x: view.x + p.x / view.scale, y: view.y + p.y / view.scale });
  function fit(): void {
    survey();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight - top;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of list) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x + p.w), Math.max(y1, p.y + p.h)];
    route();
    for (const path of resting.values()) for (const [x, y] of path) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    if (!list.length) [x0, y0, x1, y1] = [0, 0, 800, 500];
    view.scale = Math.max(0.2, Math.min(1.5, (w - 60) / (x1 - x0 + 120), (h - 60) / (y1 - y0 + 60)));
    view.x = (x0 + x1) / 2 - w / 2 / view.scale;
    view.y = (y0 + y1) / 2 - (h / 2 + top) / view.scale;
    touch('words');
  }
  function zoom(by: number, at: Point): void {
    const next = Math.max(0.2, Math.min(4, view.scale * by));
    view.x += at.x * (1 / view.scale - 1 / next);
    view.y += at.y * (1 / view.scale - 1 / next);
    view.scale = next;
    touch('words');
  }
  /** After each new patch. */
  function arrived(): void {
    if (!mirror.up) return;
    const bare = !Object.values(mirror.patch.blocks).some((b) => KINDS[b.kind]);
    chrome.bare(bare);
    if (seen) return;
    seen = true;
    let first = false;
    try {
      first = bare && !localStorage.getItem(FIRST);
      localStorage.setItem(FIRST, 'done');
    } catch {
      // Without storage it is offered, not done.
    }
    if (first) void begin();
    else void makeRoom().then(fit);
    fit();
  }

  // -------------------------------------------------------------- changes
  /** The nearest free place on the grid for this gear. Plugs need room too, so nothing stands right before a jack. */
  function free(p: Piece, x: number, y: number, ahead = ROOM): Point {
    const body = (q: Piece): Box => ({ x: q.x, y: q.y, w: q.w, h: q.h });
    const room = (q: Piece): Box[] => q.sockets.map(({ x: sx, y: sy, dx, dy }) => ({ x: q.x + sx + (dx < 0 ? -ahead : dx ? 0 : -50), y: q.y + sy + (dy < 0 ? -ahead : dy ? 0 : -50), w: dx ? ahead : 100, h: dy ? ahead : 100 }));
    const mine = [body({ ...p, x: 0, y: 0 }), ...room({ ...p, x: 0, y: 0 })];
    const others = list.filter((q) => q.id !== p.id && q !== carried).map((q) => [body(q), ...room(q)]);
    const apart = (a: Box, b: Box, gap: number) => a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y;
    const clear = (px: number, py: number) => {
      const here = mine.map((b) => ({ ...b, x: b.x + px, y: b.y + py }));
      return others.every((other) => here.every((a, i) => other.every((b, k) => apart(a, b, i || k ? 0 : GRID * 2))));
    };
    const [cx, cy] = [Math.round(x / GRID), Math.round(y / GRID)];
    for (let r = 0; r < 200; r++) {
      let best: Point | null = null;
      let least = Infinity;
      for (let i = -r; i <= r; i++) {
        for (const [u, v] of [[i, -r], [i, r], [-r, i], [r, i]] as const) {
          const p = { x: (cx + u) * GRID, y: (cy + v) * GRID };
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < least && clear(p.x, p.y)) [best, least] = [p, d];
        }
      }
      if (best) return best;
    }
    return { x: cx * GRID, y: cy * GRID };
  }
  const pick = (id: string) => {
    survey();
    const piece = list.find((p) => p.id === id);
    picked = piece ? { on: 'gear', piece } : null;
    touch('marks', 'cables');
  };
  async function add(kind: string, at?: Point): Promise<void> {
    if (!mirror.up) return chrome.say("LivePatch's sound is off, so nothing can be added.");
    const id = newId('b');
    const block = fresh(mirror, kind, id);
    if (level) block.within = level;
    const middle = bench(at ?? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
    survey();
    const p = piece(mirror, id, [[id, block]]);
    block.at = free(p, middle.x - p.w / 2, middle.y - p.h / 2, WIDE);
    const inHand = carried;
    if (inHand) {
      Object.assign(inHand, block.at);
      touch('gear');
    }
    const added = await mirror.edit([{ edit: 'addBlock', id, block }]);
    if (inHand && carried === inHand) carried = null;
    touch('gear');
    if (!added) return;
    pick(id);
    // Other apps show this name, so it is asked for at once.
    if (block.config && !isHardware(kind)) rename(id, 'name');
  }
  function carry(kind: string, at: Point | null): void {
    const before = carried;
    if (!at || !mirror.up || !KINDS[kind]) carried = null;
    else {
      const id = 'carried';
      if (carried?.kind !== kind) carried = piece(mirror, id, [[id, fresh(mirror, kind, id)]]);
      const p = bench(onCanvas(at));
      Object.assign(carried, { x: p.x - carried.w / 2, y: p.y - carried.h / 2 });
    }
    if (before || carried) touch('gear');
  }
  /** What makes sense when nothing is there: all apps to the speakers. */
  async function begin(): Promise<void> {
    const [a, b] = [newId('b'), newId('b')];
    await mirror.edit([
      { edit: 'addBlock', id: a, block: { kind: 'app-in', name: unused(mirror, 'Music'), at: { x: 0, y: 0 }, config: { channels: 2 } } },
      { edit: 'addBlock', id: b, block: { ...nextJack(mirror, 'hardware-out', { unit: b, row: 0 }, undefined, { x: 600, y: 0 }), name: unused(mirror, 'Speakers') } },
      { edit: 'addCable', id: newId('c'), cable: { from: { block: a, port: 'out' }, to: { block: b, port: 'in' } } },
    ]);
    fit();
  }
  function remove(what: Under | null): void {
    if (!what || what.on === 'socket' || what.on === 'control') return;
    picked = hover = null;
    if (what.on === 'gear') void mirror.edit(what.piece.blocks.map((id) => ({ edit: 'removeBlock', id })));
    else void mirror.edit([{ edit: 'removeCable', id: what.id }]);
    touch('marks', 'cables');
  }
  function rename(pieceId: string, key: string): void {
    survey();
    const p = list.find((q) => q.id === pieceId);
    const who = p?.names.get(key);
    const word = p?.words.find((t) => t.names === key);
    const block = who && mirror.patch.blocks[who.block];
    if (!p || !who || !word || !block) return;
    const strip = block.strips?.find((s) => s.id === who.strip);
    const h = Math.max(28, word.size * view.scale * 1.6);
    const w = Math.max(120, 150 * view.scale);
    const x = (p.x + word.x - view.x) * view.scale - (word.align === 'left' ? 8 : word.align === 'right' ? w - 8 : w / 2);
    chrome.rename(strip ? strip.name : block.name, { x, y: (p.y + word.y - up(p, word.x, word.y) - view.y) * view.scale - h / 2, w, h }, (name) => {
      void mirror.edit([strip ? { edit: 'renameStrip', id: who.block, strip: strip.id, name } : { edit: 'renameBlock', id: who.block, name }]);
    });
  }
  /** An update can make a kind of gear larger. When an older patch opens, such a piece goes where it does not lie on others. */
  async function makeRoom(): Promise<void> {
    survey();
    for (const p of list) {
      if (!list.some((q) => q !== p && q.w * q.h < p.w * p.h && q.x < p.x + p.w && p.x < q.x + q.w && q.y < p.y + p.h && p.y < q.y + q.h)) continue;
      const at = free(p, p.x, p.y);
      Object.assign(p, at);
      await mirror.edit(p.blocks.map((id) => ({ edit: 'moveBlock', id, at })));
    }
  }
  /** Something grew: it moves aside when it would cover its neighbour. */
  const grown = (p: Piece, more: [string, Block][]): Edit[] => {
    const at = free(piece(mirror, p.id, more), p.x, p.y);
    return at.x === p.x && at.y === p.y ? [] : p.blocks.map((id) => ({ edit: 'moveBlock', id, at }));
  };
  function act(p: Piece, id: string): void {
    const action = p.actions.get(id);
    const block = p.blocks[0]!;
    if (!action || !mirror.patch.blocks[block]) return;
    if (action.does === 'param') {
      const target = mirror.patch.blocks[action.block]!;
      void mirror.edit([{ edit: 'setParam', id: action.block, param: action.param, value: valueOf(target, action.param, action.spec) >= 0.5 ? 0 : 1 }]);
    } else if (action.does === 'view') {
      action.go();
      touch('gear', 'words');
    } else setUp(p, action.block);
  }
  const settings = (id: string, jack?: string) => blockSettings(mirror, id, (piece, blocks) => {
    survey();
    const p = list.find((q) => q.id === piece);
    return p ? grown(p, blocks) : [];
  }, jack);
  /** Shows the settings of a piece where the pointer is. */
  function setUp(p: Piece, jack?: string): void {
    const s = settings(p.blocks[0]!, jack);
    if (!s) return;
    open.add(s);
    chrome.panel(mouse.x + 14, mouse.y - 40, () => open.delete(s), s.element);
  }

  // ------------------------------------------------------ under the pointer
  function under(p: Point): Under | null {
    const near = Math.max(18, 9 / view.scale);
    let best: Under | null = null;
    let least = near;
    for (const id of wires.keys()) {
      for (const side of ['from', 'to'] as const) {
        const e = end(id, side);
        const far = (p.x - e.x) * e.dx + (p.y - e.y) * e.dy;
        // On the gear, right beside a plug, begins another cable from the same jack.
        if (far < 0 && 'jack' in wires.get(id)![side]) continue;
        const spot = wires.get(id)![side];
        const d = off(limb(e, 'jack' in spot ? layer.turn(spot.jack) : 0), p);
        // With several cables in one jack it takes the newest.
        if (d <= least) [best, least] = [{ on: 'plug', id, side }, d];
      }
    }
    if (best) return best;
    for (const [jack, { piece, socket }] of sockets) {
      const along = (p.x - piece.x - socket.x) * socket.dx + (p.y - piece.y - socket.y) * socket.dy;
      const across = Math.abs((p.x - piece.x - socket.x) * socket.dy + (p.y - piece.y - socket.y) * socket.dx);
      if (along > (socket.dy ? -18 : -40) && along < 26 && across < 19) return { on: 'socket', jack, socket };
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i]!;
      const x = p.x - q.x;
      const low = p.y - q.y;
      const y = low + lift(formOf(q).high, view.lean);
      // On its face, or, when the camera leans, on its side.
      if (x < 0 || x > q.w || Math.max(y, low) < 0 || Math.min(y, low) > q.h || (q.outline && !inside(q.outline, x, y) && !inside(q.outline, x, low))) continue;
      for (const c of q.controls) {
        const [dx, dy] = [Math.abs(x - c.x), Math.abs(low + up(q, c.x, c.y) - c.y)];
        const hit = c.type === 'knob' ? Math.hypot(dx, dy) < c.r + 6 : c.type === 'foot' ? Math.hypot(dx, dy) < c.r + 5 : c.type === 'fader' ? dx < c.r + 2 && dy < c.length / 2 + 14 : dx < c.r + 2 && dy < c.length / 2 + 2;
        if (hit) return { on: 'control', piece: q, id: c.id };
      }
      return { on: 'gear', piece: q };
    }
    least = Math.max(9, 7 / view.scale);
    for (const id of wires.keys()) {
      const d = off(calm.shape(id), p);
      if (d < least) [best, least] = [{ on: 'cable', id }, d];
    }
    return best;
  }
  /** How far a place is from a line. */
  const off = (path: Path, p: Point): number => {
    let least = Infinity;
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1]!;
      const [vx, vy] = [path[i]![0] - ax, path[i]![1] - ay];
      const t = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / (vx * vx + vy * vy || 1)));
      least = Math.min(least, Math.hypot(p.x - ax - vx * t, p.y - ay - vy * t));
    }
    return least;
  };
  const control = (u: { piece: Piece; id: string }) => list.find((q) => q.id === u.piece.id)?.controls.find((c) => c.id === u.id);
  const same = (a: Under | null, b: Under | null) => {
    const name = (u: Under | null) => u && [u.on, 'id' in u ? u.id : '', 'jack' in u ? u.jack : '', 'side' in u ? u.side : '', 'piece' in u ? u.piece.id : ''].join();
    return name(a) === name(b);
  };
  /** Which name a double click or a menu is about. */
  function named(p: Piece, at: Point): string | null {
    const [x, y] = [at.x - p.x, at.y - p.y + lift(formOf(p).high, view.lean)];
    if (isHardware(p.kind)) return p.blocks.find((id) => p.sockets.some((s) => s.id.startsWith(`${id}:`) && Math.abs(s.y - y) < 20)) ?? null;
    if (p.kind === 'mixer') {
      const s = p.sockets.find((q) => q.dy && Math.abs(q.x - x) < 40);
      return s ? (s.id.match(/strip\.([^/]+)/)?.[1] ?? null) : 'name';
    }
    return 'name';
  }

  // ------------------------------------------------------------------- hands
  const onCanvas = (page: Point): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: page.x - r.left, y: page.y - r.top };
  };
  const here = (e: MouseEvent): Point => onCanvas({ x: e.clientX, y: e.clientY });
  const on = <K extends keyof HTMLElementEventMap>(name: K, f: (e: HTMLElementEventMap[K]) => void, options: AddEventListenerOptions = {}) => canvas.addEventListener(name, f, { ...options, signal });
  /** Where the press began. It counts as a drag only a little away from there. */
  let pressed: { at: Point; under: Under | null; moved: boolean; id: number } | null = null;

  on('pointerdown', (e) => {
    if (pressed) return;
    chrome.hide();
    canvas.focus();
    mouse = here(e);
    const at = bench(mouse);
    survey();
    const u = under(at);
    pressed = { at: mouse, under: u, moved: false, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
    if (e.button !== 0 || !u) hand = { type: 'pan', last: mouse, button: e.button };
    else if (u.on === 'gear') hand = { type: 'gear', piece: u.piece, off: { x: at.x - u.piece.x, y: at.y - u.piece.y } };
    else if (u.on === 'control') {
      const c = control(u);
      const action = u.piece.actions.get(u.id);
      if (action?.does === 'param' && (c?.type === 'knob' || c?.type === 'fader')) {
        const was = valueOf(mirror.patch.blocks[action.block]!, action.param, action.spec);
        hand = { type: 'value', action, control: u.id, travel: toTravel(action.spec, was), fader: c.type === 'fader' ? c.length : 0, last: mouse, was };
      } else hand = { type: 'press', go: () => act(u.piece, u.id) };
    }
    touch('marks');
  });
  on('pointermove', (e) => {
    mouse = here(e);
    if (!over || (!hand && list.some((p) => p.lean))) touch();
    over = true;
    if (pressed && e.pointerId !== pressed.id) return;
    const at = bench(mouse);
    if (!pressed) {
      const u = under(at);
      const type = u?.on === 'control' ? control(u)?.type : null;
      canvas.style.cursor = !u ? 'default' : u.on === 'gear' ? 'move' : u.on === 'control' ? (type === 'knob' || type === 'fader' ? 'ns-resize' : 'pointer') : u.on === 'cable' ? 'pointer' : 'grab';
      if (!same(u, hover)) {
        hover = u;
        touch('marks');
      }
      return;
    }
    if (!pressed.moved) {
      if (Math.hypot(mouse.x - pressed.at.x, mouse.y - pressed.at.y) < 4) return;
      pressed.moved = true;
      const u = pressed.under;
      if (!hand && u?.on === 'plug') {
        const wire = { ...wires.get(u.id)! };
        wire[u.side] = at;
        hand = { type: 'cable', id: u.id, wire, side: u.side, at, fresh: false, target: null };
      } else if (!hand && u?.on === 'socket') {
        const side: Side = u.socket.output ? 'to' : 'from';
        const wire = { from: { jack: u.jack }, to: { jack: u.jack } } as Wire;
        wire[side] = at;
        hand = { type: 'cable', id: newId('c'), wire, side, at, fresh: true, target: null };
      }
    }
    if (!hand) return;
    if (hand.type === 'pan') {
      view.x -= (mouse.x - hand.last.x) / view.scale;
      view.y -= (mouse.y - hand.last.y) / view.scale;
      hand.last = mouse;
      touch();
    } else if (hand.type === 'gear') {
      hand.piece = { ...hand.piece, x: at.x - hand.off.x, y: at.y - hand.off.y };
      give(inBay(e) ? hand.piece : null);
      touch('gear', 'cables');
    } else if (hand.type === 'value') {
      const { action, last } = hand;
      const way = (last.y - mouse.y) / (hand.fader ? hand.fader * view.scale : 160);
      hand.last = mouse;
      hand.travel += way * (e.shiftKey ? 0.15 : 1);
      // A fader stays with the pointer, also past its end. A knob turns back at once.
      if (!hand.fader) hand.travel = Math.max(0, Math.min(1, hand.travel));
      mirror.hold([{ edit: 'setParam', id: action.block, param: action.param, value: fromTravel(action.spec, hand.travel) }]);
    } else if (hand.type === 'cable') {
      hand.at = at;
      hand.wire = { ...hand.wire, [hand.side]: at };
      hand.target = jackNear(at, hand.side);
      touch('cables');
    }
  });
  function jackNear(p: Point, side: Side): string | null {
    let best: string | null = null;
    let least = Math.max(46, 26 / view.scale);
    for (const [jack, { piece, socket }] of sockets) {
      if (socket.output !== (side === 'from')) continue;
      const d = Math.hypot(p.x - piece.x - socket.x - socket.dx * 14, p.y - piece.y - socket.y - socket.dy * 14);
      if (d < least) [best, least] = [jack, d];
    }
    return best;
  }
  function inBay({ clientX: x, clientY: y }: MouseEvent): boolean {
    const { bay } = outside;
    if (!bay?.isConnected || bay.ownerDocument !== document) return false;
    const r = bay.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
  function give(p: Piece | null): void {
    if (returning?.id === p?.id) return;
    returning = p;
    news('returning');
  }
  on('pointerup', (e) => {
    if (!pressed || e.pointerId !== pressed.id) return;
    const { moved, under: u } = pressed;
    const h = hand;
    pressed = hand = null;
    if (!moved) {
      if (h?.type === 'pan' && h.button === 2) menu(u);
      else if (h?.type === 'press') h.go();
      else if (h?.type !== 'value') picked = !u || same(u, picked) || u.on === 'control' || u.on === 'socket' ? null : u.on === 'plug' ? { on: 'cable', id: u.id } : u;
    } else if (h?.type === 'gear' && returning) remove({ on: 'gear', piece: h.piece });
    else if (h?.type === 'gear') void drop(h.piece);
    else if (h?.type === 'cable') void plugIn(h);
    if (h?.type === 'value') void mirror.release();
    give(null);
    hover = null;
    touch('gear', 'cables', 'marks');
  });
  function cancel(): void {
    const h = hand;
    pressed = hand = null;
    give(null);
    if (h?.type === 'value') {
      mirror.hold([{ edit: 'setParam', id: h.action.block, param: h.action.param, value: h.was }]);
      void mirror.release();
    }
    touch('gear', 'cables', 'marks');
  }
  on('pointercancel', cancel);
  on('pointerleave', () => {
    over = false;
    if (view.lean) touch();
    if (hover && !pressed) {
      hover = null;
      touch('marks');
    }
  });
  async function drop(p: Piece): Promise<void> {
    const at = free(p, p.x, p.y);
    moving.set(p.id, at);
    touch('gear', 'cables');
    await mirror.edit(p.blocks.map((id) => ({ edit: 'moveBlock', id, at })));
    if (moving.get(p.id) === at) moving.delete(p.id);
    touch('gear', 'cables');
  }
  async function plugIn(h: Extract<Hand, { type: 'cable' }>): Promise<void> {
    const far = place(h.wire[other(h.side)]);
    // Let go right where it began: nothing was meant.
    if (!h.target && h.fresh && Math.hypot(h.at.x - far.x, h.at.y - far.y) < 60) return;
    const spot: Spot = h.target ? { jack: h.target } : { x: Math.round(h.at.x / GRID) * GRID, y: Math.round(h.at.y / GRID) * GRID };
    const wire: Wire = { ...h.wire, [h.side]: spot };
    // Both ends lying about: that is no cable any more.
    if (!('jack' in wire.from) && !('jack' in wire.to)) return remove({ on: 'cable', id: h.id });
    const text = JSON.stringify(wire);
    if ([...wires].some(([id, w]) => id !== h.id && JSON.stringify({ ...w }) === text)) return chrome.say('These two are already connected.');
    const jack = (s: Spot) => ('jack' in s ? { block: s.jack.slice(0, s.jack.indexOf(':')), port: s.jack.slice(s.jack.indexOf(':') + 1) } : { loose: { x: s.x, y: s.y } });
    const ends = { from: jack(wire.from), to: jack(wire.to) };
    rewired.set(h.id, wire);
    await mirror.edit([h.fresh ? { edit: 'addCable', id: h.id, cable: ends } : { edit: 'replug', id: h.id, ...ends }]);
    if (rewired.get(h.id) === wire) rewired.delete(h.id);
    touch('cables', 'gear');
  }
  function menu(u: Under | null): void {
    const items: Item[] = [];
    if (u?.on === 'cable' || u?.on === 'plug') items.push({ text: 'Remove cable', go: () => remove({ on: 'cable', id: u.id }) });
    if (u?.on === 'gear' || u?.on === 'control') {
      const p = u.piece;
      const key = named(p, bench(mouse));
      if (key) items.push({ text: 'Rename', go: () => rename(p.id, key) });
      if (hasSettings(mirror.patch.blocks[p.blocks[0]!])) items.push({ text: p.kind === 'mixer' ? 'Channels and mixes…' : isHardware(p.kind) ? 'Jacks…' : 'Settings…', go: () => setUp(p) });
      if (key && isHardware(p.kind) && p.blocks.length > 1) {
        items.push({ text: `Remove ${mirror.patch.blocks[key]?.name}`, go: () => void mirror.edit([{ edit: 'removeBlock', id: key }]) });
      }
      if (key && key !== 'name' && p.kind === 'mixer') items.push({ text: 'Remove this channel', go: () => void mirror.edit([{ edit: 'removeStrip', id: p.blocks[0]!, strip: key }]) });
      if (around) {
        items.push({
          text: 'Customize',
          go: () => {
            pick(p.id);
            around.open('customize');
          },
        });
        if (p.meters.length) items.push({ text: around.isPinned(p.id) ? 'Stop keeping its levels in view' : 'Keep its levels in view', go: () => around.pin(p.id) });
      }
      const name = isHardware(p.kind) ? KINDS[p.kind]!.title : mirror.patch.blocks[p.blocks[0]!]?.name;
      items.push({ text: `Remove ${name}`, go: () => remove({ on: 'gear', piece: p }) });
    }
    chrome.menu(items, mouse.x, mouse.y);
  }
  on('contextmenu', (e) => e.preventDefault());
  on('dblclick', (e) => {
    const at = bench(here(e));
    survey();
    const u = under(at);
    if (u?.on === 'control') {
      const action = u.piece.actions.get(u.id);
      const type = control(u)?.type;
      if (action?.does === 'param' && (type === 'knob' || type === 'fader')) void mirror.edit([{ edit: 'setParam', id: action.block, param: action.param, value: null }]);
    } else if (u?.on === 'gear') {
      const key = named(u.piece, at);
      if (key) rename(u.piece.id, key);
    } else if (!u) fit();
  });
  on(
    'wheel',
    (e) => {
      e.preventDefault();
      chrome.hide();
      zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015)), here(e));
    },
    { passive: false },
  );
  on('webglcontextlost' as 'click', (e) => {
    e.preventDefault();
    again();
  });
  chrome.root.addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        if (hand) cancel();
        else if (chrome.open) {
          chrome.hide();
          canvas.focus();
        } else {
          picked = null;
          touch('marks', 'cables');
        }
      } else if (command && (key === 'z' || key === 'y')) void mirror.step(key === 'z' && !e.shiftKey);
      else if (chrome.open || command || e.altKey) return;
      else if (e.key === 'Delete' || e.key === 'Backspace') remove(picked);
      else if (key === 'a') around ? around.open('library') : chrome.blocks();
      else if (key === 'f') fit();
      else return;
      e.preventDefault();
    },
    { signal },
  );
  chrome.undo.onclick = () => void mirror.step(true);
  chrome.redo.onclick = () => void mirror.step(false);
  chrome.fit.onclick = fit;
  chrome.start.onclick = () => void begin();
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) return;
      touch('gear', 'cables', 'words', 'marks');
      void hear();
    },
    { signal },
  );
  const resized = new ResizeObserver(() => touch('words'));
  resized.observe(canvas);

  canvas.focus();
  mirror.open();
  touch();
  const close = () => {
    gone.abort();
    mirror.close();
    resized.disconnect();
    cancelAnimationFrame(queued);
    clearTimeout(sharpen);
    stage.close();
    chrome.root.remove();
  };
  return {
    mirror,
    picked: () => told,
    get returning() {
      return returning;
    },
    add: (kind, at) => void add(kind, at && onCanvas(at)),
    carry,
    show: (id) => {
      pick(id);
      const p = list.find((q) => q.id === id);
      if (!p) return;
      view.x = p.x + p.w / 2 - canvas.clientWidth / 2 / view.scale;
      view.y = p.y + p.h / 2 - canvas.clientHeight / 2 / view.scale;
      touch('gear', 'cables', 'words');
    },
    fit,
    settings: (id) => {
      const s = settings(id);
      if (!s) return null;
      open.add(s);
      return { element: s.element, close: () => void open.delete(s) };
    },
    get level() {
      return level;
    },
    enter: (group) => {
      level = group;
      picked = hover = null;
      fit();
      touch('gear', 'cables', 'words', 'marks');
    },
    levels: (id) => {
      const p = list.find((q) => q.id === id);
      return p ? p.meters.map((meter) => ({ meter, rows: rows(p, meter) })) : [];
    },
    close,
  };
}
