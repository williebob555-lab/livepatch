/* A window with one mixer in it, and nothing else. It works by itself: the other window need not be open. */
import { condition, el, openBench, type Bench, type Only } from '@livepatch/bench';
import type { Core } from '@livepatch/protocol';
import { icon, iconButton } from './parts.ts';
import { dress } from './style.ts';

/** What the app does for a window of a mixer. In a browser it is a page of its own. */
declare global {
  interface Window {
    livepatchWindow?: {
      /** Opens the window of a mixer, or shows this one in the one that is open. */
      openMixer(id: string): void;
      openWorkspace(): void;
      fullscreen(): void;
      /** Both call `changed` at once, and then after each change. */
      watch(changed: (now: { full: boolean }) => void): void;
      /** Another mixer is asked for. */
      onMixer(asked: (id: string) => void): void;
    };
  }
}
/** The mixer that such a window showed last. */
const LAST = 'livepatch.mixer';
export function openApart(id: string): void {
  if (window.livepatchWindow) window.livepatchWindow.openMixer(id);
  else window.open(`?mixer=${encodeURIComponent(id)}`, 'livepatch-mixer', 'width=1200,height=700');
}
/** All mixers, with the one that the shortcuts are for first. */
export function mixersOf(bench: Bench): { id: string; name: string }[] {
  return Object.entries(bench.mirror?.patch.blocks ?? {})
    .filter(([, b]) => b.kind === 'mixer')
    .sort(([p, a], [q, b]) => +!!b.config?.['keys'] - +!!a.config?.['keys'] || (p < q ? -1 : 1))
    .map(([id, b]) => ({ id, name: b.name }));
}
function kept(): string | null {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
}

/** Fills `host` with a mixer: this one, or without a name the one that was shown last. */
export function openMixer(host: HTMLElement, core: Core, wanted: string | null): { readonly bench: Bench; close(): void } {
  const sheet = dress();
  const app = window.livepatchWindow;
  const only: Only = { id: wanted || kept() };
  const middle = el('div', { className: 'pn-host' });
  const none = el('div', { className: 'pn-none', hidden: true },
    el('p', { textContent: 'There is no mixer in your patch.' }),
    ...(app ? [workspace('pn-button')] : []));
  const centre = el('main', { className: 'pn-centre pn-alone' }, middle, none);
  const bench = openBench(middle, core, undefined, only);

  const names = el('div', { className: 'pn-mixers' });
  const status = el('div', { className: 'pn-condition', role: 'status' });
  const channels = el('button', { type: 'button', className: 'pn-toggle', textContent: 'Channels and mixes' });
  channels.onclick = () => only.id && bench.setUp(only.id);
  const full = iconButton('full', 'Fullscreen (F11)', () => fullscreen());
  const bar = el('header', { className: 'pn-bar' },
    el('div', {}, names, iconButton('undo', 'Undo (Ctrl+Z)', () => bench.step(true)), iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => bench.step(false)), iconButton('all', 'Show all of it (F)', () => bench.fit())),
    status,
    el('div', {}, channels, ...(app ? [workspace('pn-toggle')] : []), full),
  );
  const root = el('div', { className: 'pn-frame pn-mixer-window' }, bar, centre);
  host.append(root);

  function workspace(className: string): HTMLButtonElement {
    const button = el('button', { type: 'button', className, textContent: 'Workspace', title: 'Open the window with all the gear and cables' });
    button.onclick = () => app!.openWorkspace();
    return button;
  }

  let isFull = false;
  const fullscreen = () => {
    if (app) app.fullscreen();
    else if (isFull) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  const filled = (now: boolean) => {
    isFull = now;
    root.toggleAttribute('data-full', now);
    root.removeAttribute('data-bar');
    full.ariaPressed = String(now);
    full.title = full.ariaLabel = now ? 'Leave fullscreen (F11 or Esc)' : 'Fullscreen (F11)';
  };
  const gone = new AbortController();
  const { signal } = gone;
  if (app) app.watch(({ full }) => filled(full));
  else document.addEventListener('fullscreenchange', () => filled(!!document.fullscreenElement), { signal });
  // In fullscreen the bar comes when the pointer is at the top, and goes when it has left it.
  root.addEventListener('pointermove', (e) => {
    if (e.buttons || !isFull) return;
    if (e.clientY < 4) root.toggleAttribute('data-bar', true);
    else if (e.clientY > 56) root.toggleAttribute('data-bar', false);
  }, { signal });
  root.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const key = e.key.toLowerCase();
    if (e.key === 'F11' && !app) fullscreen();
    else if (e.key === 'Escape' && isFull) fullscreen();
    else if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y') && !(e.target instanceof HTMLInputElement)) bench.step(key === 'z' && !e.shiftKey);
    else return;
    e.preventDefault();
  }, { signal });

  const show = (id: string) => {
    try {
      localStorage.setItem(LAST, id);
    } catch {
      // Then it opens with the first one.
    }
    bench.show(id);
    tell();
  };
  let listed = '';
  const tell = () => {
    const { mirror } = bench;
    if (!mirror) return;
    const { text, bad } = condition(mirror);
    status.textContent = status.title = text;
    status.toggleAttribute('data-bad', bad);
    if (!mirror.up) return;
    const all = mixersOf(bench);
    if (all.length && !all.some((q) => q.id === only.id)) return show(all[0]!.id);
    none.hidden = all.length > 0;
    channels.disabled = !all.length;
    const key = JSON.stringify([all, only.id]);
    if (key === listed) return;
    listed = key;
    document.title = `${all.find((q) => q.id === only.id)?.name ?? 'Mixer'} – LivePatch`;
    names.replaceChildren(...(all.length > 1
      ? all.map(({ id, name }) => {
        const button = el('button', { type: 'button', className: 'pn-toggle', textContent: name, ariaPressed: String(id === only.id) });
        button.onclick = () => show(id);
        return button;
      })
      : all.map(({ name }) => el('span', { className: 'pn-brand', textContent: name }))));
  };
  app?.onMixer((id) => id && show(id));
  const stop = bench.on((what) => (what === 'status' || what === 'patch') && tell());
  return {
    bench,
    close: () => {
      gone.abort();
      stop();
      bench.close();
      root.remove();
      sheet.remove();
    },
  };
}

/** The button for it in the bar of the workspace, as long as there is a mixer. */
export function mixerButton(bench: Bench): { element: HTMLButtonElement; tell(): void } {
  const element = el('button', { type: 'button', className: 'pn-toggle pn-apart', title: 'Open the mixer in a window of its own (Ctrl+M)', hidden: true }, icon('out'), 'Mixer');
  element.onclick = () => {
    const all = mixersOf(bench);
    const id = [bench.picked(), kept()].find((q) => all.some((m) => m.id === q)) ?? all[0]?.id;
    if (id) openApart(id);
  };
  return { element, tell: () => void (element.hidden = !mixersOf(bench).length) };
}
