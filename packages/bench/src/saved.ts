/* Workspaces that are saved under a name: the list of them, and which tab belongs to which. The sound core keeps them, each
   in a file of its own. */
import type { SavedWorkspace } from '@livepatch/protocol';
import { el, type Child } from './chrome.ts';

/** Which workspace was saved as, or opened from, which name. Only so that saving it again needs no question. */
const KEY = 'livepatch.saved';
function read(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}
export const cameFrom = (id: string | null): string | undefined => read()[id ?? ''];
export function belongs(id: string | null, name: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [id ?? '']: name }));
  } catch {
    // Then it is asked about.
  }
}
/** The name, or the first one with a number that is free. */
export function vacant(name: string, taken: Set<string>): string {
  let free = name;
  for (let k = 2; taken.has(free); k++) free = `${name} ${k}`;
  return free;
}

export interface Shelf {
  /** What the button at the top saves, or null when there is nothing in it. */
  here: string | null;
  all: SavedWorkspace[];
  /** The names that are open in a tab. */
  open: Set<string>;
  save(): void;
  go(name: string): void;
  rename(name: string, to: string): void;
  remove(name: string): void;
}
/** The list that hangs from the tabs. */
export function savedList({ here, all, open, save, go, rename, remove }: Shelf): Child[] {
  const keep = el('button', { className: 'lp-main lp-keep', disabled: here === null }, el('span', { textContent: here === null ? 'This workspace is empty' : `Save “${here}”` }), el('small', { textContent: 'Ctrl+S' }));
  keep.onclick = save;
  const rows = all.map(({ name, blocks, picture }) => {
    const title = el('span', { textContent: name });
    const take = el('button', { className: 'lp-take', title: open.has(name) ? 'Go to its tab' : 'Open in a tab of its own' },
      picture?.startsWith('data:image/') ? el('img', { src: picture, alt: '' }) : el('i'),
      el('span', {}, title, el('small', { textContent: `${blocks} block${blocks === 1 ? '' : 's'}${open.has(name) ? ' · open' : ''}` })));
    take.onclick = () => go(name);
    const pen = el('button', { className: 'lp-small', textContent: 'Rename', ariaLabel: `Rename ${name}` });
    const bin = el('button', { className: 'lp-small', textContent: 'Remove', ariaLabel: `Remove ${name}` });
    bin.onclick = () => remove(name);
    const row = el('div', { className: 'lp-kept' }, take, pen, bin);
    row.dataset['name'] = name;
    pen.onclick = () => {
      const field = el('input', { value: name, maxLength: 60, ariaLabel: 'Name', spellcheck: false });
      let over = false;
      const end = (keep: boolean) => {
        if (over) return;
        over = true;
        const to = field.value.trim();
        field.replaceWith(take);
        if (keep && to && to !== name) rename(name, to);
        else pen.focus();
      };
      field.onkeydown = (e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.stopPropagation();
        end(e.key === 'Enter');
      };
      field.onblur = () => end(true);
      take.replaceWith(field);
      field.focus();
      field.select();
    };
    return row;
  });
  return [keep, rows.length ? el('div', { className: 'lp-shelf' }, ...rows) : el('p', { textContent: 'Nothing is saved yet. A workspace is saved under the name on its tab, and opens again in a tab of its own.' })];
}
export const SAVED_STYLE = `
.lp-bench.lp-free { position: fixed; inset: 0; z-index: 9000; overflow: visible; background: none; pointer-events: none; }
.lp-free > .lp-pop { pointer-events: auto; }
.lp-free p { margin: 4px 6px; max-width: 290px; font-weight: 400; color: #c3ccd7; }
.lp-free .lp-keep { display: flex; justify-content: space-between; gap: 20px; background: #1f7ae0; }
.lp-free .lp-keep > span, .lp-take > span, .lp-take > span > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-free .lp-keep > small { color: inherit; opacity: .8; }
.lp-shelf { display: grid; gap: 2px; width: 400px; max-height: min(520px, 70vh); overflow: auto; }
.lp-kept { display: flex; align-items: center; gap: 4px; border-radius: 8px; }
.lp-kept:hover, .lp-kept:focus-within { background: #2f3845; }
.lp-bench .lp-take { display: flex; flex: 1; align-items: center; gap: 12px; min-width: 0; padding: 6px; text-align: left; background: none; border-color: transparent; }
.lp-take > span { display: grid; min-width: 0; }
.lp-take img, .lp-take > i { flex: none; width: 104px; height: 65px; border-radius: 5px; background: #0a1c3d; object-fit: cover; }
.lp-kept > input { flex: 1; margin: 20px 6px; }
.lp-bench .lp-small { flex: none; padding: 3px 8px; font-size: 12px; font-weight: 400; background: none; border-color: transparent; opacity: 0; }
.lp-kept:hover .lp-small, .lp-kept:focus-within .lp-small { opacity: 1; }
.lp-bench .lp-small:hover { background: #46525f; }
.lp-small:last-child { margin-right: 6px; }
`;
