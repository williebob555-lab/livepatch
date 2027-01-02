/* Everything on the bench that is text and buttons: the bar, lists, menus and names being typed. */
import { LOOKS } from '@livepatch/gear';
import { KINDS } from './gear.ts';
import { CV_STYLE } from './cv.ts';
import { LEARN_STYLE } from './learn.ts';
import { MIXER_STYLE } from './mixer.ts';
import { isPortal } from './unit.ts';
import { SCOPE_STYLE } from './signals.ts';
import { STYLE } from './style.ts';
import { SAVED_STYLE } from './saved.ts';
import { TABS, TABS_STYLE } from './workspaces.ts';

export type Child = Node | string;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const made = Object.assign(document.createElement(tag), props);
  made.append(...children);
  return made;
}
export interface Item {
  text: string;
  go(): void;
}

export class Chrome {
  readonly canvas = el('canvas', { tabIndex: 0, ariaLabel: 'Bench with the gear and its cables' });
  readonly undo = el('button', { textContent: 'Undo', title: 'Ctrl+Z' });
  readonly redo = el('button', { textContent: 'Redo', title: 'Ctrl+Shift+Z' });
  readonly fit = el('button', { textContent: 'Show all', title: 'F' });
  readonly tilt = el('button', { textContent: 'Tilt', title: 'T' });
  readonly start = el('button', { className: 'lp-main', textContent: 'Play my apps through the 828' });
  readonly root: HTMLDivElement;
  private readonly way = el('nav', { className: 'lp-way', hidden: true, ariaLabel: 'Where you are' });
  private readonly status = el('div', { className: 'lp-status' });
  private readonly said = el('div', { className: 'lp-say', hidden: true, role: 'status' });
  private readonly told = el('div', { className: 'lp-told', hidden: true });
  private readonly hint = el('p');
  private readonly empty: HTMLDivElement;
  private pop: HTMLElement | null = null;
  private quiet = 0;
  /** What is covered at the top. */
  private readonly top: number;
  private closed: (() => void) | null = null;
  private inside = false;

  constructor(host: HTMLElement, private readonly add: (kind: string, at?: { x: number; y: number }) => void, bar: boolean) {
    this.top = bar ? 44 + TABS : 44;
    const more = el('button', { className: 'lp-main', textContent: '+ Add block', title: 'A' });
    more.onclick = () => this.blocks();
    this.empty = el('div', { className: 'lp-empty', hidden: true }, this.hint, this.start);
    this.root = el('div', { className: 'lp-bench' }, el('style', { textContent: STYLE + MIXER_STYLE + CV_STYLE + LEARN_STYLE + TABS_STYLE + SAVED_STYLE + SCOPE_STYLE }), this.canvas, ...(bar ? [el('div', { className: 'lp-bar' }, more, this.undo, this.redo, this.fit, this.tilt, this.way, this.status)] : [this.way]), this.empty, this.told, this.said);
    host.append(this.root);
  }
  tell(text: string, bad: boolean): void {
    if (this.status.textContent !== text) this.status.textContent = this.status.title = text;
    this.status.classList.toggle('lp-bad', bad);
  }
  /** The levels from the bench to where one is. A click on one goes there. */
  where(way: { name: string; go(): void }[]): void {
    this.way.hidden = !way.length;
    this.inside = way.length > 0;
    this.way.replaceChildren(...way.map(({ name, go }, i) => {
      if (i === way.length - 1) return el('strong', { textContent: name });
      const button = el('button', { textContent: name, title: i === way.length - 2 ? 'Esc' : '' });
      button.onclick = go;
      return button;
    }));
  }
  /** On an empty bench. The first one offers a patch to begin with, the others say what they are for. */
  bare(is: 'first' | 'more' | null): void {
    this.empty.hidden = !is;
    this.start.hidden = is !== 'first';
    this.hint.textContent = is === 'more' ? 'This workspace is empty. It plays along with the others. Press A to add a block, and use wireless modules to send sound from one workspace to another.' : 'The bench is empty. While LivePatch is on, apps are only heard through a cable to an output.';
  }
  /** A value beside the control under the pointer. `y` is the upper edge of that, and the value stands above it. */
  beside(about: { text: string; x: number; y: number } | null): void {
    this.told.hidden = !about;
    if (!about) return;
    if (this.told.textContent !== about.text) this.told.textContent = about.text;
    this.told.style.translate = `calc(${Math.round(this.canvas.offsetLeft + about.x)}px - 50%) calc(${Math.round(this.canvas.offsetTop + about.y - 8)}px - 100%)`;
  }
  /** With something to do about it, if there is. */
  say(text: string, act?: Item): void {
    this.said.replaceChildren(text, ...(act ? this.items([act]) : []));
    this.said.hidden = false;
    clearTimeout(this.quiet);
    this.quiet = window.setTimeout(() => (this.said.hidden = true), act ? 12000 : 5000);
  }

