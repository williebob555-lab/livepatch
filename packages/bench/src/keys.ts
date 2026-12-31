/* Keyboard shortcuts as KDE writes them, such as `Meta+Ctrl+1` or `F13`. */

const NAMED: Record<string, string> = {
  Tab: 'Tab', Enter: 'Return', NumpadEnter: 'Enter', Insert: 'Ins', Delete: 'Del', Backspace: 'Backspace', Pause: 'Pause', Home: 'Home', End: 'End', Space: 'Space',
  ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down', PageUp: 'PgUp', PageDown: 'PgDown', ContextMenu: 'Menu',
  MediaPlayPause: 'Media Play', MediaStop: 'Media Stop', MediaTrackPrevious: 'Media Previous', MediaTrackNext: 'Media Next', NumpadAdd: 'Plus',
};
const MODIFIERS = new Set(['Control', 'Alt', 'AltGraph', 'Shift', 'Meta', 'OS', 'CapsLock', 'NumLock']);

type Press = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;
/** The shortcut that was pressed. `null` while only Ctrl, Alt and the like are down, or, in `why`, what is wrong with it. */
export function pressed(e: Press): { keys: string } | { why: string } | null {
  if (MODIFIERS.has(e.key)) return null;
  const digit = e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : e.code.match(/^Key([A-Z])$/)?.[1];
  const alone = /^F(1[3-9]|2\d|3[0-5])$/.test(e.code) || e.code.startsWith('Media');
  const plain = e.key === '+' ? 'Plus' : e.key.length === 1 && e.key !== ' ' ? e.key : undefined;
  const key = NAMED[e.code] ?? (/^F\d+$/.test(e.code) ? e.code : undefined) ?? digit ?? letter ?? plain;
  if (!key) return { why: 'That key can not be used.' };
  if (!alone && !e.ctrlKey && !e.altKey && !e.metaKey) return { why: 'Hold Ctrl, Alt or Meta with it.' };
  if (e.shiftKey && (digit || (plain && !letter))) return { why: 'Take it without Shift.' };
  const down = [e.metaKey && 'Meta', e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code.startsWith('Numpad') && 'Num'];
  return { keys: [...down.filter(Boolean), key].join('+') };
}
