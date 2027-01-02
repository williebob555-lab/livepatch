/* Two bodies for one block: a pedal with jacks in its sides, and a module for the rack. What it does, its settings and its
   cables are the same in both, so it can change at any time. Which one a block wears is `look.body`. `BODIES`
   has the kinds with several, the first being what comes out of the Library. */
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { rgb } from '@livepatch/gear';
import { fitted, foot, glass, gripsOf, heading, key, KINDS, knob, lookOf, part, pedal as effect, sides, valueOf, word, type Piece } from './gear.ts';
import { buildKeypad } from './logic.ts';
import { buildKeyboard } from './piano.ts';
import { buildChance, buildCurves, buildDice, buildQuantizer, buildXy } from './modulation.ts';
import { buildArp, buildChord, buildClock, buildCvMidi, buildMidiCv, buildMidiOut, buildPoly, buildRoll } from './midi.ts';
import { buildParametric } from './parametric.ts';
import { rings, type Box } from './screens.ts';
import { buildSampler } from './sampler.ts';
import { buildSequencer } from './sequencer.ts';
import { buildModule, PANELS } from './synth.ts';
import { buildPanner } from './surround.ts';
import { buildTracker } from './tracker.ts';
import { buildTuner } from './tuner.ts';
import { buildScope, buildSpectrum, buildStereo, buildVisualizer } from './views.ts';

export interface Body {
  id: string;
  title: string;
  build(p: Piece, id: string, b: Block, m: Mirror): void;
}
export const bodyOf = (b: Block): Body | undefined => {
  const all = BODIES[b.kind];
  return all?.find((q) => q.id === lookOf(b).body) ?? all?.[0];
};

