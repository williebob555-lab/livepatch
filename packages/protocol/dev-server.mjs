#!/usr/bin/env node
// For work on the interface in a browser: serves a folder, and connects the page
// to a core. Only for this machine.
//
//   node packages/protocol/dev-server.mjs <folder> [--core path/to/livepatch-core] [--port 4600]
//
// With --core it starts one with a simulated sound card, which needs no PipeWire
// and forgets its patch at the end. Without it, it takes the one that is running.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { core: { type: 'string' }, port: { type: 'string', default: '4600' } },
});
const folder = resolve(positionals[0] ?? '.');
let socketPath = process.env.LIVEPATCH_SOCKET ?? join(process.env.XDG_RUNTIME_DIR ?? '', 'livepatch/core.sock');
if (values.core) {
  const home = mkdtempSync(join(tmpdir(), 'livepatch-'));
  socketPath = join(home, 'core.sock');
  const env = { ...process.env, LIVEPATCH_SIMULATE: '1', LIVEPATCH_SOCKET: socketPath, LIVEPATCH_STATE: join(home, 'state') };
  const core = spawn(resolve(values.core), { env, stdio: 'inherit' });
  core.on('error', (error) => console.error(`${values.core}: ${error.message}`));
  for (const end of ['SIGINT', 'SIGTERM']) process.on(end, () => (core.kill(), process.exit()));
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer((request, response) => {
  let path = join(folder, normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)));
  try {
    if (statSync(path).isDirectory()) path = join(path, 'index.html');
    const content = readFileSync(path);
    response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(content);
  } catch {
    response.writeHead(404).end('not there');
  }
});

// Just enough of a WebSocket (RFC 6455) to carry bytes, so that it needs no package.
server.on('upgrade', (request, browser) => {
  // Any page in the browser could try. Only our own may.
  if (request.url !== '/core' || request.headers.origin !== `http://${request.headers.host}`) return browser.destroy();
  const core = connect(socketPath);
  core.on('connect', () => {
    const key = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    browser.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  });
  core.on('data', (data) => {
    const head = Buffer.alloc(10);
    head[0] = 0x82;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
    if (data.length < 126) head[1] = data.length;
    browser.write(data.length < 126 ? head.subarray(0, 2) : data.length < 65536 ? Buffer.from([0x82, 126, data.length >> 8, data.length & 255]) : head);
    browser.write(data);
  });
  let rest = Buffer.alloc(0);
  browser.on('data', (piece) => {
    rest = Buffer.concat([rest, piece]);
    while (rest.length >= 6) {
      let length = rest[1] & 127;
      let at = 2;
      if (length === 126) (length = rest.readUInt16BE(2)), (at = 4);
      else if (length === 127) {
        if (rest.length < 10) return;
        (length = Number(rest.readBigUInt64BE(2))), (at = 10);
      }
      if (rest.length < at + 4 + length) return;
      const mask = rest.subarray(at, at + 4);
      const content = Buffer.from(rest.subarray(at + 4, at + 4 + length)).map((byte, i) => byte ^ mask[i % 4]);
      const kind = rest[0] & 15;
      rest = rest.subarray(at + 4 + length);
      if (kind === 8) return browser.end();
      if (kind <= 2) core.write(content);
    }
  });
  for (const [one, other] of [[core, browser], [browser, core]]) {
    one.on('error', () => {});
    one.on('close', () => other.destroy());
  }
});
server.listen(Number(values.port), '127.0.0.1', () => console.log(`http://127.0.0.1:${values.port}`));
