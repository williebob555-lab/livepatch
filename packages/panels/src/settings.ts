/* What holds for all of LivePatch. A change counts at once, and the core keeps it. */
import { el, inVolts, onRack, onUnits, setRack, setVolts, type Bench } from '@livepatch/bench';
import type { Card, Settings as Kept } from '@livepatch/protocol';
import { onOff } from './parts.ts';

/** What the app window can do for this page. A browser has nothing of it. */
declare global {
  interface Window {
    livepatchApp?: {
      startAtLogin?(): Promise<boolean>;
      setStartAtLogin?(on: boolean): Promise<void>;
      version?(): Promise<string>;
      update?: {
        now(): Promise<Update>;
        watch(changed: (update: Update) => void): () => void;
        look(): Promise<void>;
        /** Stops the sound for a few seconds. */
        restart(): Promise<void>;
      };
    };
  }
}
/** A new version, which the app fetches by itself. */
export interface Update {
  state: 'none' | 'fetching' | 'ready' | 'restarting';
  version?: string;
  notes: string;
  /** How much of it is here, from 0 to 1. */
  part: number;
  problem: string;
}
/** Follows the updates, where the app has them. */
export function watchUpdate(changed: (update: Update) => void): () => void {
  const update = window.livepatchApp?.update;
  if (!update) return () => {};
  let heard = false;
  const stop = update.watch((now) => {
    heard = true;
    changed(now);
  });
  // What was there before is only worth showing if nothing newer has come meanwhile.
  update.now().then((now) => heard || changed(now), () => {});
  return stop;
}
const RATES = [44100, 48000, 88200, 96000, 176400, 192000];
const BUFFERS = [64, 128, 256, 512, 1024, 2048];
const kilo = (rate: number) => `${rate / 1000} kHz`;
const milli = (ms: number) => `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
const inOrder = (list: number[], one: number | null) => (one === null || list.includes(one) ? list : [...list, one].sort((a, b) => a - b));

const row = (title: string, about: string, input: HTMLElement) => el('div', { className: 'pn-row' }, el('div', {}, el('strong', { textContent: title }), el('p', { textContent: about })), input);
const section = (title: string, ...children: Node[]) => el('section', {}, el('h3', { className: 'pn-section-title', textContent: title }), ...children);

export class SettingsPanel {
  readonly element = el('div', { className: 'pn-panel pn-settings' });
  private readonly now = el('p', { className: 'pn-note', role: 'status' });
  private readonly rate = el('select', { className: 'pn-field', ariaLabel: 'Sample rate' });
  private readonly delay = el('select', { className: 'pn-field', ariaLabel: 'Delay' });
  private readonly follow = onOff('Volume keys follow the sound', true, (followSound) => this.set({ followSound }));
  private readonly followRow = row('Volume keys follow the sound', 'The keys on your keyboard turn the Audio In that started playing last. Short sounds like notifications don’t count.', this.follow);
  private readonly rows: HTMLElement[];
  private readonly load = el('output', { className: 'pn-value' });
  private readonly loadRow = row('Work for the processor', 'The share of its time that one core spends on the sound. Close to 100%, the sound gets gaps.', this.load);
  private shownAt = 0;
  private readonly cards = el('div');
  private readonly cardsAll = section('Sound cards', el('p', { className: 'pn-note', textContent: 'LivePatch keeps the ones that are on for itself, so other apps are heard only through your patch.' }), this.cards);
  private readonly stops: (() => void)[] = [];

  constructor(private readonly bench: Bench, reset: () => void) {
    this.rows = [row('Sample rate', 'For every app and device.', this.rate), row('Delay', 'Lower is faster. Raise it if the sound has gaps.', this.delay)];
    this.rate.onchange = () => this.set({ rate: this.rate.value ? +this.rate.value : null });
    this.delay.onchange = () => this.set({ quantum: this.delay.value ? +this.delay.value : null });
    const again = el('button', { type: 'button', className: 'pn-button', textContent: 'Reset' });
    again.onclick = reset;
    const rack = onOff('Rack for synth modules', onRack(), setRack);
    const volts = onOff('Levels in volts and percent', inVolts(), setVolts);
    this.stops.push(onUnits(() => (volts.ariaChecked = String(inVolts()))));
    const workspace = section('Workspace', row('Levels in volts and percent', 'In place of decibels, so that they match CV: 10 V is the loudest, and 100% leaves a sound as it is. Nothing sounds different.', volts), row('Rack for synth modules', 'They line up in rows, as in a real case. Hold Shift while you move one to do the opposite.', rack));
    const computer = section('Computer', row('Windows', 'Puts the panels back where they were at first.', again));
    this.element.append(section('Sound', this.now, this.loadRow, ...this.rows, this.followRow), this.cardsAll, workspace, computer);
    this.updates();
    void window.livepatchApp?.startAtLogin?.().then((is) => {
      const login = onOff('Start at login', is, (on) => void window.livepatchApp?.setStartAtLogin?.(on).catch(() => (login.ariaChecked = String(!on))));
      computer.insertBefore(row('Start at login', 'The sound keeps working as you patched it, without this window.', login), computer.children[1]!);
    }, () => {});
    this.stops.push(bench.on((what) => {
      if (what === 'patch' || what === 'status' || what === 'settings') this.show();
      else if (what === 'levels') this.showLoad();
    }));
    this.show();
  }
  close(): void {
    for (const stop of this.stops) stop();
  }
  private set(change: Partial<Kept>): void {
    void this.bench.mirror?.set(change).then(() => this.show());
  }
  /** The version that runs, and the next one. */
  private updates(): void {
    const app = window.livepatchApp;
    if (!app?.update) return;
    const { update } = app;
    const title = el('strong', { textContent: 'LivePatch' });
    const text = el('p', { role: 'status' });
    const notes = el('p', { className: 'pn-news', hidden: true });
    const button = el('button', { type: 'button', className: 'pn-button' });
    this.element.append(section('Updates', el('div', { className: 'pn-row' }, el('div', {}, title, text), button), notes));
    app.version?.().then((version) => (title.textContent = `LivePatch ${version}`), () => {});
    let asked = '';
    const show = ({ state, version, notes: news, part, problem }: Update) => {
      const next = version ? `Version ${version}` : 'A new version';
      text.textContent =
        state === 'fetching' ? `${next} is on its way, ${Math.round(part * 100)}%.`
        : state === 'ready' ? `${next} is ready. The sound stops for a few seconds while it starts.`
        : state === 'restarting' ? `${next} is starting.`
        : problem || (asked ? `This is the newest version. Looked at ${asked}.` : 'New versions arrive by themselves.');
      text.toggleAttribute('data-bad', state === 'none' && !!problem);
      notes.textContent = news;
      notes.hidden = !news || state === 'none';
      button.textContent = state === 'ready' ? 'Restart' : 'Look now';
      button.disabled = state === 'fetching' || state === 'restarting';
      button.onclick = async () => {
        button.disabled = true;
        try {
          if (state === 'ready') return await update.restart();
          text.textContent = 'Looking…';
          await update.look();
          asked = new Date().toLocaleTimeString([], { timeStyle: 'medium' });
          show(await update.now());
        } catch (e) {
          text.textContent = e instanceof Error ? e.message : String(e);
          text.toggleAttribute('data-bad', true);
          button.disabled = false;
        }
      };
    };
    show({ state: 'none', notes: '', part: 0, problem: '' });
    this.stops.push(watchUpdate(show));
  }
  /** Each card with a switch, which says whether LivePatch has it for itself. */
  private showCards(cards: Card[], leave: string[]): void {
    this.cardsAll.hidden = !cards.length;
    const key = JSON.stringify([cards, leave]);
    if (this.cards.dataset['list'] === key) return;
    this.cards.dataset['list'] = key;
    const active = this.cards.ownerDocument.activeElement;
    const at = [...this.cards.querySelectorAll('button')].indexOf(active as HTMLButtonElement);
    this.cards.replaceChildren(...cards.map(({ id, name, taken }) => {
      const wanted = !leave.includes(id);
      const says = wanted ? (taken ? 'Only LivePatch uses it.' : 'LivePatch doesn’t have it yet.') : taken ? 'LivePatch is letting go of it.' : 'Other apps can use it directly.';
      return row(name, says, onOff(name, wanted, (on) => {
        const now = this.bench.mirror?.settings.leave ?? [];
        this.set({ leave: on ? now.filter((one) => one !== id) : [...now.filter((one) => one !== id), id] });
      }));
    }));
    // The keyboard stays where it was.
    this.cards.querySelectorAll('button')[at]?.focus();
  }
  /** A number that can be read: not more than two a second. */
  private showLoad(): void {
    const m = this.bench.mirror;
    const on = !!m?.up && m.levels.length > 0;
    this.loadRow.hidden = !on;
    if (!on || performance.now() - this.shownAt < 500) return;
    this.shownAt = performance.now();
    const part = m.load * 100;
    this.load.textContent = `${part.toFixed(part < 10 ? 1 : 0)}%`;
  }
  private show(): void {
    this.showLoad();
    const m = this.bench.mirror;
    for (const one of this.rows) one.hidden = !m?.up;
    // A core from before an update doesn't know it.
    this.followRow.hidden = !m?.up || m.settings.followSound === undefined;
    this.showCards(m?.up ? m.cards : [], m?.settings.leave ?? []);
    if (!m?.up) {
      this.now.textContent = 'LivePatch’s sound is off, so its settings can’t be read.';
      this.now.toggleAttribute('data-bad', true);
      return;
    }
    const { status, settings } = m;
    this.follow.ariaChecked = String(settings.followSound);
    const hz = settings.rate ?? status?.rate ?? 0;
    const gaps = (status?.overloads ?? 0) + (status?.skipped ?? 0);
    this.now.toggleAttribute('data-bad', !status?.connected);
    this.now.textContent = !status?.connected
      ? 'The sound system isn’t answering.'
      : !status.rate || !status.quantum
        ? 'Nothing is playing.'
        : `${status.running ? 'Running' : 'Last ran'} at ${kilo(status.rate)} with a delay of ${milli((status.quantum / status.rate) * 1000)}. ${gaps ? `${gaps} ${gaps === 1 ? 'gap' : 'gaps'}` : 'No gaps'} since it started.`;
    fill(this.rate, [['', 'Set by the system'], ...inOrder(ratesOf(m.cards), settings.rate).map((r): Option => [String(r), kilo(r)])], String(settings.rate ?? ''));
    fill(this.delay, [['', 'Set by the system'], ...inOrder(BUFFERS, settings.quantum).map((b): Option => [String(b), hz ? `${milli((b / hz) * 1000)} (${b} samples)` : `${b} samples`, b < (status?.leastQuantum ?? 0)])], String(settings.quantum ?? ''));
  }
}

/** What every card that LivePatch has can do. */
function ratesOf(cards: Card[]): number[] {
  const lists = cards.filter((card) => card.taken && card.rates.length).map((card) => card.rates);
  return lists.length ? lists.reduce((all, one) => all.filter((rate) => one.includes(rate))).sort((a, b) => a - b) : RATES;
}

type Option = [value: string, text: string, disabled?: boolean];
/** Keeps an open list as it is, unless something in it changed. */
function fill(select: HTMLSelectElement, list: Option[], value: string): void {
  const key = JSON.stringify(list);
  if (select.dataset['list'] !== key) {
    select.dataset['list'] = key;
    select.replaceChildren(...list.map(([v, textContent, disabled]) => el('option', { value: v, textContent, disabled: !!disabled })));
  }
  select.value = value;
}
