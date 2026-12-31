import { CONSOLE } from './console.ts';
import { FORMS } from './gear.ts';
import { PACK_FORM } from './pack.ts';
import { PORTAL_FORM, UNIT_FORM } from './unit.ts';

FORMS.set('console', CONSOLE);
FORMS.set('unit', UNIT_FORM);
FORMS.set('portal', PORTAL_FORM);
FORMS.set('pack', PACK_FORM);

export * from './console.ts';
export * from './gear.ts';
export * from './looks.ts';
export * from './outline.ts';
export * from './paint.ts';
export { FADER, Stage, type View } from './stage.ts';
export { TURN } from './shapes.ts';
export { PACK } from './pack.ts';
export { UNIT } from './unit.ts';
export { Glass, Page, type Pane } from './glass.ts';