/** Where everything is on a pedal. What its screen shows is the same as on the module, see `PANELS`. */
interface Floor {
  w: number;
  h: number;
  knobs: [param: string, x: number, y: number, r: number][];
  /** By how high they are in their side. */
  jacks: [port: string, y: number][];
  /** Left end, height, room and size of its name. */
  name: [x: number, y: number, most: number, size: number];
  screen?: Box;
  /** Its level: left end, height and length. */
  level?: [x: number, y: number, w: number];
  switch?: [x: number, y: number, r: number];
  /** Room for the names of its jacks. */
  most?: number;
  /** Room for the lettering of a small knob. */
  wide?: number;
}
const screen = (w: number, h: number): Box => ({ x: 14, y: 14, w: w - 28, h });
const FLOORS: Record<string, Floor> = {
  // One knob needs no more than half a pedal.
  gain: { w: 140, h: 160, knobs: [['gain', 70, 48, 25]], jacks: [['in', 60], ['out', 60]], switch: [112, 132, 15], name: [12, 134, 78, 22] },
  // Each input has its knob in the same line.
  mix: { w: 160, h: 280, knobs: [['level1', 80, 34, 17], ['level2', 80, 114, 17], ['level3', 80, 194, 17]], jacks: [['in1', 40], ['in2', 120], ['in3', 200], ['out', 120]], name: [14, 256, 132, 24] },
  'midi-in': { w: 200, h: 260, screen: screen(200, 46), knobs: [['glide', 88, 130, 24]], jacks: [['midi', 140], ['notes', 80], ['pitch', 120], ['gate', 160], ['velocity', 200], ['mod', 240]], most: 46, name: [14, 234, 118, 24] },
  oscillator: {
    w: 280, h: 280, screen: screen(280, 60), most: 36, wide: 44,
    knobs: [['frequency', 96, 134, 23], ['fine', 158, 106, 12], ['width', 204, 106, 12], ['fmAmount', 158, 172, 12], ['pwmAmount', 204, 172, 12]],
    jacks: [['pitch', 100], ['fm', 140], ['pwm', 180], ['sine', 100], ['triangle', 140], ['saw', 180], ['pulse', 220]],
    name: [14, 252, 210, 26],
  },
  filter: {
    w: 240, h: 260, screen: screen(240, 60), most: 34, wide: 44,
    knobs: [['cutoff', 92, 134, 23], ['resonance', 168, 106, 12], ['drive', 146, 168, 12], ['amount', 190, 168, 12]],
    jacks: [['in', 100], ['pitch', 140], ['cv', 180], ['out', 100]],
    name: [14, 234, 210, 26],
  },
  envelope: { w: 200, h: 260, screen: screen(200, 80), knobs: [['attack', 78, 118, 11], ['decay', 122, 118, 11], ['sustain', 78, 176, 11], ['release', 122, 176, 11]], wide: 42, jacks: [['gate', 140], ['out', 140]], most: 30, name: [14, 236, 172, 24] },
  vca: { w: 160, h: 220, level: [18, 22, 124], knobs: [['level', 80, 68, 15], ['amount', 80, 140, 15]], jacks: [['in', 80], ['cv', 140], ['out', 80]], name: [14, 201, 132, 22] },
  lfo: { w: 200, h: 260, screen: screen(200, 60), knobs: [['rate', 92, 134, 25]], jacks: [['reset', 140], ['sine', 100], ['triangle', 140], ['square', 180], ['random', 220]], most: 46, name: [14, 234, 120, 26] },
  noise: { w: 140, h: 200, screen: { x: 14, y: 36, w: 58, h: 108 }, knobs: [], jacks: [['white', 60], ['pink', 100], ['red', 140]], most: 32, name: [14, 176, 112, 24] },
  'sample-hold': { w: 180, h: 220, screen: screen(180, 54), knobs: [['glide', 91, 120, 22]], jacks: [['in', 100], ['trigger', 140], ['out', 100]], most: 34, name: [14, 198, 152, 22] },
  follower: { w: 200, h: 260, screen: screen(200, 60), knobs: [['gain', 76, 103, 11], ['attack', 124, 103, 11], ['release', 76, 164, 11], ['threshold', 124, 164, 11]], wide: 46, jacks: [['in', 120], ['out', 100], ['inverted', 140], ['gate', 180]], most: 32, name: [14, 234, 172, 24] },
  beat: { w: 200, h: 260, screen: screen(200, 74), knobs: [['sense', 100, 122, 14], ['clocks', 74, 178, 11], ['speed', 126, 178, 11]], wide: 50, jacks: [['in', 140], ['clock', 120], ['beat', 160]], most: 36, name: [14, 234, 172, 24] },
  logic: { w: 160, h: 200, screen: screen(160, 60), knobs: [['type', 80, 114, 15]], jacks: [['a', 100], ['b', 140], ['out', 120]], name: [14, 178, 132, 22] },
  display: { w: 200, h: 340, screen: { x: 62, y: 14, w: 124, h: 200 }, knobs: [], jacks: [['bit1', 40], ['bit2', 80], ['bit4', 120], ['bit8', 160], ['minus', 200], ['plus', 240], ['lit', 280]], most: 32, name: [62, 312, 124, 26] },
  math: { w: 220, h: 260, screen: screen(220, 80), knobs: [['amountA', 58, 120, 12], ['amountB', 58, 180, 12], ['offset', 118, 148, 15]], wide: 44, jacks: [['a', 120], ['b', 180], ['sum', 120], ['inverted', 160], ['product', 200]], most: 50, name: [14, 238, 192, 24] },
};
function buildPedal(p: Piece, id: string, b: Block, m: Mirror): void {
  const floor = FLOORS[b.kind]!;
  const panel = PANELS[b.kind]!;
  const kind = m.kind(b.kind);
  const params = kind?.params ?? [];
  Object.assign(p, { w: floor.w, h: floor.h });
  sides(p, id, kind, floor.jacks, floor.most);

  const pane = floor.screen;
  if (pane) {
    // The face is flat from above the screen.
    p.round = 4.5;
    p.panes = [{ part: 'screen', ...pane }];
    const lit = p.look.cable;
    const read = (param: string) => {
      const spec = params.find((q) => q.id === param);
      return spec ? valueOf(b, param, spec) : 0;
    };
    const box: Box = { x: pane.x + 8, y: pane.y + 8, w: pane.w - 16, h: pane.h - 16 };
    const grips = panel.grips?.(read) ?? [];
    p.drawn = [...(panel.draw?.(read, box, lit) ?? []), ...rings(box, lit, grips)].map((q) => ({ ...q, part: 'screen' }));
    if (panel.stages) p.stages = panel.stages(read, box, lit).map((all) => all.map((q) => ({ ...q, part: 'screen' })));
    if (panel.lamps) {
      const lamps = panel.lamps(read, box, lit);
      p.lamps = (now) => lamps(now).map((q) => ({ ...q, part: 'screen' }));
    }
    if (grips.length) p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, params, 'screen');
    if (panel.text) p.words.push(fitted(word(p, panel.text(b, m, id), pane.x + pane.w / 2, pane.y + pane.h / 2, 12, { color: lit, part: 'screen' }), pane.w - 14, 7));
    part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
  }
  if (floor.level) {
    const [x, y, w] = floor.level;
    p.round = 4.5;
    p.meters.push({ id: 'level', part: 'level', x, y, w, h: 16, upright: false });
    part(p, 'level', 'Level', [x, y], [x - 5, y - 5, x + w + 5, y + 21]);
  }
  for (const [param, x, y, r] of floor.knobs) {
    const spec = params.find((q) => q.id === param);
    if (!spec) continue;
    const wide = r > 15 ? 60 : floor.wide ?? 60;
    const half = wide / 2;
    knob(p, id, b, param, spec, x, y, r, wide);
    part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - Math.max(half, r + 7), y - r - 8, x + Math.max(half, r + 7), y + r + 28]);
  }
  const on = floor.switch && params.find((q) => q.id === 'on');
  if (on) foot(p, id, b, on, ...floor.switch!);
  const [x, y, most, size] = floor.name;
  heading(p, id, b.name, KINDS[b.kind]!.title, x, y, most, size);
  part(p, 'name', 'Name', [x, y], [x - 3, y - size * 0.5 - 12, x + most + 2, y + size * 0.5 + 3]);
}

