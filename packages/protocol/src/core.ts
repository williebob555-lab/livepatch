import { FrameReader, encodeRequest, encodeSample, type Levels } from './frames.ts';
import type { Answer, Edit, Event, Patch, Problem, Request } from './generated.ts';

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Command = Without<Request, 'id'>;

/** What a request without an answer in the form of a `Problem` rejects with. */
export const HUNG_UP: Problem = { code: 'noAudio', message: 'LivePatch\'s sound core is not running.' };

export interface Core {
  /** Rejects with a `Problem`. */
  request(command: Command): Promise<Answer>;
  /** Keeps a recording as a file. Answered with `sampled`. Rejects with a `Problem`. */
  sample(name: string, rate: number, left: Float32Array, right: Float32Array): Promise<Answer>;
  /** The next frame of levels. Ask for another one when this one is drawn. */
  levels(): Promise<Levels>;
  onEvent(listener: (event: Event) => void): () => void;
  /** Called at once, and then whenever the core comes or goes. Say `hello` each time it is up. */
  onState(listener: (up: boolean) => void): () => void;
}

/** Carries bytes to the core and back. */
export interface Line {
  send(data: Uint8Array): void;
  close(): void;
}
export type OpenLine = (on: { open(): void; data(piece: Uint8Array): void; close(): void }) => Line;

/** What the app window's preload script puts there. */
declare global {
  interface Window {
    livepatchLine?: OpenLine;
  }
}

/** In the app window over its bridge, and in a browser through `dev-server.mjs`. */
export function connect(open: OpenLine = window.livepatchLine ?? webSocketLine): Core {
  const events = new Set<(event: Event) => void>();
  const states = new Set<(up: boolean) => void>();
  let waiting = new Map<number, { done(answer: Answer): void; failed(problem: Problem): void }>();
  let levels: { done(levels: Levels): void; failed(problem: Problem): void }[] = [];
  let line: Line | undefined;
  let up = false;
  let last = 0;

  const state = (now: boolean): void => {
    up = now;
    for (const listener of [...states]) listener(up);
  };
  const dial = (): void => {
    const reader = new FrameReader();
    line = open({
      open: () => state(true),
      data: (piece) => {
        for (const incoming of reader.push(piece)) {
          if ('levels' in incoming) {
            levels.shift()?.done(incoming.levels);
            continue;
          }
          const { message } = incoming;
          if ('event' in message) {
            for (const listener of [...events]) listener(message);
            continue;
          }
          const asked = waiting.get(message.id);
          waiting.delete(message.id);
          if ('error' in message) asked?.failed(message.error);
          else asked?.done(message.ok);
        }
      },
      close: () => {
        const left = [...waiting.values(), ...levels];
        waiting = new Map();
        levels = [];
        for (const { failed } of left) failed(HUNG_UP);
        if (up) state(false);
        setTimeout(dial, 500);
      },
    });
  };
  dial();

  const next = () => (last = (last % 0x7fffffff) + 1);
  const send = (command: Command): number => {
    const id = next();
    line?.send(encodeRequest({ id, ...command } as Request));
    return id;
  };
  return {
    request: (command) =>
      new Promise((done, failed) => {
        if (!up) return failed(HUNG_UP);
        waiting.set(send(command), { done, failed });
      }),
    sample: (name, rate, left, right) =>
      new Promise((done, failed) => {
        if (!up) return failed(HUNG_UP);
        const id = next();
        line?.send(encodeSample(id, name, rate, left, right));
        waiting.set(id, { done, failed });
      }),
    levels: () =>
      new Promise((done, failed) => {
        if (!up) return failed(HUNG_UP);
        send({ command: 'levels' });
        levels.push({ done, failed });
      }),
    onEvent: (listener) => {
      events.add(listener);
      return () => events.delete(listener);
    },
    onState: (listener) => {
      states.add(listener);
      listener(up);
      return () => states.delete(listener);
    },
  };
}

const webSocketLine: OpenLine = (on) => {
  const socket = new WebSocket(`ws://${location.host}/core`);
  socket.binaryType = 'arraybuffer';
  socket.onopen = on.open;
  socket.onmessage = ({ data }) => on.data(new Uint8Array(data as ArrayBuffer));
  socket.onclose = on.close;
  return { send: (data) => socket.send(data as Uint8Array<ArrayBuffer>), close: () => socket.close() };
};

/** The patch after an `edited` event. Never changes the one it is given. */
export function follow(patch: Patch, event: { edits: Edit[]; patch?: Patch }): Patch {
  if (event.patch) return event.patch;
  const next: Patch = { ...patch, blocks: { ...patch.blocks }, cables: { ...patch.cables } };
  for (const edit of event.edits) {
    if (edit.edit === 'setAmount' || edit.edit === 'setLimits') {
      const cable = { ...next.cables[edit.id]! };
      const values = edit.edit === 'setAmount' ? { amount: edit.amount } : { lowest: edit.lowest, highest: edit.highest, only: edit.only ?? null };
      for (const [key, value] of Object.entries(values) as ['amount', never][]) {
        if (value === null) delete cable[key];
        else cable[key] = value;
      }
      next.cables[edit.id] = cable;
    } else if (edit.edit === 'setParam') {
      const block = next.blocks[edit.id]!;
      const params = { ...block.params };
      if (edit.value === null) delete params[edit.param];
      else params[edit.param] = edit.value;
      next.blocks[edit.id] = { ...block, params };
    } else if (edit.edit === 'moveBlock') {
      next.blocks[edit.id] = { ...next.blocks[edit.id]!, at: edit.at };
    } else if (edit.edit === 'setConfig') {
      const config = { ...next.blocks[edit.id]!.config };
      if (edit.value === null) delete config[edit.key];
      else config[edit.key] = edit.value;
      next.blocks[edit.id] = { ...next.blocks[edit.id]!, config };
    } else if (edit.edit === 'setLook') {
      next.blocks[edit.id] = { ...next.blocks[edit.id]!, look: edit.look };
    }
  }
  return next;
}
