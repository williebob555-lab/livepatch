import type { Param } from './generated.ts';

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** Where a knob stands, 0 to 1. The same as `Param::to_travel` in the core. */
export function toTravel(param: Param, value: number): number {
  const { min, max, curve } = param;
  const span = max - min;
  if (span <= 0) return 0;
  const v = clamp(value, min, max);
  if (curve.type === 'log') return Math.log(v / min) / Math.log(max / min);
  const share = (v - min) / span;
  return curve.type === 'power' ? share ** (1 / curve.exponent) : share;
}

export function fromTravel(param: Param, travel: number): number {
  const { min, max, curve } = param;
  const t = clamp(travel, 0, 1);
  if (curve.type === 'log') return min * (max / min) ** t;
  return min + (curve.type === 'power' ? t ** curve.exponent : t) * (max - min);
}

/** The path of a parameter inside its block. */
export function paramPath(param: string, place: { strip?: string; mix?: string; module?: string } = {}): string {
  const strip = place.strip === undefined ? '' : `strip.${place.strip}/`;
  const mix = place.mix === undefined ? '' : `mix.${place.mix}/`;
  const module = place.module === undefined ? '' : `mod.${place.module}/`;
  return strip + mix + module + param;
}