const [RED, GREEN] = [rgb('#ff3b2f'), rgb('#3ddc84')];
/** Makes a control one of the keys of a tape machine. Clear only ever turns, so it has no light. */
export function asTape(p: Piece, param: string): void {
  const c = p.controls.find((q) => q.id === param);
  const action = p.actions.get(param);
  if (!c || action?.does !== 'param') return;
  action.now = true;
  if (param === 'clear') c.value = 0;
  else c.lit = param === 'record' ? RED : GREEN;
}
/** Wide, for the loop, with a footswitch each to record and to play. */
function buildLooper(p: Piece, id: string, b: Block, m: Mirror): void {
  Object.assign(p, { w: 300, h: 260, round: 4.5 });
  sides(p, id, m.kind(b.kind), [['in', 180], ['out', 180]]);
  glass(p, id, b, m, { x: 14, y: 14, w: 272, h: 88 });
  ['start', 'end', 'speed', 'keep', 'mix'].forEach((param, i) => {
    const spec = m.kind(b.kind)?.params.find((q) => q.id === param);
    if (!spec) return;
    const [x, y] = [150 + (i - 2) * 52, 127];
    knob(p, id, b, param, spec, x, y, 12, 50);
    part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 26, y - 20, x + 26, y + 37]);
  });
  for (const [param, x] of [['record', 178], ['play', 246]] as const) {
    const spec = m.kind(b.kind)?.params.find((q) => q.id === param);
    if (!spec) continue;
    p.controls.push({ id: param, part: param, type: 'foot', x, y: 222, r: 18, length: 0, value: valueOf(b, param, spec) >= 0.5 ? 1 : 0 });
    p.actions.set(param, { does: 'param', block: id, param, spec });
    asTape(p, param);
    p.names.set(`label ${param}`, { block: id, label: { id: param, usual: spec.title } });
    p.words.push(fitted(word(p, p.style.labels?.[param] ?? spec.title, x, 186, 10, { part: param, names: `label ${param}` }), 60, 7));
    part(p, param, spec.title, [x, 222], [x - 28, 178, x + 28, 250]);
  }
  const clear = m.kind(b.kind)?.params.find((q) => q.id === 'clear');
  if (clear) {
    key(p, id, b, clear, 126, 212);
    asTape(p, 'clear');
    part(p, 'clear', clear.title, [126, 212], [106, 198, 146, 240]);
  }
  heading(p, id, b.name, KINDS[b.kind]!.title, 14, 234, 92, 22);
  part(p, 'name', 'Name', [14, 234], [11, 211, 106, 250]);
}

