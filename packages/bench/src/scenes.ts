/* Scenes of a mixer: every level, gain, pan and mute, kept under a name in its config. */
import type { Block, Edit, Kind, Param } from '@livepatch/protocol';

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
/** What a scene holds. Solo is not in it: it is for listening, and nobody wants it back later. */
function* held(b: Block, kind: Kind | undefined): Generator<[string, Param]> {
  for (const s of b.strips ?? []) {
    for (const q of kind?.strip?.params ?? []) if (q.id !== 'solo') yield [`strip.${s.id}/${q.id}`, q];
    for (const m of b.mixes ?? []) for (const q of kind?.mix?.sends ?? []) yield [`strip.${s.id}/mix.${m.id}/${q.id}`, q];
  }
  for (const m of b.mixes ?? []) for (const q of kind?.mix?.params ?? []) if (q.id !== 'solo') yield [`mix.${m.id}/${q.id}`, q];
}
const now = (b: Block, path: string, q: Param) => b.params?.[path] ?? q.default;

/** Puts how the mixer stands now on key `at`. The key keeps the name that it has. */
export function store(id: string, b: Block, at: number, kind: Kind | undefined): Edit {
  const list = Array.from({ length: MOST_SCENES }, (_, i) => scenesOf(b)[i] ?? null);
  const params = Object.fromEntries([...held(b, kind)].map(([path, q]) => [path, now(b, path, q)]));
  list[at] = { id: list[at]?.id ?? `scene${at + 1}`, name: list[at]?.name ?? `Scene ${at + 1}`, params };
  return { edit: 'setConfig', id, key: 'scenes', value: list };
}
/** What has to change for a scene. Channels and mixes that came later stay as they are. */
export function recall(id: string, b: Block, s: Scene, kind: Kind | undefined): Edit[] {
  return [...held(b, kind)].flatMap(([param, q]): Edit[] => {
    const value = s.params[param];
    if (value === undefined || Math.abs(value - now(b, param, q)) < 1e-6) return [];
    return [{ edit: 'setParam', id, param, value: value === q.default ? null : value }];
  });
}
/** Whether the mixer stands as in this scene. */
export const stands = (b: Block, s: Scene, kind: Kind | undefined) => !recall('', b, s, kind).length;
