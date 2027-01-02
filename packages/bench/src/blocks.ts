/* New blocks, as they are when they come out of the library. */
import type { Block, Device, Point as Place } from '@livepatch/protocol';
import { newId, type Mirror } from './core.ts';
import { channelsOf, isHardware, KINDS, mainDevice, type Look } from './gear.ts';
import { portName } from './ports.ts';
import { FIRST_SKIN } from './skins.ts';
import { arrange, SPEAKERS } from './surround.ts';
import { isUnit } from './unit.ts';

/** A name that no block has yet, except the one with the id `self`. */
export function unused(m: Mirror, title: string, self = ''): string {
  const taken = new Set(Object.entries(m.patch.blocks).flatMap(([id, b]) => (id === self ? [] : [b.name])));
  for (let n = 1; ; n++) if (!taken.has(n > 1 ? `${title} ${n}` : title)) return n > 1 ? `${title} ${n}` : title;
}
/** What a jack is called until a person names it. */
export const jackName = (device: Device | undefined, input: boolean, channels: number[]) => portName(device, channels) ?? `${input ? 'In' : 'Out'} ${channels.join('+')}`;
/** A jack of the hardware that no block uses yet, or the first. */
export function nextJack(m: Mirror, kind: string, look: Look, device: string | undefined, at: Place): Block {
  const input = kind === 'hardware-in';
  const dev = device === undefined ? mainDevice(m.devices, input) : m.devices.find((d) => d.id === device);
  const id = device ?? dev?.id ?? '';
  const used = new Set(Object.values(m.patch.blocks).filter((b) => b.kind === kind && ((b.config?.['device'] as string) || '') === id).flatMap(channelsOf));
  const count = dev?.channels.length ?? 2;
  const wide = input || count < 2 ? 1 : 2;
  let channels = wide === 1 ? [1] : [1, 2];
  for (let c = 1; c + wide - 1 <= count; c += wide) {
    const those = wide === 1 ? [c] : [c, c + 1];
    if (those.some((q) => used.has(q))) continue;
    channels = those;
    break;
  }
  return { kind, name: unused(m, jackName(dev, input, channels)), at, config: { device: id, channels }, look };
}
export function fresh(m: Mirror, kind: string, id: string): Block {
  const at = { x: 0, y: 0 };
  if (isHardware(kind)) return nextJack(m, kind, { unit: id, row: 0 }, undefined, at);
  if (kind === 'group-in' || kind === 'group-out') return { kind, name: kind === 'group-in' ? 'In' : 'Out', at, look: {} };
  if (isUnit(kind)) return { kind, name: unused(m, KINDS[kind]!.title), at, look: { skin: FIRST_SKIN } };
  const block: Block = { kind, name: unused(m, KINDS[kind]!.title), at };
  if (kind === 'app-in' || kind === 'app-out') block.config = { channels: 2 };
  if (kind === 'mixer') Object.assign(block, { strips: [1, 2].map(() => ({ id: newId('s'), name: '' })), mixes: [{ id: 'main', name: 'Main', channels: 2 }], params: { 'mix.main/solo': 1 } });
  if (kind === SPEAKERS) Object.assign(block, arrange(m, 'Stereo'));
  return block;
}
