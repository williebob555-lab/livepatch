import { follow, indexLayout, PROTOCOL, type Answer, type Card, type Catalog, type Command, type Core, type Device, type Edit, type Event, type LevelsLayout, type Patch, type Problem, type Program, type SavedWorkspace, type Settings, type Keyboard, type Shortcut, type Status } from '@livepatch/protocol';
import type { Hear } from './learn.ts';
import { TRAVEL_SECONDS } from './motors.ts';

/** What takes back the pull, once the core has done it. Null when it did not. */
export type Lifted = Promise<Edit[] | null>;
export const newId = (letter: string) => letter + Math.random().toString(36).slice(2, 9);

/** A copy of the core's patch. Values and places change here at once, and in the core a moment later. */
export class Mirror {
  patch: Patch = { format: 'livepatch', version: 0, blocks: {}, cables: {} };
  catalog: Catalog = { kinds: [], wireless: 0 };
  devices: Device[] = [];
  /** Running apps with sockets of their own, such as Ableton. Empty with a core that can't plug into them yet. */
  apps: Device[] = [];
  /** The sound cards. Empty with a core that can't share them out yet. */
  cards: Card[] = [];
  /** Keys that work in every app. None without KDE, or with an older core. */
  shortcuts: Shortcut[] = [];
  /** Everything that plays notes. Empty with a core that hears no MIDI yet. */
  keyboards: Keyboard[] = [];
  /** What a MIDI Out can send to, besides apps. */
  instruments: Keyboard[] = [];
  /** Apps that have played or recorded since the window is open, and which of them are on a call. Null with an older core. */
  programs: Program[] | null = null;
  /** Workspaces that were saved under a name. Null with a core that can't save them yet. */
  saved: SavedWorkspace[] | null = null;
  status: Status | null = null;
  settings: Settings = { rate: null, quantum: null, leave: [], followSound: true };
  up = false;
  levels: Float32Array = new Float32Array(0);
  /** How much of the time that it has the sound takes to work out, 0 to 1, over the last second or so. */
  load = 0;
  private layout: LevelsLayout | null = null;
  /** The channels in each cable. */
  wide = new Map<string, number>();
  private index = indexLayout({ id: 0, cables: [], meters: [], readings: [], params: [], traces: [], swings: false });
  /** The last picture of each block that has one, because there are no new ones while nothing sounds. */
  private traced = new Map<string, Float32Array>();
  private revision = 0;
  private waiting: { revision: number; go: () => void }[] = [];
  private undos: Edit[][] = [];
  private redos: Edit[][] = [];
  /** What a hand is turning or moving, so that the core's echo does not pull it back. */
  private held: { keys: Set<string>; busy: boolean; next: Edit[] | null; undo: Edit[] | null } | null = null;
  private stops: (() => void)[] = [];

