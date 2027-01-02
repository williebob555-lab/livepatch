/* The workspace: what is on the bench, and the hands that change it. It draws only when something changed. */
import { DEPTH, dress, faceArea, formOf, Glass, GRID, CAP, JACK, LOOKS, MM, inside, lift, PACK, PLUG, RAISED, riseOf, STACK, TEE, UPRIGHT, EYE, NUT, SIGNAL, Page, Paint, seatOf, Stage, standing as standsOn, rgb, type CableShape, type Control, type Mark, type Meter, type Path, type Plug, type Show, type Sight, type Socket, type Text, type View } from '@livepatch/gear';
import { fromTravel, toTravel, type Block, type Cable, type Core, type Edit, type Jack, type Loose, type Source, type Target } from '@livepatch/protocol';
import { BODIES, bodyOf, type Body } from './bodies.ts';
import { Calm } from './calm.ts';
import { Chrome, el, type Item } from './chrome.ts';
import { fresh, nextJack, unused } from './blocks.ts';
import { behind as beyond, channelsOnAir, colorOf, isPack, nextChannel, packPiece, put as plugPack, WIRELESS, wirelessPanel } from './wireless.ts';
import { condition, type Lifted, Mirror, newId } from './core.ts';
import { amountFor, around as ringOf, controlFor, cvInto, cvJack, cvOf, cvPanel, EDGE, nameTag, onControl, onName, placeText, reach, ghost, tabs, type Place, type Tab } from './cv.ts';
import { blockSettings, hasSettings, type Room, type Settings } from './block-settings.ts';
import { caught, freed, notch, twoWay } from './detent.ts';
import { between, filling, inward, nearness, outward, shownBy, threshold, towards, whole, type Rect } from './dive.ts';
import { hasRows, isHardware, isMidiJack, KINDS, knows, lookOf, nameOf, piece, pieces, say, titleOf, unitOf, valueOf, width, type Action, type End, type Hold, type Piece } from './gear.ts';
import { carry as overNetwork, channelsIn, combine, isApp, MOST_INPUTS, pull, single, strands, trunkOf, type Some } from './inputs.ts';
import { bind, bindingsOf, learnPanel, type Hear } from './learn.ts';
import { disarm, mixerMenu, spread, windowKeys } from './mixer.ts';
import { force, handsOf } from './piano.ts';
import { put, takes } from './modules.ts';
import { freePlace, onRack, openRow, rackPlace, type Lump } from './rack.ts';
import { carries, extract, insert, reachOf, throughOf, type Through } from './insert.ts';
import { besides, fan, place as onPath, tapsOf, without, type Tap, type Taps } from './share.ts';
import { fill, nameOfSample, readSound, SAMPLER } from './sampler.ts';
import { scenesOf } from './scenes.ts';
import { brightness, Past, Scope, type Swing } from './signals.ts';
import { inVolts, onUnits, setVolts } from './units.ts';
import { typed } from './typed.ts';
import { Motors } from './motors.ts';
import { LEAN, steep } from './tilt.ts';
import { Lay, limb, PIN, type Box, type Strand } from './lie.ts';
import { load } from './fonts.ts';
import { SKINS, skinOf, type Skin } from './skins.ts';
import { belongs, cameFrom, savedList, vacant } from './saved.ts';
import { carryOver, contents, fillWith, freshWorkspace, isPlace, packed, placeWorkspace, renameWorkspace, replaceWith, Tabs, TABS, touched, unitAt, workspaceOf, workspaces, type Preset } from './workspaces.ts';
import { buildTray, ownerOf, trayId } from './tray.ts';
import { choices, darkJack, freshPortal, idle, isPortal, isUnit, placesOf, portalPlace, portalsOf, retied, seat, signalOf, targetName, tie, tiesOf, turnPage, wear } from './unit.ts';

export { blockSettings } from './block-settings.ts';
export { BODIES } from './bodies.ts';
export { fresh } from './blocks.ts';
export { el, type Item } from './chrome.ts';
export type { Preset } from './workspaces.ts';
export { isPoint } from './modulation.ts';
export { PRESETS } from './presets.ts';
export { onRack, setRack } from './rack.ts';
export { inVolts, onUnits, setVolts } from './units.ts';
export { isPortal } from './unit.ts';
export { condition, Mirror } from './core.ts';
export { load } from './fonts.ts';
export { allPieces, fits, isHardware, jackPart, KINDS, knows, lookOf, nameOf, piece, pieces, say, still, titleOf, valueOf, type Look, type Piece, type Style } from './gear.ts';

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
/** A plug or a module that has left its jack while it is in the hand, and the patch before that. */
interface Pulled {
  lifted: Lifted;
  from: Pick<Mirror, 'patch'>;
}
/** A cable, and the way through the block that would go into it. */
interface Split {
  id: string;
  way: Through;
}
type Hand =
  | { type: 'pan'; last: Point; button: number }
  /** Tilts the camera. What stands up on the gear goes along with the pointer. */
  | { type: 'tilt'; last: Point; button: number }
  /** `rest` moves along with the piece that was grabbed. */
  | { type: 'gear'; piece: Piece; off: Point; rest: { piece: Piece; by: Point }[]; into?: string | null; pulled?: Pulled; /** The cable that it would go into. */ split?: Split | null; /** It was pulled out of its cables, and these close the gap. */ closed?: string[]; /** The workspace whose tab it is held over. */ tab?: string | null | undefined }
  /** Draws a box around what is to be picked, besides what was picked `before`. */
  | { type: 'box'; from: Point; to: Point; before: Set<string> }
  | { type: 'value'; piece: string; action: Extract<Action, { does: 'param' }>; control: string; travel: number; reach: number; long: number; last: Point; was: Edit[]; /** The hand has changed it. */ set: boolean }
  /** A place on a screen. `x` and `y` are where it would be without an end to its way, as in `Grip.at`. `reach` is the
      height of the hand, which differs from `y` close to 0. */
  | { type: 'grip'; piece: string; held: Hold; x: number; y: number; reach: number; last: Point; was: Edit[]; /** Of one that is drawn on: where the hand was, see `Hold.draws`. */ path: [number, number][] }
  /** How far CV moves a control, set at the control itself. `reach` is the height of the hand, as 0 to 1. */
  | { type: 'sway'; piece: string; control: string; id: string; amount: number; reach: number; last: Point; was: Edit[] }
  /** Plays on a Keyboard, also from one key to the next. */
  | { type: 'keys'; piece: string }
  | { type: 'cable'; id: string; wire: Wire; side: Side; at: Point; fresh: boolean; target: string | null; /** The cable that it is held over, whose jack is the target, and where on it. */ along?: string | null; taps?: Taps; pulled?: Pulled; was?: Wire }
  | { type: 'press'; go(): void };
type Under =
  | { on: 'plug'; id: string; side: Side }
  | { on: 'socket'; jack: string; socket: Socket }
  | { on: 'control'; piece: Piece; id: string }
  | { on: 'grip'; piece: Piece; id: string }
  | { on: 'gear'; piece: Piece }
  | { on: 'cable'; id: string };

const WHITE = rgb('#ffffff');
/** The colour of the cables of a block that is on another level. */
const cableOf = (b: Block) => { const { color } = lookOf(b).style ?? {}; return color ? dress(color, false).cable : LOOKS[KINDS[b.kind]!.look].cable; };
/** What stays free before a jack: enough for a right-angled plug, and for a new block enough for a straight one. */
const ROOM = 75;
const WIDE = 160;
const GREY = rgb('#9aa4b0');
/** A jack, with the wireless module that is plugged into it. */
interface Seated {
  piece: Piece;
  socket: Socket;
  pack?: string;
  /** It is no jack of its own, but stands beside a control for as long as CV moves that. */
  cv?: Place & { control: Control | null; hidden: boolean; /** What has that control. The jack can be in its tray. */ piece: Piece };
}
/** One level of the patch, with all that is needed to draw it: the bench itself, or the inside of a unit. */
interface Floor {
  id: string | null;
  stage: Stage;
  paint: Paint;
  calm: Calm;
  layer: Lay;
  view: View;
  /** Where one looked at it from before going inside of something. */
  home: View | null;
  /** How many times more than usual the glass shows of it: what one saw from far out, on the way out. */
  slack: number;
  list: Piece[];
  sockets: Map<string, Seated>;
  wires: Map<string, Wire>;
  resting: Map<string, Path>;
  laid: string;
  shown: Map<string, { lamps: number; level: number; peak: number; since: number; clipped: number; past?: unknown }>;
  /** What moves its faders by itself, and whether one is on its way. */
  motors: Motors;
  driving: boolean;
  lamps: Mark[];
  dirty: { gear: boolean; cables: boolean; words: boolean; marks: boolean };
  /** Its picture behind a glass, and what that was made for. */
  page: Page | null;
  drawn: string;
  /** Somebody was here, so the view is theirs. */
  visited: boolean;
  time: number;
}
/** A unit in a unit in a unit is still drawn on its small screen. One more is not. */
const DEEP = 3;
/** How far to turn the wheel against the end to leave a unit: three notches. */
const PUSH = 0.4;
const FIRST = 'livepatch.first-patch';
/** The workspace that was shown last. */
const LAST = 'livepatch.workspace';
/** `returning`: what is held over the `bay` changed. */
export type News = 'patch' | 'values' | 'status' | 'settings' | 'picked' | 'levels' | 'returning' | 'tilt' | 'saved';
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
  /** Opens the settings of some gear on the bench. */
  setUp(id: string): void;
  fit(): void;
  /** Whether somebody tilted the camera, and the way there and back. */
  readonly tilted: boolean;
  tilt(): void;
  /** What each meter of some gear shows, from 0 to 1. */
  levels(id: string): { meter: Meter; rows: number[] }[];
  /** What can be set about a block besides its controls. It keeps itself up to date, until `close`. */
  settings(id: string): { element: HTMLElement; close(): void } | null;
  /** Which group the bench shows the inside of. */
  readonly level: string | null;
  enter(group: string | null): void;
  /** Opens a patch in a new tab, beside the workspaces that are there. One undo takes all of it back. Gives the id of
      the workspace, or null when the core refused it. */
  openTab(name: string, preset: Preset): Promise<string | null>;
  /** Saves the workspace that is shown under the name on its tab. */
  save(): void;
  /** Opens a saved workspace in a new tab, or goes to its tab when it is open. */
  openSaved(name: string): Promise<void>;
  /** Shows the list of the saved ones. */
  saved(): void;
  /** Undo, or redo. Shows the workspace where it changed something. */
  step(back: boolean): void;
  on(listener: (what: News) => void): () => void;
  close(): void;
}
/** What is there around the bench. Without it, the bench has a bar of its own. */
export interface Around {
  open(panel: 'library' | 'customize'): void;
  /** Keeps the levels of some gear in view, or no longer. */
  pin(id: string): void;
  isPinned(id: string): boolean;
  /** Opens a mixer in a window of its own. */
  apart?(id: string): void;
  /** Where the tabs of the workspaces go. */
  readonly tabs: HTMLElement;
}
/** Shows one mixer and nothing else: it fills the window, and no gear, cable or workspace can be changed from there. */
export interface Only {
  /** `show` changes it. */
  id: string | null;
  /** What else its menu offers, about the window. */
  more?(): Item[];
}
/** What was copied last: pieces of gear and the cables between them. */
let copied: { tops: Set<string>; blocks: [string, Block][]; cables: Cable[]; corner: Point; times: number } | null = null;
type Inside = Omit<Bench, 'bay' | 'on' | 'onPicked'>;

