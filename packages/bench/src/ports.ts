/* What the channels of the MOTU 828 (2024) are called on the unit. The computer only knows their numbers.
   The order is that of the unit's profile in alsa-ucm-conf (MOTU/D828-HiFi.conf), and of the numbers printed beside its
   jacks. An optical bank has 8 channels up to 48 kHz, 4 at 96 kHz, and none above. That profile does not have bank B: it
   is taken to follow bank A. The loopback can be moved to the first two inputs in CueMix 5, and then the names of the
   first twelve inputs are off by two. */
import type { Device } from '@livepatch/protocol';

/** `of` counts the channels of one name, `from` the number it begins with on the unit. `sides`: it is a left and a right. */
interface Run {
  name: string;
  of: number;
  from: number;
  sides?: boolean;
}
const INPUTS: Run[] = [
  { name: 'Mic', of: 2, from: 1 },
  { name: 'Line', of: 8, from: 3 },
  { name: 'Loopback', of: 2, from: 1, sides: true },
  { name: 'S/PDIF', of: 2, from: 1, sides: true },
];
const OUTPUTS: Run[] = [
  { name: 'Main', of: 2, from: 1, sides: true },
  { name: 'Line', of: 8, from: 3 },
  { name: 'Phones 1', of: 2, from: 1, sides: true },
  { name: 'Phones 2', of: 2, from: 1, sides: true },
  { name: 'S/PDIF', of: 2, from: 1, sides: true },
];
/** The runs of the 828 with this many channels, or null for another device. */
function runs(device: Device | undefined): Run[] | null {
  if (!device || !/828/.test(`${device.id} ${device.name}`)) return null;
  const fixed = device.direction === 'input' ? INPUTS : OUTPUTS;
  const each = (device.channels.length - fixed.reduce((n, r) => n + r.of, 0)) / 2;
  if (each !== 0 && each !== 4 && each !== 8) return null;
  return [...fixed, ...['Optical A', 'Optical B'].map((name) => ({ name, of: each, from: 1 }))];
}
/** What these channels are called, such as `Phones 1` or `Line 3–4`, or null where only their numbers are known. */
export function portName(device: Device | undefined, channels: number[]): string | null {
  const first = channels[0];
  if (!first) return null;
  const all = runs(device);
  if (!all) {
    const own = channels.map((c) => device?.channels[c - 1] ?? '');
    return own.some((name) => !name || /^AUX\d+$/i.test(name)) ? null : own.join('+');
  }
  let start = 1;
  for (const { name, of, from, sides } of all) {
    const at = first - start;
    start += of;
    if (at < 0 || at >= of) continue;
    const pair = channels.length === 2 && channels[1] === first + 1 && at + 1 < of;
    if (channels.length > 1 && !pair) return null;
    if (sides) return pair ? name : `${name} ${'LR'[at]}`;
    return pair ? `${name} ${from + at}–${from + at + 1}` : `${name} ${from + at}`;
  }
  return null;
}
