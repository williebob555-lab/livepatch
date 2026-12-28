/* The look of everything around the bench: LiveBench's "Laboratory", in hammered enamel. */
import dock from 'dockview/dist/styles/dockview.css';
import w500 from '../assets/barlow-500.woff2';
import w600 from '../assets/barlow-600.woff2';
import w700 from '../assets/barlow-700.woff2';
import enamel from '../assets/enamel-dark.webp';
import inter from '../assets/inter-variable.woff2';
import own from './style.css';

const url = (data: Uint8Array<ArrayBuffer>) => URL.createObjectURL(new Blob([data], { type: 'font/woff2' }));
const face = (family: string, weight: string, data: Uint8Array<ArrayBuffer>) => `@font-face { font-family: '${family}'; font-weight: ${weight}; src: url('${url(data)}') format('woff2'); }`;

/** In one sheet on the page, from where it is copied into every window that a panel moves to. */
export function dress(): HTMLStyleElement {
  const sheet = document.createElement('style');
  sheet.textContent = [
    face('LivePatch Label', '500', w500),
    face('LivePatch Label', '600', w600),
    face('LivePatch Label', '700', w700),
    face('LivePatch Text', '100 900', inter),
    dock,
    own.replace('ENAMEL', enamel),
  ].join('\n');
  document.head.append(sheet);
  return sheet;
}
