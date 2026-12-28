/* What holds for all of LivePatch. A change counts at once, and the core keeps it. */
import { el, type Bench } from '@livepatch/bench';
import type { Settings as Kept } from '@livepatch/protocol';
import { onOff } from './parts.ts';

/** What the app window can do for this page. A browser has nothing of it. */
declare global {
  interface Window {
    livepatchApp?: {
      startAtLogin?(): Promise<boolean>;
      setStartAtLogin?(on: boolean): Promise<void>;
    };
  }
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
  private readonly rows: HTMLElement[];
  private readonly stop: () => void;

  constructor(private readonly bench: Bench, reset: () => void) {
    this.rows = [row('Sample rate', 'For every app and device.', this.rate), row('Delay', 'Lower is faster. Raise it if the sound has gaps.', this.delay)];
    this.rate.onchange = () => this.set({ rate: this.rate.value ? +this.rate.value : null });
    this.delay.onchange = () => this.set({ quantum: this.delay.value ? +this.delay.value : null });
    const again = el('button', { type: 'button', className: 'pn-button', textContent: 'Reset' });
    again.onclick = reset;
    const computer = section('Computer', row('Windows', 'Puts the panels back where they were at first.', again));
    this.element.append(section('Sound', this.now, ...this.rows), computer);
    void window.livepatchApp?.startAtLogin?.().then((is) => {
      const login = onOff('Start at login', is, (on) => void window.livepatchApp?.setStartAtLogin?.(on).catch(() => (login.ariaChecked = String(!on))));
      computer.insertBefore(row('Start at login', 'The sound keeps working as you patched it, without this window.', login), computer.children[1]!);
    }, () => {});
    this.stop = bench.on((what) => {
      if (what === 'patch' || what === 'status' || what === 'settings') this.show();
    });
    this.show();
  }
  close(): void {
    this.stop();
  }
  private set(change: Partial<Kept>): void {
    void this.bench.mirror?.set(change).then(() => this.show());
  }
  private show(): void {
    const m = this.bench.mirror;
    for (const one of this.rows) one.hidden = !m?.up;
    if (!m?.up) {
      this.now.textContent = 'LivePatch’s sound is off, so its settings can’t be read.';
      this.now.toggleAttribute('data-bad', true);
      return;
    }
    const { status, settings } = m;
    const hz = settings.rate ?? status?.rate ?? 0;
    const gaps = (status?.overloads ?? 0) + (status?.skipped ?? 0);
    this.now.toggleAttribute('data-bad', !status?.connected);
    this.now.textContent = !status?.connected
      ? 'The sound system isn’t answering.'
      : !status.rate || !status.quantum
        ? 'Nothing is playing.'
        : `${status.running ? 'Running' : 'Last ran'} at ${kilo(status.rate)} with a delay of ${milli((status.quantum / status.rate) * 1000)}. ${gaps ? `${gaps} ${gaps === 1 ? 'gap' : 'gaps'}` : 'No gaps'} since it started.`;
    fill(this.rate, [['', 'Set by the system'], ...inOrder(RATES, settings.rate).map((r): Option => [String(r), kilo(r)])], String(settings.rate ?? ''));
    fill(this.delay, [['', 'Set by the system'], ...inOrder(BUFFERS, settings.quantum).map((b): Option => [String(b), hz ? `${milli((b / hz) * 1000)} (${b} samples)` : `${b} samples`, b < (status?.leastQuantum ?? 0)])], String(settings.quantum ?? ''));
  }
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