  get open(): boolean {
    return !!this.pop;
  }
  hide(): void {
    const { pop } = this;
    this.pop = null;
    this.closed?.();
    this.closed = null;
    // Keys go on working on the bench after a menu.
    const had = pop?.contains(document.activeElement);
    pop?.remove();
    if (had) this.canvas.focus();
  }
  /** Beside the pointer, `gap` away from it. Without room at its right it goes to the left, so that it never covers what it is about. */
  private show(pop: HTMLElement, x?: number, y?: number, gap = 0): void {
    this.hide();
    this.pop = pop;
    this.root.append(pop);
    if (x !== undefined && y !== undefined) {
      const left = x - 2 * gap - pop.offsetWidth;
      if (gap && left >= 8 && x + pop.offsetWidth + 8 > this.root.clientWidth) x = left;
      pop.style.left = `${Math.max(8, Math.min(this.root.clientWidth - pop.offsetWidth - 8, x))}px`;
      pop.style.top = `${Math.max(this.top + 8, Math.min(this.root.clientHeight - pop.offsetHeight - 8, y))}px`;
    }
    (pop.querySelector<HTMLElement>('input[type=range]') ?? pop.querySelector<HTMLElement>('button, select'))?.focus();
  }
  /** The eight blocks. A click puts one in the middle, and a drag puts it where it is let go. */
  blocks(): void {
    if (this.pop?.classList.contains('lp-add')) return this.hide();
    const list = Object.entries(KINDS).filter(([kind]) => this.inside || !isPortal(kind)).map(([kind, { title, about, look }]) => {
      const mark = el('i');
      mark.style.background = LOOKS[look].body;
      const button = el('button', {}, mark, el('span', {}, title, el('small', { textContent: about })));
      let dragged = false;
      button.onclick = () => {
        if (dragged) return;
        this.hide();
        this.add(kind);
      };
      button.onpointerdown = (down) => {
        dragged = false;
        let ghost: HTMLElement | null = null;
        const move = (e: PointerEvent) => {
          if (!ghost && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
          if (!ghost) {
            dragged = true;
            ghost = el('div', { className: 'lp-ghost', textContent: title });
            ghost.style.background = LOOKS[look].body;
            this.root.append(ghost);
          }
          const r = this.root.getBoundingClientRect();
          ghost.style.left = `${e.clientX - r.left}px`;
          ghost.style.top = `${e.clientY - r.top}px`;
        };
        const end = (e: PointerEvent) => {
          for (const [name, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) button.removeEventListener(name, f);
          if (!ghost) return;
          ghost.remove();
          this.hide();
          const r = this.root.getBoundingClientRect();
          if (e.type === 'pointerup') this.add(kind, { x: e.clientX - r.left, y: e.clientY - r.top });
        };
        button.setPointerCapture(down.pointerId);
        for (const [name, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) button.addEventListener(name, f);
      };
      return button;
    });
    this.show(el('div', { className: 'lp-pop lp-add' }, ...list));
  }
  menu(items: Item[], x: number, y: number): void {
    if (!items.length) return;
    this.show(el('div', { className: 'lp-pop' }, ...this.items(items)), x, y);
  }
  /** The same above everything, also outside of the bench. The place is in pixels of the page. A click elsewhere or Escape closes it. */
  float(x: number, y: number, ...children: Child[]): void {
    this.hide();
    const pop = el('div', { className: 'lp-pop' }, ...children);
    const cover = el('div', { className: 'lp-bench lp-free' }, pop);
    this.pop = cover;
    document.body.append(cover);
    pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, x))}px`;
    pop.style.top = `${Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, y + 2))}px`;
    const gone = new AbortController();
    const { signal } = gone;
    this.closed = () => gone.abort();
    addEventListener('pointerdown', (e) => pop.contains(e.target as Node) || this.hide(), { signal, capture: true });
    cover.addEventListener('keydown', (e) => {
      const all = [...pop.querySelectorAll<HTMLElement>('button, input')];
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') this.hide();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    }, { signal });
    pop.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }
  /** Buttons for a menu. Each closes it. */
  items(items: Item[]): HTMLElement[] {
    return items.map(({ text, go }) => {
      const button = el('button', { textContent: text });
      button.onclick = () => {
        this.hide();
        go();
      };
      return button;
    });
  }
  panel(x: number, y: number, closed: () => void, ...children: Child[]): void {
    this.show(el('div', { className: 'lp-pop lp-jack' }, ...children), x, y, 34);
    this.closed = closed;
  }
  /** Lets a name be typed where it stands. Without a name it goes back to the `usual` one, if there is one. */
  rename(name: string, box: { x: number; y: number; w: number; h: number }, usual: string | null, done: (name: string) => void, label = 'Name'): void {
    const field = el('input', { className: 'lp-name', value: name, maxLength: 60, ariaLabel: label, placeholder: usual ?? '', spellcheck: false });
    Object.assign(field.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    this.show(field);
    let over = false;
    const end = (keep: boolean) => {
      if (over) return;
      over = true;
      if (this.pop === field) this.hide();
      this.canvas.focus();
      const now = field.value.trim();
      if (keep && (now || usual !== null) && now !== name) done(now);
    };
    field.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') end(true);
      else if (e.key === 'Escape') end(false);
    };
    field.onblur = () => end(true);
    field.focus();
    field.select();
  }
}
