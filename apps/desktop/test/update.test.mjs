import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import update from '../dist/update.cjs';

const { check, explain, fetchRelease, forgive, github, hasFailed, look, newer, tidy, waiting } = update;
// A real one: the proof that GitHub built the package @sigstore/verify 3.0.0 on npm.
const proof = JSON.parse(readFileSync(new URL('proof.json', import.meta.url), 'utf8'));
const builder = 'https://github.com/sigstore/sigstore-js/.github/workflows/release.yml@refs/heads/main';
const statement = JSON.parse(Buffer.from(proof.dsseEnvelope.payload, 'base64').toString());
const digest = 'ab'.repeat(32);
const cache = mkdtempSync(join(tmpdir(), 'lp-sigstore-'));

const release = (tag, more = {}) => {
  const name = `livepatch-${tag.replace('linux-v', '')}-x86_64.tar.gz`;
  const asset = (name) => ({ name, size: 9, browser_download_url: `https://example.test/${name}` });
  return { tag_name: tag, draft: false, prerelease: false, body: 'News', assets: [asset(name), asset(`${name}.sigstore.json`)], ...more };
};
const list = (...all) => async () => Response.json(all);

test('compares versions by number', () => {
  assert.ok(newer('0.2.10', '0.2.9'));
  assert.ok(!newer('0.2.9', '0.2.9'));
  assert.ok(!newer('0.2.9', '0.3.0'));
});

test('finds the newest whole release for Linux', async () => {
  const all = [release('v9.9.9'), release('linux-v0.2.2'), release('linux-v0.2.10'), release('linux-v0.4.0', { assets: [] }),
    release('linux-v0.5.0', { draft: true }), release('linux-v0.6.0', { prerelease: true })];
  assert.equal((await look(github, '0.2.1', list(...all))).version, '0.2.10');
  assert.equal(await look(github, '0.2.10', list(...all)), undefined);
});

test('a proof is only good for its builder and its file', async () => {
  // It names its file by SHA-512, ours are named by SHA-256: so the signature is right and the file is not.
  await assert.rejects(check(proof, digest, builder, cache), /another file/);
  await assert.rejects(check(proof, digest, github.builder, cache), /identity/);
  await assert.rejects(check(proof, digest, builder.slice(0, -1), cache), /identity/);
  const changed = structuredClone(proof);
  statement.subject.push({ name: 'x', digest: { sha256: digest } });
  changed.dsseEnvelope.payload = Buffer.from(JSON.stringify(statement)).toString('base64');
  await assert.rejects(check(changed, digest, builder, cache), /mismatch/);
});

test('a release is put in place whole, or not at all', async () => {
  const from = mkdtempSync(join(tmpdir(), 'lp-release-'));
  const folder = mkdtempSync(join(tmpdir(), 'lp-data-'));
  writeFileSync(join(from, 'version'), '0.2.2\n');
  writeFileSync(join(from, 'core'), 'the core', { mode: 0o755 });
  execFileSync('tar', ['-czf', join(from, 'a.tar.gz'), '-C', from, 'version', 'core']);
  const archive = readFileSync(join(from, 'a.tar.gz'));
  const get = async (url) => (url.endsWith('.json') ? Response.json({}) : new Response(archive));
  const one = (version, size = archive.length) => ({
    version, notes: '', archive: { size, browser_download_url: 'a' }, proof: { browser_download_url: 'a.json' },
  });
  const wrong = async () => { throw new Error('not ours'); };
  await assert.rejects(fetchRelease(one('0.2.2'), folder, github, get, () => {}, wrong), /not ours/);
  await assert.rejects(fetchRelease(one('0.2.3'), folder, github, get, () => {}, async () => {}), /not 0.2.3/);
  await assert.rejects(fetchRelease(one('0.2.2', 5), folder, github, get, () => {}, async () => {}), /larger/);
  assert.deepEqual(readdirSync(join(folder, 'versions')), []);
  assert.equal(await waiting(folder, '0.2.1'), undefined);

  let seen;
  await fetchRelease(one('0.2.2'), folder, github, get, () => {}, async (_, sha256) => { seen = sha256; });
  assert.equal(seen, createHash('sha256').update(archive).digest('hex'));
  assert.equal(await waiting(folder, '0.2.1'), '0.2.2');
  assert.equal(await waiting(folder, '0.2.2'), undefined);
  mkdirSync(join(folder, 'failed'));
  writeFileSync(join(folder, 'failed/0.2.2'), '');
  assert.equal(await waiting(folder, '0.2.1'), undefined);
});

test('keeps the version before the one that runs', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lp-tidy-'));
  for (const version of ['0.2.8', '0.2.9', '0.2.10', '0.2.11']) mkdirSync(join(folder, 'versions', version), { recursive: true });
  await tidy(folder, '0.2.10');
  assert.deepEqual(readdirSync(join(folder, 'versions')).sort(), ['0.2.10', '0.2.11', '0.2.9']);
  assert.ok(!existsSync(join(folder, 'versions/0.2.8')));
});

test('a look ends when the network goes silent', async () => {
  // Answers as a network does: never, or with a piece and then never again.
  const silent = (_, { signal }) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason)));
  await assert.rejects(look(github, '0.2.1', silent, 50), (error) => /reach GitHub/.test(explain(error)));
  const stuck = async (_, { signal }) => new Response(new ReadableStream({
    start(out) {
      out.enqueue(new Uint8Array(3));
      signal.addEventListener('abort', () => out.error(signal.reason));
    },
  }));
  const folder = mkdtempSync(join(tmpdir(), 'lp-data-'));
  const { archive, proof: said } = { archive: { size: 9, browser_download_url: 'a' }, proof: { browser_download_url: 'a.json' } };
  await assert.rejects(fetchRelease({ version: '0.2.2', notes: '', archive, proof: said }, folder, github, stuck, () => {}, async () => {}, 50), /stopped answering/);
  assert.deepEqual(readdirSync(join(folder, 'versions')), []);
});

test('a version that failed can get another try', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lp-data-'));
  for (const what of ['versions/0.2.2', 'failed', 'tried/0.2.2']) mkdirSync(join(folder, what), { recursive: true });
  writeFileSync(join(folder, 'failed/0.2.2'), '');
  assert.equal(await waiting(folder, '0.2.1'), undefined);
  await forgive(folder, '0.2.2');
  assert.ok(!hasFailed(folder, '0.2.2') && !existsSync(join(folder, 'tried/0.2.2')));
  assert.equal(await waiting(folder, '0.2.1'), '0.2.2');
});
