/* Effects in the channels of a mixer: which ones it has, in which order, and which rows are folded. */
import type { Block, Edit, Module, Param } from '@livepatch/protocol';
import { newId, type Mirror } from './core.ts';
import { KINDS, lookOf } from './gear.ts';

/** With all of these at their usual value, the effect leaves the sound alone and the core skips it. */
const WORKS: Record<string, string[]> = { eq: ['lowCut', 'low', 'mid', 'high'], compressor: ['threshold', 'makeUp'], 'noise-gate': ['threshold'] };
const SHORT: Record<string, string> = { eq: 'EQ', compressor: 'Comp', 'noise-gate': 'Gate' };
export const shortOf = (kind: string) => SHORT[kind] ?? KINDS[kind]?.title ?? kind;

/** Whether people can put effects into a mixer. Off until the rows have been looked at, everything else of them is ready. */
const OFFERED = false;
/** What can go into this mixer and is not in it yet. */
export const offered = (m: Mirror, b: Block): string[] => (OFFERED ? m.catalog.kinds : []).filter((k) => k.asModule && KINDS[k.id] && !b.modules?.some((q) => q.kind === k.id)).map((k) => k.id);
export const takes = (m: Mirror, b: Block, kind: string) => OFFERED && !!m.kind(b.kind)?.strip && !!m.kind(kind)?.asModule;

export const foldedIn = (b: Block): string[] => (lookOf(b) as { folded?: string[] }).folded ?? [];
export function fold(id: string, b: Block, module: string): { edits: Edit[]; then: Block } {
  const folded = foldedIn(b);
  const look = { ...lookOf(b), folded: folded.includes(module) ? folded.filter((q) => q !== module) : [...folded, module] };
  return { edits: [{ edit: 'setLook', id, look }], then: { ...b, look } };
}
export function put(id: string, b: Block, kind: string): { edits: Edit[]; then: Block } {
  const module: Module = { id: newId('e'), kind };
  const modules = [...(b.modules ?? []), module];
  return { edits: [{ edit: 'addModule', id, module, index: modules.length - 1 }], then: { ...b, modules } };
}
/** Whether it changes the sound of this channel, `on` or not. */
export const changed = (b: Block, path: string, kind: string, params: Param[]) =>
  (WORKS[kind] ?? params.map((q) => q.id).filter((q) => q !== 'on')).some((q) => (b.params?.[path + q] ?? params.find((s) => s.id === q)?.default) !== params.find((s) => s.id === q)?.default);
