/* Levels in decibels, or in the units of CV. There a threshold is a voltage, and what makes something louder or quieter is
   a share of it, as on a VCA: 100 % leaves it as it is. It is only another way to write the same value, so neither the
   sound nor the place of a knob changes. */
import type { Param } from '@livepatch/protocol';

const KEPT = 'livepatch.linear';
let linear = globalThis.localStorage?.getItem(KEPT) === 'true';
const heard = new Set<() => void>();
/** Whether levels are written in volts and percent. */
export const inVolts = (): boolean => linear;
function turn(on: boolean): void {
  if (on === linear) return;
  linear = on;
  for (const hear of heard) hear();
}
export function setVolts(on: boolean): void {
  localStorage.setItem(KEPT, String(on));
  turn(on);
}
// The Mixer's window and the workspace go together.
globalThis.window?.addEventListener('storage', (e) => e.key === KEPT && turn(e.newValue === 'true'));
export function onUnits(hear: () => void): () => void {
  heard.add(hear);
  return () => void heard.delete(hear);
}

const minus = (text: string) => text.replace('-', '−');
/** With its sign, as CV has it. */
export const volts = (v: number): string => `${v >= 0.005 ? '+' : ''}${minus(v.toFixed(2)).replace(/^−0\.00$/, '0.00')} V`;
/** A voltage without a sign: how loud something is. */
export const size = (v: number): string => (v >= 0.9995 ? `${v < 9.995 ? v.toFixed(2).replace(/0$/, '') : v.toFixed(1).replace('.0', '')} V` : `${v * 1000 >= 9.95 ? (v * 1000).toFixed(0) : (v * 1000).toFixed(1)} mV`);
export const share = (decibels: number): string => {
  const v = 100 * 10 ** (decibels / 20);
  return `${v >= 9.95 ? v.toFixed(0) : v.toFixed(v >= 0.995 ? 1 : 2)} %`;
};
/** A level from 0 to 1, where 1 is as loud as it gets. */
export const loudness = (level: number): string => {
  const decibels = 20 * Math.log10(Math.max(level, 1e-6));
  return linear ? size(level * 10) : decibels < -90 ? '−∞ dB' : `${minus(decibels.toFixed(1))} dB`;
};

/** A threshold is compared with the sound itself, so it is a voltage. */
const isLevel = (p: Param) => p.id === 'threshold';
/** How far something is turned down counts the other way. */
const sign = (p: Param) => (p.id === 'depth' ? -1 : 1);
/** A parameter that the core has in decibels, in the units of CV. */
export const linearly = (p: Param, value: number): string => (isLevel(p) ? size(10 * 10 ** (value / 20)) : share(sign(p) * value));
/** The way back from what somebody typed. Null when the unit is none of these, and it was meant in decibels. */
export function toDecibels(p: Param, number: number, unit: string): number | null {
  if (!/^(%|m?v)$/.test(unit)) return null;
  const least = sign(p) < 0 ? p.max : p.min;
  if (number <= 0) return least;
  return sign(p) * 20 * Math.log10(unit === '%' ? number / 100 : number / (unit === 'mv' ? 10_000 : 10));
}
