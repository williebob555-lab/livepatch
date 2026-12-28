/* The lettering of the gear. */
import archivo from '@livepatch/gear/fonts/archivo.woff2';
import inter from '@livepatch/gear/fonts/inter.woff2';

let fonts: Promise<unknown> | null = null;
/** The fonts have to be there before anything is measured or drawn with them. */
export const load = () =>
  (fonts ??= Promise.all(([['LivePatch Inter', inter, '700'], ['LivePatch Archivo', archivo, '900']] as const).map(async ([name, data, weight]) => document.fonts.add(await new FontFace(name, data, { weight }).load().catch(() => new FontFace(name, 'local("sans-serif")'))))));