const pedal = (build: Body['build']): Body => ({ id: 'pedal', title: 'pedal', build });
const module = (build: Body['build']): Body => ({ id: 'module', title: 'Eurorack module', build });
const [stomp, rack] = [pedal(buildPedal), module(buildModule)];
const screened = pedal((p, id, b, m) => effect(p, id, b, m, KINDS[b.kind]!.title));
export const BODIES: Record<string, Body[]> = {
  gain: [stomp, rack],
  mix: [stomp, rack],
  eq: [screened, rack],
  'parametric-eq': [pedal((...all) => buildParametric(...all, true)), module((...all) => buildParametric(...all))],
  compressor: [screened, rack],
  'noise-gate': [screened, rack],
  delay: [screened, rack],
  reverb: [screened, rack],
  looper: [pedal(buildLooper), rack],
  wavefolder: [screened, rack],
  vowel: [screened, rack],
  shifter: [screened, rack],
  comb: [screened, rack],
  tuner: [pedal((...all) => buildTuner(...all, true)), module((...all) => buildTuner(...all))],
  tracker: [module((...all) => buildTracker(...all)), pedal((...all) => buildTracker(...all, true))],
  ...Object.fromEntries(['midi-in', 'oscillator', 'filter', 'envelope', 'vca', 'lfo', 'noise', 'sample-hold', 'math', 'logic', 'display', 'follower', 'beat'].map((kind) => [kind, [rack, stomp]])),
  keyboard: [module((...all) => buildKeyboard(...all)), pedal((...all) => buildKeyboard(...all, true))],
  keypad: [module((...all) => buildKeypad(...all)), pedal((...all) => buildKeypad(...all, true))],
  sampler: [module((...all) => buildSampler(...all)), pedal((...all) => buildSampler(...all, true))],
  ...Object.fromEntries(Object.entries({ curves: buildCurves, chance: buildChance, dice: buildDice, quantizer: buildQuantizer, xy: buildXy }).map(([kind, build]) => [kind, [module((...all) => build(...all)), pedal((...all) => build(...all, true))]])),
  ...Object.fromEntries(Object.entries({ 'midi-cv': buildMidiCv, 'cv-midi': buildCvMidi, 'midi-out': buildMidiOut, clock: buildClock, arp: buildArp, chord: buildChord, roll: buildRoll }).map(([kind, build]) => [kind, [module((...all) => build(...all)), pedal((...all) => build(...all, true))]])),
  ...Object.fromEntries(Object.entries({ scope: buildScope, spectrum: buildSpectrum, 'stereo-view': buildStereo, visualizer: buildVisualizer }).map(([kind, build]) => [kind, [module((...all) => build(...all)), pedal((...all) => build(...all, true))]])),
  panner: [module((...all) => buildPanner(...all)), pedal((...all) => buildPanner(...all, true))],
  poly: [module((...all) => buildPoly(...all)), pedal((...all) => buildPoly(...all, true))],
  sequencer: [module((...all) => buildSequencer(...all)), pedal((...all) => buildSequencer(...all, true))],
};
