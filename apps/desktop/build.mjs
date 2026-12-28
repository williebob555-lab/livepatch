// Builds the page of the window and the updater of the app into dist/.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const packages = resolve(here, '../../packages');
// Not in node_modules: npm follows a link there and empties the packages.
const modules = resolve(here, 'dist/modules');
await mkdir(modules, { recursive: true });
await rm(resolve(modules, '@livepatch'), { force: true });
await symlink(packages, resolve(modules, '@livepatch'));

await build({
  entryPoints: [resolve(here, 'page.ts')],
  outfile: resolve(here, 'dist/page/page.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome130',
  loader: { '.woff2': 'binary', '.css': 'text', '.webp': 'dataurl' },
  nodePaths: [modules, resolve(here, 'node_modules')],
  logLevel: 'warning',
});
await cp(resolve(here, 'page.html'), resolve(here, 'dist/page/index.html'));
await cp(resolve(packages, 'panels/popout.html'), resolve(here, 'dist/page/popout.html'));

// The keys of sigstore.dev that a release is checked against. The app asks for newer ones if these don't fit.
const seeds = JSON.parse(await readFile(resolve(here, 'node_modules/@sigstore/tuf/seeds.json'), 'utf8'));
const root = Buffer.from(seeds['https://tuf-repo-cdn.sigstore.dev'].targets['trusted_root.json'], 'base64').toString();

await build({
  entryPoints: [resolve(here, 'update.ts')],
  outfile: resolve(here, 'dist/update.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  define: { TRUSTED_ROOT: root },
  logLevel: 'warning',
});
