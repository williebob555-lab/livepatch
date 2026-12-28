import { CONSOLE } from './console.ts';
import { FORMS } from './gear.ts';

FORMS.set('console', CONSOLE);

export * from './console.ts';
export * from './gear.ts';
export * from './looks.ts';
export * from './outline.ts';
export * from './paint.ts';
export { FADER, Stage, type View } from './stage.ts';
