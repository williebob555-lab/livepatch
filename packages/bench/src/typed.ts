/* Values that somebody types, such as "-6", "1.2k", "off" or "30 L". */
import type { Param } from '@livepatch/protocol';
import { ECHOES } from './gear.ts';
import { ROOTS } from './modulation.ts';
import { toDecibels } from './units.ts';

/** What `text` means for this parameter, or null when it means nothing. `shown` is how its value reads now: a number
    without a unit is in the unit that stands there. */
export function typed(p: Param, text: string, shown: string): number | null {
  const plain = text.trim().toLowerCase().replaceAll('−', '-').replace(',', '.');
  if (!plain) return null;
  if (p.lowest !== null && (/^(off|-?∞|-?inf\w*)$/.test(plain) || plain === p.lowest.toLowerCase().replaceAll('−', '-'))) return p.min;
  if (p.id === 'pan' && /^c(enter|entre)?$/.test(plain)) return 0;
  if (/^note\d+$/.test(p.id)) {
    const [, name, sharp, octave] = plain.match(/^([a-g])([#♯b♭]?)(-?\d)?$/) ?? [];
    if (name) return Math.max(p.min, Math.min(p.max, { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[name]! + (!sharp ? 0 : '#♯'.includes(sharp) ? 1 : -1) + 12 * (Number(octave ?? 4) - 4)));
  }
  if (p.id === 'root') {
    const at = ROOTS.indexOf(plain.toUpperCase().replace('♯', '#'));
    const flat = ['DB', 'EB', 'GB', 'AB', 'BB'].indexOf(plain.toUpperCase().replace('♭', 'B'));
    if (at >= 0 || flat >= 0) return at >= 0 ? at : [1, 3, 6, 8, 10][flat]!;
  }
  if (p.id === 'sides' && plain === 'any') return p.max;
  // A note of a clock, such as "1/8", "1/8d" or "1/4 t".
  if (p.id === 'note') {
    const at = ECHOES.findIndex(([name]) => name.toLowerCase().replace(' ', '') === plain.replace(/\s/g, '').replace(/\.$|dot\w*$/, 'd').replace(/tri\w*$/, 't'));
    return at < 0 ? null : at;
  }
  const [, number, rest] = plain.match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(.*)$/) ?? [];
  if (number === undefined) return null;
  const unit = (rest || shown.toLowerCase().replace(/^[^a-z]*/, '')).trim();
  let value = Number(number);
  if (p.unit === 'decibels') {
    // Below 0 there are only decibels.
    const given = rest ? rest.trim() : value < 0 ? 'db' : (shown.toLowerCase().match(/(%|m?v)$/)?.[0] ?? 'db');
    value = toDecibels(p, value, given) ?? value;
  }
  if (p.unit === 'hertz' && unit.startsWith('k')) value *= 1000;
  if (p.unit === 'seconds' && unit.startsWith('ms')) value /= 1000;
  if (p.id === 'pan' && rest?.startsWith('l')) value = -Math.abs(value);
  return Math.max(p.min, Math.min(p.max, value));
}
