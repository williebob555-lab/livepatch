/* Patches that come with the app. Each opens in a workspace of its own, beside what is already there. */
import type { Preset } from './workspaces.ts';
import calculator from '../presets/calculator.json';

export interface Ready {
  id: string;
  title: string;
  about: string;
  /** Other words to find it by. */
  also: string;
  /** The block whose picture stands for it. */
  shows: string;
  preset: Preset;
}
export const PRESETS: Ready[] = [
  {
    id: 'calculator',
    title: 'Calculator',
    about: 'Adds and takes away single digits with nothing but logic gates: 74 blocks and 152 cables. Opens in a tab of its own.',
    also: 'preset patch example math sum numbers digits',
    shows: 'keypad',
    preset: calculator as unknown as Preset,
  },
];
