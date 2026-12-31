/* Scenes of a mixer: every level, gain, pan and mute, and what is set in its modules, kept under a name in its config. */
import type { Block, Edit, Kind, Param } from '@livepatch/protocol';

type Kinds = (id: string) => Kind | undefined;
export const MOST_SCENES = 8;
export interface Scene {
  id: string;
  name: string;
  /** By the path of the parameter, as in `strip.a/mix.m1/level`, in its own unit. */
  params: Record<string, number>;
}
/** One for each key, with null for an empty one. */
export function scenesOf(b: Block): (Scene | null)[] {
  const list = b.config?.['scenes'];
  return Array.isArray(list) ? (list as (Scene | null)[]).slice(0, MOST_SCENES) : [];
}
/** Channels that no scene changes. */
export const safeIn = (b: Block) => (b.config?.['safe'] as string[] | undefined) ?? [];
/** What a scene holds. Solo is not in it: it is for listening, and nobody wants it back later. */
function* held(b: Block, kindOf: Kinds): Generator<[string, Param]> {
  const kind = kindOf(b.kind);
  for (const s of b.strips ?? []) {
    for (const q of kind?.strip?.params ?? []) if (q.id !== 'solo') yield [`strip.${s.id}/${q.id}`, q];
    for (const m of b.modules ?? []) for (const q of kindOf(m.kind)?.params ?? []) yield [`strip.${s.id}/mod.${m.id}/${q.id}`, q];
    for (const m of b.mixes ?? []) for (const q of kind?.mix?.sends ?? []) yield [`strip.${s.id}/mix.${m.id}/${q.id}`, q];
  }
  for (const m of b.mixes ?? []) for (const q of kind?.mix?.params ?? []) if (q.id !== 'solo') yield [`mix.${m.id}/${q.id}`, q];
}
const now = (b: Block, path: string, q: Param) => b.params?.[path] ?? q.default;

/** Puts how the mixer stands now on key `at`. The key keeps the name that it has. */
export function store(id: string, b: Block, at: number, kindOf: Kinds): Edit {
  const list = Array.from({ length: MOST_SCENES }, (_, i) => scenesOf(b)[i] ?? null);
  const params = Object.fromEntries([...held(b, kindOf)].map(([path, q]) => [path, now(b, path, q)]));
  list[at] = { id: list[at]?.id ?? `scene${at + 1}`, name: list[at]?.name ?? `Scene ${at + 1}`, params };
  return { edit: 'setConfig', id, key: 'scenes', value: list };
}
/** The list of scenes with another one on key `at`, or none. */
export function swap(id: string, b: Block, at: number, scene: Scene | null): Edit {
  const list = scenesOf(b).map((s, i) => (i === at ? scene : s));
  return { edit: 'setConfig', id, key: 'scenes', value: list.some(Boolean) ? list : null };
}
export function nameOfScene(id: string, b: Block, at: number): { now: string; usual: string; edits(name: string): Edit[] } {
  const scene = scenesOf(b)[at];
  const usual = `Scene ${at + 1}`;
  return { now: scene?.name ?? usual, usual, edits: (name) => (scene ? [swap(id, b, at, { ...scene, name: name || usual })] : []) };
}
/** What has to change for a scene. Safe channels stay as they are, and so do channels, mixes and modules that came later. */
export function recall(id: string, b: Block, s: Scene, kindOf: Kinds): Edit[] {
  const safe = safeIn(b);
  return [...held(b, kindOf)].flatMap(([param, q]): Edit[] => {
    if (safe.some((strip) => param.startsWith(`strip.${strip}/`))) return [];
    const value = s.params[param];
    if (value === undefined || Math.abs(value - now(b, param, q)) < 1e-6) return [];
    return [{ edit: 'setParam', id, param, value: value === q.default ? null : value }];
  });
}
/** Whether the mixer stands as in this scene. */
export const stands = (b: Block, s: Scene, kindOf: Kinds) => !recall('', b, s, kindOf).length;
