/* LivePatch's window: a bar, the bench, and the panels around it. */
import { condition, el, openBench, type Bench } from '@livepatch/bench';
import type { Core } from '@livepatch/protocol';
import { Customize } from './customize.ts';
import { Dock, type Panel } from './dock.ts';
import { Library, takeDrops } from './library.ts';
import { mixerButton, openApart } from './mixer-window.ts';
import { iconButton } from './parts.ts';
import { Pins } from './pins.ts';
import { SettingsPanel, watchUpdate } from './settings.ts';
import { dress } from './style.ts';

export { openMixer } from './mixer-window.ts';

export interface LivePatch {
  readonly bench: Bench;
  /** Opens a panel, or brings it to the front. */
  show(panel: 'library' | 'customize' | 'settings'): void;
  close(): void;
}

/** Fills `host` with all of LivePatch. */
export function openLivePatch(host: HTMLElement, core: Core): LivePatch {
  const sheet = dress();
  const middle = el('div', { className: 'pn-host' });
  const centre = el('div', { className: 'pn-centre' }, middle);
  const tabs = el('div', { className: 'pn-places' });
  const bench = openBench(middle, core, { tabs, open: (id) => dock.show(id), pin: (id) => pins.toggle(id), isPinned: (id) => pins.has(id), apart: openApart });
  const pins = new Pins(bench);
  centre.append(pins.element);
  takeDrops(centre, bench);
  const library = new Library(bench);
  const customize = new Customize(bench);
  const settings = new SettingsPanel(bench, () => dock.reset());

  const panels: Panel[] = [
    { id: 'bench', title: 'Bench', placement: 'centre', size: 800, minimum: 300, element: centre },
    { id: 'library', title: 'Library', placement: 'left', size: 260, minimum: 240, height: 520, element: library.element, first: library.input },
    { id: 'customize', title: 'Customize', placement: 'right', size: 310, minimum: 300, height: 620, element: customize.element, laid: () => customize.laid() },
    { id: 'settings', title: 'Settings', placement: 'floating', size: 440, minimum: 380, height: 640, element: settings.element },
  ];

  const step = (back: boolean) => bench.step(back);
  const tilt = iconButton('tilt', 'Tilt the view (T)', () => bench.tilt());
  tilt.ariaPressed = 'false';
  const status = el('div', { className: 'pn-condition', role: 'status' });
  const toggles = panels.slice(1).map(({ id, title }) => {
    const button = el('button', { type: 'button', className: 'pn-toggle', textContent: title });
    button.onclick = () => dock.toggle(id);
    return { id, button };
  });
  const update = el('button', { type: 'button', className: 'pn-button pn-update', textContent: 'Update ready', hidden: true });
  update.onclick = () => dock.show('settings');
  const apart = mixerButton(bench);
  const stopUpdate = watchUpdate(({ state }) => (update.hidden = state !== 'ready'));
  const bar = el('header', { className: 'pn-bar' },
    el('div', {}, el('span', { className: 'pn-brand', textContent: 'LivePatch' }), iconButton('undo', 'Undo (Ctrl+Z)', () => step(true)), iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => step(false)), iconButton('all', 'Show all (F)', () => bench.fit()), tilt),
    status,
    el('div', {}, update, apart.element, ...toggles.map(({ button }) => button)),
  );
  const area = el('main', { className: 'pn-panels' });
  const root = el('div', { className: 'pn-frame' }, tabs, bar, area);
  host.append(root);

  const keys = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey)) return;
    if ((key === 's' || key === 'o') && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (key === 's') bench.save();
      else bench.saved();
      return;
    }
    if (key !== 'z' && key !== 'y') return;
    const field = e.target as HTMLInputElement;
    // While text is typed, it is the text that is undone.
    if (field.matches?.('input:not([type=range]):not([type=color])')) return;
    e.preventDefault();
    step(key === 'z' && !e.shiftKey);
  };
  root.addEventListener('keydown', keys);
  const showOpen = () => {
    for (const { id, button } of toggles) button.ariaPressed = String(dock.isShown(id));
  };
  const dock = new Dock(area, panels, showOpen, (window) => {
    window.document.title = 'LivePatch';
    window.document.documentElement.lang = 'en';
    window.document.addEventListener('keydown', keys);
  });
  showOpen();

  const tell = () => {
    if (!bench.mirror) return;
    const { text, bad } = condition(bench.mirror);
    status.textContent = status.title = text;
    status.toggleAttribute('data-bad', bad);
  };
  const stop = bench.on((what) => {
    if (what === 'status' || what === 'patch') tell();
    if (what === 'patch') apart.tell();
    if (what === 'tilt') tilt.ariaPressed = String(bench.tilted);
  });
  return {
    bench,
    show: (id) => dock.show(id),
    close: () => {
      stop();
      stopUpdate();
      dock.close();
      for (const one of [library, customize, settings, pins, bench]) one.close();
      root.remove();
      sheet.remove();
    },
  };
}
