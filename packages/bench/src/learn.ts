/* Knobs, keys and pads of a MIDI controller that turn something here. The core does the turning, also without a window.
   Here one is chosen by moving it, and said what it does. */
import type { Binding, Control, Edit, Param } from '@livepatch/protocol';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { placeText, type Place } from './cv.ts';
import { say } from './gear.ts';
import { typed } from './typed.ts';
import { specOf } from './unit.ts';

/** What was moved, and where it stands from 0 to 1. */
export type Hear = (control: Control, value: number) => void;
export const bindingsOf = (m: Mirror, at: Place): [string, Binding][] => Object.entries(m.patch.bindings ?? {}).filter(([, b]) => b.block === at.block && b.param === at.param);
/** Whether two of them are one knob. The core sorts the fields in its own way. */
const same = (a: Control, b: Control) => a.device === b.device && a.channel === b.channel && JSON.stringify(Object.entries(a.sends).sort()) === JSON.stringify(Object.entries(b.sends).sort());

/** Such as `CC 21 on nanoKONTROL2`. */
export function controlText(m: Mirror, { device, channel, sends }: Control): string {
  const what = sends.type === 'controller' ? `CC ${sends.number}` : sends.type === 'note' ? `Note ${sends.key}` : 'Pitch wheel';
  const on = device ? (m.keyboards.find((k) => k.id === device)?.name ?? 'an unplugged controller') : 'any controller';
  return `${what}${channel > 1 ? `, channel ${channel}` : ''} on ${on}`;
}
/** Ties what was moved to all of these. A pad or a button is pressed, so it flips a switch. A knob is turned. */
export function bind(m: Mirror, all: Place[], control: Control, value: number): Edit[] {
  return all.flatMap((at): Edit[] => {
    if (bindingsOf(m, at).some(([, b]) => same(b.control, control))) return [];
    const flips = specOf(m, at)?.unit === 'switch' && (sends(control, 'note') || (sends(control, 'controller') && value === 1));
    return [{ edit: 'addBinding', id: newId('k'), binding: { control, block: at.block, param: at.param, ...(flips ? { flips } : {}) } }];
  });
}
const sends = (c: Control, type: Control['sends']['type']) => c.sends.type === type;

/** What turns a parameter, and what else could. `all` are the parameters of one control on the bench: the first is what it
    shows. Null when that is gone. */
export function learnPanel(m: Mirror, all: Place[], learning: boolean, learn: () => void, again: () => void): HTMLElement[] | null {
  const at = all[0]!;
  const spec = specOf(m, at);
  if (!spec) return null;
  const act = async (...edits: Edit[]) => {
    await m.edit(edits);
    again();
  };
  const rows = bindingsOf(m, at).map(([id, b]) => {
    const name = controlText(m, b.control);
    const out = el('button', { textContent: '×', ariaLabel: `Remove ${name}`, title: 'Remove' });
    const mine = all.flatMap((q) => bindingsOf(m, q)).filter(([, q]) => same(q.control, b.control));
    out.onclick = () => void act(...mine.map(([id]): Edit => ({ edit: 'removeBinding', id })));
    const others = Object.values(m.patch.bindings ?? {}).filter((q) => same(q.control, b.control) && !all.some((p) => p.block === q.block && p.param === q.param));
    return el(
      'div',
      { className: 'lp-sway' },
      el('div', { className: 'lp-row' }, el('span', { textContent: name }), out),
      el('div', { className: 'lp-row lp-two' }, ...(spec.unit === 'switch' ? ways(id, b) : ends(id, b, spec))),
      ...(others.length ? [el('small', { textContent: `Also turns ${others.map((q) => placeText(m, q)).join(', ')}.` })] : []),
    );
  });
  const changed = (id: string, b: Binding) => act({ edit: 'removeBinding', id }, { edit: 'addBinding', id, binding: b });
  function ways(id: string, b: Binding): HTMLElement[] {
    const way = (text: string, title: string, flips: boolean) => {
      const button = el('button', { textContent: text, title, ariaPressed: String(!!b.flips === flips) });
      const { flips: _, ...rest } = b;
      button.onclick = () => void changed(id, flips ? { ...rest, flips } : rest);
      return button;
    };
    return [way('Each press flips it', 'For a pad, or a button that springs back', true), way('On while held', 'Also for a knob, or a button that stays down', false)];
  }
  function ends(id: string, b: Binding, spec: Param): HTMLElement[] {
    return (['lowest', 'highest'] as const).map((which) => {
      const end = which === 'lowest' ? spec.min : spec.max;
      const text = which === 'lowest' ? 'All the way down' : 'All the way up';
      const now = b[which];
      const field = el('input', { value: now === undefined ? '' : say(spec, now), placeholder: say(spec, end), ariaLabel: `${text}, ${controlText(m, b.control)}`, spellcheck: false });
      field.onchange = () => {
        const { [which]: _, ...rest } = b;
        const value = field.value.trim() ? typed(spec, field.value, say(spec, spec.default)) : null;
        void changed(id, value === null || value === end ? rest : { ...rest, [which]: value });
      };
      field.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') field.blur();
        if (e.key === 'Escape') again();
      };
      return el('label', {}, text, field);
    });
  }
  const more = el('button', { textContent: 'Add another control' });
  more.onclick = learn;
  const names = [...new Set(m.keyboards.map((k) => k.name))];
  const ask = names.length ? `Move a knob, fader or pad on ${names.length > 1 ? 'your controller' : names[0]!}.` : 'Plug in a MIDI controller, then move a knob, fader or pad on it.';
  return [
    el('strong', { textContent: placeText(m, at) }),
    ...(rows.length ? [el('span', { textContent: 'Turned by' }), ...rows] : []),
    learning ? el('div', { className: 'lp-learn', role: 'status' }, ask) : more,
  ];
}
export const LEARN_STYLE = `
.lp-learn { padding: 10px 12px; border-radius: 6px; background: #17324f; border: 1px solid #4a9bf5; }
`;
