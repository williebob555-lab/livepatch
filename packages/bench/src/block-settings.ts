/* What can be set about a block besides its controls. The jacks of the 828 are here, and other kinds bring their own. */
import type { Block, Device, Edit } from '@livepatch/protocol';
import { jackName, nextJack, unused } from './blocks.ts';
import { channelsIn, oneMore } from './inputs.ts';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { appChannelsOf, appOf, channelsOf, deviceOf, isHardware, KINDS, lookOf, spelled, unitOf, valueOf } from './gear.ts';
import { portName } from './ports.ts';

export interface Settings {
  element: HTMLElement;
  /** Shows what is in the patch now. */
  refresh(): void;
}
/** Edits that make room for a block with more on it, from what the block will be. */
export type Room = (id: string, blocks: [string, Block][]) => Edit[];

export const hasSettings = (b: Block | undefined) => !!b && (isHardware(b.kind) || !!KINDS[b.kind]?.settings);

/** The settings of a block, or null if it has none. For the 828 any of its jacks will do, and `jack` is one whose
    channels are to be chosen. */
export function blockSettings(m: Mirror, id: string, room: Room = () => [], jack?: string): Settings | null {
  const first = m.patch.blocks[id];
  if (!first || !hasSettings(first)) return null;
  const element = el('div', { className: 'lp-set' });
  const show = isHardware(first.kind) ? hardware(m, unitOf(id, first), first.kind, room, jack) : KINDS[first.kind]!.settings!(m, id, room);
  const refresh = () => {
    // A name that is being typed stays as it is.
    const busy = focused(element);
    if (element.contains(busy) && busy instanceof HTMLInputElement && busy.type === 'text') return;
    fill(element, show());
  };
  refresh();
  return { element, refresh };
}

/** What has the keyboard, in the window that this element is in: a panel can be in one of its own. */
const focused = (element: Element) => element.ownerDocument.activeElement;
/** The keyboard stays with what it was on, or goes to the nearest thing left. */
export function fill(element: Element, children: HTMLElement[]): void {
  const all = () => [...element.querySelectorAll<HTMLElement>('button, select, input')].filter((e) => !(e as HTMLButtonElement).disabled);
  const old = all();
  const busy = focused(element);
  const at = old.indexOf(busy as HTMLElement);
  const name = busy?.ariaLabel;
  element.replaceChildren(...children);
  if (at < 0) return;
  const now = all();
  (now.find((e) => name && e.ariaLabel === name) ?? now[Math.min(at, now.length - 1)])?.focus();
}
/** One line: a name to type, and a way to take it out. */
export function line(name: string, hint: string, called: string, rename: (name: string) => void, remove: (() => void) | null, ...more: HTMLElement[]): HTMLElement {
  const field = el('input', { value: name, placeholder: hint, maxLength: 60, ariaLabel: `Name of ${called}`, spellcheck: false });
  field.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') field.blur();
    if (e.key !== 'Escape') return;
    field.value = name;
    field.blur();
  };
  field.onblur = () => {
    const now = field.value.trim();
    if (now !== name) rename(now);
  };
  const out = el('button', { textContent: 'Remove', ariaLabel: `Remove ${called}`, disabled: !remove });
  out.onclick = () => remove?.();
  return el('div', { className: 'lp-line' }, field, ...more, out);
}
/** How many there are, with less and more. */
export function count(title: string, n: number, less: (() => void) | null, more: (() => void) | null): HTMLElement {
  const [minus, plus] = [el('button', { textContent: '−', ariaLabel: `One less: ${title}`, disabled: !less }), el('button', { textContent: '+', ariaLabel: `One more: ${title}`, disabled: !more })];
  minus.onclick = () => less?.();
  plus.onclick = () => more?.();
  return el('div', { className: 'lp-count' }, el('span', { textContent: title }), minus, el('output', { textContent: String(n) }), plus);
}

/** What the clock in the jack of a Delay is. */
export const clockSettings = (m: Mirror, id: string, says = 'With a cable in its Clock jack, the echoes follow that clock, and the Time knob becomes Note. T is a triplet, D is dotted.') => (): HTMLElement[] => {
  const b = m.patch.blocks[id];
  const spec = m.kind(b?.kind ?? '')?.params.find((q) => q.id === 'pulses');
  if (!b || !spec) return [];
  const now = Math.round(valueOf(b, 'pulses', spec));
  const usual: [number, string][] = [[1, 'Once a beat'], [2, 'Every eighth'], [4, 'Every sixteenth, as the Sequencer'], [24, '24 times a beat, as drum machines']];
  if (!usual.some(([n]) => n === now)) usual.push([now, `${now} times a beat`]);
  const list = el('select', { ariaLabel: 'Clock' }, ...usual.sort(([a], [c]) => a - c).map(([n, text]) => el('option', { value: String(n), textContent: text })));
  list.value = String(now);
  list.onchange = () => void m.edit([{ edit: 'setParam', id, param: 'pulses', value: +list.value === spec.default ? null : +list.value }]);
  return [el('label', {}, 'Clock ticks', list), el('small', { textContent: says })];
};

