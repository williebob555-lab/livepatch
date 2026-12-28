// Finds a newer LivePatch among the releases on GitHub, checks it, and puts it
// where `crates/lp-start` looks. Nothing that runs is touched: the new version is
// used from the next start on.
import { bundleFromJSON } from '@sigstore/bundle';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { getTrustedRoot } from '@sigstore/tuf';
import { toSignedEntity, toTrustMaterial, Verifier } from '@sigstore/verify';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

declare const TRUSTED_ROOT: unknown;

export interface Source {
  /** The list of releases. */
  releases: string;
  /** The workflow that is allowed to build them, with its branch. */
  builder: string;
}

export const github: Source = {
  releases: 'https://api.github.com/repos/williebob555-lab/livepatch/releases?per_page=50',
  builder: 'https://github.com/williebob555-lab/livepatch/.github/workflows/release.yml@refs/heads/main',
};

const ISSUER = 'https://token.actions.githubusercontent.com';
/** Releases of the app from before are called v0.1.8. */
const TAG = /^linux-v(\d+\.\d+\.\d+)$/;

interface Asset {
  name: string;
  size: number;
  browser_download_url: string;
}
export interface Release {
  version: string;
  notes: string;
  archive: Asset;
  proof: Asset;
}

export function newer(a: string, b: string): boolean {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  const at = left.findIndex((number, i) => number !== right[i]);
  return at >= 0 && left[at] > right[at];
}

/** The newest one that is complete, if it is newer than `than`. */
export async function look(source: Source, than: string, get: typeof fetch): Promise<Release | undefined> {
  const answer = await get(source.releases, { headers: { accept: 'application/vnd.github+json' } });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  let best: Release | undefined;
  for (const { tag_name, draft, prerelease, body, assets } of await answer.json()) {
    const version = TAG.exec(tag_name)?.[1];
    if (!version || draft || prerelease || !newer(version, best?.version ?? than)) continue;
    const named = (name: string) => assets.find((asset: Asset) => asset.name === name);
    const archive = named(`livepatch-${version}-x86_64.tar.gz`);
    const proof = named(`livepatch-${version}-x86_64.tar.gz.sigstore.json`);
    if (archive && proof) best = { version, notes: body ?? '', archive, proof };
  }
  return best;
}

/** Throws unless `builder` made a file with this SHA-256. */
export async function check(proof: unknown, sha256: string, builder: string, cache: string) {
  const bundle = bundleFromJSON(proof);
  if (bundle.content.$case !== 'dsseEnvelope') throw new Error('The proof is of another kind');
  const verify = (root: TrustedRoot) => {
    const exactly = `^${builder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    new Verifier(toTrustMaterial(root)).verify(toSignedEntity(bundle), {
      subjectAlternativeName: exactly,
      extensions: { issuer: ISSUER },
    });
  };
  try {
    verify(TrustedRoot.fromJSON(TRUSTED_ROOT));
  } catch (error) {
    // sigstore.dev changes its keys now and then.
    const root = await getTrustedRoot({ cachePath: cache }).catch(() => undefined);
    if (!root) throw error;
    verify(root);
  }
  const { payload, payloadType } = bundle.content.dsseEnvelope;
  if (payloadType !== 'application/vnd.in-toto+json') throw new Error('The proof is of another kind');
  const { subject } = JSON.parse(payload.toString());
  if (!subject.some((one: { digest?: { sha256?: string } }) => one.digest?.sha256 === sha256)) {
    throw new Error('The proof is for another file');
  }
}

/** Fetches a release into `folder`/versions. `tell` hears how much of it is there, from 0 to 1. */
export async function fetchRelease(
  release: Release,
  folder: string,
  source: Source,
  get: typeof fetch,
  tell: (part: number) => void,
  checkProof = check,
) {
  const { version, archive, proof } = release;
  const versions = join(folder, 'versions');
  const part = join(versions, `${version}.part`);
  await rm(part, { recursive: true, force: true });
  await mkdir(join(part, 'new'), { recursive: true });
  try {
    const answer = await get(archive.browser_download_url);
    if (!answer.ok || !answer.body) throw new Error(`GitHub answered ${answer.status}`);
    const file = join(part, 'archive');
    const out = await open(file, 'w');
    const hash = createHash('sha256');
    let size = 0;
    try {
      for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
        size += piece.length;
        if (size > archive.size) throw new Error('It is larger than announced');
        hash.update(piece);
        await out.write(piece);
        tell(size / archive.size);
      }
    } finally {
      await out.close();
    }
    const said = await get(proof.browser_download_url);
    if (!said.ok) throw new Error(`GitHub answered ${said.status}`);
    // Before anything in it is opened.
    await checkProof(await said.json(), hash.digest('hex'), source.builder, join(folder, 'sigstore'));
    await promisify(execFile)('tar', ['-xzf', file, '-C', join(part, 'new'), '--no-same-owner']);
    const inside = (await readFile(join(part, 'new/version'), 'utf8')).trim();
    if (inside !== version) throw new Error(`It is version ${inside} and not ${version}`);
    await rm(join(versions, version), { recursive: true, force: true });
    await rename(join(part, 'new'), join(versions, version));
  } finally {
    await rm(part, { recursive: true, force: true });
  }
}

/** The newest version that waits in `folder`, and has not failed. */
export async function waiting(folder: string, than: string): Promise<string | undefined> {
  const all = await readdir(join(folder, 'versions')).catch(() => []);
  return all
    .filter((name) => /^\d+\.\d+\.\d+$/.test(name) && newer(name, than) && !hasFailed(folder, name))
    .sort((a, b) => (newer(a, b) ? -1 : 1))[0];
}

export const hasFailed = (folder: string, version: string) => existsSync(join(folder, 'failed', version));
export const hasWorked = (folder: string, version: string) => existsSync(join(folder, 'worked', version, 'core'));

/** Removes what is older than `running`, except the one before it. */
export async function tidy(folder: string, running: string) {
  const all = await readdir(join(folder, 'versions')).catch(() => []);
  const old = all.filter((name) => /^\d+\.\d+\.\d+$/.test(name) && newer(running, name)).sort((a, b) => (newer(a, b) ? -1 : 1));
  for (const name of old.slice(1)) await rm(join(folder, 'versions', name), { recursive: true, force: true });
}
