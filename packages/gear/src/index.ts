import { CONSOLE } from './console.ts';
import { FORMS } from './gear.ts';
import { CAP_FORM, PACK_FORM } from './pack.ts';
import { MODULE_FORM } from './piano.ts';
import { PORTAL_FORM, UNIT_FORM } from './unit.ts';

FORMS.set('console', CONSOLE);
FORMS.set('unit', UNIT_FORM);
FORMS.set('module', MODULE_FORM);
FORMS.set('portal', PORTAL_FORM);
FORMS.set('pack', PACK_FORM);
FORMS.set('cap', CAP_FORM);

export * from './console.ts';
export * from './gear.ts';
export * from './looks.ts';
export * from './outline.ts';
export * from './paint.ts';
export * from './signals.ts';
export { BALLS, ROWS, SHOWS, type Show } from './shows.ts';
export { BLACK_KEY, KEY_BED, SINK, WHITE_KEY } from './piano.ts';
export { FADER, RAISED, Stage, standing, type Sight, type View } from './stage.ts';
export { TURN } from './shapes.ts';
export { CAP, PACK } from './pack.ts';
export { UNIT } from './unit.ts';
export { Glass, Page, type Pane } from './glass.ts';