/** The jacks that are in use, each with its channels. */
const hardware = (m: Mirror, unit: string, kind: string, room: Room, jack?: string) => {
  const input = kind === 'hardware-in';
  /** The jack whose channels are being chosen. */
  let chosen = jack ?? null;
  const show = (): HTMLElement[] => {
    const all = Object.entries(m.patch.blocks)
      .filter(([id, b]) => b.kind === kind && unitOf(id, b) === unit)
      .sort((a, b) => (lookOf(a[1]).row ?? 0) - (lookOf(b[1]).row ?? 0));
    const last = all[all.length - 1];
    if (!last) return [];
    const [, b] = last;
    const device = deviceOf(b, m.devices);
    const own = (b.config?.['device'] as string) ?? '';
    const devices = el('select', {}, el('option', { value: '', textContent: 'The computer’s own choice' }), ...m.devices.filter((d) => d.direction === (input ? 'input' : 'output')).map((d) => el('option', { value: d.id, textContent: `${d.name} (${d.channels.length})` })));
    if (own && !m.devices.some((d) => d.id === own)) devices.append(el('option', { value: own, textContent: 'Not connected' }));
    devices.value = own;
    devices.onchange = () => void m.edit(all.map(([id]) => ({ edit: 'setConfig', id, key: 'device', value: devices.value })));
    const add = () => {
      const id = newId('b');
      const next = nextJack(m, kind, { ...lookOf(b), unit, row: (lookOf(b).row ?? 0) + 1 }, own, b.at);
      const move = room(unit, [...all, [id, next]]);
      if (move[0]?.edit === 'moveBlock') next.at = move[0].at;
      void m.edit([{ edit: 'addBlock', id, block: next }, ...move]);
    };
    const remove = (id: string) => void m.edit([{ edit: 'removeBlock', id }]);
    const rows = all.flatMap(([id, jack]) => {
      const now = channelsOf(jack);
      const which = el('button', { className: 'lp-which', textContent: spelled(now) || 'Pick', title: portName(device, now) ?? '', ariaLabel: `Channels of ${jack.name}`, ariaExpanded: String(chosen === id) });
      which.onclick = () => {
        chosen = chosen === id ? null : id;
        fill(which.closest('.lp-set')!, show());
      };
      const row = line(jack.name, jack.name, jack.name, (name) => name && void m.edit([{ edit: 'renameBlock', id, name }]), all.length > 1 ? () => remove(id) : null, which);
      if (chosen !== id) return [row];
      return [row, now.length > 2 ? el('small', { textContent: 'Each of its channels is a speaker. Pick their outputs in the settings of the Speakers block.' }) : channels(m, id, jack, device, input)];
    });
    return [el('label', {}, 'Device', devices), count(input ? 'Inputs in use' : 'Outputs in use', all.length, all.length > 1 ? () => remove(last[0]) : null, add), ...rows];
  };
  return show;
};

/** The channels of an Audio In or an App Mic: each is a device with this name for apps. */
export function inputSettings(m: Mirror, id: string, room: Room): () => HTMLElement[] {
  const unit = unitOf(id, m.patch.blocks[id]!);
  /** The channel whose app is being chosen. */
  let chosen: string | null = null;
  const show = (): HTMLElement[] => {
    const all = channelsIn(m, unit);
    const last = all[all.length - 1];
    if (!last) return [];
    const remove = (one: string) => void m.edit([{ edit: 'removeBlock', id: one }]);
    const more = oneMore(m, unit, room);
    return [
      count('Channels', all.length, all.length > 1 ? () => remove(last[0]) : null, more && (() => void m.edit(oneMore(m, unit, room) ?? []))),
      ...all.flatMap(([one, b]) => {
        const rename = (name: string) => name && void m.edit([{ edit: 'renameBlock', id: one, name }]);
        if (all.length === 1) return [line(b.name, b.name, b.name, rename, null), ...appSettings(m, one, b)];
        const own = appOf(b);
        const which = el('button', { className: 'lp-which', textContent: own ? appChannelsOf(b).join('+') : 'Any', title: own ?? 'Any app that picks it', ariaLabel: `App of ${b.name}`, ariaExpanded: String(chosen === one) });
        which.onclick = () => {
          chosen = chosen === one ? null : one;
          fill(which.closest('.lp-set')!, show());
        };
        const row = line(b.name, b.name, b.name, rename, () => remove(one), which);
        return chosen === one ? [row, el('div', { className: 'lp-app' }, ...appSettings(m, one, b))] : [row];
      }),
      // One that is plugged into an app is no device that others could pick.
      ...(all.some(([, b]) => !appOf(b)) ? [el('small', { textContent: last[1].kind === 'app-in' ? 'Apps can play into each channel by its name.' : 'Apps can pick each one as a microphone by its name.' })] : []),
    ];
  };
  return show;
}

