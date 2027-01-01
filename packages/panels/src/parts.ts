/* Small things that the panels are made of. */
import { el } from '@livepatch/bench';

/** Drawings of Lucide, see assets/lucide-LICENSE.txt. */
const ICONS = {
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  trash: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  controls: '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/>',
  all: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  tilt: '<path d="M12 3v6"/><path d="m9 6 3-3 3 3"/><path d="M7 12h10l4 8H3z"/>',
  full: '<path d="m15 15 6 6"/><path d="m15 9 6-6"/><path d="M21 16v5h-5"/><path d="M21 8V3h-5"/><path d="M3 16v5h5"/><path d="m3 21 6-6"/><path d="M3 8V3h5"/><path d="M9 9 3 3"/>',
  out: '<path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4"/><rect width="10" height="7" x="12" y="13" rx="2"/>',
  back: '<path d="M2 8h20"/><rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 16h12"/>',
};
export type Icon = keyof typeof ICONS;
export function icon(name: Icon): Element {
  const box = document.createElement('div');
  box.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return box.firstElementChild!;
}
export function iconButton(name: Icon, title: string, go: () => void): HTMLButtonElement {
  const button = el('button', { type: 'button', className: 'pn-button pn-quiet pn-icon', title, ariaLabel: title }, icon(name));
  button.onclick = go;
  return button;
}
export function onOff(label: string, is: boolean, change: (is: boolean) => void): HTMLButtonElement {
  const button = el('button', { type: 'button', className: 'pn-switch', role: 'switch', ariaLabel: label, ariaChecked: String(is) }, el('span'));
  button.onclick = () => {
    const now = button.ariaChecked !== 'true';
    button.ariaChecked = String(now);
    change(now);
  };
  return button;
}

const WAIT = 500;
/** Says more about something when the pointer rests on it. */
export function tip(on: HTMLElement, title: string, text: string): void {
  let timer = 0;
  let card: HTMLElement | null = null;
  const hide = () => {
    clearTimeout(timer);
    card?.remove();
    card = null;
  };
  const show = () => {
    const doc = on.ownerDocument;
    if (!on.isConnected || !doc.defaultView) return;
    card = el('div', { className: 'pn-tooltip', role: 'tooltip' }, el('strong', { textContent: title }), el('p', { textContent: text }));
    doc.body.append(card);
    const { innerWidth, innerHeight } = doc.defaultView;
    const r = on.getBoundingClientRect();
    const right = r.right + 8 + card.offsetWidth < innerWidth;
    const left = right ? r.right + 8 : Math.max(4, r.left - 8 - card.offsetWidth);
    card.style.left = `${Math.min(left, innerWidth - card.offsetWidth - 4)}px`;
    card.style.top = `${Math.max(4, Math.min(innerHeight - card.offsetHeight - 4, r.top + r.height / 2 - card.offsetHeight / 2))}px`;
  };
  on.addEventListener('pointerenter', () => {
    hide();
    timer = window.setTimeout(show, WAIT);
  });
  for (const name of ['pointerleave', 'pointerdown', 'dragstart'] as const) on.addEventListener(name, hide);
}