/** Fills `host` with the workspace. */
export function openBench(host: HTMLElement, core: Core, around?: Around, only?: Only): Bench {
  let closed = false;
  let now: Inside | null = null;
  const listeners = new Set<(what: News) => void>();
  const tell = (what: News) => {
    for (const listener of [...listeners]) listener(what);
  };
  const begin = () => {
    now = start(host, core, bench, tell, around, only, () => {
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
    setUp: (id) => now?.setUp(id),
    fit: () => now?.fit(),
    get tilted() {
      return now?.tilted ?? false;
    },
    tilt: () => now?.tilt(),
    levels: (id) => now?.levels(id) ?? [],
    settings: (id) => now?.settings(id) ?? null,
    get level() {
      return now?.level ?? null;
    },
    enter: (group) => now?.enter(group),
    openTab: async (name, preset) => now?.openTab(name, preset) ?? null,
    save: () => now?.save(),
    openSaved: async (name) => now?.openSaved(name),
    saved: () => now?.saved(),
    step: (back) => now?.step(back),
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

/** The way of the pointer from -100 to 100 % of CV, in pixels. */
const SWAY = 320;
function start(host: HTMLElement, core: Core, outside: Bench, news: (what: News) => void, around: Around | undefined, only: Only | undefined, again: () => void): Inside {
  const chrome = new Chrome(host, (kind, at) => void add(kind, at), !around && !only);
  /** What the tabs and the bar cover. */
  const top = around || only ? 0 : 44 + TABS;
  const { canvas } = chrome;
  let stage = new Stage(canvas);
  const { gl } = stage;
  const glass = new Glass(gl);
  let paint = new Paint(gl);
  let calm = new Calm();
  let view: View = { x: 0, y: 0, scale: 1 };
  const gone = new AbortController();
  const { signal } = gone;

  let list: Piece[] = [];
  let sockets = new Map<string, Seated>();
  let wires = new Map<string, Wire>();
  /** What was let go and is on its way to the core. It is shown as it will be. */
  const moving = new Map<string, Point>();
  /** How far modules stand aside for what is held over their row: as it is seen now, and as it will be. */
  const aside = new Map<string, { now: number; to: number }>();
  let stepped = 0;
  /** Where those belong as long as nothing is put down there. */
  const homes = new Map<string, Point>();
  const rewired = new Map<string, Wire>();
  /** Cables that were let go away from any jack, until the core has removed them. */
  const dropped = new Set<string>();
  /** The same for a wireless module. */
  const landing = new Map<string, Spot>();
  let resting = new Map<string, Path>();
  let layer = new Lay();
  let laid = '';
  let hand: Hand | null = null;
  let hover: Under | null = null;
  let picked: Under | null = null;
  /** The pieces that are picked, when they are more than one. `picked` is null then. */
  let many = new Set<string>();
  let mouse: Point = { x: 0, y: 0 };
  let seen = false;
  const all = () => ({ gear: true, cables: true, words: true, marks: true });
  let dirty = all();
  /** How many lamps are lit in each row of each meter, and where its level stands. */
  let shown: Floor['shown'] = new Map();
  let lamps: Mark[] = [];
  let motors = new Motors();
  let driving = false;

  // ----------------------------------------------------------------- levels
  /* Everything above that is not const belongs to the level that is worked on. `store` and `take` change it for another. */
  const blank = (id: string | null, on: { stage: Stage; paint: Paint }): Floor => ({ id, ...on, calm: new Calm(), layer: new Lay(), view: { x: 0, y: 0, scale: 1 }, home: null, slack: 1, list: [], sockets: new Map(), wires: new Map(), resting: new Map(), laid: '', shown: new Map(), motors: new Motors(), driving: false, lamps: [], dirty: all(), page: null, drawn: '', visited: false, time: 0 });
  let floor = blank(null, { stage, paint });
  const floors = new Map<string | null, Floor>([[null, floor]]);
  const spare: Floor[] = [];
  const store = () => Object.assign(floor, { stage, paint, calm, layer, view, list, sockets, wires, resting, laid, shown, motors, driving, lamps, dirty });
  const take = (f: Floor) => {
    floor = f;
    ({ stage, paint, calm, layer, view, list, sockets, wires, resting, laid, shown, motors, driving, lamps, dirty } = f);
  };
  function floorOf(id: string | null): Floor {
    let f = floors.get(id);
    if (!f) {
      const old = spare.pop();
      f = blank(id, old ? { stage: old.stage, paint: old.paint } : { stage: new Stage(floors.get(null)!.stage), paint: new Paint(gl) });
      if (old) f.page = old.page;
      f.stage.lay(!isPlace(mirror.patch.blocks[id ?? '']));
      floors.set(id, f);
    }
    return f;
  }
  /** Works on another level for a moment, where no hand is. */
  let peeking = false;
  function through<T>(f: Floor, work: () => T): T {
    const back = { floor, hand, hover, picked, many, peeking };
    store();
    take(f);
    hand = hover = picked = null;
    many = new Set();
    peeking = true;
    try {
      return work();
    } finally {
      store();
      take(back.floor);
      ({ hand, hover, picked, many, peeking } = back);
    }
  }
  /** The levels that are only seen through a glass have to look again. */
  const looked = new WeakMap<Floor, Mirror['patch']>();
  function stale(): void {
    for (const [id, f] of floors) {
      if (id !== null && f !== floor && !mirror.patch.blocks[id]) {
        floors.delete(id);
        spare.push(f);
      } else if (f !== floor) f.dirty = all();
    }
  }

  const mirror = new Mirror(
    core,
    (what) => {
      if (what === 'saved') return news(what);
      if (what === 'patch' && floor.id && !mirror.patch.blocks[floor.id]) climb();
      else if (what === 'patch' || what === 'values') where();
      if (what !== 'status') stale();
      if (what === 'status') tellStatus();
      else touch('gear', 'words', 'marks', ...(what === 'patch' ? (['cables'] as const) : []));
      if (what === 'patch') only ? stayWith() : arrived();
      if (what === 'patch') relearn?.();
      if (what === 'patch' || what === 'values') for (const s of open) s.refresh();
      void hear();
      news(what);
    },
    (message) => chrome.say(message),
  );

  /** Draws the panel anew that waits for a MIDI controller, when one was plugged in. */
  let relearn: (() => void) | null = null;
  /** Settings that are being shown somewhere. */
  const open = new Set<Settings>();
  /** A new block that has not been put down yet. */
  let carried: Piece | null = null;
  let carriedOver: Split | null = null;
  /** Where the pointer carries it, in the window. */
  let carriedAt: Point | null = null;
  let returning: Piece | null = null;
  let told: string | null = null;
  /** The panels follow what is picked here. */
  function tellPicked(): void {
    const id = picked?.on === 'gear' && !isPack(picked.piece) ? picked.piece.id : null;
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
    travel(now);
    const seconds = Math.min(0.05, gap / 1000);
    lean(seconds);
    if (only) keepIn(w, h);
    build(seconds, ratio);
    // Its size may be another one only now.
    if (only && keepIn(w, h)) touch('words');
    const panes = behind(w, h, ratio, seconds, now, 1);
    stage.draw(view, w, h, ratio);
    const sight = stage.sight(view);
    for (const p of panes) p.draw(sight);
    paint.draw(view, canvas.width, canvas.height, ratio, sight);
    if (calm.awake) touch('cables');
  }
  /** The camera leans when a piece asks for it, to show what a straight look down hides. */
  function lean(seconds: number): void {
    const cable = hand?.type === 'cable';
    // Not close up, where the way leads through a screen.
    if (trip || only || atGlass()) wanted = 0;
    else if (tilt) wanted = tilt;
    else if (view.scale >= LARGE) wanted = 0;
    else if (!hand || cable) {
      const p = bench(mouse);
      const more = cable ? 80 : 12;
      const asks = list.find(({ x, y, lean }) => lean && over && p.x > x + lean.near[0] - more && p.x < x + lean.near[2] + more && p.y > y + lean.near[1] - more && p.y < y + lean.near[3] + more);
      wanted = asks?.lean?.to ?? 0;
    }
    if (leaning !== wanted) {
      leaning += (wanted - leaning) * (1 - Math.exp(-11 * seconds));
      if (Math.abs(wanted - leaning) < 0.001 || hand?.type === 'tilt' || trip?.then || still.matches) leaning = wanted;
      touch('words', 'marks', 'cables');
    }
    if ((view.lean ?? 0) !== leaning) view = { ...view, lean: leaning };
  }
  let wanted = 0;
  let leaning = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  /** How far somebody tilted the camera. At 0 it stays straight, and only leans where a piece asks for it. */
  let tilt = 0;
  /** The same before it catches at 0, and how far it was when it was last tilted. */
  let reached = 0;
  let usual = LEAN.usual;
  function tiltTo(to: number): void {
    reached = Math.max(-LEAN.most, Math.min(LEAN.most, to));
    const next = steep(reached);
    if (next === tilt) return;
    const was = tilt;
    tilt = next;
    if (tilt) usual = tilt;
    touch('words', 'marks', 'cables');
    if (!!was !== !!tilt) news('tilt');
  }
  function tiltOver(): void {
    tiltTo(tilt ? 0 : usual);
    if (tilt) chrome.say('Hold Shift and drag with the right mouse button to tilt it more or less, also to the back. T makes it straight again.');
  }
  /** The glass of a unit nearly fills the window. One goes through it straight. */
  const atGlass = () => list.some((p) => {
    if (!p.screen) return false;
    const a = glassOf(p);
    const [w, h] = [across(), down()];
    return view.scale > filling(a, w, h) * 0.6 && a.x < view.x + w / view.scale && a.x + a.w > view.x && a.y < view.y + h / view.scale && a.y + a.h > view.y;
  });
  /** The pointer is over the bench. */
  let over = false;
  /** How far up a place on a piece is in the picture. */
  const up = (p: Piece, x: number, y: number) => lift(high(p, x, y), view.lean);
  /** A slope that the camera sees from behind is shorter in the picture, and lettering on it smaller, so that lines keep apart. */
  const shorter = (p: Piece, x: number, y: number) => (view.lean ? Math.max(0.4, Math.min(1, 1 + Math.tan(seatOf(p, x, y).tilt) * Math.tan(view.lean))) : 1);
  /** How high that place is, in millimetres. */
  const high = (p: Piece, x: number, y: number) => seatOf(p, x, y).high + raise(p.id) + (view.lean ? standsOn(p, x, y) : 0);
  /** Gear in the hand hangs above the other. */
  const raise = (id: string | undefined) => (!peeking && (carried?.id === id || (id !== undefined && (trayed.has(id) || inHand().some((q) => q.id === ownerOf(id))))) ? RAISED : 0);

  /** The glass of a unit on this level, in units of the bench. */
  const glassOf = (p: Piece): Rect => ({ x: p.x + p.screen!.x, y: p.y + p.screen!.y, w: p.screen!.w, h: p.screen!.h });
  /** Draws what is behind each glass that is in view, and gives what lays it over the glass. */
  function behind(w: number, h: number, ratio: number, seconds: number, now: number, deep: number): { fresh: boolean; draw(sight?: Sight | null): void }[] {
    const [W, H] = [canvas.width, canvas.height];
    const outside = view;
    const pixels = ratio * outside.scale;
    const above = hand?.type === 'gear' ? hand.piece : null;
    return list.flatMap((p) => {
      if (!p.screen) return [];
      const area = glassOf(p);
      const pane = { x: (area.x - outside.x) * pixels, y: (area.y - outside.y) * pixels, w: area.w * pixels, h: area.h * pixels };
      if (deep > DEEP || pane.w < 24 || pane.x > W || pane.y > H || pane.x + pane.w < 0 || pane.y + pane.h < 0) return [];
      const f = floorOf(p.id);
      const near = nearness(outside.scale, filling(area, w, h));
      const fresh = through(f, () => {
        if (dirty.gear || dirty.cables) {
          survey();
          route();
        }
        const next = inward(outside, area, showing(area, bounds(), floor.slack));
        if (Math.abs(next.scale / view.scale - 1) > 1e-6) dirty.words = true;
        // Behind a glass all is seen straight.
        if (view.lean) dirty = all();
        view = next;
        const before = lamps;
        const work = dirty.gear || dirty.cables || dirty.words || dirty.marks;
        // Levels alone are worth a new picture of a small screen only now and then.
        if (work || now - f.time > 90 || near > 0.4) build(seconds, ratio);
        const inner = behind(w, h, ratio, seconds, now, deep + 1);
        const key = [W, H, pane.x, pane.y, pane.w, view.x, view.y].map((v) => v.toFixed(2)).join();
        const anew = work || lamps !== before || inner.some((q) => q.fresh) || key !== f.drawn || !f.page;
        if (anew) {
          f.drawn = key;
          f.time = now;
          stage.part(view, w, h, ratio, pane);
          for (const q of inner) q.draw();
          paint.draw(view, W, H, ratio);
          (f.page ??= new Page(gl)).take(pane);
        }
        if (calm.awake) touch('cables');
        return anew;
      });
      const cover = above && above.id !== p.id ? { x: (above.x - outside.x) * pixels, y: (above.y - outside.y) * pixels, w: above.w * pixels, h: above.h * pixels } : undefined;
      // The real screen has 480 dots in a line. Half as many are coarse enough to be seen on the way in.
      const slip = -up(p, p.screen.x, p.screen.y) * pixels;
      const lies = high(p, p.screen.x, p.screen.y);
      return [{ fresh, draw: (sight = null) => glass.draw(f.page!.texture, { ...pane, y: pane.y + slip }, near, pane.w / 240, W, H, cover, slip, { sight, half: (h / 2 / outside.scale) * MM, high: lies }) }];
    });
  }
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

  /** The gear in the hand, each piece where it is held. */
  function inHand(): Piece[] {
    if (hand?.type !== 'gear') return [];
    const { piece, rest } = hand;
    return [piece, ...rest.map((q) => ({ ...q.piece, x: piece.x + q.by.x, y: piece.y + q.by.y }))];
  }
  /** Lets modules slide to where they stand aside, or back. */
  function stepAside(): void {
    const now = performance.now();
    const part = still.matches ? 1 : 1 - Math.exp((-18 * Math.min(50, now - stepped)) / 1000);
    stepped = now;
    for (const [id, a] of aside) {
      // It is still there for the picture in which it arrives, so that its cables are laid to its place.
      if (!a.now && !a.to) aside.delete(id);
      a.now += (a.to - a.now) * part;
      if (Math.abs(a.to - a.now) < 0.3) a.now = a.to;
    }
  }
  /** Opens the row that modules are held over, or closes it again. */
  function part(p: Piece | null, along: Piece[] = []): void {
    const open = p && gapFor(p, p.x, p.y, along);
    for (const [id, a] of aside) if (!open?.aside.has(id)) a.to = 0;
    for (const [id, to] of open?.aside ?? []) aside.set(id, { now: aside.get(id)?.now ?? 0, to });
    if (aside.size) touch('gear', 'cables');
  }
  /** Takes the patch apart into gear and cables, as they are to be seen now. */
  function survey(): void {
    list = only && !wider ? alone(only) : pieces(mirror, floor.id);
    driving = motors.run(list, turning().map((q) => ({ piece: q.piece, control: q.control })), performance.now());
    if (carried && !peeking && !isPack(carried)) list.push(carried);
    sockets.clear();
    if (!peeking) stepAside();
    homes.clear();
    for (const p of list) {
      const at = inHand().find((q) => q.id === p.id) ?? moving.get(p.id);
      if (at) Object.assign(p, { x: at.x, y: at.y });
      const by = aside.get(p.id)?.now;
      if (by && p !== carried && !inHand().some((q) => q.id === p.id)) {
        homes.set(p.id, { x: p.x, y: p.y });
        p.x += by;
      }
      for (const socket of p.sockets) sockets.set(socket.id, { piece: p, socket });
    }
    seatCv();
    wires = new Map();
    shares = null;
    const spot = (s: Source | Target): Spot | null => {
      if ('loose' in s) return (s.within ?? null) === floor.id ? s.loose : null;
      const jack = 'port' in s ? `${s.block}:${s.port}` : cvJack(s);
      return sockets.has(jack) ? { jack } : null;
    };
    if (only && !wider) return;
    for (const [id, c] of Object.entries(mirror.patch.cables)) {
      if (c.wireless) {
        const at = spot('port' in c.from ? c.from : c.to);
        seatPack(id, c.wireless, (peeking ? undefined : landing.get(id)) ?? at);
        continue;
      }
      // What goes over the network is one cable here.
      const net = trunkOf(mirror, c);
      if (net && sockets.has(net.from) && sockets.has(net.to)) {
        wires.set(net.id, { from: { jack: net.from }, to: { jack: net.to } });
        continue;
      }
      const from = spot(c.from);
      const to = spot(c.to);
      if (from && to && !dropped.has(id)) wires.set(id, { from, to });
    }
    const there = (s: Spot) => !('jack' in s) || sockets.has(s.jack);
    if (!peeking) for (const [id, wire] of rewired) if (there(wire.from) && there(wire.to)) wires.set(id, wire);
    if (hand?.type === 'cable' && there(hand.wire.from) && there(hand.wire.to)) wires.set(hand.id, hand.wire);
    if (carried && !peeking && isPack(carried)) {
      // Over a control it stays in the hand. It goes to the edge when it is let go.
      const near = packJack(carried, null);
      const jack = near && !cvOf(near) ? near : null;
      carried = { ...packPiece(mirror, carried.id, nextChannel(mirror, jack ? (sockets.get(jack)!.socket.output ? 'sends' : 'gets') : null), jack ? onto(jack) : null), ...(jack ? {} : { x: carried.x, y: carried.y }) };
      list.push(carried);
    }
  }
  // ------------------------------------------------------- one mixer alone
  /** What is on the same level counts too for a moment, so that nothing is put onto it. */
  let wider = false;
  /** The jacks of the mixer. Nothing can be plugged in here, so they are not shown. */
  let jacks: Piece['sockets'] = [];
  function alone({ id }: Only): Piece[] {
    const b = mirror.patch.blocks[id ?? ''];
    if (!id || !b) return [];
    const made = () => piece(mirror, id, [[id, b]], spread(b.strips?.length ?? 0, effects, canvas.clientWidth || 1, canvas.clientHeight || 1));
    let p = made();
    const long = p.h - DEPTH - p.bare!.bed;
    if (long !== effects) {
      effects = long;
      p = made();
    }
    jacks = p.sockets;
    windowKeys(p, () => chrome.menu([...(filled ? [] : [{ text: 'Show all of it', go: fit }]), { text: 'Channels and mixes…', go: () => setUp(p) }, { text: 'Redo', go: () => void step(false) }, ...(only?.more?.() ?? [])], mouse.x, mouse.y), () => void step(true));
    return [{ ...p, sockets: [], words: p.words.filter((t) => !t.jack) }];
  }
  /** What the rows of modules take in it, in units. */
  let effects = 0;
  /** It can be taken to another workspace, or be gone. */
  function stayWith(): void {
    const id = only?.id;
    const level = id && mirror.patch.blocks[id] ? levelOf(id) : null;
    if (level !== floor.id) change(level);
  }
  /** Whether all of it is in view, as large as the window allows. Until somebody zooms in. */
  let filled = true;
  /** Keeps the window full of the mixer's face, and says whether that changed anything. */
  function keepIn(w: number, h: number): boolean {
    const [p] = list;
    if (!p) return false;
    const face = faceArea(p);
    // The face has the shape of the window, but for a moment after that changed.
    const least = Math.max(w / face.w, h / face.h);
    if (view.scale <= least * 1.001) filled = true;
    const scale = filled ? least : view.scale;
    const along = (from: number, long: number, room: number, at: number) => Math.max(from, Math.min(from + long - room / scale, at));
    const [x, y] = [along(p.x + face.x, face.w, w, view.x), along(p.y + face.y, face.h, h, view.y)];
    if (Math.abs(view.scale - scale) < 1e-6 && Math.abs(view.x - x) < 1e-3 && Math.abs(view.y - y) < 1e-3) return false;
    view = { ...view, scale, x, y };
    dirty.words = true;
    return true;
  }
  /** The gear whose tray was taken out over what stands below it, and the trays that lie on something now. */
  let out: string | null = null;
  const trayed = new Set<string>();
  /** Gives all parameters that CV goes into their jacks. They stand in a row before the lower edge of each piece. */
  function seatCv(): void {
    const spots = [...(peeking ? [] : [...landing.values(), ...[...rewired.values()].map((w) => w.to)])].flatMap((s) => ('jack' in s ? [s.jack] : []));
    const into = Object.values(mirror.patch.cables).flatMap(({ to }) => ('param' in to ? [cvJack(to)] : []));
    const rows = new Map<Piece, (Tab & { cv: NonNullable<Seated['cv']> })[]>();
    for (const jack of new Set([...into, ...spots])) {
      const at = cvOf(jack);
      const found = at && controlFor(mirror, list, at);
      if (!at || !found) continue;
      const { piece: p, control, hidden } = found;
      rows.set(p, [...(rows.get(p) ?? []), { jack, want: control?.x ?? p.w / 2, name: targetName(mirror, at), cv: { ...at, control, hidden, piece: p } }]);
    }
    trayed.clear();
    for (const [p, row] of rows) {
      const given = new Map(row.map((t) => [t.jack, t.cv]));
      // A mixer alone in its window has no room for one.
      if (!only) {
        const tray = buildTray(mirror, p, row.map((t) => ({ place: t.cv, want: t.want })));
        const taken = list.some((q) => q !== p && !q.of && !isPack(q) && q.x < tray.x + tray.w - 1 && tray.x < q.x + q.w - 1 && q.y < tray.y + tray.h && tray.y < q.y + q.h);
        if (!taken || out === p.id) {
          if (taken) {
            trayed.add(tray.id);
            tray.round = 0;
          }
          list.push(tray);
          for (const s of tray.sockets) sockets.set(s.id, { piece: tray, socket: s, cv: given.get(s.id)! });
          continue;
        }
      }
      for (const t of tabs(row, p.w)) {
        const socket: Socket = { id: t.jack, carries: 'cv', x: t.x, y: p.h + EDGE, dx: 0, dy: 0, output: false, front: true, tab: true };
        if (!only) {
          p.sockets.push(socket);
          p.words.push(nameTag(t, p.h));
        }
        sockets.set(t.jack, { piece: p, socket, cv: given.get(t.jack)! });
      }
    }
  }
  /** Puts a wireless module on its jack, or where it lies. */
  function seatPack(id: string, channel: number, at: Spot | null): void {
    const held = hand?.type === 'gear' && hand.piece.id === id ? hand : null;
    const also = inHand().find((q) => q.id === id);
    const spot: Spot | null = held ? (held.into && !cvOf(held.into) ? { jack: held.into } : { x: held.piece.x, y: held.piece.y }) : also ? { x: also.x, y: also.y } : at;
    if (!spot) return;
    const on = 'jack' in spot ? sockets.get(spot.jack) : undefined;
    if ('jack' in spot && !on) return;
    list.push(packPiece(mirror, id, channel, 'jack' in spot ? onto(spot.jack) : null, 'jack' in spot ? undefined : spot));
    if (on) on.pack = id;
  }
  /** A jack as what a module stands on. */
  const onto = (jack: string) => {
    const { piece: q, socket: s } = sockets.get(jack)!;
    return { end: { x: q.x + s.x, y: q.y + s.y, dx: s.dx, dy: s.dy, ...(s.front ? { front: true } : {}) }, output: s.output, ...(s.front ? { base: seatOf(q, s.x, s.y).high } : {}), wide: s.wide };
  };
  /** The jack that a module in the hand would go into. Each takes one. */
  function packJack(p: Piece, self: string | null): string | null {
    const { x, y } = middleOf(p);
    let best: string | null = null;
    let least = Math.max(56, 30 / view.scale);
    for (const [jack, { piece: q, socket: s, pack, cv }] of sockets) {
      // The network jack takes only its own cable, and MIDI does not go through the air. A control is taken only from right above it.
      if ((pack && pack !== self) || s.net || cv || isMidi(jack)) continue;
      const d = Math.hypot(x - q.x - s.x - s.dx * 40, y - q.y - s.y - s.dy * 40);
      if (d < least) [best, least] = [jack, d];
    }
    const c = controlAt({ x, y });
    const other = c && sockets.get(c.jack)?.pack;
    return c && c.d < least && (!other || other === self) ? c.jack : best;
  }
  const place = (s: Spot): Point => {
    if (!('jack' in s)) return s;
    return plugAt(s.jack);
  };
  /** Where a plug in this jack is, and the way it points. With a wireless module there, it goes into the back of that. */
  const plugAt = (jack: string): End => {
    const q = sockets.get(jack);
    if (!q) return { x: 0, y: 0, dx: 1, dy: 0 };
    const at = { x: q.piece.x + q.socket.x, y: q.piece.y + q.socket.y, dx: q.socket.dx, dy: q.socket.dy, front: q.socket.front };
    return q.pack ? beyond(at) : at;
  };
  const other = (side: Side): Side => (side === 'from' ? 'to' : 'from');
  /** An end with the way its plug points. A plug in a jack points where the jack does. */
  function end(id: string, side: Side): End {
    const wire = wires.get(id)!;
    const spot = wire[side];
    if ('jack' in spot) {
      const at = plugAt(spot.jack);
      const tap = tapAt(id, side);
      const trunk = tap && resting.get(tap.of);
      if (tap && trunk) return teeOn(trunk, tap.at, side, place(wire[other(side)]), hangs(wires.get(tap.of)!));
      const those = sharing(spot.jack);
      const level = those?.findIndex((q) => q.id === id && q.side === side) ?? -1;
      if (those && level >= 0) {
        const { angle } = those[level]!;
        const out = at.front ? 0 : STACK.out;
        return { x: at.x + at.dx * out, y: at.y + at.dy * out - riseOf(level, at.front), dx: Math.cos(angle), dy: Math.sin(angle), ...(at.front ? { front: true } : {}), stack: { level, root: { x: at.x, y: at.y, dx: at.dx, dy: at.dy } } };
      }
      return at.front ? hanging(id, side, at) : at;
    }
    const at = place(spot);
    const far = place(wire[other(side)]);
    const dx = far.x - at.x;
    const dy = far.y - at.y;
    const l = Math.hypot(dx, dy) || 1;
    return { ...at, dx: dx / l, dy: dy / l };
  }
  /** The end of a cable at the Y on another one. It leaves that at a sharp angle, on the side where it goes. */
  function teeOn(trunk: Path, at: number, side: Side, far: Point, thin: boolean): End {
    const p = onPath(trunk, at);
    const [dx, dy] = side === 'from' ? [p.dx, p.dy] : [-p.dx, -p.dy];
    const turns = dx * (far.y - p.y) - dy * (far.x - p.x) > 0 ? 1 : -1;
    const [c, s] = [Math.cos(TEE.turn), Math.sin(TEE.turn) * turns];
    return { x: p.x, y: p.y, dx: dx * c - dy * s, dy: dx * s + dy * c, tee: { side: turns === 1 ? -1 : 1, thin, dx, dy } };
  }
  /** The way of a cable out of a jack in a face. */
  function hanging(id: string, side: Side, at: End): End {
    const wire = wires.get(id)!;
    // It hangs out of a jack in a face: down, and a little towards its other end.
    const far = place(wire[other(side)]);
    const [dx, dy] = [far.x - at.x, Math.max(0, far.y - at.y) + Math.abs(far.x - at.x) * 0.8 + 30];
    const l = Math.hypot(dx, dy);
    return { ...at, dx: dx / l, dy: dy / l };
  }
  /** Lays the cables anew when gear or plugs are elsewhere than before. With something in the hand only its own move, and those of what stands aside for it. */
  function route(deep = 0): void {
    const strands: Strand[] = [...wires].map(([id, { from, to }]) => {
      const [a, b] = [end(id, 'from'), end(id, 'to')];
      return { id, from: a, to: b, ...('jack' in from && !a.tee ? { a: from.jack } : {}), ...('jack' in to && !b.tee ? { b: to.jack } : {}) };
    });
    // What comes out of the Library is not there yet, so no cable makes way for it.
    const boxes = list.filter((p) => p !== carried).map(({ x, y, w, h, outline }) => ({ x, y, w, h, outline }));
    const held = hand?.type === 'gear' || hand?.type === 'cable';
    const key = JSON.stringify([held, boxes, strands]);
    if (key === laid) return;
    laid = key;
    const stepping = new Set(aside.keys());
    const own = new Set(strands.filter((s) => !held || loosened(s.id) || ends(s.id, stepping) || !resting.has(s.id) || s.from.tee || s.to.tee).map((s) => s.id));
    const jacks = new Map([...sockets.keys()].map((id): [string, End] => [id, plugAt(id)]));
    const next = layer.lay(boxes, jacks, strands, own, held);
    resting = new Map([...next].map(([id, { path }]) => [id, path]));
    // What hangs on another cable goes where that one now lies.
    if (deep < 4 && [...wires.keys()].some((id) => tapAt(id, 'from') || tapAt(id, 'to'))) route(deep + 1);
  }
  const loosened = (id: string) => {
    if (hand?.type === 'cable') return hand.id === id;
    if (hand?.type !== 'gear') return false;
    return ends(id, new Set(inHand().map((q) => q.id)));
  };
  /** Is this cable plugged into any of these pieces? */
  const ends = (id: string, those: ReadonlySet<string>) => {
    const wire = wires.get(id)!;
    return [wire.from, wire.to].some((s) => 'jack' in s && those.has(ownerOf(sockets.get(s.jack)?.piece.id ?? '')));
  };
  // ------------------------------------------- several cables at one jack
  /** The plugs in each jack that has several, from below, with the way of each cable. Made anew after each `survey`. */
  let shares: Map<string, { id: string; side: Side; angle: number }[]> | null = null;
  function sharing(jack: string) {
    if (!shares) {
      const all = new Map<string, { id: string; side: Side; angle: number }[]>();
      for (const [id, wire] of wires) {
        if (isNet(wire)) continue;
        for (const side of ['from', 'to'] as const) {
          const s = wire[side];
          if ('jack' in s && !sockets.get(s.jack)?.cv?.hidden && !tapAt(id, side)) all.set(s.jack, [...(all.get(s.jack) ?? []), { id, side, angle: 0 }]);
        }
      }
      for (const [jack, those] of all) {
        if (those.length < 2) {
          all.delete(jack);
          continue;
        }
        const at = plugAt(jack);
        const ways = those.map(({ id, side }) => {
          if (at.front) {
            const { dx, dy } = hanging(id, side, at);
            return Math.atan2(dy, dx);
          }
          const far = place(wires.get(id)![other(side)]);
          return Math.atan2(far.y - at.y - at.dy * STACK.out, far.x - at.x - at.dx * STACK.out);
        });
        fan(ways, at.front ? null : Math.atan2(at.dy, at.dx)).forEach((angle, i) => (those[i]!.angle = angle));
        // The higher one stands farther up in the picture, so none lies over another.
        those.sort((p, q) => Math.sin(q.angle) - Math.sin(p.angle));
      }
      shares = all;
    }
    return shares.get(jack);
  }
  /** Where a cable leaves another one, or joins it, if that one is still in the same jack. */
  function tapAt(id: string, side: Side): Tap | null {
    const tap = (own: string) => (hand?.type === 'cable' && hand.id === own ? hand.taps : tapsOf(mirror.patch.cables[own]))?.[side];
    const spot = wires.get(id)?.[side];
    const first = tap(id);
    if (!first || !spot || !('jack' in spot)) return null;
    // Two that lead to each other would hang in the air.
    const seen = new Set([id]);
    for (let t: Tap | undefined = first; t; t = tap(t.of)) {
      const on: Spot | undefined = wires.get(t.of)?.[side];
      if (!on || !isIn(on, spot.jack)) return t === first ? null : first;
      if (seen.has(t.of)) return null;
      seen.add(t.of);
    }
    return first;
  }
  const wide = (id: string, wire: Wire) => mirror.wide.get(id) ?? ('jack' in wire.from ? sockets.get(wire.from.jack)?.socket.wide : undefined) ?? 1;
  const isNet = (wire: Wire) => [wire.from, wire.to].some((s) => 'jack' in s && !!sockets.get(s.jack)?.socket.net);
  /** What carries more than a left and a right looks like a network cable, as Dante does. It is one cable all the way. */
  const isTrunk = (id: string, wire: Wire) => isNet(wire) || wide(id, wire) > 2;
  const isMidiCable = (wire: Wire) => [wire.from, wire.to].some((s) => 'jack' in s && !!sockets.get(s.jack)?.socket.midi);
  const tone = (wire: Wire) => {
    const from = 'jack' in wire.from ? sockets.get(wire.from.jack) : null;
    // What it moves can't be seen now.
    return from ? (from.socket.color ?? from.piece.look.cable) : GREY;
  };
  /** What goes through a cable: what the jack is for that it comes from. */
  const kindOf = (wire: Wire) => ('jack' in wire.from ? (sockets.get(wire.from.jack)?.socket.carries ?? 'audio') : 'jack' in wire.to ? (sockets.get(wire.to.jack)?.socket.carries ?? 'audio') : 'audio');
  /** The control of a piece that a cable in the hand would move, from the place where it is let go. */
  function controlAt(p: Point): { jack: string; d: number } | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i]!;
      const [x, y] = [p.x - q.x, p.y - q.y];
      if (x < 0 || y < -20 || x > q.w || y > q.h || isPack(q)) continue;
      let best: { jack: string; d: number } | null = null;
      for (const c of q.controls) {
        const a = q.actions.get(c.id);
        const d = a?.does === 'param' ? onControl(c, x, y + up(q, c.x, c.y)) : Infinity;
        if (a?.does === 'param' && d < (best?.d ?? Infinity)) best = { jack: cvJack(a), d };
      }
      return best;
    }
    return null;
  }
  /** Is this end in a jack in a face? */
  const inFace = (s: Spot) => 'jack' in s && !!sockets.get(s.jack)?.socket.front;
  /** How high the face is that a jack is in, with the module that stands on it. */
  const highOf = (jack: string) => {
    const { piece: q, socket: s, pack } = sockets.get(jack)!;
    return seatOf(q, s.x, s.y).high + (pack ? CAP.high : 0);
  };
  /** Where a cable is now. An end at a Y goes along with the cable that this is on, also while that one still moves. */
  function shapeOf(id: string): Path {
    let path = calm.shape(id);
    for (const side of ['from', 'to'] as const) {
      const tap = path.length > 1 && tapAt(id, side);
      const rest = tap && resting.get(tap.of);
      if (!tap || !rest) continue;
      const [a, b] = [onPath(rest, tap.at), onPath(shapeOf(tap.of), tap.at)];
      const [x, y] = [b.x - a.x, b.y - a.y];
      const n = path.length - 1;
      if (Math.abs(x) + Math.abs(y) > 0.05) path = path.map(([px, py], i) => { const k = side === 'from' ? 1 - i / n : i / n; return [px + x * k, py + y * k]; });
    }
    return path;
  }
  /** The line of a cable in the picture. When the camera leans, the ends in a face go up with it, and to the top of a
      plug that stands there. */
  function hung(path: Path, id: string, wire: Wire): Path {
    if (!view.lean) return path;
    const [a, b] = (['from', 'to'] as const).map((side) => {
      const s = wire[side];
      const q = 'jack' in s ? sockets.get(s.jack) : null;
      if (!q) return 0;
      if (!q.socket.front) return lift(JACK + raise(q.piece.id), view.lean);
      return up(q.piece, q.socket.x, q.socket.y) + lift(JACK + (q.pack ? CAP.high : 0) + (end(id, side).stack ? 0 : UPRIGHT), view.lean);
    }) as [number, number];
    return a || b ? path.map(([x, y], i) => [x, y - a - ((b - a) * i) / (path.length - 1)]) : path;
  }
  /** The cables of what is under the pointer or picked. */
  function lit(id: string): boolean {
    if (hand?.type === 'cable') return hand.id === id || hand.along === id;
    if (hand?.type === 'gear') return loosened(id) || hand.split?.id === id;
    if (carriedOver) return carriedOver.id === id;
    // With a control, all that moves it.
    if (!hand && hover?.on === 'control') {
      const action = hover.piece.actions.get(hover.id);
      const to = wires.get(id)?.to;
      if (action?.does === 'param' && to && 'jack' in to && to.jack === cvJack(action)) return true;
    }
    const what = hand ? null : hover && hover.on !== 'control' && hover.on !== 'grip' && hover.on !== 'gear' ? hover : picked;
    if (!what) return !hand && many.size > 0 && ends(id, many);
    if (what.on === 'cable' || what.on === 'plug') return what.id === id;
    const wire = wires.get(id)!;
    return [wire.from, wire.to].some((s) => 'jack' in s && (what.on === 'socket' ? s.jack === what.jack : what.on === 'gear' && ownerOf(sockets.get(s.jack)?.piece.id ?? '') === what.piece.id));
  }

  function build(seconds: number, ratio: number): void {
    const lifted = new Set([...inHand(), ...(carried ? [carried] : [])].flatMap((q) => [q.id, trayId(q.id)]));
    if (dirty.gear || dirty.cables) survey();
    for (const id of trayed) lifted.add(id);
    if (dirty.gear) {
      stage.gear(list, lifted);
      paint.hide(list.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h, high: formOf(p).tall ?? formOf(p).high, outline: p.outline })));
    }
    if (dirty.cables || dirty.gear) {
      route();
      const plugs: Plug[] = [];
      const taken = new Set<string>();
      calm.keep(new Set(wires.keys()));
      // All of them first: a plug at a Y asks where another cable is, and that one may come later here.
      for (const id of wires.keys()) {
        const rest = resting.get(id);
        if (rest) calm.aim(id, rest);
      }
      for (const [id, wire] of wires) {
        const a = end(id, 'from');
        const b = end(id, 'to');
        for (const [side, e] of [['from', a], ['to', b]] as const) {
          const spot = wire[side];
          const jack = 'jack' in spot ? spot.jack : null;
          if (e.tee) {
            const trunk = tapAt(id, side)!;
            const at = onPath(shapeOf(trunk.of), trunk.at);
            // Over a face it hangs in front of that, and elsewhere it lies on the bench.
            const below = e.tee.thin && list.findLast((q) => !isPack(q) && at.x > q.x && at.x < q.x + q.w && at.y > q.y && at.y < q.y + q.h);
            const base = below ? (formOf(below).tall ?? formOf(below).high) + 5 : 4;
            plugs.push({ x: at.x, y: at.y, dx: e.tee.dx, dy: e.tee.dy, turn: 0, wide: 1, tee: { side: e.tee.side, thin: e.tee.thin }, color: tone(wire), high: base });
            continue;
          }
          if (jack && !e.stack && taken.has(jack)) continue;
          if (jack) taken.add(jack);
          const high = jack && lifted.has(sockets.get(jack)?.piece.id ?? '') ? 14 : 0;
          if (e.front) {
            plugs.push({ x: e.x, y: e.y + (e.stack ? riseOf(e.stack.level, true) : 0), dx: e.dx, dy: e.dy, front: true, ...(e.stack ? { stack: { level: e.stack.level } } : {}), turn: 0, wide: 1, midi: isMidiCable(wire), color: tone(wire), high: highOf(jack!) + high });
            continue;
          }
          plugs.push({ x: e.x, y: e.y + (e.stack ? riseOf(e.stack.level) : 0), dx: e.dx, dy: e.dy, ...(e.stack ? { stack: { level: e.stack.level, ...(e.stack.level ? {} : { root: e.stack.root }) } } : {}), turn: jack ? layer.turn(jack) : 0, wide: wide(id, wire), net: isTrunk(id, wire), midi: isMidiCable(wire), color: tone(wire), // A loose one lies on the bench. While the camera leans it stays with its cable instead.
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
      const above: CableShape[] = [];
      const forks = new Map<string, number[]>();
      const slots = new Map([...wires.keys()].map((id, i) => [id, i]));
      lights.set(paint, { slots, glowed: '' });
      for (const id of wires.keys()) for (const side of ['from', 'to'] as const) {
        const tap = tapAt(id, side);
        if (tap) forks.set(tap.of, [...(forks.get(tap.of) ?? []), tap.at]);
      }
      for (const [id, wire] of wires) {
        const over = hangs(wire);
        // It goes into a Y on it, and comes out again behind that.
        const gaps = forks.get(id)?.map((at): [number, number] => [at, (TEE.body - 4) * (over ? TEE.thin : 1)]) ?? [];
        for (const path of without(hung(shapeOf(id), id, wire), gaps)) (lit(id) ? front : over ? above : rest).push({ path, color: tone(wire), front: lit(id), thin: over, net: isTrunk(id, wire), slot: slots.get(id) ?? 0 });
      }
      paint.cables('cables', rest);
      paint.cables('over', above);
      paint.cables('front', front);
    }
    if (dirty.gear || dirty.words) {
      paint.words(words(), ratio);
      valueBeside();
      paint.marks('screens', screens());
    }
    if (dirty.gear || dirty.marks || dirty.cables) paint.marks('marks', marks());
    if (dirty.marks && !peeking) tellPicked();
    if (dirty.gear) fallen = true;
    levels(ratio);
    if (!peeking) tellSignal();
    dirty.gear = dirty.cables = dirty.words = dirty.marks = false;
    if (driving) touch('gear');
    if ([...aside.values()].some((a) => a.now !== a.to)) touch('gear', 'cables');
  }
  /** Gear in the hand covers what lies below it. */
  function covered(p: Piece, x: number, y: number): boolean {
    const held = trayed.size ? [...inHand(), ...list.filter((q) => trayed.has(q.id))] : inHand();
    return !held.some((q) => q.id === p.id || q.id === ownerOf(p.id)) && held.some((q) => x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h);
  }
  /** Close up, letters are so large that only those in the window are worth drawing. */
  const LARGE = 3;
  function inView(x: number, y: number, size: number): boolean {
    if (view.scale < LARGE) return true;
    const more = size * 16;
    return x > view.x - more && y > view.y - size && x < view.x + canvas.clientWidth / view.scale + more && y < view.y + canvas.clientHeight / view.scale + size;
  }
  /** What the control under the pointer, or in the hand, is set to, where its face doesn't say so. */
  function valueBeside(): void {
    const [id, name] = hand?.type === 'grip' ? [hand.piece, hand.held.id] : hand?.type === 'value' ? [hand.piece, hand.control] : !hand && hover?.on === 'control' ? [hover.piece.id, hover.id] : [];
    const p = id && list.find((q) => q.id === id);
    const c = p && p.controls.find((q) => q.id === name);
    const text = c && p.tells?.get(c.id);
    chrome.beside(text && !peeking ? { text, x: (p.x + c.x - view.x) * view.scale, y: (p.y + c.y - (c.type === 'knob' ? c.r : c.length / 2) - up(p, c.x, c.y) - view.y) * view.scale } : null);
  }
  function words(): Text[] {
    return list.flatMap((p) =>
      p.words
        .filter((t) => !covered(p, p.x + t.x, p.y + t.y) && inView(p.x + t.x, p.y + t.y, t.size))
        .map((t) => ({ text: t.text, x: p.x + t.x, y: p.y + t.y - up(p, t.x, t.y), high: high(p, t.x, t.y), px: t.size * view.scale * shorter(p, t.x, t.y), font: t.font, align: t.align, middle: t.middle, color: t.color })),
    );
  }
  function screens(): Mark[] {
    return list.flatMap((p) => {
      const [first] = p.panes ?? [];
      if (!p.drawn || !first) return [];
      const middle = [first.x + first.w / 2, first.y + first.h / 2] as const;
      // The screens of a console lie at different heights, and slope with its face.
      const over = (q: Mark) => (p.form === 'console' ? ([q.x + q.w / 2, q.y + q.h / 2] as const) : middle);
      return p.drawn.filter((q) => !covered(p, p.x + q.x + q.w / 2, p.y + q.y + q.h / 2)).map((q) => ({ ...q, x: p.x + q.x, y: p.y + q.y - up(p, ...over(q)), high: high(p, ...over(q)) }));
    });
  }
  function marks(): Mark[] {
    const all: Mark[] = [];
    // A slope is shorter or longer in the picture when the camera leans.
    const framed = (p: Piece) => {
      const [back, front] = [up(p, p.w / 2, 0), up(p, p.w / 2, p.h)];
      all.push({ kind: 'ring', x: p.x - 6, y: p.y - 6 - back, w: p.w + 12, h: p.h + 12 + back - front, r: 8, color: WHITE, line: 1.6 });
    };
    const ringed = (p: Piece, c: Control, line: number) => {
      const a = ringOf(c);
      all.push({ kind: 'ring', ...a, x: p.x + a.x, y: p.y + a.y - up(p, c.x, c.y), color: WHITE, line });
    };
    // Every control of the gear that a cable or module is held over can be moved by it.
    const rings = (at: Point) => {
      const below = list.findLast((q) => !isPack(q) && at.x > q.x && at.x < q.x + q.w && at.y > q.y && at.y < q.y + q.h);
      if (below) for (const c of below.controls) if (below.actions.get(c.id)?.does === 'param') ringed(below, c, 0.5);
    };
    const ring = (jack: string, line: number) => {
      const q = sockets.get(jack);
      if (!q) return;
      // With the jack of a control, the control too.
      if (q.cv?.control && !q.cv.hidden) ringed(q.cv.piece, q.cv.control, line);
      const x = q.piece.x + q.socket.x + q.socket.dx * 6;
      const y = q.piece.y + q.socket.y + q.socket.dy * 6 - (q.socket.front ? up(q.piece, q.socket.x, q.socket.y) : 0);
      if (q.socket.front) return void all.push({ kind: 'ring', x: x - 12, y: y - 12, w: 24, h: 24, r: 12, color: WHITE, line });
      all.push({ kind: 'ring', x: x - 21, y: y - 21, w: 42, h: 42, r: 21, color: WHITE, line });
    };
    /** The control that is meant while something is held over it. */
    const about = (jack: string): boolean => {
      const to = cvOf(jack);
      const found = to && controlFor(mirror, list, to);
      if (found?.control) ringed(found.piece, found.control, 2.4);
      return !!found?.control;
    };
    if (picked?.on === 'gear' && hand?.type !== 'gear') {
      const p = list.find((q) => picked?.on === 'gear' && q.id === picked.piece.id);
      if (p) framed(p);
    }
    if (hand?.type !== 'gear') for (const p of list) if (many.has(p.id)) framed(p);
    const p = hand?.type === 'gear' ? (returning ? null : hand.piece) : carriedAt && carried;
    if (p?.form === 'module') {
      // Where it will stand.
      const along = inHand().slice(1);
      const at = gapFor(p, p.x, p.y, along)?.at ?? free(p, p.x, p.y, ROOM, along);
      for (const q of [p, ...along]) all.push({ kind: 'ring', x: at.x + q.x - p.x, y: at.y + q.y - p.y, w: q.w, h: q.h, r: 2, color: WHITE, line: 1.6 });
    }
    if (picked?.on === 'cable' && !hand && wires.has(picked.id)) {
      const wire = wires.get(picked.id)!;
      for (const side of ['from', 'to'] as const) {
        const spot = wire[side];
        const e = end(picked.id, side);
        if (e.front && !e.stack) {
          if ('jack' in spot) ring(spot.jack, 1.6);
          continue;
        }
        const line = 'jack' in spot ? limb(e, layer.turn(spot.jack)).slice(-2) : shank(e);
        const [[ax, ay], [bx, by]] = line as [[number, number], [number, number]];
        const w = Math.hypot(bx - ax, by - ay) + 10;
        all.push({ kind: 'ring', x: (ax + bx - w) / 2, y: (ay + by) / 2 - 20, w, h: 40, r: 10, color: WHITE, line: 1.6, turn: Math.atan2(by - ay, bx - ax) });
      }
    }
    // Which control a plug or cable moves.
    const over = !hand && (hover?.on === 'plug' || hover?.on === 'cable') ? wires.get(hover.id)?.to : null;
    if (over && 'jack' in over && cvOf(over.jack)) ring(over.jack, 1.2);
    // All that are on the channel of the module under the pointer, or of the picked one.
    const module = !hand && [hover, picked].find((u) => u?.on === 'gear' && isPack(u.piece));
    if (module && module.on === 'gear') {
      const channel = mirror.patch.cables[module.piece.id]?.wireless;
      for (const p of list) if (isPack(p) && p.id !== module.piece.id && mirror.patch.cables[p.id]?.wireless === channel) all.push({ kind: 'ring', x: p.x - 4, y: p.y - 4 - up(p, p.w / 2, p.h / 2), w: p.w + 8, h: p.h + 8, r: 14, color: p.pack!.color, line: 1.8 });
    }
    // Where a module in the hand could go.
    const pack = hand?.type === 'gear' ? hand.piece : carried;
    if (pack && isPack(pack)) {
      for (const [jack, q] of sockets) if (!q.cv && (!q.pack || q.pack === pack.id)) ring(jack, 0.8);
      rings(middleOf(pack));
      const into = hand?.type === 'gear' ? hand.into : null;
      if (into) about(into);
    }
    if (hand?.type === 'box') {
      const { x, y, w, h } = frameOf(hand);
      all.push({ kind: 'ring', x, y, w, h, r: 2, color: WHITE, line: 1.6 });
    }
    // The way that the cable below would take through it.
    const split = hand?.type === 'gear' ? hand.split : carried && carriedOver;
    if (split) for (const jack of [split.way.in, split.way.out]) ring(jack, 2.4);
    const host = carried && hostAt(carried.kind, { x: carried.x + carried.w / 2, y: carried.y + carried.h / 2 });
    if (host) framed(host);
    if (hand?.type === 'cable') {
      // Where it could go.
      const net = isNet(hand.wire);
      for (const [jack, { socket }] of sockets) if (socket.output === (hand.side === 'from') && !!socket.net === net && jack !== hand.target && !cvOf(jack)) ring(jack, 0.8);
      if (hand.side === 'to' && !net) rings(hand.at);
      if (hand.target) {
        if (!about(hand.target)) ring(hand.target, 2.6);
      }
    } else if (!hand && hover?.on === 'socket') ring(hover.jack, 1.6);
    // The place on a screen that would be taken, or is.
    const grip = hand?.type === 'grip' ? { piece: hand.piece, id: hand.held.id } : !hand && hover?.on === 'grip' ? { piece: hover.piece.id, id: hover.id } : null;
    const on = grip && list.find((q) => q.id === grip.piece);
    const held = on && on.grips?.find((g) => g.id === grip.id);
    if (held && !held.draws) {
      const [x, y] = spotOf(held);
      all.push({ kind: 'ring', x: on.x + x - 6.5, y: on.y + y - 6.5 - up(on, x, y), w: 13, h: 13, r: 6.5, color: WHITE, line: 0.8 });
    }
    return all;
  }

  // ------------------------------------------------------------------- levels
  let hearing = false;
  /** Where each cable is in `Paint.glow`, and what was last put there. */
  const lights = new WeakMap<Paint, { slots: Map<string, number>; glowed: string }>();
  const past = new Past();
  // ------------------------------------------------------ what goes through it
  const scope = new Scope(chrome.root);
  signal.addEventListener('abort', onUnits(() => { touch('gear', 'words', 'marks', 'cables'); stale(); news('patch'); }));
  /** How long the pointer rests on something before it is told, in milliseconds. */
  const REST = 350;
  let asked: { what: Under; since: number; at: Point; timer: number } | null = null;
  /** Tells what goes through the jack or cable under the pointer. */
  function tellSignal(): void {
    const what = !hand && !pressed && !chrome.open && over && (hover?.on === 'socket' || hover?.on === 'plug' || hover?.on === 'cable') ? hover : null;
    if (!what) {
      if (asked) clearTimeout(asked.timer);
      asked = null;
      return scope.hide();
    }
    if (!asked || !same(asked.what, what)) {
      if (asked) clearTimeout(asked.timer);
      // From one to the next it goes at once.
      const shows = scope.shows;
      asked = { what, since: shows ? 0 : performance.now(), at: { ...mouse }, timer: window.setTimeout(() => touch(), REST + 20) };
    }
    if (performance.now() - asked.since < REST) return;
    const wire = what.on === 'socket' ? null : wires.get(what.id);
    const end = what.on === 'plug' ? wire?.[what.side] : null;
    const jack = what.on === 'socket' ? what.jack : end && 'jack' in end ? end.jack : null;
    if (wire ? isNet(wire) : jack && sockets.get(jack)?.socket.net) return scope.hide();
    const cable = wire && what.on !== 'socket' ? what.id : [...wires].find(([, q]) => [q.from, q.to].some((s) => 'jack' in s && s.jack === jack))?.[0];
    const through = cable && wires.get(cable);
    scope.show(through ? kindOf(through) : (jack && sockets.get(jack)?.socket.carries) || 'audio', cable ? past.of(cable) : null, { x: canvas.offsetLeft + asked.at.x, y: canvas.offsetTop + asked.at.y }, [chrome.root.clientWidth, chrome.root.clientHeight]);
  }
  async function hear(): Promise<void> {
    if (hearing || document.hidden || signal.aborted || !mirror.up) return;
    hearing = true;
    while (!document.hidden && !signal.aborted && mirror.up && mirror.status?.running && (await mirror.listen())) {
      for (const id of wires.keys()) past.add(id, mirror.swing(id));
      past.keep(wires);
      touch();
      shelf.light(mirror);
      if (hands.changed()) touch('gear');
      news('levels');
      await new Promise((go) => setTimeout(go, 33));
    }
    hearing = false;
    mirror.levels = new Float32Array(0);
    shelf.light(mirror);
    if (shown.size) touch();
    news('levels');
    // Between two layouts there are no levels for a moment.
    if (mirror.up && mirror.status?.running && !document.hidden) setTimeout(() => void hear(), 200);
  }
  /** Where a level stands on a meter, 0 to 1. */
  function standing(m: Meter, decibels: number): number {
    if (!m.scale) return Math.max(0, Math.min(1, 1 + decibels / 60));
    const i = m.scale.findIndex(([mark]) => decibels >= mark);
    if (i === 0) return 1;
    if (i < 0) return 0;
    const [[low, from], [high, to]] = [m.scale[i]!, m.scale[i - 1]!];
    return from + ((to - from) * (decibels - low)) / (high - low);
  }
  function rows(p: Piece, m: Meter): number[] {
    if (m.reduction) return [Math.min(1, (mirror.reading(p.kind === 'mixer' ? `${p.blocks[0]} ${m.id}` : p.blocks[0]!) || 0) / 24)];
    if (m.id === 'gate') {
      // One that rests lets everything through.
      const open = mirror.reading(p.blocks[0]!);
      return [Number.isNaN(open) ? +(mirror.levels.length > 0) : +(open > 0.5)];
    }
    let peaks: number[] = [];
    if (isPack(p)) peaks = mirror.peaks(p.id);
    else if (p.kind === 'mixer') peaks = mirror.peaks(`${p.blocks[0]} ${m.id}`);
    else {
      const block = m.id === 'level' ? p.blocks[0] : m.id;
      for (const [id, wire] of wires) {
        if (![wire.from, wire.to].some((s) => 'jack' in s && s.jack.startsWith(`${block}:`))) continue;
        mirror.peaks(id).forEach((v, i) => (peaks[i] = Math.max(peaks[i] ?? 0, v)));
      }
      // The network cable shows no level of its own, but each channel in it does.
      if (isApp(p.kind) && p.blocks.length > 1) for (const [id, c] of Object.entries(mirror.patch.cables)) if (trunkOf(mirror, c)?.app === block) mirror.peaks(id).forEach((v, i) => (peaks[i] = Math.max(peaks[i] ?? 0, v)));
    }
    if (!peaks.length) return [0];
    return peaks.slice(0, 8).map((v) => standing(m, 20 * Math.log10(Math.max(v, 1e-6))));
  }
  let leaned = 0;
  /** The gear was drawn anew, so its lamps have to be too. */
  let fallen = false;
  /** How long a peak stays, and the lamp that says it was too loud, in milliseconds. */
  const [HOLD, CLIP] = [1500, 3000];
  /** How much of its way a dot on a screen falls in a second. */
  const FALL = 1.8;
  function levels(ratio: number): void {
    const fresh: Mark[] = [];
    const time = performance.now();
    let changed = fallen || dirty.words || (!peeking && (leaning !== wanted || leaned !== leaning));
    if (!peeking) leaned = leaning;
    fallen = false;
    const live = new Set<string>();
    for (const p of list) {
      for (const m of p.meters) {
        const all = rows(p, m);
        let clipped = false;
        const raised = up(p, m.x + m.w / 2, m.y + m.h / 2);
        const lies = high(p, m.x + m.w / 2, m.y + m.h / 2);
        const long = m.upright ? m.h : m.w;
        const n = Math.max(1, m.id === 'gate' ? 1 : Math.round(long / (m.step ?? 8)));
        const wide = (m.upright ? m.w : m.h) / all.length;
        const thick = Math.min(wide - (all.length > 1 ? Math.min(2, wide * 0.25) : 0), 14);
        all.forEach((value, i) => {
          const key = `${p.id} ${m.id} ${i}`;
          const before = shown.get(key);
          const level = m.id === 'gate' ? value : Math.max(value, (before?.level ?? 0) - 0.03);
          const count = Math.round(level * n);
          let [peak, since] = [before?.peak ?? 0, before?.since ?? 0];
          if (count >= peak || time - since > HOLD) [peak, since] = [count, time];
          const loud = m.clip && value >= 1 ? time : (before?.clipped ?? -Infinity);
          if (time - loud < CLIP) clipped = true;
          if (before?.lamps !== count || (m.scale && before.peak !== peak)) changed = true;
          live.add(key);
          shown.set(key, { lamps: count, level, peak, since, clipped: loud });
          const across = wide * (i + 0.5) - thick / 2;
          for (let k = 0; k < n; k++) {
            const on = k < count || (!!m.scale && k === peak - 1);
            const step = long / n;
            const share = (k + 1) / n;
            const color = m.reduction ? '#ff9a2e' : m.scale ? (share > standing(m, -3) + 0.01 ? '#ff8a2a' : share > standing(m, -12) + 0.01 ? '#ffc93c' : '#3ddc84') : share > 0.99 && m.id !== 'gate' ? '#ff4a3a' : share > 0.8 && m.id !== 'gate' ? '#ffc93c' : '#3ddc84';
            const along = m.upright !== !!m.reduction ? long - (k + 1) * step + 0.8 : k * step + 0.8;
            const [x, y, w, h] = m.upright ? [across, along, thick, step - 1.6] : [along, across, step - 1.6, thick];
            if (!covered(p, p.x + m.x + x, p.y + m.y + y)) fresh.push({ kind: 'bar', x: p.x + m.x + x, y: p.y + m.y + y - (m.scale ? up(p, m.x + x, m.y + y + h / 2) : raised), high: m.scale ? high(p, m.x + x, m.y + y + h / 2) : lies, w, h, r: 1, color: rgb(on ? color : '#2a3036') });
          }
        });
        for (const [, at] of (!m.unmarked && m.scale) || []) {
          const [x, y, w, h] = m.upright ? [m.x - 5, m.y + m.h * (1 - at) - 0.5, 3.5, 1] : [m.x + m.w * at - 0.5, m.y + m.h + 1.5, 1, 3];
          if (!covered(p, p.x + x, p.y + y)) fresh.push({ kind: 'bar', x: p.x + x, y: p.y + y - up(p, x, y), high: high(p, x, y), w, h, r: 0, color: rgb('#8b95a0') });
        }
        if (m.clip) {
          const { x, y, w, h } = m.clip;
          const key = `${p.id} ${m.id} clip`;
          live.add(key);
          if (!!shown.get(key)?.lamps !== clipped) changed = true;
          shown.set(key, { lamps: clipped ? 1 : 0, level: 0, peak: 0, since: 0, clipped: 0 });
          if (!covered(p, p.x + x, p.y + y)) fresh.push({ kind: 'bar', x: p.x + x, y: p.y + y - up(p, x, y), high: high(p, x, y), w, h, r: 1.5, color: rgb(clipped ? '#ff3b2f' : '#4a1d1c') });
        }
      }
    }
    // The dot on a screen: how loud the sound comes in, and how loud it goes out.
    for (const p of list) {
      if (!p.dot) continue;
      const { x, y, w, h, floor: least, place } = p.dot;
      const key = `${p.id} dot`;
      const before = shown.get(key);
      const inlet = `${p.blocks[0]}:in`;
      const loudest = Math.max(0, ...[...wires].flatMap(([id, wire]) => ('jack' in wire.to && wire.to.jack === inlet ? mirror.peaks(id) : [])));
      const level = Math.max(Math.min(1, 1 - (20 * Math.log10(Math.max(loudest, 1e-6))) / least), (before?.level ?? 0) - (FALL * (time - (before?.since ?? time))) / 1000, 0);
      const [left, tall] = level > 0 ? place(least * (1 - level), mirror.reading(p.blocks[0]!)) : [0, 0];
      const [count, peak] = [Math.round(left * w * 2), Math.round(tall * h * 2)];
      if (before?.lamps !== count || before.peak !== peak) changed = true;
      live.add(key);
      shown.set(key, { lamps: count, level, peak, since: time, clipped: 0 });
      const [cx, cy] = [p.x + x + count / 2, p.y + y + h - peak / 2];
      if (!count || covered(p, cx, cy)) continue;
      const raised = up(p, x + w / 2, y + h / 2);
      const lies = high(p, x + w / 2, y + h / 2);
      for (const [r, color] of [[4.6, '#0b0e11'], [3.4, '#ffffff']] as const) fresh.push({ kind: 'bar', x: cx - r, y: cy - r - raised, high: lies, w: 2 * r, h: 2 * r, r, color: rgb(color) });
    }
    // The step that a sequencer is at.
    for (const p of list) {
      if (!p.stages && !p.lamps) continue;
      const key = `${p.id} stage`;
      const now = mirror.levels.length ? mirror.reading(p.blocks[0]!) : -1;
      const at = Number.isNaN(now) ? -1 : now;
      if (shown.get(key)?.lamps !== at) changed = true;
      live.add(key);
      shown.set(key, { lamps: at, level: 0, peak: 0, since: 0, clipped: 0 });
      for (const q of p.lamps?.(now < 0 ? NaN : now) ?? p.stages?.[at] ?? []) {
        const raised = up(p, q.x + q.w / 2, q.y + q.h / 2);
        if (!covered(p, p.x + q.x + q.w / 2, p.y + q.y + q.h / 2)) fresh.push({ ...q, x: p.x + q.x, y: p.y + q.y - raised, high: high(p, q.x + q.w / 2, q.y + q.h / 2) });
      }
    }
    // A loop, and where it plays. While it is made, all of it so far.
    for (const p of list) {
      if (!p.wave) continue;
      const { x, y, w, h, block, from, to, color } = p.wave;
      const trace = mirror.trace(block);
      const bars = trace?.subarray(3);
      const n = Math.min(Math.round(w / 2.6), bars?.length || Infinity);
      const key = `${p.id} wave`;
      const before = shown.get(key);
      const [does, head, long] = [trace?.[0] ?? 0, trace?.[1] ?? 0, trace?.[2] ?? 0];
      const [count, peak] = [Math.round(head * w * 2) + does * 1e5, Math.round(1000 * (bars?.reduce((a, v, i) => a + v * (1 + i / 64), 0) ?? 0))];
      if (before?.lamps !== count || before.peak !== peak) changed = true;
      live.add(key);
      shown.set(key, { lamps: count, level: 0, peak, since: 0, clipped: 0 });
      const raised = up(p, x + w / 2, y + h / 2);
      const lies = high(p, x + w / 2, y + h / 2);
      const put = (q: Mark) => {
        if (!covered(p, p.x + q.x + q.w / 2, p.y + q.y + q.h / 2)) fresh.push({ ...q, x: p.x + q.x, y: p.y + q.y - raised, high: lies });
      };
      const making = does === 3;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const loud = Math.max(...(bars?.subarray(Math.floor((i * bars.length) / n), Math.floor(((i + 1) * bars.length) / n)) ?? [0]));
        // Quiet parts are to be seen too.
        const tall = Math.max(1, Math.min(1, loud) ** 0.6 * (h - 14));
        const used = long > 0 && (making || (t >= from && t <= to));
        put({ kind: 'bar', x: x + t * w - 0.85, y: y + h / 2 - tall / 2, w: 1.7, h: tall, r: 0.8, color: making ? rgb('#ff5a48') : used ? color : rgb('#3c454e') });
      }
      if (long > 0 && !making) put({ kind: 'bar', x: x + head * w - 0.8, y, w: 1.6, h, r: 0.8, color: does === 4 ? rgb('#ff5a48') : rgb('#ffffff') });
    }
    // Pictures that go on by themselves, and what stands beside them.
    const says: Text[] = [];
    const shows: Show[] = [];
    let lively = false;
    for (const p of list) {
      if (!p.moving) continue;
      const { x, y, w, h, block, draw } = p.moving;
      const key = `${p.id} moving`;
      const { kind } = mirror.patch.blocks[block] ?? {};
      const was = shown.get(key)?.past as { past: unknown; look: string; kind?: string; goes?: boolean } | undefined;
      // Another block may have had this name, in another workspace or before an undo. Its past is none of ours.
      const before = was?.kind === kind ? was : undefined;
      const { marks, words, past, look, show, lively: goes } = draw(mirror.levels.length ? mirror.trace(block) : undefined, time / 1000, before?.past);
      if (before?.look !== look) changed = true;
      live.add(key);
      shown.set(key, { lamps: 0, level: 0, peak: 0, since: 0, clipped: 0, past: { past, look, kind, goes } });
      const raised = up(p, x + w / 2, y + h / 2);
      const lies = high(p, x + w / 2, y + h / 2);
      const [left, top] = [p.x + x, p.y + y];
      for (const q of marks) if (!covered(p, left + q.x + q.w / 2, top + q.y + q.h / 2)) fresh.push({ ...q, x: left + q.x, y: top + q.y - raised, high: lies });
      for (const q of words) if (!covered(p, left + q.x, top + q.y) && inView(left + q.x, top + q.y, q.size)) says.push({ ...q, x: left + q.x, y: top + q.y - raised, high: lies, px: q.size * view.scale * shorter(p, x + w / 2, y + h / 2) });
      if (show) {
        const place = { x: left + show.x, y: top + show.y - raised, w: show.w, h: show.h };
        // What is held hangs above it, and trays that were taken out.
        const over = [...inHand(), ...list.filter((q) => trayed.has(q.id))].filter((q) => q.id !== p.id && q.id !== ownerOf(p.id) && q.x < place.x + place.w && q.x + q.w > place.x && q.y < place.y + place.h && q.y + q.h > place.y);
        shows.push({ ...show, ...place, id: p.id, high: lies, over });
        const [right, bottom] = [view.x + canvas.clientWidth / view.scale, view.y + canvas.clientHeight / view.scale];
        if (goes && place.x < right && place.x + place.w > view.x && place.y < bottom && place.y + place.h > view.y) lively = true;
      }
    }
    // Once in every picture of the window, for as long as it can be seen.
    if (lively) touch();
    // How far CV moves each control, and where it has it now.
    for (const [jack, { cv }] of sockets) {
      const c = cv?.control;
      const action = c && cv.piece.actions.get(c.id);
      if (!cv || !c || cv.hidden || action?.does !== 'param') continue;
      const into = cvInto(mirror, cv);
      if (!into.length) continue;
      const p = cv.piece;
      const span = reach(mirror, cv, action.spec, c.value);
      const now = mirror.moved(cv.block, cv.param);
      const newest = into[into.length - 1]!;
      const own = wires.get(newest[0]);
      const sent = newest[1].wireless;
      const color = sent ? colorOf(sent) : own ? tone(own) : (mirror.patch.blocks['port' in newest[1].from ? newest[1].from.block : ''] ? cableOf(mirror.patch.blocks[(newest[1].from as Jack).block]!) : GREY);
      const key = `${p.id} cv ${jack}`;
      const before = shown.get(key);
      const [count, peak] = [Number.isNaN(now) ? -1 : Math.round(now * 300), Math.round(span[0] * 1000) * 1001 + Math.round(span[1] * 1000)];
      if (before?.lamps !== count || before.peak !== peak || before.level !== view.scale) changed = true;
      live.add(key);
      shown.set(key, { lamps: count, level: view.scale, peak, since: 0, clipped: 0 });
      if (covered(p, p.x + c.x, p.y + c.y)) continue;
      const raised = up(p, c.x, c.y);
      for (const q of ghost(c, span, count < 0 ? null : now, color, view.scale)) fresh.push({ ...q, x: p.x + q.x, y: p.y + q.y - raised });
    }
    // How much goes through each cable: on its chevrons, and around its jacks.
    const light = lights.get(paint);
    const bright = new Uint8Array(light?.slots.size ?? 0);
    const jacks = new Map<string, number>();
    for (const [id, wire] of wires) {
      if (isNet(wire)) continue;
      const key = `${id} light`;
      const before = shown.get(key);
      const swing = mirror.levels.length ? mirror.swing(id) : null;
      const told = before?.past as { swing: Swing; of: Float32Array } | undefined;
      // The same levels are only counted once, or lights would go out sooner with more pictures a second.
      const level = told?.of === mirror.levels && mirror.levels.length ? before!.level : brightness(kindOf(wire), swing, before?.level ?? 0, told?.swing ?? null);
      const count = Math.round(level * 24);
      if (before?.lamps !== count) changed = true;
      live.add(key);
      shown.set(key, { lamps: count, level, peak: 0, since: 0, clipped: 0, past: { swing: swing ?? told?.swing ?? null, of: mirror.levels } });
      const slot = light?.slots.get(id);
      if (slot !== undefined) bright[slot] = (count * 255) / 24;
      for (const s of [wire.from, wire.to]) if ('jack' in s) jacks.set(s.jack, Math.max(jacks.get(s.jack) ?? 0, count / 24));
    }
    const glows = bright.join();
    if (light && glows !== light.glowed) {
      paint.glow(bright);
      light.glowed = glows;
    }
    for (const [jack, level] of jacks) {
      const q = sockets.get(jack);
      const kind = q?.socket.carries;
      if (!q || !kind || !level || q.socket.tab || q.socket.free || q.piece.form === 'unit') continue;
      const { piece: p, socket: s } = q;
      const back = s.front ? 0 : EYE.in + (s.neck ?? 0);
      const [x, y] = [s.x - s.dx * back, s.y - s.dy * back];
      if (covered(p, p.x + x, p.y + y)) continue;
      const color = SIGNAL[kind].map((v) => v + (1 - v) * 0.35) as [number, number, number];
      const [raised, lies] = [up(p, x, y), high(p, x, y)];
      const light = (kind: 'ring' | 'glow', r: number, line: number, alpha: number) => fresh.push({ kind, x: p.x + x - r, y: p.y + y - r - raised, w: 2 * r, h: 2 * r, r, line, color, alpha: alpha * level, high: lies });
      // It shines from between the jack and its nut, or from the rim of the eye beside a jack in the side.
      const r = s.front ? NUT.edge - 1.5 : EYE.r;
      light('ring', r, 0.9, 0.9);
      light('glow', r, s.front ? 2 : 1.6, 0.45);
    }
    for (const key of shown.keys()) if (!live.has(key)) shown.delete(key);
    // When the sound has stopped, the lamps still fall, and held ones go out.
    if (!hearing && [...shown].some(([key, q]) => !key.includes(' cv ') && (q.lamps || q.peak))) touch();
    if (!changed && lamps.length === fresh.length) return;
    lamps = fresh;
    paint.marks('levels', lamps);
    paint.shows(shows);
    paint.words(says, ratio, 'live');
  }

  function tellStatus(): void {
    const { text, bad } = condition(mirror);
    chrome.tell(text, bad);
  }

  // -------------------------------------------------------------- the view
  const bench = (p: Point): Point => ({ x: view.x + p.x / view.scale, y: view.y + p.y / view.scale });
  /** All that is on this level, or room for something when it is empty. */
  function bounds(): Rect {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of list) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x + p.w), Math.max(y1, p.y + p.h)];
    for (const path of resting.values()) for (const [x, y] of path) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    return list.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 800, h: 500 };
  }
  function fit(): void {
    if (only) {
      filled = true;
      return touch('words');
    }
    survey();
    route();
    const box = bounds();
    // Tilted, the gear reaches farther up in the picture, or farther down.
    if (tilt) for (const p of list) {
      const rises = lift(formOf(p).tall ?? formOf(p).high, tilt);
      const [y0, y1] = [Math.min(box.y, p.y - rises), Math.max(box.y + box.h, p.y + p.h - rises)];
      Object.assign(box, { y: y0, h: y1 - y0 });
    }
    view = whole(box, canvas.clientWidth, canvas.clientHeight, top);
    touch('words');
  }
  /** Shows another level, and forgets what was in the hand or picked on this one. */
  function change(id: string | null): void {
    store();
    take(floorOf(id));
    hand = hover = picked = pressed = pinch = null;
    fingers.clear();
    chrome.hide();
    space = workspaceOf(mirror, id);
    touch('gear', 'cables', 'words', 'marks');
    where();
  }
  /** Up from a unit that is gone, to the bench of its workspace, or to the first one if that is gone too. */
  function climb(): void {
    arrive();
    change(space && mirror.patch.blocks[space] ? space : null);
    fit();
  }

  // ----------------------------------------------------------- workspaces
  /** The workspace that is shown, or the one around the inside of a custom block. */
  let space: string | null = null;
  const shelf = new Tabs({
    go: (id) => visit(id),
    add: () => void addWorkspace(),
    close: (id) => void removeWorkspace(id),
    menu: (id, x, y) => tabMenu(id, x, y),
    saved: (x, y) => savedMenu(x, y),
    rename: (id, name) => void mirror.edit(renameWorkspace(mirror, id, name)),
    put: (id, place) => {
      const edits = placeWorkspace(mirror, id, place);
      if (edits.length) void mirror.edit(edits);
    },
  });
  // At the top of the window, or of the bench if that is all there is.
  if (around) around.tabs.replaceChildren(shelf.element);
  else if (!only) chrome.root.append(shelf.element);
  /** Shows the bench of a workspace, as it was left. */
  function visit(id: string | null): void {
    if (hand || (id && !isPlace(mirror.patch.blocks[id]))) return;
    arrive();
    if (id !== floor.id) change(id);
    if (!floor.visited) fit();
    floor.visited = true;
    try {
      localStorage.setItem(LAST, id ?? '');
    } catch {
      // Then it opens in the first one.
    }
    chrome.bare(bareness());
    canvas.focus();
  }
  async function addWorkspace(): Promise<void> {
    if (hand || !mirror.up) return;
    const { id, edit } = freshWorkspace(mirror);
    if (!(await mirror.edit([edit]))) return;
    visit(id);
    shelf.name(id);
  }
  /** A new workspace with something in it, as one step to undo. */
  async function openTab(name: string, preset: Preset): Promise<string | null> {
    if (hand || !mirror.up) return null;
    const { id, edit } = freshWorkspace(mirror, name);
    if (!(await mirror.edit([edit, ...fillWith(mirror, preset, id)]))) return null;
    visit(id);
    return id;
  }
  async function removeWorkspace(id: string): Promise<void> {
    const { name } = mirror.patch.blocks[id]!;
    const n = contents(mirror, id).length;
    if (await mirror.edit([{ edit: 'removeBlock', id }])) chrome.say(`Closed ${name}${n ? ` with ${n} block${n > 1 ? 's' : ''}` : ''}. Ctrl+Z brings it back.`);
  }
  /** The name on a tab. */
  const nameAt = (id: string | null) => workspaces(mirror).find((w) => w.id === id)?.name ?? '';
  const isSaved = (name: string) => !!mirror.saved?.some((q) => q.name === name);
  /** How a workspace looks as a whole, for the list of the saved ones. */
  function portrait(id: string | null): string | undefined {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h || trip) return undefined;
    const ratio = Math.min(2, devicePixelRatio || 1);
    // As much of the canvas as has the shape of the picture.
    const wide = Math.min(w, h * 1.6);
    const high = wide / 1.6;
    const small = el('canvas', { width: 320, height: 200 });
    const f = floorOf(id);
    const was = f === floor ? view : f.view;
    through(f, () => {
      survey();
      route();
      view = { ...whole(bounds(), wide, high, 0), lean: 0 };
      dirty = all();
      build(0, ratio);
      const panes = behind(w, h, ratio, 0, performance.now(), 1);
      stage.draw(view, w, h, ratio);
      for (const p of panes) p.draw();
      paint.draw(view, canvas.width, canvas.height, ratio);
      const to = small.getContext('2d')!;
      to.imageSmoothingQuality = 'high';
      const k = canvas.width / w;
      to.drawImage(canvas, 0, 0, wide * k, high * k, 0, 0, small.width, small.height);
      view = was;
      dirty = all();
    });
    touch('gear', 'cables', 'words', 'marks');
    return small.toDataURL('image/webp', 0.85);
  }
  /** Saves the workspace that is shown, with its custom blocks, under the name on its tab. */
  async function save(sure = false): Promise<void> {
    if (hand || !mirror.up) return;
    const id = space;
    const name = nameAt(id);
    const preset = packed(mirror, id);
    if (!Object.keys(preset.blocks).length) return chrome.say('This workspace is empty, so there is nothing to save yet.');
    const taken = isSaved(name) && cameFrom(id) !== name;
    if (taken && !sure) {
      const { x, y } = shelf.below(id);
      const other = vacant(name, new Set([...mirror.saved!.map((q) => q.name), ...workspaces(mirror).map((w) => w.name)]));
      return chrome.float(x, y, el('p', { textContent: `Another workspace is already saved as “${name}”.` }), ...chrome.items([
        { text: `Save this one as “${other}”`, go: async () => void ((await mirror.edit(renameWorkspace(mirror, id, other))) && save()) },
        { text: 'Replace the saved one', go: () => void save(true) },
      ]));
    }
    const picture = portrait(id);
    const patch = { format: mirror.patch.format, version: mirror.patch.version, ...preset };
    if (!(await mirror.keep({ command: 'saveWorkspace', name, patch, ...(picture ? { picture } : {}) }))) return;
    belongs(id, name);
    chrome.say(`Saved ${name}.`);
  }
  async function saved(name: string): Promise<{ preset: Preset; left: string } | null> {
    const a = await mirror.keep({ command: 'openWorkspace', name });
    if (a?.answer !== 'opened') return null;
    return { preset: a.patch, left: a.leftOut.length ? ` ${a.leftOut.join(' ')}` : '' };
  }
  let opening = false;
  async function openSaved(name: string): Promise<void> {
    const there = workspaces(mirror).find((w) => w.name === name && cameFrom(w.id) === name);
    if (there) {
      visit(there.id);
      return chrome.say(`${name} is open. Right-click its tab to go back to how it was saved.`);
    }
    if (opening || hand) return;
    opening = true;
    try {
      const got = await saved(name);
      const id = got && (await openTab(name, got.preset));
      if (!id) return;
      belongs(id, name);
      if (got.left) chrome.say(`Opened ${name}.${got.left}`);
    } finally {
      opening = false;
    }
  }
  /** Everything in a workspace as it was saved, as one step to undo. */
  async function goBack(id: string | null): Promise<void> {
    const name = nameAt(id);
    const got = await saved(name);
    if (!got || hand || !(await mirror.edit(replaceWith(mirror, got.preset, id)))) return;
    belongs(id, name);
    picked = hover = null;
    many = new Set();
    chrome.say(`${name} is as it was saved. Ctrl+Z takes that back.${got.left}`);
  }
  function tabMenu(id: string | null, x: number, y: number): void {
    visit(id);
    if (hand || space !== id) return;
    chrome.float(x, y, ...chrome.items([
      { text: 'Save', go: () => void save() },
      ...(isSaved(nameAt(id)) ? [{ text: 'Go back to how it was saved', go: () => void goBack(id) }] : []),
      { text: 'Rename', go: () => shelf.name(id) },
      ...(id ? [{ text: 'Close', go: () => void removeWorkspace(id) }] : []),
    ]));
  }
  function savedMenu(x?: number, y?: number): void {
    if (hand || !mirror.up) return;
    const at = x === undefined || y === undefined ? shelf.below() : { x, y };
    const open = new Set(workspaces(mirror).flatMap((w) => (cameFrom(w.id) === w.name ? [w.name] : [])));
    const again = () => savedMenu(at.x, at.y);
    chrome.float(at.x, at.y, ...savedList({
      here: contents(mirror, space).length ? nameAt(space) : null,
      all: mirror.saved ?? [],
      open,
      save: () => {
        chrome.hide();
        void save();
      },
      go: (name) => {
        chrome.hide();
        void openSaved(name);
      },
      rename: async (name, to) => {
        if (!(await mirror.keep({ command: 'renameWorkspace', name, to }))) return;
        // Its tab goes by the same name.
        for (const w of workspaces(mirror)) if (w.name === name && cameFrom(w.id) === name && (await mirror.edit(renameWorkspace(mirror, w.id, to)))) belongs(w.id, to);
        again();
      },
      remove: async (name) => {
        const was = await mirror.keep({ command: 'openWorkspace', name });
        if (!(await mirror.keep({ command: 'removeWorkspace', name }))) return;
        again();
        if (was?.answer !== 'opened') return;
        chrome.say(`Removed ${name}.`, { text: 'Put it back', go: () => void mirror.keep({ command: 'saveWorkspace', name, patch: was.patch, ...(was.picture ? { picture: was.picture } : {}) }) });
      },
    }));
  }
  /** Takes gear to another workspace. What it was connected to stays connected, through wireless modules. */
  async function moveTo(picks: Piece[], to: string | null): Promise<void> {
    const packs = picks.filter((p) => isPack(p) && !p.pack!.way);
    const gear = picks.filter((p) => !isPack(p));
    const all = [...gear, ...packs];
    const [first, ...rest] = all;
    if (!first) return;
    if (all.some((p) => isPortal(p.kind))) return chrome.say('Portals stay in their custom block.');
    const at = through(floorOf(to), () => {
      survey();
      return free(first, first.x, first.y, ROOM, rest);
    });
    const by = { x: at.x - first.x, y: at.y - first.y };
    const where = new Map(gear.flatMap((p) => p.blocks.map((id) => [id, { x: p.x + by.x, y: p.y + by.y }] as const)));
    const { edits, cut, sent } = carryOver(mirror, new Set(where.keys()), to, (id) => where.get(id)!);
    const lying = packs.flatMap((p) => plugPack(mirror, p.id, { loose: { x: p.x + by.x, y: p.y + by.y }, ...(to ? { within: to } : {}) }, false));
    if (!(await mirror.edit([...edits, ...lying]))) return;
    picked = hover = null;
    many = new Set();
    touch('gear', 'cables', 'marks');
    const name = workspaces(mirror).find((w) => w.id === to)?.name;
    const cables = (n: number) => (n > 1 ? `${n} cables` : 'One cable');
    chrome.say(`Moved to ${name}.${sent ? ` ${cables(sent)} became wireless, so it sounds the same.` : ''}${cut ? ` ${cables(cut)} could not go along.` : ''} Ctrl+Z takes it back.`);
  }
  async function moveToNew(picks: Piece[]): Promise<void> {
    const { id, edit } = freshWorkspace(mirror);
    if (await mirror.edit([edit])) await moveTo(picks, id);
  }
  /** Undo and redo reach every workspace, so the one where something changed is shown. */
  async function step(back: boolean): Promise<void> {
    const before = mirror.patch;
    const edits = await mirror.step(back);
    if (!edits) return;
    const places = touched(edits, [mirror.patch, before]);
    if (!only && places.size && !places.has(space)) visit([...places][0]!);
  }
  /** What to say on an empty bench. The inside of a custom block says nothing. */
  function bareness(): 'first' | 'more' | null {
    if (unitAt(mirror, floor.id) || Object.values(mirror.patch.blocks).some((b) => KINDS[b.kind] && !isPlace(b) && (b.within ?? null) === floor.id)) return null;
    return floor.id ? 'more' : 'first';
  }
  /** The level that a piece of gear is on. */
  const levelOf = (id: string): string | null => Object.entries(mirror.patch.blocks).find(([q, b]) => q === id || unitOf(q, b) === id)?.[1].within ?? null;

  const [across, down] = [() => canvas.clientWidth, () => canvas.clientHeight];
  /** The part of a level that the glass in front of it shows. */
  function showing(glass: Rect, inside: Rect, slack: number): Rect {
    const { x, y, w, h } = shownBy(glass, inside, across(), down(), top);
    return { x: x - (w * (slack - 1)) / 2, y: y - (h * (slack - 1)) / 2, w: w * slack, h: h * slack };
  }
  /** Whether one can go through the glass of this piece. Not while it is still being carried, or is gone already. */
  const isOpen = (p: Piece) => !!p.screen && !!mirror.patch.blocks[p.id];
  function enter(p: Piece): void {
    const area = glassOf(p);
    const inner = through(floorOf(p.id), () => {
      survey();
      route();
      return showing(area, bounds(), floor.slack);
    });
    const next = inward(view, area, inner);
    change(p.id);
    view = next;
  }
  function leave(): void {
    const unit = unitAt(mirror, floor.id);
    if (!unit) return;
    const inner = bounds();
    const from = view;
    const { slack } = floor;
    change(mirror.patch.blocks[unit]?.within ?? null);
    survey();
    const p = list.find((q) => q.id === unit);
    if (!p) return fit();
    const area = glassOf(p);
    view = outward(from, area, showing(area, inner, slack));
  }
  /** The piece of this level that its unit's glass shows. Its middle is where one goes out. */
  function outlet(): Rect | null {
    const unit = unitAt(mirror, floor.id);
    if (!unit) return null;
    survey();
    route();
    const inner = bounds();
    const area = skinOf(mirror.patch.blocks[unit]).screen;
    return showing(area, inner, floor.slack);
  }
  const screenAt = (p: Point): Piece | undefined =>
    list.find((q) => {
      if (!isOpen(q)) return false;
      const a = glassOf(q);
      return p.x > a.x && p.x < a.x + a.w && p.y > a.y && p.y < a.y + a.h;
    });
  /** The unit that is being zoomed into. Its screen can slide out from under a pointer that rests, on its way to the middle. */
  let aim: { id: string; at: Point } | null = null;
  function aimed(at: Point): Piece | undefined {
    const under = screenAt(bench(at));
    if (under) aim = { id: under.id, at };
    else if (aim && Math.hypot(at.x - aim.at.x, at.y - aim.at.y) > 4) aim = null;
    return under ?? list.find((q) => isOpen(q) && q.id === aim?.id);
  }
  /** Zooms at the pointer. Over a screen it goes on through the glass. Out of a unit it stops, far enough to see all of it
      with room around, and only another push from there leaves the unit. `anew`: the wheel rested before this. */
  function zoom(by: number, at: Point, anew = false): void {
    const [w, h] = [across(), down()];
    if (only) {
      const next = Math.min(6, view.scale * by);
      filled = false;
      view = { ...view, scale: next, x: view.x + at.x * (1 / view.scale - 1 / next), y: view.y + at.y * (1 / view.scale - 1 / next) };
      return touch('words');
    }
    const plain = (next: number) => (view = { scale: next, x: view.x + at.x * (1 / view.scale - 1 / next), y: view.y + at.y * (1 / view.scale - 1 / next) });
    const area = by < 1 ? outlet() : null;
    if (by < 1) aim = null;
    if (area) {
      const full = filling(area, w, h);
      const end = Math.min(full, Math.max(0.2, Math.min(full / 2, 0.35)));
      if (view.scale > end * 1.001) {
        pushed = null;
        plain(Math.max(end, view.scale * by));
      } else if (anew) pushed = 0;
      if (view.scale <= end * 1.001) {
        if (pushed !== null) pushed -= Math.log(by);
        if (pushed !== null && pushed > PUSH) {
          pushed = null;
          go(null);
        } else chrome.say(`Scroll out again to leave ${mirror.patch.blocks[floor.id!]?.name || 'this block'}.`);
      }
      hold();
      return touch('words');
    }
    for (let left = by, i = 0; Math.abs(Math.log(left)) > 1e-6 && i < 4; i++) {
      const want = view.scale * left;
      const p = left > 1 ? (aimed(at) ?? (view.scale > 4 ? screenAt(bench({ x: w / 2, y: h / 2 })) : undefined)) : undefined;
      if (!p) {
        plain(Math.max(Math.min(0.2, view.scale), Math.min(Math.max(4, view.scale), want)));
        break;
      }
      const area = glassOf(p);
      const full = filling(area, w, h);
      if (view.scale < full / 4) floor.home = { ...view };
      const pass = want >= full;
      // Nothing in the hand goes along.
      if (pass && hand) {
        view = towards(view, full * 0.98, at, area, w, h);
        break;
      }
      view = towards(view, pass ? full : want, at, area, w, h);
      if (!pass) break;
      left = want / full;
      enter(p);
    }
    hold();
    touch('words');
  }
  /** How far the wheel was turned against the end, in one go that began there. Null while it did not begin there. */
  let pushed: number | null = null;
  // The way in and out by a key or a click: the same zoom, by itself.
  interface Trip {
    unit: string;
    out: boolean;
    began: number;
    from: View;
    middle: View;
    /** The rest of the way, on the other side of the glass. */
    then: { from: View; to: View } | null;
    /** The level that is left, and its slack at the start. */
    left: string | null;
    slack: number;
  }
  let trip: Trip | null = null;
  /** Ends a trip, wherever it is. */
  function arrive(): void {
    const f = trip && floors.get(trip.left);
    if (f) f.slack = 1;
    trip = null;
  }
  function go(unit: string | null): void {
    if (hand || trip) return;
    const out = unit === null;
    const [w, h] = [across(), down()];
    survey();
    const p = list.find((q) => q.id === unit);
    let area = out ? outlet() : p && isOpen(p) ? glassOf(p) : null;
    if (!area) return;
    if (out) {
      // From farther out than the glass shows, it shows just as much at first, so that nothing zooms in on the way out.
      floor.slack = Math.max(1, filling(area, w, h) / view.scale);
      area = outlet()!;
    }
    if (!out) floor.home = { ...view };
    chrome.hide();
    trip = { unit: unit ?? '', out, began: 0, from: { ...view }, middle: threshold(area, w, h), then: null, left: floor.id, slack: floor.slack };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) trip.began = -1e9;
    touch('words');
  }
  function travel(now: number): void {
    if (!trip) return;
    const [w, h] = [across(), down()];
    trip.began ||= now;
    const time = 1100;
    const t = Math.max(0, Math.min(1, (now - trip.began) / time));
    // Slow at both ends, and in the middle as fast as it gets.
    const eased = t * t * t * (t * (t * 6 - 15) + 10);
    // Most of the way lies outside, so the glass comes after three fifths.
    const share = trip.out ? 0.4 : 0.6;
    if (eased >= share && !trip.then) {
      view = trip.middle;
      const { unit } = trip;
      const p = list.find((q) => q.id === unit);
      if (trip.out) leave();
      else if (p) enter(p);
      let to = whole(bounds(), w, h, top);
      if (trip.out) {
        const q = list.find((one) => one.id === trip!.left);
        const home = floor.home;
        const known = home && q && q.x > home.x - q.w / 2 && q.y > home.y - q.h / 2 && q.x + q.w / 2 < home.x + w / home.scale && q.y + q.h / 2 < home.y + h / home.scale;
        if (known) to = home;
        else if (q) to = whole({ x: q.x - 300, y: q.y - 300, w: q.w + 600, h: q.h + 600 }, w, h, top);
      }
      trip.then = { from: { ...view }, to };
    }
    const leg = trip.then ?? { from: trip.from, to: trip.middle };
    const part = trip.then ? (eased - share) / (1 - share) : eased / share;
    view = between(leg.from, leg.to, leg.from.scale * (leg.to.scale / leg.from.scale) ** Math.min(1, part));
    const f = trip.out && trip.then ? floors.get(trip.left) : null;
    if (f) f.slack = trip.slack ** (1 - Math.min(1, part));
    if (t >= 1) arrive();
    hold();
    touch('words');
  }
  /** Says in the bar on which level one is. */
  function where(): void {
    if (only) return;
    const way: { name: string; go(): void }[] = [];
    let up = 0;
    for (let id = unitAt(mirror, floor.id); id; id = unitAt(mirror, mirror.patch.blocks[id]?.within ?? null)) {
      const n = up++;
      way.unshift({ name: mirror.patch.blocks[id]?.name ?? '', go: () => climbTo(n) });
    }
    const all = workspaces(mirror);
    if (up) way.unshift({ name: all.find((w) => w.id === space)?.name ?? '', go: () => climbTo(up) });
    chrome.where(way);
    shelf.show(all, space);
  }
  /** Out by so many levels: the last one as a trip, and the others at once. */
  function climbTo(levels: number): void {
    for (let i = 1; i < levels; i++) {
      const area = outlet();
      if (area) view = threshold(area, across(), down());
      leave();
    }
    if (levels) go(null);
  }
  /** After each new patch. */
  function arrived(): void {
    if (!mirror.up) return;
    const bare = !Object.values(mirror.patch.blocks).some((b) => KINDS[b.kind] && !isPlace(b));
    chrome.bare(bareness());
    if (seen) return;
    seen = true;
    floor.visited = true;
    let first = false;
    try {
      first = bare && !localStorage.getItem(FIRST);
      localStorage.setItem(FIRST, 'done');
    } catch {
      // Without storage it is offered, not done.
    }
    if (first) void begin();
    else void tidy().then(makeRoom).then(fit);
    fit();
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST);
    } catch {
      // Then it stays in the first one.
    }
    if (last) visit(last);
  }
  /** Older versions kept cables with a loose end, and one stays when the window ends with a plug in the hand. */
  async function tidy(): Promise<void> {
    const lost = Object.entries(mirror.patch.cables).flatMap(([id, c]) => (!c.wireless && ('loose' in c.from || 'loose' in c.to) ? [id] : []));
    if (lost.length && (await mirror.edit([...pull(mirror, lost), ...idle(mirror, lost)]))) chrome.say(lost.length > 1 ? `Removed ${lost.length} cables that were plugged in at one end only. Ctrl+Z brings them back.` : 'Removed a cable that was plugged in at one end only. Ctrl+Z brings it back.');
  }

  // -------------------------------------------------------------- changes
  /** Whether modules of a synth fall in with the rack now. Shift turns it around while one is in the hand. */
  let rack = onRack();
  /** This gear, measured from the place of `p`, and all that stands around it, with the room that their plugs need. */
  function lumps(p: Piece, ahead: number, along: Piece[], leaving: ReadonlySet<string> = new Set()): { here: Lump[]; there: Lump[]; near: Piece[] } {
    const body = (q: Piece): Box => ({ x: q.x, y: q.y, w: q.w, h: q.h });
    const room = (q: Piece): Box[] => q.sockets.filter((s) => !s.front).map(({ x: sx, y: sy, dx, dy }) => ({ x: q.x + sx + (dx < 0 ? -ahead : dx ? 0 : -50), y: q.y + sy + (dy < 0 ? -ahead : dy ? 0 : -50), w: dx ? ahead : 100, h: dy ? ahead : 100 }));
    const lump = (q: Piece): Lump => ({ module: q.form === 'module', boxes: [body(q), ...room(q)] });
    const own = new Set([p, ...along].map((q) => q.id));
    const near = list.filter((q) => !own.has(q.id) && !leaving.has(q.id) && q !== carried && !isPack(q) && !q.of);
    return {
      here: [p, ...along].map((q) => lump({ ...q, x: q === p ? 0 : q.x - p.x, y: q === p ? 0 : q.y - p.y })),
      // What only stands aside for now is measured where it belongs.
      there: near.map((q) => lump({ ...q, ...homes.get(q.id) })),
      near,
    };
  }
  /** The place between two modules of a row, and how far others step aside for it. Null off the rack, and where no row is below. */
  function gapFor(p: Piece, x: number, y: number, along: Piece[] = []): { at: Point; aside: Map<string, number> } | null {
    if (!rack || [p, ...along].some((q) => q.form !== 'module')) return null;
    const { here, there, near } = lumps(p, ROOM, along);
    const left = [p, ...along].flatMap((q): Box[] => {
      const b = mirror.patch.blocks[q.blocks[0]!];
      return b && (b.within ?? null) === floor.id ? [{ x: Math.round(b.at.x), y: Math.round(b.at.y), w: q.w, h: q.h }] : [];
    });
    const open = openRow(here, there, { x: Math.round(x), y: Math.round(y) }, GRID * 2, left);
    return open && { at: open.at, aside: new Map([...open.aside].map(([i, by]) => [near[i]!.id, by])) };
  }
  /** Moves those that stand aside there for good. They go on sliding from where they are seen. `done` is for when the core has it. */
  function stay(open: ReturnType<typeof gapFor>): { edits: Edit[]; done(): void } {
    const to = [...(open?.aside ?? [])].flatMap(([id, by]): [Piece, Point][] => {
      const q = list.find((o) => o.id === id);
      const at = q && (homes.get(id) ?? q);
      return q && at ? [[q, { x: at.x + by, y: at.y }]] : [];
    });
    for (const a of aside.values()) a.to = 0;
    for (const [q, at] of to) {
      moving.set(q.id, at);
      aside.set(q.id, { now: (aside.get(q.id)?.now ?? 0) - open!.aside.get(q.id)!, to: 0 });
    }
    return {
      edits: to.flatMap(([q, at]) => q.blocks.map((id): Edit => ({ edit: 'moveBlock', id, at }))),
      done: () => to.forEach(([q, at]) => void (moving.get(q.id) === at && moving.delete(q.id))),
    };
  }
  /** The nearest free place on the grid for this gear. Plugs need room too, so nothing stands right before a jack. What
      is `along` keeps its place beside it, and the place is free for all of them. */
  function free(p: Piece, x: number, y: number, ahead = ROOM, along: Piece[] = [], leaving: ReadonlySet<string> = new Set()): Point {
    const { here, there } = lumps(p, ahead, along, leaving);
    const [mine, others] = [here.map((q) => q.boxes), there.map((q) => q.boxes)];
    if (here.some((q) => q.module)) {
      const want = { x: Math.round(x), y: Math.round(y) };
      const at = (rack ? rackPlace : freePlace)(here, there, want, GRID * 2);
      if (at) return at;
    }
    const apart = (a: Box, b: Box, gap: number) => a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y;
    const clear = (px: number, py: number) => {
      return mine.every((one) => {
        const here = one.map((b) => ({ ...b, x: b.x + px, y: b.y + py }));
        return others.every((other) => here.every((a, i) => other.every((b, k) => apart(a, b, i || k ? 0 : GRID * 2))));
      });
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
    many = new Set();
    touch('marks', 'cables');
  };
  /** The pieces that are picked, one or more. */
  const chosen = (): Piece[] => list.filter((p) => many.has(p.id) || (picked?.on === 'gear' && picked.piece.id === p.id));
  function choose(ids: Iterable<string>): void {
    const those = list.filter((p) => new Set(ids).has(p.id));
    picked = those.length === 1 ? { on: 'gear', piece: those[0]! } : null;
    many = new Set(those.length > 1 ? those.map((p) => p.id) : []);
    touch('marks', 'cables');
  }
  const middleOf = (p: Box): Point => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
  const frameOf = ({ from, to }: { from: Point; to: Point }): Box => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) });
  function copy(picks: Piece[]): void {
    copied = lifted(picks) ?? copied;
  }
  /** Beside itself, and what was copied before stays that. */
  const duplicate = (picks: Piece[]) => void paste(lifted(picks), true);
  function cut(picks: Piece[]): void {
    copy(picks);
    removeAll(picks);
  }
  function lifted(picks: Piece[]): typeof copied {
    const those = picks.filter((p) => !isPack(p));
    if (!those.length) return null;
    const ids = new Set(those.flatMap((p) => p.blocks));
    const tops = new Set(ids);
    // With a custom block goes everything inside it. A set also goes through what is added on the way.
    for (const id of ids) if (isUnit(mirror.patch.blocks[id]!.kind)) for (const [q, b] of Object.entries(mirror.patch.blocks)) if (b.within === id) ids.add(q);
    return {
      tops,
      blocks: [...ids].map((id) => [id, structuredClone(mirror.patch.blocks[id]!)]),
      // A wireless module goes along with its jack, on the same channel.
      cables: Object.values(mirror.patch.cables).filter(({ from, to, wireless }) => [from, to].every((e) => ('block' in e ? ids.has(e.block) : !!wireless)) && ('block' in from || 'block' in to)).map((c) => structuredClone(c)),
      corner: { x: Math.min(...those.map((p) => p.x)), y: Math.min(...those.map((p) => p.y)) },
      times: 0,
    };
  }
  /** Puts what was copied where the pointer is, or beside the last one, with the same cables between them. */
  async function paste(what = copied, aside = !over): Promise<void> {
    if (!what || !mirror.up) return;
    const { corner } = what;
    let { blocks, cables, tops } = what;
    const portals = blocks.filter(([id, b]) => tops.has(id) && isPortal(b.kind));
    if (portals.length) {
      const unit = unitAt(mirror, floor.id);
      const there = unit ? [...portalsOf(mirror, unit), ...portals.map(([id, b]): [string, Block] => [`copy ${id}`, b])] : [];
      if (!unit || seat(skinOf(mirror.patch.blocks[unit]), there).size < there.length) {
        chrome.say(unit ? 'This block has too few free jacks for these portals.' : 'Portals only go inside a custom block.');
        const left = new Set(portals.map(([id]) => id));
        blocks = blocks.filter(([id]) => !left.has(id));
        cables = cables.filter((c) => ![c.from, c.to].some((e) => 'block' in e && left.has(e.block)));
      }
    }
    const by = GRID * 2 * ++what.times;
    const to = !aside ? bench(mouse) : { x: corner.x + by, y: corner.y + by };
    const names = new Map(blocks.map(([id]) => [id, newId('b')]));
    const units = new Map<string, string>();
    const taken = new Set(Object.values(mirror.patch.blocks).map((b) => b.name));
    const fresh = blocks.map(([id, was]): [string, Block] => {
      const { within, ...b } = structuredClone(was);
      // The keyboard shortcuts stay with the first mixer.
      if (b.config) delete b.config['keys'];
      const top = tops.has(id);
      // Two blocks of one name would be two devices of one name in other apps.
      const [, stem, n] = b.name.match(/^(.*?)(?: (\d+))?$/)!;
      if (top || isApp(b.kind)) for (let k = +(n ?? 1); taken.has(b.name); k++) b.name = `${stem} ${k + 1}`;
      taken.add(b.name);
      const mine = names.get(id)!;
      if (hasRows(b.kind)) {
        const unit = unitOf(id, was);
        if (!units.has(unit)) units.set(unit, mine);
        b.look = { ...lookOf(b), unit: units.get(unit)! };
      }
      if (isUnit(b.kind)) b.look = retied(b.look, names) as typeof b.look;
      const home = top ? floor.id : names.get(within!)!;
      return [mine, home ? { ...b, within: home } : b];
    });
    survey();
    const parts = new Map<string, [string, Block][]>();
    const outer = new Set([...tops].map((id) => names.get(id)));
    for (const [id, b] of fresh) if (outer.has(id)) parts.set(unitOf(id, b), [...(parts.get(unitOf(id, b)) ?? []), [id, b]]);
    const [first, ...rest] = [...parts].map(([id, list]) => piece(mirror, id, list));
    if (!first) return;
    const at = free(first, first.x + to.x - corner.x, first.y + to.y - corner.y, ROOM, rest);
    const move = { x: at.x - first.x, y: at.y - first.y };
    const moved = (end: Source | Target) => ('block' in end ? { ...end, block: names.get(end.block)!, ...('port' in end ? { port: names.get(end.port) ?? end.port } : {}) } : end);
    const done = await mirror.edit([
      ...fresh.map(([id, block]): Edit => ({ edit: 'addBlock', id, block: outer.has(id) ? { ...block, at: { x: Math.round(block.at.x) + move.x, y: Math.round(block.at.y) + move.y } } : block })),
      ...cables.map((c): Edit => ({ edit: 'addCable', id: newId('c'), cable: { ...c, from: moved(c.from) as Source, to: moved(c.to) as Target } })),
    ]);
    if (!done) return;
    survey();
    choose([first, ...rest].map((p) => p.id));
  }
  function removeAll(those: Piece[], pulled?: Pulled): void {
    if (!those.length) return;
    picked = hover = null;
    many = new Set();
    const gone = new Set(those.flatMap((p) => p.blocks));
    const cut = Object.entries(mirror.patch.cables).flatMap(([id, c]) => ([c.from, c.to].some((e) => 'block' in e && gone.has(e.block)) ? [id] : []));
    const packs = those.filter(isPack).map((p) => p.id);
    const portals = idle(pulled?.from ?? mirror, [...new Set([...cut, ...packs])]).filter((e) => e.edit === 'removeBlock' && !gone.has(e.id) && !gone.has(mirror.patch.blocks[e.id]!.within ?? ''));
    void mirror.finish(pulled?.lifted, [...packs.map((id): Edit => ({ edit: 'removeCable', id })), ...[...gone].map((id): Edit => ({ edit: 'removeBlock', id })), ...portals]);
    touch('marks', 'cables');
  }
  /** `more` is what the new block has besides what is usual. */
  async function add(kind: string, at?: Point, more: Partial<Block> = {}): Promise<void> {
    carriedAt = null;
    if (!mirror.up) return chrome.say("LivePatch's sound is off, so nothing can be added.");
    if (kind === WIRELESS) return addPack(at && bench(at));
    const host = at && hostAt(kind, bench(at));
    const mixer = host && mirror.patch.blocks[host.blocks[0]!];
    if (host && mixer) {
      if (carried) touch('gear');
      carried = null;
      if (mixer.modules?.some((q) => q.kind === kind)) return chrome.say(`This mixer already has ${kind === 'eq' ? 'an EQ' : `a ${KINDS[kind]!.title}`} in every channel.`);
      const { edits, then } = put(host.blocks[0]!, mixer, kind);
      await mirror.edit([...edits, ...makeWay(host.id, [[host.blocks[0]!, then]])]);
      return;
    }
    const id = newId('b');
    const block = { ...fresh(mirror, kind, id), ...more };
    const unit = unitAt(mirror, floor.id);
    if (isPortal(kind) && !unit) return chrome.say('A portal is the inside of a jack. Go into a custom block first.');
    if (isPortal(kind)) {
      const portal = freshPortal(mirror, unit!, kind);
      if (!portal) return chrome.say('All jacks of this block are taken.');
      Object.assign(block, portal);
    }
    if (floor.id) block.within = floor.id;
    const middle = bench(at ?? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
    survey();
    const p = piece(mirror, id, [[id, block]]);
    const open = at ? gapFor(p, middle.x - p.w / 2, middle.y - p.h / 2) : null;
    block.at = open?.at ?? free(p, middle.x - p.w / 2, middle.y - p.h / 2, WIDE);
    const split = at ? splitAt({ ...p, x: middle.x - p.w / 2, y: middle.y - p.h / 2 }, [], block) : null;
    carriedOver = null;
    const inHand = carried;
    if (inHand) {
      Object.assign(inHand, block.at);
      touch('gear');
    }
    const told = split && splitText(split);
    const others = stay(open);
    touch('gear', 'cables');
    const puts: Edit[] = [{ edit: 'addBlock', id, block }, ...others.edits];
    const added = (await mirror.edit([...puts, ...(split ? insert(mirror, split.id, split.way) : [])])) || (!!split && (await mirror.edit(puts)));
    others.done();
    if (inHand && carried === inHand) carried = null;
    touch('gear');
    if (!added) return;
    if (told && Object.values(mirror.patch.cables).some((c) => 'block' in c.to && c.to.block === id)) chrome.say(told);
    pick(id);
    // Other apps show this name, so it is asked for at once.
    if (block.config && !isHardware(kind)) rename(id, 'name');
  }
  function carry(kind: string, at: Point | null): void {
    const before = carried;
    carriedOver = null;
    carriedAt = at;
    if (!at || !mirror.up || !KINDS[kind]) carried = null;
    else {
      const id = 'carried';
      if (carried?.kind !== kind || isPack(carried)) carried = piece(mirror, id, [[id, fresh(mirror, kind, id)]]);
      const p = bench(onCanvas(at));
      Object.assign(carried, { x: p.x - carried.w / 2, y: p.y - carried.h / 2 });
      const b = isPack(carried) || hostAt(kind, p) ? null : fresh(mirror, kind, id);
      carriedOver = b && splitAt(carried, [], b);
    }
    part(carried && !isPack(carried) ? carried : null);
    if (before || carried) touch('gear');
  }
  /** Keeps what is carried under the pointer when the view moves. */
  function hold(): void {
    if (carried && carriedAt) carry(carried.kind, carriedAt);
  }
  /** A new wireless module: in the jack that it is held to, or lying there. */
  async function addPack(at?: Point): Promise<void> {
    if (!channelsOnAir(mirror)) return chrome.say('Restart LivePatch first. Its sound is still on the version before wireless modules.');
    const middle = at ?? bench({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
    const mine = carried;
    carried = null;
    survey();
    const p = packPiece(mirror, 'new', 1, null);
    Object.assign(p, { x: middle.x - p.w / 2, y: middle.y - p.h / 2 });
    const jack = at ? packJack(p, null) : null;
    if (mine) touch('gear', 'cables');
    await plugModule(newId('w'), jack ? { jack } : bare(p));
  }
  /** Where a module lies when it is let go here: not on something else, nor on another module, where nobody could tell which is which. */
  function bare({ id, x, y }: Piece): Point {
    const at = { x: Math.round(x), y: Math.round(y) };
    while (list.some((q) => q.id !== id && q.x < at.x + lying.w && at.x < q.x + q.w && q.y < at.y + lying.h && at.y < q.y + q.h)) at.y += GRID;
    return at;
  }
  /** Plugs a module in, or lays it down. */
  async function plugModule(id: string, spot: Spot, pulled?: Pulled): Promise<void> {
    const more: Edit[] = [];
    const to = settle(spot, more);
    const output = 'jack' in spot && !!sockets.get(spot.jack)?.socket.output;
    const isNew = !mirror.patch.cables[id];
    landing.set(id, spot);
    touch('gear', 'cables');
    const into = placeOf(spot);
    const sets: Edit[] = into && mirror.patch.cables[id]?.amount === undefined ? [{ edit: 'setAmount', id, amount: amountFor(mirror, into) }] : [];
    await mirror.finish(pulled?.lifted, [...more, ...plugPack(mirror, id, to, output, !!pulled), ...sets, ...(isNew ? [] : idle(pulled?.from ?? mirror, [id], 'port' in to ? [to.port] : []))]);
    if (landing.get(id) === spot) landing.delete(id);
    touch('gear', 'cables');
    if (isNew) pick(id);
  }
  /** The channel of a module and who is on it, where the pointer is. */
  function packPanel(id: string): void {
    const at = { ...mouse };
    const show = () => {
      const parts = wirelessPanel(mirror, id, () => {
        chrome.hide();
        const p = list.find((q) => q.id === id);
        if (p) removeAll([p]);
      }, () => chrome.open && show());
      if (parts) chrome.panel(at.x + 24, at.y - 40, () => {}, ...parts);
      else chrome.hide();
    };
    show();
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
    if (!what || what.on === 'socket' || what.on === 'control' || what.on === 'grip') return;
    if (what.on === 'gear') return removeAll([what.piece]);
    picked = hover = null;
    const those = strands(mirror, what.id);
    void mirror.edit([...pull(mirror, those), ...idle(mirror, those)]);
    touch('marks', 'cables');
  }
  /** Lets a name be typed. When it stands in several places, that is where it is nearest to `at`. */
  function rename(pieceId: string, key: string, at?: Point): void {
    survey();
    const p = list.find((q) => q.id === pieceId);
    const who = p?.names.get(key);
    const all = p?.words.filter((t) => t.names === key) ?? [];
    const word = p && at ? all.sort((a, b) => Math.hypot(a.x + p.x - at.x, a.y + p.y - at.y) - Math.hypot(b.x + p.x - at.x, b.y + p.y - at.y))[0] : all[0];
    const block = who && mirror.patch.blocks[who.block];
    if (!p || !who || !word || !block) return;
    const h = Math.max(28, word.size * view.scale * 1.6);
    const w = Math.max(120, 150 * view.scale);
    const x = (p.x + word.x - view.x) * view.scale - (word.align === 'left' ? 8 : word.align === 'right' ? w - 8 : w / 2);
    const { now, usual, edits } = nameOf(mirror, p, who);
    chrome.rename(now, { x, y: (p.y + word.y - up(p, word.x, word.y) - view.y) * view.scale - h / 2, w, h }, usual, (name) => void mirror.edit(edits(name)));
  }
  /** An update can make a kind of gear larger. When an older patch opens, such a piece goes where it does not lie on others. */
  async function makeRoom(): Promise<void> {
    survey();
    for (const p of list.filter((q) => !isPack(q) && !q.of)) {
      if (!list.some((q) => q !== p && !isPack(q) && !q.of && q.w * q.h < p.w * p.h && q.x < p.x + p.w && p.x < q.x + q.w && q.y < p.y + p.h && p.y < q.y + q.h)) continue;
      const at = free(p, p.x, p.y);
      Object.assign(p, at);
      await mirror.edit(p.blocks.map((id) => ({ edit: 'moveBlock', id, at })));
    }
  }
  /** Makes one Audio In or App Mic of several. It stands where the first of them was. */
  async function combineAll(those: Piece[]): Promise<void> {
    survey();
    const sorted = [...those].sort((a, b) => a.y - b.y || a.x - b.x);
    const first = sorted[0]!;
    const all: Some = sorted.flatMap((p) => channelsIn(mirror, p.id));
    if (all.length > MOST_INPUTS) return chrome.say(`One ${KINDS[first.kind]!.title} holds up to ${MOST_INPUTS} channels.`);
    const { unit, blocks, edits } = combine(mirror, all, lookOf(mirror.patch.blocks[first.blocks[0]!]!));
    const at = free(piece(mirror, unit, blocks), first.x, first.y, ROOM, [], new Set(those.map((p) => p.id)));
    if (await mirror.edit([...edits, ...all.map(([id]): Edit => ({ edit: 'moveBlock', id, at }))])) pick(unit);
  }
  /** Gives one channel of an Audio In or App Mic a block of its own again. */
  async function takeOut(p: Piece, id: string): Promise<void> {
    survey();
    const { block, edits } = single(mirror, id);
    const at = free(piece(mirror, 'taken out', [[id, block]]), p.x, p.y + p.h + GRID * 2);
    if (await mirror.edit([...edits, { edit: 'moveBlock', id, at }])) pick(id);
  }
  /** Something grew: it moves aside when it would cover its neighbour. */
  const grown = (p: Piece, more: [string, Block][]): Edit[] => {
    const at = free(piece(mirror, p.id, more), p.x, p.y);
    return at.x === p.x && at.y === p.y ? [] : p.blocks.map((id) => ({ edit: 'moveBlock', id, at }));
  };
  /** The parameter of a control, and what is tied to the same one, at this place of its travel. */
  const turned = (a: Extract<Action, { does: 'param' }>, travel: number): Edit[] => [a, ...(a.also ?? [])].map((q) => ({ edit: 'setParam', id: q.block, param: q.param, value: rounded(fromTravel(q.spec, travel)) }));
  /** The sums of a curve miss 0 by a hair, and then the control would not count as untouched. */
  const rounded = (value: number) => (Math.abs(value) < 1e-9 ? 0 : value);
  /** One step of a hand. Close to `zero` the control stays there for a moment, but not for a slow hand with Shift, which
      gets every value as it is. */
  function slid(h: { reach: number; travel: number }, by: number, slow: boolean, zero: number | null, pixels: number, ends: boolean): { reach: number; travel: number } {
    const inside = (v: number) => (ends ? Math.max(0, Math.min(1, v)) : v);
    const wide = notch(pixels);
    if (zero === null) {
      const travel = inside(h.travel + by * (slow ? SLOW : 1));
      return { reach: travel, travel };
    }
    if (slow) {
      const travel = inside(h.travel + by * SLOW);
      return { reach: freed(travel, zero, wide), travel };
    }
    const reach = inside(h.reach + by);
    return { reach, travel: caught(reach, zero, wide) };
  }
  const SLOW = 0.15;
  const longOf = (h: { long: number }) => (h.long ? h.long * view.scale : 160);
  /** Puts another skin on a custom block. */
  function dressUp(p: Piece, skin: Skin): void {
    const block = wear(mirror, p.id, skin);
    if (!block) return chrome.say(`${skin.title} has too few jacks for this block.`);
    void mirror.edit([{ edit: 'setLook', id: p.id, look: block.look }, ...grown(p, [[p.id, block]])]);
  }
  /** The same block in another body, with its values and cables. */
  function rebody(p: Piece, own: Block, body: Body): void {
    const id = p.blocks[0]!;
    const block = { ...own, look: { ...lookOf(own), body: body.id } };
    void mirror.edit([{ edit: 'setLook', id, look: block.look }, ...grown(p, [[id, block]])]);
  }
  /** Chooses what one control of a unit turns. */
  function tiePanel(unit: string, key: string): void {
    const at = { ...mouse };
    const show = () => {
      const b = mirror.patch.blocks[unit];
      const place = b && placesOf(b).find((q) => q.key === key);
      if (!place) return chrome.hide();
      const now = tiesOf(mirror, unit, key);
      const is = (t: { block: string; param: string }) => now.some((q) => q.block === t.block && q.param === t.param);
      const offers = choices(mirror, unit, place.steps);
      chrome.panel(at.x + 14, at.y - 40, () => {},
        el('strong', { textContent: place.title }),
        ...(offers.length ? [] : [el('small', { textContent: place.steps ? 'Nothing inside can be switched yet.' : 'Nothing inside has a knob yet.' })]),
        el('div', { className: 'lp-ties' }, ...offers.flatMap(({ name, targets }) => [
          el('small', { textContent: name }),
          el('div', { className: 'lp-list' }, ...targets.map((t) => {
            const button = el('button', { textContent: targetName(mirror, t), ariaPressed: String(is(t)) });
            button.onclick = async () => {
              await mirror.edit([tie(mirror, unit, key, is(t) ? now.filter((q) => q.block !== t.block || q.param !== t.param) : [...now, t])]);
              if (chrome.open) show();
            };
            return button;
          })),
        ])),
      );
    };
    show();
  }
  /** All controls of a unit, and what each is for. With `about`, a click ties this parameter to one of them. */
  function tiesPanel(unit: string, about?: { block: string; param: string; steps: boolean }): void {
    const b = mirror.patch.blocks[unit];
    if (!b) return;
    const at = { ...mouse };
    const list = placesOf(b).filter((q) => !about || q.steps === about.steps);
    chrome.panel(at.x + 14, at.y - 40, () => {},
      el('strong', { textContent: about ? `${targetName(mirror, about)} on ${b.name}` : b.name }),
      el('div', { className: 'lp-ties' }, ...list.map(({ key, title }) => {
        const ties = tiesOf(mirror, unit, key);
        const mine = !!about && ties.some((q) => q.block === about.block && q.param === about.param);
        const button = el('button', { ariaPressed: String(mine) }, title, el('small', { textContent: ties.length ? ties.map((t) => targetName(mirror, t)).join(', ') : 'Free' }));
        button.onclick = () => {
          if (!about) return tiePanel(unit, key);
          chrome.hide();
          const others = ties.filter((q) => q.block !== about.block || q.param !== about.param);
          void mirror.edit([tie(mirror, unit, key, mine ? others : [about, ...others])]);
        };
        return button;
      })),
    );
  }
  function act(p: Piece, id: string): void {
    const action = p.actions.get(id);
    if (action?.does === 'hold') return;
    if (p.of && action?.does === 'view') return action.go(makeWay);
    const block = p.blocks[0]!;
    if (!action || !mirror.patch.blocks[block]) return;
    if (action.does === 'param') {
      if (action.also?.length) void mirror.edit(turned(action, valueOf(mirror.patch.blocks[action.block]!, action.param, action.spec) >= 0.5 ? 0 : 1));
      else void mirror.press(action.block, action.param, action.spec.default, action.now);
    } else if (action.does === 'enter') go(p.id);
    else if (action.does === 'ties') tiesPanel(p.id);
    else if (action.does === 'tie') tiePanel(p.id, action.key);
    else if (action.does === 'page') void mirror.edit([turnPage(mirror, p.id, action.by)]);
    else if (action.does === 'view') {
      action.go(makeWay);
      touch('gear', 'words');
    } else setUp(p, action.block);
  }
  const makeWay: Room = (piece, blocks) => {
    wider = true;
    survey();
    const p = list.find((q) => q.id === piece);
    const edits = p ? grown(p, blocks) : [];
    wider = false;
    if (only) survey();
    return edits;
  };
  const settings = (id: string, jack?: string) => blockSettings(mirror, id, makeWay, jack);
  /** The mixer at this place that has room for such an effect in its channels. */
  function hostAt(kind: string, at: Point): Piece | undefined {
    return list.findLast((q) => {
      const b = mirror.patch.blocks[q.blocks[0]!];
      return q !== carried && !!b && at.x > q.x && at.x < q.x + q.w && at.y > q.y - up(q, at.x - q.x, at.y - q.y) && at.y < q.y + q.h && takes(mirror, b, kind);
    });
  }
  /** Shows the settings of a piece where the pointer is. */
  function setUp(p: Piece, jack?: string): void {
    const s = settings(p.blocks[0]!, jack);
    if (!s) return;
    open.add(s);
    chrome.panel(mouse.x + 14, mouse.y - 40, () => open.delete(s), s.element);
  }

  // ------------------------------------------------------ under the pointer
  /** A loose plug from the tip of its metal to where the cable begins. */
  const shank = (e: End): Path => [[e.x - e.dx * PIN, e.y - e.dy * PIN], [e.x + e.dx * PLUG, e.y + e.dy * PLUG]];
  /** What is in a jack comes first there. With `another` a further cable begins at a jack that has one. */
  function under(p: Point, another = false): Under | null {
    const face = faceJack(p);
    const inIt = face && !another ? plugOf(face, p) : null;
    if (inIt) return inIt;
    if (face && !sockets.get(face)!.pack && !sockets.get(face)!.cv) return { on: 'socket', jack: face, socket: sockets.get(face)!.socket };
    const near = Math.max(18, 9 / view.scale);
    let best: Under | null = null;
    let least = near;
    const shut = screened(p);
    for (const id of shut ? [] : wires.keys()) {
      for (const side of ['from', 'to'] as const) {
        const e = end(id, side);
        const far = (p.x - e.x) * e.dx + (p.y - e.y) * e.dy;
        const spot = wires.get(id)![side];
        // Right beside a plug is the gear itself.
        if ('jack' in spot && (another || far < -10)) continue;
        if (e.front && !e.stack) continue;
        const d = off('jack' in spot ? limb(e, layer.turn(spot.jack)) : shank(e), p);
        // With several cables in one jack it takes the newest.
        if (d <= least) [best, least] = [{ on: 'plug', id, side }, d];
      }
    }
    if (best) return best;
    const taken = new Set(another ? [] : [...wires.values()].flatMap((w) => [w.from, w.to]).flatMap((s) => ('jack' in s ? [s.jack] : [])));
    for (const [jack, { piece, socket, pack, cv }] of sockets) {
      if (shut || cv || socket.front || taken.has(jack)) continue;
      const along = (p.x - piece.x - socket.x) * socket.dx + (p.y - piece.y - socket.y) * socket.dy;
      const across = Math.abs((p.x - piece.x - socket.x) * socket.dy + (p.y - piece.y - socket.y) * socket.dx);
      // The name printed beside a unit's jack belongs to its face.
      if (along > (socket.title ? -8 : socket.dy ? -18 : -40) && along < (pack ? 6 : 26) && across < 19) return { on: 'socket', jack, socket };
    }
    for (const q of nearest()) {
      // A module can be taken by the metal of its plug too.
      if (q.form === 'pack' && q.pack) {
        const { dx, dy, way } = q.pack;
        const root = { x: q.x + (dx > 0 ? 0 : dx ? q.w : q.w / 2), y: q.y + (dy > 0 ? 0 : dy ? q.h : q.h / 2) };
        const out = (root.x - p.x) * dx + (root.y - p.y) * dy;
        if (out >= 0 && out < (way ? PACK.gap - 4 : PACK.plug) && Math.abs((p.x - root.x) * dy + (p.y - root.y) * dx) < 14) return { on: 'gear', piece: q };
      }
      const x = p.x - q.x;
      const low = p.y - q.y;
      const y = low + lift(formOf(q).high, view.lean);
      const foot = low + lift(0, view.lean);
      // On its face, or, when the camera leans, on its side.
      if (x < 0 || x > q.w || Math.max(y, foot) < 0 || Math.min(y, foot) > q.h || (q.outline && ![y, low, foot].some((at) => inside(q.outline!, x, at)))) continue;
      for (const c of q.controls) {
        const [dx, dy] = [Math.abs(x - c.x), Math.abs(low + up(q, c.x, c.y) - c.y)];
        const hit = c.type === 'knob' ? Math.hypot(dx, dy) < c.r + 6 : c.type === 'foot' ? Math.hypot(dx, dy) < c.r + 5 : c.type === 'fader' ? x - c.x > -c.r - 4 && x - c.x < c.r + 25 && dy < c.length / 2 + 14 : dx < c.r + 2 && dy < c.length / 2 + 2;
        if (hit) return { on: 'control', piece: q, id: c.id };
      }
      let grip: Hold | null = null;
      let far = Math.max(9, 7 / view.scale);
      for (const g of q.grips ?? []) {
        const [gx, gy] = spotOf(g);
        const [dx, dy] = [Math.abs(x - gx), low + up(q, gx, gy) - gy];
        // Beside a grip its line counts for less, so that two on one line can both be taken.
        const d = Math.min(Math.hypot(dx, dy), g.grip.line && low + up(q, gx, gy) > g.y && low + up(q, gx, gy) < g.y + g.h ? (typeof g.grip.line !== 'number' ? dx + 4 : dx < g.grip.line ? 4 + dx / 100 : Infinity) : Infinity);
        if (d < far) [grip, far] = [g, d];
      }
      grip ??= (q.grips ?? []).find((g) => g.draws && x > g.x && x < g.x + g.w && low + up(q, x, low) > g.y && low + up(q, x, low) < g.y + g.h) ?? null;
      if (grip) return { on: 'grip', piece: q, id: grip.id };
      // What hangs over a face is in front of it, and so is what lies before its side.
      const before = !shut && (low < 0 || low > q.h);
      const over = isPack(q) ? null : cableNear(p, Math.max(6, 5 / view.scale), (id) => before || hangs(wires.get(id)!));
      return over ? { on: 'cable', id: over } : { on: 'gear', piece: q.of ?? q };
    }
    const id = cableNear(p, Math.max(9, 7 / view.scale));
    return id ? { on: 'cable', id } : null;
  }
  /** The gear from front to back. When the camera leans, one that stands nearer to it covers the next. */
  const nearest = (): Piece[] => {
    const all = list.slice().reverse();
    const { lean = 0 } = view;
    return lean ? all.sort((a, b) => +isPack(b) - +isPack(a) || Math.sign(lean) * (b.y + b.h - a.y - a.h)) : all;
  };
  /** Whether gear stands up in front of what lies here at the height of jacks, because the camera leans. */
  const screened = (p: Point): boolean => !!view.lean && list.some((q) => {
    if (isPack(q) || p.x < q.x || p.x > q.x + q.w) return false;
    const over = lift(formOf(q).tall ?? formOf(q).high, view.lean);
    return over > 0 ? p.y < q.y && p.y > q.y - over : p.y > q.y + q.h && p.y < q.y + q.h - over;
  });
  /** The nearest jack in a face. They stand close together, so none has more than its half of the way to the next. */
  function faceJack(p: Point): string | null {
    let best: string | null = null;
    let least = Math.min(18, Math.max(15, 9 / view.scale));
    for (const [jack, { piece, socket, cv }] of sockets) {
      if (!socket.front || cv?.hidden) continue;
      const d = Math.hypot(p.x - piece.x - socket.x, p.y - piece.y - socket.y + up(piece, socket.x, socket.y));
      if (d < least) [best, least] = [jack, d];
    }
    return best;
  }
  /** The plug in a jack, the nearest if there are several. */
  function plugOf(jack: string, p: Point): Under | null {
    const near = sharing(jack)?.map(({ id, side }) => ({ id, side, d: off(limb(end(id, side), 0), p) })).sort((a, b) => a.d - b.d)[0];
    if (near) return { on: 'plug', id: near.id, side: near.side };
    for (const [id, wire] of [...wires].reverse()) for (const side of ['from', 'to'] as const) if (isIn(wire[side], jack)) return { on: 'plug', id, side };
    return null;
  }
  const isIn = (s: Spot, jack: string) => 'jack' in s && s.jack === jack;
  /** Does it hang in front of the gear, because an end is in a face? */
  const hangs = (wire: Wire) => inFace(wire.from) || inFace(wire.to);
  /** The nearest of these cables that is no farther away than `least`. */
  function cableNear(p: Point, least: number, which: (id: string) => boolean = () => true): string | null {
    let best: string | null = null;
    for (const [id, wire] of wires) {
      if (!which(id)) continue;
      const d = off(hung(shapeOf(id), id, wire), p);
      if (d < least) [best, least] = [id, d];
    }
    return best;
  }
  /** Where a grip is seen on its piece. */
  const spotOf = ({ x, y, w, h, grip: { at } }: Hold): [number, number] => [x + Math.max(0, Math.min(1, at[0])) * w, y + (1 - Math.max(0, Math.min(1, at[1]))) * h];
  /** A hand that draws on a screen is here now. */
  function draws(h: Extract<Hand, { type: 'grip' }>, at: Point, straight: boolean): void {
    const p = list.find((q) => q.id === h.piece);
    if (!p || !h.held.draws) return;
    const { x, y, w, h: tall } = h.held;
    h.path.push([(at.x - p.x - x) / w, 1 - (at.y - p.y - y + up(p, x + w / 2, y + tall / 2)) / tall]);
    mirror.hold(h.held.draws(h.path, straight));
  }
  const holdOf = (u: { piece: Piece; id: string }) => list.find((q) => q.id === u.piece.id)?.grips?.find((g) => g.id === u.id);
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
  /** The name that stands right there. */
  function wordAt(p: Piece, at: Point): string | null {
    const word = p.words.find((t) => {
      if (!t.names) return false;
      const w = width(t.text, t.size, t.font ?? 'plain');
      const x = at.x - p.x - t.x + (t.align === 'left' ? 0 : t.align === 'right' ? w : w / 2);
      return x > -5 && x < w + 5 && Math.abs(at.y - p.y - t.y + up(p, t.x, t.y)) < Math.max(8, t.size * 0.7);
    });
    return word?.names ?? null;
  }
  /** Which name a double click or a menu is about. */
  function named(p: Piece, at: Point): string | null {
    const word = wordAt(p, at);
    if (word) return word;
    const [x, y] = [at.x - p.x, at.y - p.y + lift(formOf(p).high, view.lean)];
    if (p.names.has('title')) return p.blocks.find((id) => p.sockets.some((s) => s.id.startsWith(`${id}:`) && Math.abs(s.y - y) < 20)) ?? 'title';
    if (isUnit(p.kind)) {
      const s = p.sockets.find((q) => !q.free && (q.x - x) * q.dx + (q.y - y) * q.dy < 30 && Math.abs((q.x - x) * q.dy + (q.y - y) * q.dx) < 20);
      return s ? (s.id.split(':')[1] ?? null) : 'name';
    }
    if (p.kind === 'mixer') {
      const s = (only ? jacks : p.sockets).find((q) => q.dy && Math.abs(q.x - x) < 40);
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
  type Turning = Extract<Hand, { type: 'value' }>;
  /** Takes a knob or a fader in the hand. */
  function turn(u: { piece: Piece; id: string }, action: Turning['action'], c: Control, last: Point): Turning {
    const was = valueOf(mirror.patch.blocks[action.block]!, action.param, action.spec);
    const before = [action, ...(action.also ?? [])].map((q): Edit => ({ edit: 'setParam', id: q.block, param: q.param, value: valueOf(mirror.patch.blocks[q.block]!, q.param, q.spec) }));
    // A hand stops a motor, and has the control where it is then.
    const caught = !!c.motor && Math.abs(c.value - toTravel(action.spec, was)) > 1e-4;
    const travel = caught ? c.value : toTravel(action.spec, was);
    const long = c.type === 'fader' ? c.length : c.type === 'pedal' ? c.length * 0.7 : 0;
    const reach = twoWay(action.spec) ? freed(travel, toTravel(action.spec, 0), notch(longOf({ long }))) : travel;
    const made: Turning = { type: 'value', piece: u.piece.id, action, control: u.id, travel, reach, long, last, was: before, set: caught };
    if (caught) holdAll(made);
    return made;
  }
  function turnTo(h: Turning, to: Point, fine: boolean): void {
    const { action, last } = h;
    const long = longOf(h);
    h.last = to;
    h.set = true;
    // A fader stays with the pointer, also past its end. A knob turns back at once.
    Object.assign(h, slid(h, (last.y - to.y) / long, fine, twoWay(action.spec) ? toTravel(action.spec, 0) : null, long, !h.long));
    holdAll();
  }
  /** Every knob and fader that a hand has now: more than one on a touchscreen. */
  const turning = (): Turning[] => [hand, ...[...fingers.values()].map((f) => f.hand)].filter((h) => h?.type === 'value');
  const holdAll = (also?: Turning) => mirror.hold([...turning(), ...(also ? [also] : [])].filter((h) => h.set).flatMap((h) => turned(h.action, h.travel)));

  // ------------------------------------------------- fingers on a mixer alone
  /** All fingers but the first one, each on a control of its own. */
  const fingers = new Map<number, { hand: Turning | { type: 'press'; go(): void }; from: Point; moved: boolean }>();
  /** The second finger of two that are on no control. They move the picture and bring it closer. */
  let pinch: { id: number; at: Point } | null = null;
  let patience = 0;
  /** What a finger means: the control right there, or one close by, because nobody hits a small key exactly. */
  function meant(at: Point): Under | null {
    const u = under(at);
    if (u?.on !== 'gear' || wordAt(u.piece, at)) return u;
    let best: Under = u;
    let least = 16 / view.scale;
    const [x, y] = [at.x - u.piece.x, at.y - u.piece.y];
    for (const c of u.piece.controls) {
      const d = Math.hypot(Math.max(0, Math.abs(x - c.x) - c.r), Math.max(0, Math.abs(y + up(u.piece, c.x, c.y) - c.y) - (c.type === 'knob' ? c.r : c.length / 2)));
      if (d < least) [best, least] = [{ on: 'control', piece: u.piece, id: c.id }, d];
    }
    return best;
  }
  /** Another finger comes down while the first one is there. */
  function further(e: PointerEvent): void {
    if (!pressed || pinch) return;
    clearTimeout(patience);
    const at = here(e);
    survey();
    const u = meant(bench(at));
    if (u?.on === 'control') {
      const c = control(u);
      const action = u.piece.actions.get(u.id);
      if (!c || !action || turning().some((h) => h.control === u.id)) return;
      canvas.setPointerCapture(e.pointerId);
      // What was done until now is a step of its own to undo.
      void mirror.release();
      const turns = action.does === 'param' && (c.type === 'knob' || c.type === 'fader');
      fingers.set(e.pointerId, { hand: turns ? turn(u, action, c, at) : { type: 'press', go: () => act(u.piece, u.id) }, from: at, moved: false });
    } else if (hand?.type === 'pan') {
      canvas.setPointerCapture(e.pointerId);
      pinch = { id: e.pointerId, at };
      pressed.moved = true;
    }
  }
  function pinched(one: Point, two: Point): void {
    const [a, b] = [mouse, pinch!.at];
    const middle = { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 };
    view = { ...view, x: view.x - (middle.x - (a.x + b.x) / 2) / view.scale, y: view.y - (middle.y - (a.y + b.y) / 2) / view.scale };
    mouse = one;
    pinch!.at = two;
    zoom(Math.hypot(one.x - two.x, one.y - two.y) / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), middle);
  }
  /** A finger that rests opens the menu, as the right button does. Not on a fader, where it may well wait. */
  function rest(u: Under | null): void {
    clearTimeout(patience);
    if (u?.on === 'control' && control(u)?.type === 'fader') return;
    patience = window.setTimeout(() => {
      if (!pressed || pressed.moved || fingers.size) return;
      pressed = hand = null;
      void mirror.release();
      touch('gear', 'marks');
      menu(u);
    }, 550);
  }

  /** Where the press began. It counts as a drag only a little away from there. */
  let pressed: { at: Point; under: Under | null; moved: boolean; id: number; /** The panel that this press has closed. */ shut?: string | null } | null = null;
  let pointer = 1;

  on('pointerdown', (e) => {
    const finger = !!only && e.pointerType === 'touch';
    if (finger && pressed) return further(e);
    if (pressed || trip) return;
    endWheel();
    pointer = e.pointerId;
    const shut = chrome.open ? swaying : null;
    chrome.hide();
    canvas.focus();
    mouse = here(e);
    const at = bench(mouse);
    survey();
    const u = finger ? meant(at) : under(at, e.shiftKey);
    if (finger) rest(u);
    pressed = { at: mouse, under: u, moved: false, id: e.pointerId, shut };
    canvas.setPointerCapture(e.pointerId);
    if (only && u?.on !== 'control' && u?.on !== 'grip') hand = { type: 'pan', last: mouse, button: e.button };
    else if (e.button !== 0 && e.shiftKey && !only) hand = { type: 'tilt', last: mouse, button: e.button };
    else if (e.button !== 0 || (!u && e.pointerType === 'touch')) hand = { type: 'pan', last: mouse, button: e.button };
    else if (!u) hand = { type: 'box', from: at, to: at, before: new Set(e.shiftKey ? chosen().map((p) => p.id) : []) };
    else if (u.on === 'gear' && !e.shiftKey && playsAt(u.piece, at)) {
      const does = playsAt(u.piece, at)!;
      if ('key' in does) {
        hand = { type: 'keys', piece: u.piece.id };
        hands.press('mouse', u.piece.blocks[0]!, does.key, 100);
      } else hand = { type: 'press', go: does.go };
    } else if (u.on === 'gear') {
      const { piece } = u;
      // A module on a jack goes where its block goes.
      const rest = many.has(piece.id) && !isPack(piece) ? chosen().filter((q) => q.id !== piece.id && !(isPack(q) && q.pack!.way)) : [];
      hand = { type: 'gear', piece, off: { x: at.x - piece.x, y: at.y - piece.y }, rest: rest.map((q) => ({ piece: q, by: { x: q.x - piece.x, y: q.y - piece.y } })) };
    }
    else if (u.on === 'grip') {
      const held = holdOf(u);
      held?.pick?.();
      if (held?.pick) touch('gear', 'words');
      if (held) hand = { type: 'grip', piece: u.piece.id, held, x: held.grip.at[0], y: held.grip.at[1], reach: held.grip.zero ? freed(held.grip.at[1], held.grip.zero(held.grip.at[0]), notch(held.h * view.scale)) : held.grip.at[1], last: mouse, was: held.now(), path: [] };
      if (hand?.type === 'grip' && held?.draws) draws(hand, at, false);
    } else if (u.on === 'control') {
      const c = control(u);
      const action = u.piece.actions.get(u.id);
      const sways = e.ctrlKey && action?.does === 'param' && action.spec.unit !== 'switch' ? cvInto(mirror, action).pop() : undefined;
      if (sways) {
        const amount = sways[1].amount ?? 1;
        hand = { type: 'sway', piece: u.piece.id, control: u.id, id: sways[0], amount, reach: freed((amount + 1) / 2, 0.5, notch(SWAY)), last: mouse, was: [{ edit: 'setAmount', id: sways[0], amount }] };
      } else if (action?.does === 'param' && (c?.type === 'knob' || c?.type === 'fader' || c?.type === 'pedal')) {
        hand = turn(u, action, c, mouse);
      } else if (action?.does === 'param' && action.now) {
        act(u.piece, u.id);
        hand = { type: 'press', go: () => {} };
      } else if (action?.does === 'play') {
        hand = { type: 'keys', piece: u.piece.id };
        strike(u, at);
      } else if (action?.does === 'hold') {
        // As far to turn as the amount with Ctrl, at any zoom.
        const held: Hold = { ...action.hold, h: SWAY / view.scale };
        const { at: [x, y], zero } = held.grip;
        hand = { type: 'grip', piece: u.piece.id, held, x, y, reach: zero ? freed(y, zero(x), notch(SWAY)) : y, last: mouse, was: held.now(), path: [] };
      } else hand = { type: 'press', go: () => act(u.piece, u.id) };
    }
    touch('marks');
  });
  on('pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (finger) {
      const to = here(e);
      finger.moved ||= Math.hypot(to.x - finger.from.x, to.y - finger.from.y) >= 4;
      if (finger.moved && finger.hand.type === 'value') turnTo(finger.hand, to, false);
      return;
    }
    if (pinch && (e.pointerId === pinch.id || e.pointerId === pressed?.id)) return e.pointerId === pinch.id ? pinched(mouse, here(e)) : pinched(here(e), pinch.at);
    // With a finger down, others that hold nothing say nothing.
    if (only && pressed && e.pointerId !== pressed.id) return;
    mouse = here(e);
    if (!over || (!hand && !tilt && list.some((p) => p.lean))) touch();
    over = true;
    if (pressed && e.pointerId !== pressed.id) return;
    const at = bench(mouse);
    if (!pressed) {
      const u = under(at, e.shiftKey);
      const type = u?.on === 'control' ? control(u)?.type : null;
      canvas.style.cursor = !u ? 'default' : u.on === 'grip' && holdOf(u)?.draws ? 'crosshair' : u.on === 'grip' ? { across: 'ew-resize', up: 'ns-resize', both: 'move' }[holdOf(u)?.grip.way ?? 'both'] : u.on === 'gear' ? (!e.shiftKey && playsAt(u.piece, at) ? 'pointer' : only ? 'default' : 'move') : u.on === 'control' ? (type === 'knob' || type === 'fader' || type === 'pedal' ? 'ns-resize' : 'pointer') : u.on === 'cable' ? 'pointer' : 'grab';
      if (!same(u, hover)) {
        hover = u;
        touch('marks', 'words');
      }
      return;
    }
    if (!pressed.moved) {
      if (Math.hypot(mouse.x - pressed.at.x, mouse.y - pressed.at.y) < 4) return;
      pressed.moved = true;
      clearTimeout(patience);
      const u = pressed.under;
      if (!hand && u?.on === 'plug') {
        const wire = { ...wires.get(u.id)! };
        wire[u.side] = at;
        hand = { type: 'cable', id: u.id, wire, side: u.side, at, fresh: false, target: null, taps: { ...tapsOf(mirror.patch.cables[u.id]), [u.side]: undefined }, was: wires.get(u.id)!, pulled: pullOut(u.id, u.side, at) };
      } else if (!hand && u?.on === 'socket') {
        const side: Side = u.socket.output ? 'to' : 'from';
        const wire = { from: { jack: u.jack }, to: { jack: u.jack } } as Wire;
        wire[side] = at;
        hand = { type: 'cable', id: newId('c'), wire, side, at, fresh: true, target: null };
      } else if (!hand && u?.on === 'cable') {
        // Another cable from the same output, as if this one had a branch.
        const wire = wires.get(u.id);
        if (wire && 'jack' in wire.from && !isNet(wire)) hand = { type: 'cable', id: newId('c'), wire: { from: wire.from, to: at }, side: 'to', at, fresh: true, target: null, taps: { from: { of: u.id, at: tapPlace(u.id, 'from', bench(pressed.at)) } } };
      }
    }
    if (!hand) return;
    if (hand.type === 'pan') {
      filled = false;
      view.x -= (mouse.x - hand.last.x) / view.scale;
      view.y -= (mouse.y - hand.last.y) / view.scale;
      hand.last = mouse;
      canvas.style.cursor = 'grabbing';
      if (view.scale >= LARGE) touch('words');
      touch();
    } else if (hand.type === 'tilt') {
      tiltTo(reached + (hand.last.y - mouse.y) * LEAN.pixel);
      hand.last = mouse;
      canvas.style.cursor = 'ns-resize';
    } else if (hand.type === 'box') {
      hand.to = at;
      const { before } = hand;
      const f = frameOf(hand);
      choose([...before, ...list.filter((p) => !p.of && p.x < f.x + f.w && p.x + p.w > f.x && p.y < f.y + f.h && p.y + p.h > f.y).map((p) => p.id)]);
    } else if (hand.type === 'gear') {
      // A module turns when it leaves its jack, so it hangs by its middle.
      const off = isPack(hand.piece) ? { x: lying.w / 2, y: lying.h / 2 } : hand.off;
      hand.piece = { ...hand.piece, x: at.x - off.x, y: at.y - off.y };
      if (isPack(hand.piece) && hand.piece.pack!.way && !hand.pulled) hand.pulled = pullModule(hand.piece);
      if (isPack(hand.piece)) hand.into = inBay(e) ? null : packJack({ ...hand.piece, ...lying }, hand.piece.id);
      give(inBay(e) ? hand.piece : null);
      const tab = isPack(hand.piece) ? undefined : shelf.at(e.clientX, e.clientY);
      hand.tab = tab === floor.id ? undefined : tab;
      shelf.aim(hand.tab);
      if ((e.altKey || e.ctrlKey) && !hand.closed && !isPack(hand.piece)) takeOff(hand, e.altKey);
      rack = onRack() !== e.shiftKey;
      hand.split = hand.tab !== undefined || hand.rest.length || returning || e.shiftKey ? null : splitAt(hand.piece, hand.closed);
      part(hand.tab !== undefined || returning ? null : hand.piece, inHand().slice(1));
      touch('gear', 'cables');
    } else if (hand.type === 'value') {
      turnTo(hand, mouse, e.shiftKey);
    } else if (hand.type === 'keys') {
      const u = under(at);
      if (u?.on === 'control' && u.piece.id === hand.piece) strike(u, at);
    } else if (hand.type === 'sway') {
      const { reach, travel } = slid({ reach: hand.reach, travel: (hand.amount + 1) / 2 }, (hand.last.y - mouse.y) / SWAY, e.shiftKey, 0.5, SWAY, true);
      Object.assign(hand, { reach, amount: travel * 2 - 1 });
      hand.last = mouse;
      mirror.hold([{ edit: 'setAmount', id: hand.id, amount: Math.round(hand.amount * 1000) / 1000 }]);
    } else if (hand.type === 'grip' && hand.held.draws) {
      draws(hand, at, e.shiftKey);
    } else if (hand.type === 'grip') {
      const { held, last } = hand;
      const long = held.h * view.scale;
      hand.x += ((mouse.x - last.x) / view.scale / held.w) * (e.shiftKey ? SLOW : 1);
      const { reach, travel } = slid({ reach: hand.reach, travel: hand.y }, (last.y - mouse.y) / long, e.shiftKey, held.grip.zero?.(hand.x) ?? null, long, false);
      Object.assign(hand, { reach, y: travel });
      hand.last = mouse;
      mirror.hold(held.edits(hand.x, hand.y));
    } else if (hand.type === 'cable') {
      hand.at = at;
      hand.wire = { ...hand.wire, [hand.side]: at };
      hand.target = jackNear(at, hand.side);
      if (hand.taps) delete hand.taps[hand.side];
      hand.along = hand.target ? null : joining(hand);
      if (hand.along) {
        hand.target = (wires.get(hand.along)![hand.side] as { jack: string }).jack;
        hand.taps = { ...hand.taps, [hand.side]: { of: hand.along, at: tapPlace(hand.along, hand.side, at) } };
      }
      touch('cables');
    }
  });
  const pulling = (edits: Edit[]): Pulled => ({ from: { patch: mirror.patch }, lifted: mirror.lift(edits) });
  /** The sound stops when a plug leaves its jack, not when it is put down. A cable with its other end loose carries none anyway. */
  function pullOut(id: string, side: Side, at: Point): Pulled | undefined {
    const wire = wires.get(id)!;
    if (isNet(wire)) return pulling(pull(mirror, strands(mirror, id)));
    const c = mirror.patch.cables[id];
    if (!c || !('jack' in wire.from) || !('jack' in wire.to)) return undefined;
    return pulling([{ edit: 'replug', id, from: c.from, to: c.to, [side]: settle(at, []) }]);
  }
  const pullModule = (p: Piece): Pulled => pulling(plugPack(mirror, p.id, settle({ x: Math.round(p.x), y: Math.round(p.y) }, []) as Loose, false));
  /** A module that is not on a jack lies across. */
  const lying = { w: PACK.long, h: PACK.wide };
  const isMidi = (jack: string) => isMidiJack(mirror, jack);
  function jackNear(p: Point, side: Side): string | null {
    let best: string | null = null;
    const wire = hand?.type === 'cable' ? hand.wire : null;
    const net = !!wire && isNet(wire);
    const far = wire?.[other(side)];
    // The network goes between a mixer and apps.
    const mixer = net && !!far && 'jack' in far && sockets.get(far.jack)?.piece.kind === 'mixer';
    // MIDI only goes into MIDI.
    const from = far && 'jack' in far ? isMidi(far.jack) : null;
    const near = Math.max(46, 26 / view.scale);
    let least = near;
    for (const [jack, { piece, socket }] of sockets) {
      if (socket.output !== (side === 'from') || !!socket.net !== net || (net && (piece.kind === 'mixer') === mixer)) continue;
      if (from !== null && isMidi(jack) !== from) continue;
      const d = Math.hypot(p.x - piece.x - socket.x - socket.dx * 14, p.y - piece.y - socket.y - socket.dy * 14);
      // Jacks in a face stand close together.
      if (d < least && (!socket.front || d < near / 2) && !cvOf(jack)) [best, least] = [jack, d];
    }
    const c = side === 'to' && !net && !from ? controlAt(p) : null;
    return c && c.d < least ? c.jack : best;
  }
  /** Where on a cable a Y has room: not on its plugs, and not on another Y. */
  function tapPlace(id: string, side: Side, p: Point): number {
    const path = shapeOf(id);
    const others = [...wires.keys()].flatMap((q) => [tapAt(q, 'from'), tapAt(q, 'to')]).flatMap((t) => (t?.of === id ? [t.at] : []));
    return besides(path, p, others, side);
  }
  /** The cable that the plug in the hand is held over. The plug then goes into the same jack as that one. */
  function joining({ id: own, wire, side, at }: Extract<Hand, { type: 'cable' }>): string | null {
    if (isNet(wire)) return null;
    const far = wire[other(side)];
    return cableNear(at, Math.max(14, 10 / view.scale), (id) => {
      const w = wires.get(id)!;
      // One that begins where this one does would only lead to where that goes already.
      return id !== own && !isNet(w) && 'jack' in w[side] && !('jack' in far && isIn(w[other(side)], far.jack));
    });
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
  /** One of the further fingers is gone. */
  function raised(id: number, done: boolean): boolean {
    if (pinch?.id === id) {
      pinch = null;
      if (hand?.type === 'pan') hand.last = mouse;
      return true;
    }
    const finger = fingers.get(id);
    if (!finger) return false;
    fingers.delete(id);
    if (finger.hand.type === 'value') void mirror.release();
    else if (done) finger.hand.go();
    touch('gear', 'marks');
    return true;
  }
  on('pointerup', (e) => {
    if (raised(e.pointerId, true) || !pressed || e.pointerId !== pressed.id) return;
    clearTimeout(patience);
    pinch = null;
    const { moved, under: u, shut } = pressed;
    let pull: string | null = null;
    const h = hand;
    hands.release('mouse');
    pressed = hand = null;
    if (!(moved && h?.type === 'gear' && !returning && h.tab === undefined)) part(null);
    if (!moved) {
      if ((h?.type === 'pan' || h?.type === 'tilt') && h.button === 2) menu(u);
      else if (h?.type === 'press') h.go();
      else if (e.shiftKey && e.button === 0 && u?.on === 'gear') {
        const ids = new Set(chosen().map((p) => p.id));
        if (!ids.delete(u.piece.id)) ids.add(u.piece.id);
        choose(ids);
      } else if (h?.type !== 'value' && h?.type !== 'sway' && h?.type !== 'grip' && h?.type !== 'pan' && h?.type !== 'tilt' && !(e.shiftKey && !u)) many = new Set();
      if (h?.type !== 'value' && h?.type !== 'sway' && h?.type !== 'grip' && h?.type !== 'pan' && h?.type !== 'press' && !e.shiftKey) picked = !u || same(u, picked) || u.on === 'control' || u.on === 'grip' || u.on === 'socket' ? null : u.on === 'plug' ? { on: 'cable', id: u.id } : u;
      // A click on a control that CV moves, or on the plug or the name of that CV, opens what it does. A second one closes it, as does a double click.
      const at = e.button || e.shiftKey ? null : !h && u?.on === 'plug' ? placeOf(wires.get(u.id)?.[u.side]) : h?.type === 'value' || h?.type === 'sway' ? movedAt(u) : !u || u.on === 'cable' ? cvNameAt(bench(mouse)) : null;
      // Without room for its tray, that comes out first, over what stands there.
      const tray = at && sockets.get(cvJack(at));
      if (!only && tray && !tray.piece.of && tray.cv) pull = tray.cv.piece.id;
      else if (at && cvJack(at) !== shut) swayPanel(at);
      const there = bench(mouse);
      if (!list.some((q) => q.of && q.of.id === out && there.x > q.x && there.x < q.x + q.w && there.y > q.y && there.y < q.y + q.h)) out = pull;
      if (h?.type === 'gear' && isPack(h.piece) && !e.shiftKey) {
        picked = u;
        packPanel(h.piece.id);
      }
    } else if (h?.type === 'gear' && returning) removeAll([h.piece, ...h.rest.map((q) => q.piece)], h.pulled);
    else if (h?.type === 'gear' && h.tab !== undefined) {
      const to = h.tab;
      const ids = new Set([h.piece, ...h.rest.map((q) => q.piece)].map((q) => q.id));
      void (async () => {
        // It may have been pulled out of its cables on the way.
        if (h.pulled) await mirror.finish(h.pulled.lifted, []);
        survey();
        await moveTo(list.filter((q) => ids.has(q.id)), to);
      })();
    } else if (h?.type === 'gear' && isPack(h.piece)) void plugModule(h.piece.id, h.into ? { jack: h.into } : bare(h.piece), h.pulled);
    else if (h?.type === 'gear') {
      rack = onRack() !== e.shiftKey;
      void drop(h.piece, h.rest, e.shiftKey ? null : h.split, h.pulled);
      rack = onRack();
    }
    else if (h?.type === 'cable') void plugIn(h);
    if (h?.type === 'value' || (h?.type === 'grip' && h.held.draws) || (h && (h.type === 'grip' || h.type === 'sway') && moved)) void mirror.release();
    give(null);
    shelf.aim(undefined);
    hover = null;
    touch('gear', 'cables', 'marks');
  });
  function cancel(): void {
    const h = hand;
    clearTimeout(patience);
    pinch = null;
    hands.release('mouse');
    pressed = hand = null;
    give(null);
    part(null);
    shelf.aim(undefined);
    if (h?.type === 'value' || h?.type === 'grip' || h?.type === 'sway') {
      mirror.hold(h.was);
      void mirror.release();
    }
    if (h?.type === 'cable' && h.pulled && h.was) void restore(h.id, h.was, h.pulled);
    if (h?.type === 'gear' && h.pulled) void mirror.putBack(h.pulled.lifted);
    touch('gear', 'cables', 'marks');
  }
  /** Shows a cable where it was, until the core has put it back there. */
  async function restore(id: string, was: Wire, pulled: Pulled): Promise<void> {
    rewired.set(id, was);
    await mirror.putBack(pulled.lifted);
    if (rewired.get(id) === was) rewired.delete(id);
    touch('cables', 'gear');
  }
  const hands = handsOf(mirror);
  /** A key of a Keyboard is pressed at this place. */
  function strike({ piece: p, id }: { piece: Piece; id: string }, at: Point): void {
    const action = p.actions.get(id);
    if (action?.does !== 'play') return;
    hands.press('mouse', action.block, action.key, force(p, id, at.y + up(p, at.x - p.x, at.y - p.y)));
    touch('gear');
  }
  // Before all shortcuts, and wherever the focus is, but not where somebody writes.
  window.addEventListener('keydown', (e) => {
    if (!canvas.isConnected || !hands.type(e)) return;
    e.preventDefault();
    e.stopPropagation();
    touch('gear');
  }, { signal, capture: true });
  window.addEventListener('keyup', (e) => void (hands.release(e.code) && touch('gear')), { signal, capture: true });
  window.addEventListener('blur', () => void (hands.releaseAll() && touch('gear')), { signal });
  on('pointercancel', (e) => void (raised(e.pointerId, false) || cancel()));
  on('pointerleave', () => {
    over = false;
    if (view.lean) touch();
    if (hover && !pressed) {
      hover = null;
      touch('marks');
    }
  });
  async function drop(p: Piece, rest: Extract<Hand, { type: 'gear' }>['rest'] = [], split: Split | null = null, pulled?: Pulled): Promise<void> {
    const along = rest.map(({ piece, by }) => ({ ...piece, x: p.x + by.x, y: p.y + by.y }));
    const open = gapFor(p, p.x, p.y, along);
    const at = open?.at ?? free(p, p.x, p.y, ROOM, along);
    const others = stay(open);
    const to: [Piece, Point][] = [[p, at], ...rest.map(({ piece, by }): [Piece, Point] => [piece, { x: at.x + by.x, y: at.y + by.y }])];
    for (const [q, there] of to) isPack(q) ? landing.set(q.id, there) : moving.set(q.id, there);
    touch('gear', 'cables');
    const moves = to.flatMap(([q, there]) => (isPack(q) ? plugPack(mirror, q.id, settle(there, []) as Loose, false) : q.blocks.map((id): Edit => ({ edit: 'moveBlock', id, at: there })))).concat(others.edits);
    const into = split ? insert(mirror, split.id, split.way) : [];
    const told = into.length ? splitText(split!) : '';
    // If the core refuses the cables, the block still goes there.
    if (!(await mirror.finish(pulled?.lifted, [...moves, ...into]))) into.length && (await mirror.edit(moves));
    else if (told) chrome.say(told);
    for (const [q, there] of to) for (const m of [moving, landing]) if (m.get(q.id) === there) m.delete(q.id);
    others.done();
    touch('gear', 'cables');
  }
  /** Pulls what is in the hand out of its cables. The sound changes at once. */
  function takeOff(h: Extract<Hand, { type: 'gear' }>, join: boolean): void {
    const { edits, joined } = extract(mirror, [h.piece, ...h.rest.map((q) => q.piece)].flatMap((p) => p.blocks), join);
    if (!edits.length) return;
    h.closed = joined;
    h.pulled = pulling(edits);
  }
  /** The cable that runs through the middle of a piece which could go into it. */
  function splitAt(p: Piece, but: string[] = [], b = p.blocks.length === 1 ? mirror.patch.blocks[p.blocks[0]!] : undefined): Split | null {
    const way = b && !isPack(p) && throughOf(mirror, p.blocks[0]!, b);
    if (!way) return null;
    const id = cableNear(middleOf(p), reachOf(p), (id) => {
      const wire = wires.get(id)!;
      const c = mirror.patch.cables[id];
      const own = c && [c.from, c.to].some((s) => 'block' in s && s.block === p.blocks[0]);
      return !own && !but.includes(id) && !isNet(wire) && 'jack' in wire.from && 'jack' in wire.to && carries(mirror, c) === way.signal;
    });
    return id ? { id, way } : null;
  }
  function splitText({ id }: Split): string {
    const c = mirror.patch.cables[id];
    const name = (s: Source | Target | undefined) => (s && 'block' in s ? mirror.patch.blocks[s.block]?.name : '') ?? '';
    return `Put into the cable from ${name(c?.from)} to ${name(c?.to)}. Hold Shift to lay it over a cable instead.`;
  }
  /** What the core calls this place. Plugging into a jack that nothing used yet makes its portal inside, with one edit `more`. */
  function settle(s: Spot, more: Edit[]): Jack | Loose {
    if (!('jack' in s)) return { loose: { x: s.x, y: s.y }, ...(floor.id ? { within: floor.id } : {}) };
    // A parameter only takes what comes in, so it is never asked for as a `Source`.
    const at = cvOf(s.jack);
    if (at) return at as unknown as Jack;
    const dark = darkJack(mirror, s.jack);
    const block = dark && freshPortal(mirror, dark.unit, dark.kind, dark.port);
    if (!dark || !block) return { block: s.jack.slice(0, s.jack.indexOf(':')), port: s.jack.slice(s.jack.indexOf(':') + 1) };
    const id = newId('b');
    more.push({ edit: 'addBlock', id, block: { ...block, at: portalPlace(mirror, dark.unit, dark.kind) } });
    return { block: dark.unit, port: id };
  }
  /** Plugs in a network cable, or pulls it. It does not lie about loose. */
  async function network(h: Extract<Hand, { type: 'cable' }>): Promise<void> {
    if (!h.target) return void (h.pulled && (await mirror.finish(h.pulled.lifted, [])));
    const wire: Wire = { ...h.wire, [h.side]: { jack: h.target } };
    const ends = [wire.from, wire.to].map((s) => ('jack' in s ? s.jack.slice(0, s.jack.lastIndexOf(':')) : ''));
    const [unit, mixer] = mirror.patch.blocks[ends[1]!]?.kind === 'mixer' ? ends : ends.reverse();
    if (h.pulled) {
      const back = h.id === `net ${unit} ${mixer}`;
      if (back) await restore(h.id, h.was!, h.pulled);
      // What it leaves has to be gone here before it goes elsewhere.
      else await h.pulled.lifted;
    }
    const way = overNetwork(mirror, channelsIn(mirror, unit!), mixer!, new Set());
    if (!way) {
      chrome.say(mirror.patch.blocks[unit!]?.kind === 'app-out' ? 'This mixer has no room for so many mixes.' : 'This mixer has no room for so many channels.');
      return h.pulled && h.id !== `net ${unit} ${mixer}` ? restore(h.id, h.was!, h.pulled) : undefined;
    }
    // In the same two jacks as before, it only takes along what was not there yet.
    const moved = h.pulled && h.id !== `net ${unit} ${mixer}` ? h.pulled.lifted : null;
    if (!way.edits.length && !moved) return h.fresh ? chrome.say('These two are already connected.') : undefined;
    if (!h.fresh) rewired.set(h.id, wire);
    await mirror.finish(moved, [...way.edits, ...makeWay(mixer!, [[mixer!, way.then]])]);
    if (rewired.get(h.id) === wire) rewired.delete(h.id);
    touch('cables', 'gear');
  }
  async function plugIn(h: Extract<Hand, { type: 'cable' }>): Promise<void> {
    if (isNet(h.wire)) return network(h);
    // A cable joins two jacks. Without the second there is none.
    if (!h.target) return h.fresh ? undefined : unplug(h);
    const wire: Wire = { ...h.wire, [h.side]: { jack: h.target } };
    const ways = (w: Wire) => JSON.stringify([w.from, w.to]);
    if (h.was && ways(h.was) === ways(wire)) return h.pulled && restore(h.id, h.was, h.pulled);
    if ([...wires].some(([id, w]) => id !== h.id && ways(w) === ways(wire))) {
      chrome.say('These two are already connected.');
      return h.pulled && restore(h.id, h.was!, h.pulled);
    }
    const more: Edit[] = [];
    const ends = { from: settle(wire.from, more), to: settle(wire.to, more) };
    const staying = [ends.from, ends.to].flatMap((e) => ('port' in e && e.port ? [e.port] : []));
    const into = placeOf(wire.to);
    // The usual amount for what gets CV for the first time. A cable that had one keeps it.
    const amount = into && mirror.patch.cables[h.id]?.amount === undefined ? amountFor(mirror, into) : undefined;
    const sets: Edit[] = amount !== undefined && !h.fresh ? [{ edit: 'setAmount', id: h.id, amount }] : [];
    // Where it hangs on another cable is only for the eye. To the sound every cable goes from jack to jack.
    const taps = Object.fromEntries(Object.entries(h.taps ?? {}).filter(([, t]) => t)) as Taps;
    const before = mirror.patch.cables[h.id];
    const look = { ...(before?.look as object | undefined), taps };
    const plugs: Edit[] = h.fresh
      ? [{ edit: 'addCable', id: h.id, cable: { ...ends, ...(amount !== undefined ? { amount } : {}), ...(Object.keys(taps).length ? { look: { taps } } : {}) } }]
      : before && (Object.keys(taps).length || tapsOf(before))
        ? [{ edit: 'removeCable', id: h.id }, { edit: 'addCable', id: h.id, cable: { ...before, ...ends, look } }]
        : [{ edit: 'replug', id: h.id, ...ends }];
    rewired.set(h.id, wire);
    const mixes = !into && [...wires].some(([id, w]) => id !== h.id && 'jack' in wire.to && isIn(w.to, wire.to.jack));
    const done = await mirror.finish(h.pulled?.lifted, [...more, ...plugs, ...sets, ...(h.fresh ? [] : idle(h.pulled?.from ?? mirror, [h.id], staying))]);
    if (done && into && h.side === 'to') {
      // All of it is in the tray, if that has room.
      survey();
      if (!sockets.get(cvJack(into))?.piece.of) swayPanel(into);
      const control = controlFor(mirror, list, into);
      const action = control?.control && control.piece.actions.get(control.control.id);
      if (action && action.does === 'param' && action.also?.length) chrome.say(`This knob turns several things. The cable moves only ${placeText(mirror, into)}.`);
    }
    if (done && mixes) chrome.say('Mixed with what is in this jack already.');
    if (rewired.get(h.id) === wire) rewired.delete(h.id);
    touch('cables', 'gear');
  }
  /** Ends a cable whose plug was let go away from any jack. */
  async function unplug({ id, pulled }: Extract<Hand, { type: 'cable' }>): Promise<void> {
    if (picked?.on === 'cable' && picked.id === id) picked = null;
    dropped.add(id);
    await mirror.finish(pulled?.lifted, [{ edit: 'removeCable', id }, ...idle(pulled?.from ?? mirror, [id])]);
    dropped.delete(id);
    touch('cables', 'gear');
  }
  /** The parameter that a cable ends at. */
  const placeOf = (s: Spot | undefined): Place | null => (s && 'jack' in s ? cvOf(s.jack) : null);
  /** What moves a control, how far, and its limits, beside the pointer. */
  function swayPanel(at: Place): void {
    const where = { ...mouse };
    const show = () => {
      const parts = cvPanel(mirror, at, () => chrome.open && show());
      if (parts) chrome.panel(where.x + 34, where.y - 60, () => (swaying = null), ...parts);
      else return chrome.hide();
      swaying = cvJack(at);
    };
    show();
  }
  /** What that panel is about while it is open. */
  let swaying: string | null = null;
  /** The parameter of this control that CV moves, if there is one. */
  function movedAt(u: Under | null): Place | null {
    const action = u?.on === 'control' ? u.piece.actions.get(u.id) : undefined;
    return action?.does === 'param' ? ([action, ...(action.also ?? [])].find((q) => cvInto(mirror, q).length) ?? null) : null;
  }
  /** The parameter whose name stands here beside its CV, before the lower edge of its gear. */
  function cvNameAt(at: Point): Place | null {
    for (const { piece: p, socket: s, cv } of sockets.values()) {
      if (cv && s.tab && onName(targetName(mirror, cv), s.x, p.h, { x: at.x - p.x, y: at.y - p.y })) return cv;
    }
    return null;
  }
  /** Which controls of a MIDI controller turn a control. Without one, it waits for something to be moved. */
  function controllerPanel(action: Extract<Action, { does: 'param' }>): void {
    const all: Place[] = [action, ...(action.also ?? [])].map(({ block, param }) => ({ block, param }));
    const where = { ...mouse };
    let [learning, redraws] = [false, false];
    const learn = (on: boolean) => {
      learning = on;
      void mirror.learn(on ? heard : null);
    };
    const heard: Hear = (control, value) => {
      // A key that comes up is the end of what was before.
      if (!learning || (control.sends.type === 'note' && !value)) return;
      learn(false);
      const edits = bind(mirror, all, control, value);
      void (edits.length ? mirror.edit(edits) : Promise.resolve()).then(() => relearn && show());
    };
    const show = () => {
      const parts = learnPanel(mirror, all, learning, () => (learn(true), show()), () => chrome.open && relearn && show());
      redraws = true;
      if (parts) chrome.panel(where.x + 34, where.y - 60, closed, ...parts);
      else chrome.hide();
      redraws = false;
      relearn = parts && (() => learning && show());
    };
    const closed = () => {
      if (redraws) return;
      relearn = null;
      if (learning) learn(false);
    };
    learn(!bindingsOf(mirror, all[0]!).length);
    show();
  }
  /** Exact values, and the way back to the usual one. */
  function adjust(p: Piece, id: string): Item[] {
    const action = p.actions.get(id);
    const b = mirror.patch.blocks[p.blocks[0]!];
    if (action?.does !== 'param') return b && p.kind === 'mixer' ? mixerMenu(mirror, p.blocks[0]!, b, id) : [];
    const c = p.controls.find((q) => q.id === id);
    const target = mirror.patch.blocks[action.block];
    if (!c || !target || (c.type !== 'knob' && c.type !== 'fader')) return [];
    const { spec, block, param } = action;
    // What else hangs on this knob goes along, as when it is turned.
    const set = (value: number | null) => void mirror.edit(value === null ? [action, ...(action.also ?? [])].map((q) => ({ edit: 'setParam', id: q.block, param: q.param, value })) : [{ edit: 'setParam', id: block, param, value }, ...turned(action, toTravel(spec, value)).slice(1)]);
    const now = say(spec, valueOf(target, param, spec));
    const at = { x: mouse.x - 55, y: mouse.y - 15, w: 110, h: 30 };
    const type = () => chrome.rename(now, at, null, (text) => {
      const value = typed(spec, text, now);
      if (value === null) chrome.say(`${text} is no value for ${spec.title}.`);
      else set(value === spec.default ? null : value);
    }, spec.title);
    const units: Item[] = spec.unit === 'decibels' ? [{ text: inVolts() ? 'Show levels in dB' : 'Show levels in volts and percent', go: () => setVolts(!inVolts()) }] : [];
    return [...units, { text: `${spec.title}: type a value`, go: type }, ...(valueOf(target, param, spec) === spec.default ? [] : [{ text: `Back to ${say(spec, spec.default)}`, go: () => set(null) }])];
  }
  /** A jack on a unit's back answers for the unit: its name and what it carries are chosen there. */
  const behindJack = (u: Under | null): Under | null => {
    const owner = u?.on === 'socket' ? sockets.get(u.jack)?.piece : undefined;
    return owner && isUnit(owner.kind) ? { on: 'gear', piece: owner } : u;
  };
  function menu(what: Under | null): void {
    const tray = what?.on === 'control' ? what.piece.trays?.get(what.id) : undefined;
    if (tray) return swayPanel(tray);
    const taken = what?.on === 'grip' ? ({ on: 'gear', piece: what.piece } as const) : what;
    const u = behindJack(taken);
    if (only) return onlyMenu(taken);
    const items: Item[] = what?.on === 'grip' ? (holdOf(what)?.menu?.() ?? []).map(({ text, edits }) => ({ text, go: () => void mirror.edit(edits) })) : [];
    if (u?.on === 'gear' && isPack(u.piece) && !many.has(u.piece.id)) {
      const { id } = u.piece;
      const into = mirror.patch.cables[id]?.to;
      return chrome.menu([{ text: 'Channel…', go: () => packPanel(id) }, ...(into && 'param' in into ? [{ text: 'How far it moves…', go: () => swayPanel(into) }] : []), { text: 'Remove module', go: () => removeAll([u.piece]) }], mouse.x, mouse.y);
    }
    const spot = what?.on === 'plug' ? wires.get(what.id)?.[what.side] : what?.on === 'socket' ? what : null;
    const jack = spot && 'jack' in spot ? spot.jack : null;
    const pack = jack && sockets.get(jack)?.pack;
    // Under a plug that stands on it, a module in a face can hardly be clicked.
    if (pack) items.push({ text: 'Wireless channel…', go: () => packPanel(pack) });
    if (jack && channelsOnAir(mirror) && !pack && !sockets.get(jack)?.socket.net) items.push({ text: 'Plug in a wireless module', go: () => void plugModule(newId('w'), { jack }) });
    const moves = u?.on === 'cable' || u?.on === 'plug' ? placeOf(wires.get(u.id)?.to) : null;
    if (moves) items.push({ text: 'How far it moves…', go: () => swayPanel(moves) });
    if (u?.on === 'cable' || u?.on === 'plug') items.push({ text: 'Remove cable', go: () => remove({ on: 'cable', id: u.id }) });
    if (what?.on === 'plug' && jack && !sockets.get(jack)?.socket.net) items.push({ text: 'Another cable from this jack', go: () => another(jack) });
    const elsewhere = (those: Piece[]): Item[] =>
      those.some((p) => isPortal(p.kind)) ? [] : [...workspaces(mirror).filter((w) => w.id !== floor.id).map((w) => ({ text: `Move to ${w.name}`, go: () => void moveTo(those, w.id) })), { text: 'Move to a new workspace', go: () => void moveToNew(those) }];
    if (u?.on === 'gear' && many.has(u.piece.id)) {
      const those = chosen();
      if (isApp(those[0]!.kind) && those.every((p) => p.kind === those[0]!.kind)) items.push({ text: `Combine ${those.length} ${KINDS[those[0]!.kind]!.title}s into one`, go: () => void combineAll(those) });
      items.push({ text: `Copy ${those.length} blocks`, go: () => copy(those) }, { text: `Duplicate ${those.length} blocks`, go: () => duplicate(those) }, ...elsewhere(those), { text: `Remove ${those.length} blocks`, go: () => removeAll(those) });
    } else if (u?.on === 'gear' || u?.on === 'control') {
      const p = u.piece;
      const here = bench(mouse);
      const word = u.on === 'control' && p.names.get(u.id) ? u.id : named(p, here);
      const key = word?.startsWith('scene ') && !scenesOf(mirror.patch.blocks[p.blocks[0]!]!)[+word.slice(6) - 1] ? null : word;
      const action = u.on === 'control' ? p.actions.get(u.id) : undefined;
      if (isUnit(p.kind)) {
        items.push({ text: 'Go inside', go: () => go(p.id) });
        const control = u.on === 'control' && mirror.patch.blocks[p.id] && placesOf(mirror.patch.blocks[p.id]!).find((q) => q.key === u.id);
        if (control) items.push({ text: `Choose what ${control.title} controls`, go: () => tiePanel(p.id, control.key) });
        for (const skin of SKINS.values()) if (skin !== skinOf(mirror.patch.blocks[p.id])) items.push({ text: `Change its body to ${skin.title}`, go: () => dressUp(p, skin) });
      }
      const own = mirror.patch.blocks[p.blocks[0]!];
      for (const body of BODIES[p.kind] ?? []) if (own && body !== bodyOf(own)) items.push({ text: `Change to a ${body.title}`, go: () => rebody(p, own, body) });
      const unit = unitAt(mirror, floor.id);
      if (action?.does === 'param' && unit && !isUnit(p.kind)) {
        const about = { block: action.block, param: action.param, steps: action.spec.unit === 'switch' };
        items.push({ text: `Put on ${mirror.patch.blocks[unit]?.name}`, go: () => tiesPanel(unit, about) });
      }
      const sways = movedAt(u);
      if (sways) items.unshift({ text: 'What moves it…', go: () => swayPanel(sways) });
      else if (action?.does === 'param') items.push({ text: 'Move it with CV…', go: () => swayPanel(action) });
      if (action?.does === 'param') items.push({ text: bindingsOf(mirror, action).length ? 'MIDI controller…' : 'Turn it with a MIDI controller…', go: () => controllerPanel(action) });
      if (action?.does === 'param' && channelsOnAir(mirror) && !sockets.get(cvJack(action))?.pack) items.push({ text: 'Plug in a wireless module', go: () => void plugModule(newId('w'), { jack: cvJack(action) }) });
      if (u.on === 'control') items.push(...adjust(p, u.id));
      if (key) items.push({ text: 'Rename', go: () => rename(p.id, key, here) });
      if (hasSettings(mirror.patch.blocks[p.blocks[0]!])) items.push({ text: p.kind === 'mixer' ? 'Channels and mixes…' : isHardware(p.kind) ? 'Jacks…' : isApp(p.kind) ? 'Channels…' : 'Settings…', go: () => setUp(p) });
      const alike = isApp(p.kind) ? list.filter((q) => q.kind === p.kind && q !== carried) : [];
      if (alike.length > 1) items.push({ text: `Combine all ${alike.length} ${KINDS[p.kind]!.title}s into one`, go: () => void combineAll(alike) });
      const portal = isUnit(p.kind) ? key : p.id;
      const port = portal ? mirror.patch.blocks[portal] : undefined;
      if (portal && port && isPortal(port.kind)) {
        const cv = signalOf(port) === 'cv';
        items.push({ text: cv ? 'Use for audio' : 'Use for CV', go: () => void mirror.edit([{ edit: 'setLook', id: portal, look: { ...(port.look as object | undefined), signal: cv ? 'audio' : 'cv' } }]) });
      }
      if (key && key !== 'title' && hasRows(p.kind) && p.blocks.length > 1) {
        if (isApp(p.kind)) items.push({ text: `Take ${mirror.patch.blocks[key]?.name} out`, go: () => void takeOut(p, key) });
        items.push({ text: `Remove ${mirror.patch.blocks[key]?.name}`, go: () => void mirror.edit([{ edit: 'removeBlock', id: key }]) });
      }
      if (key && p.kind === 'mixer' && mirror.patch.blocks[p.blocks[0]!]?.strips?.some((s) => s.id === key)) items.push({ text: 'Remove this channel', go: () => void mirror.edit([{ edit: 'removeStrip', id: p.blocks[0]!, strip: key }]) });
      if (around?.apart && p.kind === 'mixer') items.push({ text: 'Open in its own window', go: () => around.apart!(p.blocks[0]!) });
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
      const [closing, loosening] = [true, false].map((join) => extract(mirror, p.blocks, join).edits) as [Edit[], Edit[]];
      if (closing.length) items.push({ text: 'Take out, and join its cables', go: () => void mirror.edit(closing) });
      if (loosening.length) items.push({ text: 'Unplug', go: () => void mirror.edit(loosening) });
      items.push({ text: 'Copy', go: () => copy([p]) }, { text: 'Duplicate', go: () => duplicate([p]) }, ...elsewhere([p]));
      const name = p.names.has('title') ? titleOf(mirror.patch.blocks[p.blocks[0]!]!) : mirror.patch.blocks[p.blocks[0]!]?.name;
      items.push({ text: `Remove ${name}`, go: () => remove({ on: 'gear', piece: p }) });
    }
    if (!u && copied) items.push({ text: 'Paste', go: () => void paste() });
    const lost = u ? [] : [...wires].flatMap(([id, w]) => ('jack' in w.from && 'jack' in w.to ? [] : [id]));
    if (lost.length) items.push({ text: lost.length > 1 ? `Remove ${lost.length} loose cables` : 'Remove the loose cable', go: () => void mirror.edit([...pull(mirror, lost), ...idle(mirror, lost)]) });
    chrome.menu(items, mouse.x, mouse.y);
  }
  /** What can be done with a mixer that is alone: all about its channels and controls, and nothing about the bench. */
  function onlyMenu(u: Under | null): void {
    if (u?.on !== 'gear' && u?.on !== 'control') return;
    const { piece: p } = u;
    const id = p.blocks[0]!;
    const b = mirror.patch.blocks[id];
    if (!b) return;
    const here = bench(mouse);
    const word = u.on === 'control' && p.names.get(u.id) ? u.id : named(p, here);
    const key = word?.startsWith('scene ') && !scenesOf(b)[+word.slice(6) - 1] ? null : word;
    const action = u.on === 'control' ? p.actions.get(u.id) : undefined;
    const items: Item[] = [];
    if (action?.does === 'param') {
      if (cvInto(mirror, action).length) items.push({ text: 'What moves it…', go: () => swayPanel(action) });
      items.push({ text: bindingsOf(mirror, action).length ? 'MIDI controller…' : 'Turn it with a MIDI controller…', go: () => controllerPanel(action) });
    }
    if (u.on === 'control') items.push(...adjust(p, u.id));
    if (key) items.push({ text: 'Rename', go: () => rename(p.id, key, here) });
    items.push({ text: 'Channels and mixes…', go: () => setUp(p) });
    if (key && (b.strips?.length ?? 0) > 1 && b.strips!.some((s) => s.id === key)) items.push({ text: 'Remove this channel', go: () => void mirror.edit([{ edit: 'removeStrip', id, strip: key }]) });
    if (u.on === 'gear') items.push(...(only?.more?.() ?? []));
    chrome.menu(items, mouse.x, mouse.y);
  }
  /** A further cable at a jack that has one. It hangs on the pointer until the next click. */
  function another(jack: string): void {
    const side: Side = sockets.get(jack)?.socket.output ? 'to' : 'from';
    const at = bench(mouse);
    const wire = { from: { jack }, to: { jack } } as Wire;
    wire[side] = at;
    hand = { type: 'cable', id: newId('c'), wire, side, at, fresh: true, target: null };
    pressed = { at: mouse, under: null, moved: true, id: pointer };
    canvas.focus();
    touch('cables', 'marks');
  }
  on('contextmenu', (e) => e.preventDefault());
  // Without this the middle button scrolls the page by itself on some systems.
  on('mousedown', (e) => e.button === 1 && e.preventDefault());
  on('dblclick', (e) => {
    const at = bench(here(e));
    survey();
    const u = behindJack(under(at));
    // A name right beside a jack is still a name, though the plug can be pulled there too.
    const on = u?.on === 'gear' || u?.on === 'control' ? u.piece : list.findLast((q) => at.x > q.x && at.x < q.x + q.w && at.y > q.y && at.y < q.y + q.h);
    // Twice on a scene is two times that scene. Its menu renames it.
    const word = on && wordAt(on, at)?.replace(/^scene .*/, '');
    if (on && word) rename(on.id, word, at);
    else if (u?.on === 'grip') {
      const held = holdOf(u);
      // Back to the usual, as with a knob.
      // What the two clicks drew has to be let go of first.
      if (held) void mirror.release().then(() => mirror.edit(held.twice?.() ?? held.now().map((q) => (q.edit === 'setParam' ? { ...q, value: null } : q))));
    } else if (u?.on === 'control') {
      const action = u.piece.actions.get(u.id);
      if (action?.does === 'hold') return void mirror.release().then(() => mirror.edit(action.hold.twice!()));
      const type = control(u)?.type;
      if (action?.does === 'param' && (type === 'knob' || type === 'fader' || type === 'pedal')) void mirror.edit([action, ...(action.also ?? [])].map((q) => ({ edit: 'setParam', id: q.block, param: q.param, value: null })));
    } else if (u?.on === 'gear' && addsAt(u.piece, at)) {
      const edits = addsAt(u.piece, at)!();
      if (edits) void mirror.edit(edits);
      else chrome.say(u.piece.adds!.none);
    } else if (u?.on === 'gear' && u.piece === screenAt(at)) go(u.piece.id);
    else if (u?.on === 'gear') {
      const key = named(u.piece, at);
      if (key) rename(u.piece.id, key);
    } else if (!u && !cvNameAt(at)) fit();
  });
  /** What a double click there adds, if it is such a place. */
  function addsAt(p: Piece, at: Point): (() => Edit[] | null) | null {
    if (!p.adds) return null;
    const { x, y, w, h } = p.adds;
    const [left, top] = [(at.x - p.x - x) / w, (at.y - p.y - y + up(p, x + w / 2, y + h / 2)) / h];
    return left < 0 || left > 1 || top < 0 || top > 1 ? null : () => p.adds!.at(left, 1 - top);
  }
  /** What a press there does, if it is such a place. */
  function playsAt(p: Piece, at: Point): { key: number } | { go(): void } | null {
    if (!p.touches) return null;
    const { x, y, w, h } = p.touches;
    const [left, top] = [(at.x - p.x - x) / w, (at.y - p.y - y + up(p, x + w / 2, y + h / 2)) / h];
    return left < 0 || left > 1 || top < 0 || top > 1 ? null : p.touches.at(left);
  }
  // A sound file goes into the Sampler that it is dropped on, or into a new one.
  on('dragover', (e) => {
    if (only || !e.dataTransfer?.types.includes('Files') || !knows(mirror, SAMPLER)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  on('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (only || !file || !knows(mirror, SAMPLER)) return;
    e.preventDefault();
    const place = { x: e.clientX, y: e.clientY };
    const at = bench(here(e));
    survey();
    const into = list.findLast((q) => q.kind === SAMPLER && at.x > q.x && at.x < q.x + q.w && at.y > q.y && at.y < q.y + q.h);
    if (into) void fill(mirror, into.blocks[0]!, file);
    else void readSound(mirror, file).then((sample) => void (sample && add(SAMPLER, onCanvas(place), { name: unused(mirror, nameOfSample(sample)), config: { sample } })));
  });
  let settling: ReturnType<typeof setTimeout> | undefined;
  function endWheel(): void {
    if (settling === undefined) return;
    clearTimeout(settling);
    settling = undefined;
    void mirror.release();
  }
  /** The wheel over a place on a screen that it turns. One go of it is one undo. */
  function wheelOn(e: WheelEvent): boolean {
    const held = hand?.type === 'grip' ? hand.held : null;
    if (e.ctrlKey || e.altKey || (hand && !held)) return false;
    if (!held) survey();
    const u = held ? null : under(bench(here(e)));
    const wheel = (held ?? (u?.on === 'grip' ? holdOf(u) : undefined))?.wheel;
    if (!wheel) return false;
    const by = -e.deltaY * (e.deltaMode ? 33 : 1) / 400;
    if (held) void mirror.edit(wheel(by));
    else {
      mirror.hold(wheel(by));
      clearTimeout(settling);
      settling = setTimeout(endWheel, 600);
    }
    return true;
  }
  let wheeled = 0;
  let spent = false;
  on(
    'wheel',
    (e) => {
      e.preventDefault();
      const now = performance.now();
      const anew = now - wheeled > 300;
      wheeled = now;
      // What is left of the push that began a trip does not go on at its end.
      if (trip) spent = true;
      else if (anew) spent = false;
      if (spent) return;
      if (wheelOn(e)) return;
      if (e.altKey && !hand && !only) return tiltTo(reached - e.deltaY * (e.deltaMode ? 33 : 1) * LEAN.wheel);
      chrome.hide();
      zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015)), here(e), anew);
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
        // With nothing to end here, it is for the window around it.
        if (only && !hand && !chrome.open) {
          if (!disarm()) return;
          touch('gear', 'words');
          return e.preventDefault();
        }
        if (hand) cancel();
        else if (chrome.open) {
          chrome.hide();
          canvas.focus();
        } else if (hands.typing) {
          hands.listen(null);
          touch('gear', 'words');
        } else if (disarm()) touch('gear', 'words');
        else if (!picked && unitAt(mirror, floor.id)) go(null);
        else {
          picked = null;
          many = new Set();
          touch('marks', 'cables');
        }
      } else if (command && (key === 'z' || key === 'y')) hand || void step(key === 'z' && !e.shiftKey);
      else if (only && key !== 'f' && (key !== 'c' || command)) return;
      else if (command && e.key === 'Tab') {
        const all = workspaces(mirror);
        visit(all[(all.findIndex((w) => w.id === space) + (e.shiftKey ? all.length - 1 : 1)) % all.length]!.id);
      } else if (command && key === 't') void addWorkspace();
      else if (command && key === 's' && !e.altKey && !e.shiftKey) void save();
      else if (command && key === 'o' && !e.altKey && !e.shiftKey) savedMenu();
      else if (command && !e.altKey && /^[1-9]$/.test(e.key)) {
        const to = workspaces(mirror)[+e.key - 1];
        if (to) visit(to.id);
      }
      else if (command && !chrome.open && key === 'c' && chosen().length) copy(chosen());
      else if (command && !chrome.open && key === 'x' && chosen().length) hand || cut(chosen());
      else if (command && !chrome.open && key === 'd') hand || duplicate(chosen());
      else if (command && !chrome.open && key === 'v') void paste();
      // A click on a module opens its panel, which has nothing to type in.
      else if ((e.key === 'Delete' || e.key === 'Backspace') && picked?.on === 'gear' && isPack(picked.piece) && !(e.target instanceof HTMLInputElement)) {
        chrome.hide();
        canvas.focus();
        remove(picked);
      }
      else if (chrome.open || command || e.altKey) return;
      else if (e.key === 'Delete' || e.key === 'Backspace') many.size ? removeAll(chosen()) : remove(picked);
      else if (key === 'a') around ? around.open('library') : chrome.blocks();
      else if (key === 'f') fit();
      else if (key === 't') hand || tiltOver();
      else if (key === 'c') {
        // For the control under the pointer, also when nothing moves it yet.
        if (hand || !over) return;
        survey();
        const u = under(bench(mouse));
        const action = u?.on === 'control' ? u.piece.actions.get(u.id) : undefined;
        const at = movedAt(u) ?? (action?.does === 'param' ? action : u?.on === 'plug' ? placeOf(wires.get(u.id)?.to) : cvNameAt(bench(mouse)));
        if (!at) return;
        swayPanel(at);
      }
      else if (e.key === 'Enter') {
        const unit = [picked, hover].find((u): u is Extract<Under, { piece: Piece }> => !!u && 'piece' in u && isUnit(u.piece.kind));
        if (!unit) return;
        go(unit.piece.id);
      }
      else return;
      e.preventDefault();
    },
    { signal },
  );
  chrome.undo.onclick = () => void step(true);
  chrome.redo.onclick = () => void step(false);
  chrome.fit.onclick = fit;
  chrome.tilt.onclick = () => (tiltOver(), canvas.focus());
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
  const resized = new ResizeObserver(() => (only ? touch('gear', 'words') : touch('words')));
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
      if (only) {
        hand = pressed = hover = null;
        chrome.hide();
        only.id = id;
        stayWith();
        return fit();
      }
      const level = levelOf(id);
      if (level !== floor.id) {
        if (isPlace(mirror.patch.blocks[level ?? '']) || !level) visit(level);
        else change(level);
      }
      pick(id);
      const p = list.find((q) => q.id === id);
      if (!p) return;
      view = { ...view, x: p.x + p.w / 2 - canvas.clientWidth / 2 / view.scale, y: p.y + p.h / 2 - canvas.clientHeight / 2 / view.scale };
      touch('gear', 'cables', 'words');
    },
    setUp: (id) => {
      const p = list.find((q) => q.blocks.includes(id));
      if (!p) return;
      mouse = { x: canvas.clientWidth, y: 48 };
      setUp(p);
    },
    fit,
    get tilted() {
      return !!tilt;
    },
    tilt: () => hand || only || tiltOver(),
    settings: (id) => {
      const s = settings(id);
      if (!s) return null;
      open.add(s);
      return { element: s.element, close: () => void open.delete(s) };
    },
    get level() {
      return floor.id;
    },
    enter: (group) => {
      arrive();
      change(group);
      fit();
    },
    openTab,
    save: () => void save(),
    openSaved,
    saved: () => savedMenu(),
    step: (back) => void step(back),
    levels: (id) => {
      const read = () => {
        const p = list.find((q) => q.id === id);
        return p ? p.meters.map((meter) => ({ meter, rows: rows(p, meter) })) : [];
      };
      if (list.some((q) => q.id === id)) return read();
      // It plays in another workspace.
      const other = floorOf(levelOf(id));
      if (other === floor) return [];
      return through(other, () => {
        if (looked.get(other) !== mirror.patch) survey();
        looked.set(other, mirror.patch);
        return read();
      });
    },
    close,
  };
}
