import type { Event, LevelsLayout, Reply, Request } from './generated.ts';

/** See crates/lp-protocol/src/wire.rs. */
const JSON_FRAME = 0;
const LEVELS_FRAME = 1;
const SAMPLE_FRAME = 2;

export interface Levels {
  /** The `id` of the layout that says what the numbers mean. */
  layout: number;
  /** Share of each cycle that the sound needed: 1 is the limit. */
  load: number;
  values: Float32Array;
}

export type Incoming = { message: Reply | Event } | { levels: Levels };

export function encodeRequest(request: Request): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(request));
  const frame = new Uint8Array(5 + text.length);
  new DataView(frame.buffer).setUint32(0, text.length + 1, true);
  frame[4] = JSON_FRAME;
  frame.set(text, 5);
  return frame;
}

/** A recording for a Sampler. The answer is `sampled`. */
export function encodeSample(id: number, name: string, rate: number, left: Float32Array, right: Float32Array): Uint8Array {
  const text = new TextEncoder().encode(name);
  const frame = new Uint8Array(5 + 12 + text.length + left.length * 8);
  const view = new DataView(frame.buffer);
  view.setUint32(0, frame.length - 4, true);
  frame[4] = SAMPLE_FRAME;
  [id, rate, text.length].forEach((n, i) => view.setUint32(5 + 4 * i, n, true));
  frame.set(text, 17);
  // In an array of its own, because this place in the frame need not be one where numbers can begin.
  const sound = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    sound[2 * i] = left[i]!;
    sound[2 * i + 1] = right[i]!;
  }
  frame.set(new Uint8Array(sound.buffer), 17 + text.length);
  return frame;
}

/** Puts the pieces that arrive on a socket together again. */
export class FrameReader {
  private rest = new Uint8Array(0);

  push(piece: Uint8Array): Incoming[] {
    const data = new Uint8Array(this.rest.length + piece.length);
    data.set(this.rest);
    data.set(piece, this.rest.length);
    const view = new DataView(data.buffer);
    const found: Incoming[] = [];
    let at = 0;
    while (data.length - at >= 4) {
      const length = view.getUint32(at, true);
      if (data.length - at - 4 < length) break;
      const kind = data[at + 4];
      const content = data.slice(at + 5, at + 4 + length);
      at += 4 + length;
      if (kind === JSON_FRAME) {
        found.push({ message: JSON.parse(new TextDecoder().decode(content)) as Reply | Event });
      } else if (kind === LEVELS_FRAME) {
        const numbers = new DataView(content.buffer);
        found.push({
          levels: {
            layout: numbers.getUint32(0, true),
            load: numbers.getFloat32(4, true),
            values: new Float32Array(content.buffer, 8),
          },
        });
      }
    }
    this.rest = data.slice(at);
    return found;
  }
}

/** Where in `Levels.values` the numbers of each cable, meter and parameter begin.
 * A reading is called `<block>` or `<block> strip.<id>/mod.<id>`. Meters are called `<block> strip.<id>` and `<block> mix.<id>`. */
export function indexLayout(layout: LevelsLayout): {
  cables: Map<string, { start: number; channels: number }>;
  meters: Map<string, { start: number; channels: number }>;
  readings: Map<string, number>;
  params: Map<string, number>;
  /** By block. */
  traces: Map<string, { start: number; count: number }>;
  /** Where the lowest sample of a cable is. The highest follows it. */
  swings: Map<string, number>;
} {
  const cables = new Map<string, { start: number; channels: number }>();
  const meters = new Map<string, { start: number; channels: number }>();
  const readings = new Map<string, number>();
  const params = new Map<string, number>();
  let at = 0;
  for (const { cable, channels } of layout.cables) {
    cables.set(cable, { start: at, channels });
    at += channels;
  }
  for (const { block, path, channels } of layout.meters) {
    meters.set(`${block} ${path}`, { start: at, channels });
    at += channels;
  }
  for (const { block, path } of layout.readings) readings.set(`${block} ${path}`.trim(), at++);
  for (const { block, param } of layout.params) params.set(`${block} ${param}`, at++);
  const traces = new Map<string, { start: number; count: number }>();
  // A core from before there were any says nothing about them.
  for (const { block, count } of layout.traces ?? []) {
    traces.set(block, { start: at, count });
    at += count;
  }
  const swings = new Map<string, number>();
  if (layout.swings) layout.cables.forEach(({ cable }, i) => swings.set(cable, at + 2 * i));
  return { cables, meters, readings, params, traces, swings };
}