  constructor(
    private readonly core: Core,
    private readonly changed: (what: 'patch' | 'values' | 'status' | 'settings' | 'saved') => void,
    private readonly failed: (message: string) => void,
  ) {
  }
  open(): void {
    this.stops = [this.core.onEvent((e) => this.event(e)), this.core.onState((up) => void this.state(up))];
  }
  close(): void {
    for (const stop of this.stops) stop();
  }
  private async state(up: boolean): Promise<void> {
    this.up = up;
    if (up) {
      try {
        const w = await this.core.request({ command: 'hello', protocol: PROTOCOL });
        if (w.answer !== 'welcome') return;
        Object.assign(this, { patch: w.patch, catalog: w.catalog, devices: w.devices, apps: w.apps ?? [], cards: w.cards ?? [], shortcuts: w.shortcuts ?? [], keyboards: w.keyboards ?? [], instruments: w.instruments ?? [], saved: w.saved ?? null, programs: w.programs ?? null, status: w.status, settings: w.settings, revision: w.revision });
        this.undos = [];
        this.redos = [];
        this.arrange(w.layout);
      } catch (e) {
        this.fail(e);
      }
    }
    this.changed('patch');
    this.changed('settings');
    this.changed('saved');
    this.changed('status');
  }
  private fail(e: unknown): void {
    this.failed((e as Problem | undefined)?.message ?? String(e));
  }
  /** Tells the person what did not work. */
  complain(why: string): void {
    this.failed(why);
  }
  /** Keeps a recording, and gives the name of its file. Null when that did not work, which has been said then. */
  async sample(name: string, rate: number, left: Float32Array, right: Float32Array): Promise<string | null> {
    try {
      const a = await this.core.sample(name, rate, left, right);
      return a.answer === 'sampled' ? a.sample : null;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  private arrange(layout: LevelsLayout): void {
    this.layout = layout;
    this.index = indexLayout(layout);
    this.wide = new Map(layout.cables.map((c) => [c.cable, c.channels]));
    this.levels = new Float32Array(0);
  }
  private event(e: Event): void {
    if (e.event === 'edited') {
      this.revision = e.revision;
      const ours = (edit: Edit) => !!this.held?.keys.has(keyOf(edit)) || (this.pressed.get(keyOf(edit)) ?? 0) > 1;
      this.patch = follow(this.patch, { ...e, edits: e.edits.filter((edit) => !ours(edit)) });
      this.changed(e.patch ? 'patch' : 'values');
    } else if (e.event === 'loaded') {
      this.revision = e.revision;
      this.patch = e.patch;
      this.undos = [];
      this.redos = [];
      this.changed('patch');
    } else if (e.event === 'devices') {
      this.devices = e.devices;
      this.changed('patch');
    } else if (e.event === 'apps') {
      this.apps = e.apps;
      this.changed('patch');
    } else if (e.event === 'cards') {
      this.cards = e.cards;
      this.changed('settings');
    } else if (e.event === 'shortcuts') {
      this.shortcuts = e.shortcuts;
      this.changed('patch');
    } else if (e.event === 'programs') {
      // A short sound comes and goes. Only what is new to a list is worth drawing it again.
      const had = this.programs ?? [];
      const calling = (list: Program[]) => list.filter((q) => q.calls).map((q) => q.id).join();
      const gone = had.filter((q) => !e.programs.some((r) => r.id === q.id));
      this.programs = [...e.programs, ...gone.map((q) => ({ ...q, calls: false }))].sort((a, b) => a.name.localeCompare(b.name));
      if (this.programs.length !== had.length || calling(this.programs) !== calling(had)) this.changed('patch');
    } else if (e.event === 'instruments') {
      this.instruments = e.instruments;
    } else if (e.event === 'keyboards') {
      this.keyboards = e.keyboards;
      this.changed('patch');
    } else if (e.event === 'moved') {
      this.hear?.(e.control, e.value);
    } else if (e.event === 'status') {
      this.status = e.status;
      this.changed('status');
    } else if (e.event === 'settings') {
      this.settings = e.settings;
      this.changed('settings');
    } else if (e.event === 'saved') {
      this.saved = e.saved;
      this.changed('saved');
    } else if (e.event === 'layout') {
      this.arrange(e.layout);
      this.changed('patch');
    }
    this.waiting = this.waiting.filter((w) => w.revision > this.revision || (w.go(), false));
  }

  /** Changes the patch, and is done when the change has arrived here too. With `seconds` its values glide to where they go, and `undo` lets them glide back. */
  async edit(edits: Edit[], seconds = 0): Promise<boolean> {
    const undo = await this.send(edits, seconds);
    if (!undo) return false;
    this.undos.push(undo);
    this.redos = [];
    return true;
  }
  /** Pulls something out of its jack, or a cable off, while it is still in the hand. The sound changes at once; `finish` or `putBack` ends it. */
  lift(edits: Edit[]): Lifted {
    return this.send(edits);
  }
  /** Ends what `lift` began with these edits. One undo takes back both. */
  async finish(lifted: Lifted | null | undefined, edits: Edit[]): Promise<boolean> {
    const before = await lifted;
    if (!before) return this.edit(edits);
    const undo = edits.length ? await this.send(edits) : [];
    if (!undo) {
      await this.send(before);
      return false;
    }
    this.undos.push([...undo, ...before]);
    this.redos = [];
    return true;
  }
  /** Back into the jack it came from, as if nothing had been. */
  async putBack(lifted: Lifted | null | undefined): Promise<void> {
    const before = await lifted;
    if (before) await this.send(before);
  }
  /** Switches that were pressed and are not in the core yet. Somebody can press faster than it answers. */
  private readonly pressed = new Map<string, number>();
  /** With `passing` it is no step to undo, as for the keys of a tape machine. */
  async press(id: string, param: string, usual: number, passing = false): Promise<void> {
    const key = `${id} ${param}`;
    const was = this.patch.blocks[id]?.params?.[param] ?? null;
    const value = (was ?? usual) >= 0.5 ? 0 : 1;
    const edits: Edit[] = [{ edit: 'setParam', id, param, value }];
    this.pressed.set(key, (this.pressed.get(key) ?? 0) + 1);
    this.patch = follow(this.patch, { edits });
    this.changed('values');
    const done = await (passing ? this.send(edits) : this.edit(edits));
    const left = this.pressed.get(key)! - 1;
    if (left) this.pressed.set(key, left);
    else this.pressed.delete(key);
    if (done || left || !this.patch.blocks[id]) return;
    this.patch = follow(this.patch, { edits: [{ edit: 'setParam', id, param, value: was }] });
    this.changed('values');
  }
  private async send(edits: Edit[], seconds = 0): Promise<Edit[] | null> {
    if (!edits.length) return null;
    try {
      const a = await this.core.request({ command: 'edit', edits, ...(seconds ? { seconds } : {}) });
      if (a.answer !== 'edited') return null;
      if (a.revision > this.revision) {
        await new Promise<void>((go) => {
          this.waiting.push({ revision: a.revision, go });
          setTimeout(go, 1000);
        });
      }
      return a.undo;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  /** A value or a place in the hand: the newest goes to the core as soon as it has taken the one before. */
  hold(edits: Edit[]): void {
    this.patch = follow(this.patch, { edits });
    const keys = new Set(edits.map(keyOf));
    if (!this.held || [...keys].some((key) => !this.held?.keys.has(key))) this.held = { keys, busy: false, next: null, undo: null };
    this.held.next = edits;
    void this.push(this.held);
    this.changed('values');
  }
  private async push(held: NonNullable<Mirror['held']>): Promise<void> {
    if (held.busy) return;
    held.busy = true;
    while (held.next) {
      const edits = held.next;
      held.next = null;
      const undo = await this.send(edits);
      held.undo ??= undo;
    }
    held.busy = false;
  }
  async release(): Promise<void> {
    const { held } = this;
    if (!held) return;
    while (held.busy) await new Promise((go) => setTimeout(go, 5));
    if (this.held === held) this.held = null;
    // Two can wait for the same hand.
    const { undo } = held;
    held.undo = null;
    if (undo) {
      this.undos.push(undo);
      this.redos = [];
    }
  }
  /** A key of a Keyboard goes down, or up with a velocity of 0. It is no edit, and nothing waits for it. */
  play(block: string, key: number, velocity: number): void {
    this.core.request({ command: 'play', block, key, velocity }).catch(() => {});
  }
  /** Another key for a shortcut, or none. */
  async setShortcut(action: string, keys: string): Promise<void> {
    try {
      await this.core.request({ command: 'setShortcut', action, keys });
    } catch (e) {
      return this.fail(e);
    }
    // The core says nothing when KDE does not give it.
    for (let i = 0; i < 20; i++) {
      if (this.shortcuts.find((s) => s.action === action)?.keys === keys) return;
      await new Promise((go) => setTimeout(go, 50));
    }
    this.failed(`${keys} is already used by something else.`);
  }
  private hear: Hear | null = null;
  /** Tells what is moved on a MIDI controller, which turns nothing meanwhile. Until it is called with null. */
  async learn(hear: Hear | null): Promise<void> {
    if (!hear && !this.hear) return;
    this.hear = hear;
    // A core from before this does not know what is asked, and answers to nobody.
    const old = setTimeout(() => this.hear && this.failed('Restart LivePatch first. Its sound is still on the version before MIDI controllers.'), 2000);
    try {
      await this.core.request({ command: 'learn', on: !!hear });
    } catch (e) {
      if (hear) this.fail(e);
    }
    clearTimeout(old);
  }
  /** Does something with the saved workspaces. Null when it did not work, which has been said then. */
  async keep(command: Extract<Command, { command: 'saveWorkspace' | 'openWorkspace' | 'renameWorkspace' | 'removeWorkspace' }>): Promise<Answer | null> {
    if (!this.saved) {
      this.failed('Restart LivePatch first. Its sound is still on the version before saved workspaces.');
      return null;
    }
    try {
      return await this.core.request(command);
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  async set(settings: Partial<Settings>): Promise<void> {
    const before = this.settings;
    // Known here at once, so that a second change does not undo the first.
    const now = (this.settings = { ...before, ...settings });
    try {
      await this.core.request({ command: 'setSettings', settings: now });
    } catch (e) {
      if (this.settings === now) this.settings = before;
      this.fail(e);
    }
  }
  /** Gives the edits that it made, or null when there were none. */
  async step(back: boolean): Promise<Edit[] | null> {
    const edits = (back ? this.undos : this.redos).pop();
    // Many values at once came from a scene.
    const glides = !!edits && edits.length > 1 && edits.every((e) => e.edit === 'setParam');
    const other = edits && (await this.send(edits, glides ? TRAVEL_SECONDS : 0));
    if (other) (back ? this.redos : this.undos).push(other);
    return other ? edits! : null;
  }

  /** New levels, or false when none are to be had. */
  async listen(): Promise<boolean> {
    if (!this.up) return false;
    try {
      const l = await this.core.levels();
      if (l.layout !== this.layout?.id) return false;
      this.levels = l.values;
      this.load += (l.load - this.load) * (this.load ? 0.04 : 1);
      for (const [block, { start, count }] of this.index.traces) this.traced.set(block, l.values.subarray(start, start + count));
      return true;
    } catch {
      return false;
    }
  }
  /** The peaks of a cable, or of `<block> strip.<id>` or `<block> mix.<id>`. */
  peaks(name: string): number[] {
    const at = this.index.cables.get(name) ?? this.index.meters.get(name);
    return at ? Array.from({ length: at.channels }, (_, i) => this.levels[at.start + i] ?? 0) : [];
  }
  /** The lowest and the highest sample of a cable since the last levels, in volts. Null while nothing sounds in it, and with a core that does not say. */
  swing(cable: string): [number, number] | null {
    const at = this.index.swings.get(cable) ?? -1;
    const [low, high] = [this.levels[at] ?? NaN, this.levels[at + 1] ?? NaN];
    return Number.isNaN(low + high) ? null : [low * 10, high * 10];
  }
  reading(block: string): number {
    return this.levels[this.index.readings.get(block) ?? -1] ?? NaN;
  }
  /** What a block holds, as the core's `Trace` has it. */
  trace(block: string): Float32Array | undefined {
    return this.traced.get(block);
  }
  /** Where a parameter stands with its CV, as travel. NaN when none moves it, or while nothing sounds. */
  moved(block: string, param: string): number {
    return this.levels[this.index.params.get(`${block} ${param}`) ?? -1] ?? NaN;
  }
  kind(id: string) {
    return this.catalog.kinds.find((k) => k.id === id);
  }
}
const keyOf = (e: Edit) => (e.edit === 'setParam' ? `${e.id} ${e.param}` : e.edit === 'moveBlock' ? `${e.id} at` : e.edit === 'setLook' ? `${e.id} look` : e.edit === 'setConfig' ? `${e.id} config ${e.key}` : e.edit === 'setAmount' ? `${e.id} amount` : e.edit === 'setLimits' ? `${e.id} limits` : e.edit);

/** How the sound is doing, in a line. */
export function condition(m: Mirror): { text: string; bad: boolean } {
  const s = m.status;
  if (!m.up || !s) return { text: "LivePatch's sound is off", bad: true };
  if (!s.connected) return { text: 'No connection to the computer’s sound system', bad: true };
  if (s.unsaved) return { text: `Not saved: ${s.unsaved}`, bad: true };
  if (s.problems[0]) return { text: s.problems[0].message, bad: true };
  const rate = s.rate ? `${s.rate / 1000} kHz` : '';
  const delay = s.rate && s.quantum ? ` · ${((s.quantum / s.rate) * 1000).toFixed(1)} ms` : '';
  return { text: `${s.running ? 'Playing' : 'Ready'}${rate && ` · ${rate}${delay}`}`, bad: false };
}