/** Mono or stereo, and which channels of the device. */
export function channels(m: Mirror, id: string, b: Block, device: Device | undefined, input: boolean): HTMLElement {
  const names = device?.channels ?? [];
  const now = channelsOf(b);
  const choose = (list: number[]) => {
    const edits: Edit[] = [{ edit: 'setConfig', id, key: 'channels', value: list }];
    // A name that only says the channels goes along with them.
    const usual = jackName(device, input, now);
    if (/^(In|Out) \d+(\+\d+)?( \d+)?$/.test(b.name) || (b.name.startsWith(usual) && /^( \d+)?$/.test(b.name.slice(usual.length)))) edits.push({ edit: 'renameBlock', id, name: unused(m, jackName(device, input, list), id) });
    void m.edit(edits);
  };
  return picker(names, now, choose, (those) => portName(device, those), 'This device is not connected.');
}
/** Buttons for mono or stereo, and for each channel or pair. */
function picker(names: string[], now: number[], choose: (list: number[]) => void, called: (those: number[]) => string | null | undefined, none: string): HTMLElement {
  const wide = now.length > 1;
  const mode = (text: string, stereo: boolean) => {
    const button = el('button', { textContent: text, ariaPressed: String(wide === stereo) });
    button.onclick = () => {
      const first = now[0] ?? 1;
      const low = first % 2 ? first : first - 1;
      if (wide !== stereo) choose(stereo ? [low, low + 1] : [first]);
    };
    return button;
  };
  const named = !!called([1]);
  const list = el('div', { className: `lp-list${named ? ' lp-named' : ''}` });
  for (let c = 1; c <= names.length; c += wide ? 2 : 1) {
    const those = wide && c < names.length ? [c, c + 1] : [c];
    const name = called(those);
    const button = el('button', { ariaPressed: String(now[0] === c) }, ...(name ? [el('span', { textContent: name })] : []), el(name ? 'small' : 'span', { textContent: those.join('+') }));
    button.onclick = () => choose(those);
    list.append(button);
  }
  return el('div', { className: 'lp-channels' }, el('div', { className: 'lp-row' }, mode('Mono', false), mode('Stereo', true)), names.length ? list : el('small', { textContent: none }));
}

/** Which app an Audio In or an App Mic is for: any that picks it as its device, or one with sockets of its own, such
    as Ableton. That one is plugged in by LivePatch, because its sound driver does not list our devices. */
function appSettings(m: Mirror, id: string, b: Block): HTMLElement[] {
  const input = b.kind === 'app-in';
  const set = (key: string, value: unknown): Edit => ({ edit: 'setConfig', id, key, value });
  const own = appOf(b);
  const apps = m.apps.filter((a) => a.direction === (input ? 'input' : 'output'));
  const app = apps.find((a) => a.id === own);
  const pick = el('select', { ariaLabel: input ? 'Sound from' : 'Sound to' }, el('option', { value: '', textContent: 'Any app that picks it' }), ...apps.map((a) => el('option', { value: a.id, textContent: `${a.name} (${a.channels.length})` })));
  if (own && !app) pick.append(el('option', { value: own, textContent: `${own}, not running` }));
  pick.value = own ?? '';
  pick.onchange = () => void m.edit(pick.value ? [set('app', pick.value), ...(own ? [] : [set('direct', true)])] : ['app', 'appChannels', 'direct'].map((key) => set(key, null)));
  const which = el('label', {}, input ? 'Sound from' : 'Sound to', pick);
  if (!own) return [which, el('small', { textContent: 'Ableton and other studio apps are listed here while they run with their sound on.' })];
  const direct = el('input', { type: 'checkbox', checked: b.config?.['direct'] === true });
  direct.onchange = () => void m.edit([set('direct', direct.checked || null)]);
  const side = input ? 'outputs' : 'inputs';
  return [
    which,
    picker(app?.channels ?? [], appChannelsOf(b), (list) => void m.edit([set('appChannels', list)]), () => null, 'Its channels are listed here while it runs with its sound on.'),
    ...(app ? [el('small', { textContent: `It has ${app.channels.length} ${side}. For more, raise their number in the settings of its sound driver, then pick the driver in the app again.` })] : []),
    el('label', { className: 'lp-check', title: 'Works while one cable joins this block to one hardware jack, with nothing in between' }, direct, 'Straight to hardware, for the least delay'),
  ];
}
