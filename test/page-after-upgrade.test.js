// tree-wide: runs the program in a copy laid out like an install
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { freeTestPort, packagedCopy } from './helpers/packaged-copy.js';
import { pollUntil } from './helpers/poll-until.js';

// Every address that answers with a file whose name stays the same from version to version.
const PAGES = ['/', '/index.html', '/overview', '/m', '/m/builds'];
const FILES = ['/m-sw.js', '/manifest.webmanifest', '/favicon.ico', '/favicon.svg', '/apple-touch-icon.png',
  '/icon-192.png', '/icon-512.png', '/icon-512-maskable.png'];
const SCRIPT = '/assets/index-AbCd1234.js';
const PACKED = new Date('1985-10-26T08:15:00Z'); // the date npm writes on every file of a package

/** One version of the built app: same sizes and dates in every version, only the content differs. */
function writeVersion(dist, version) {
  const put = (path, text) => {
    const file = join(dist, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, PACKED, PACKED);
  };
  put('/index.html', `<p>page of version ${version}</p>`);
  for (const path of FILES) put(path, `${path} of version ${version}`);
  put(SCRIPT, 'same name, same content');
}

/** As a browser asks: without the extra cache headers fetch() adds to a conditional request. */
function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

/** What a browser that keeps this answer sends the next time. */
const again = ({ headers }) => ({
  ...(headers.etag ? { 'If-None-Match': headers.etag } : {}),
  ...(headers['last-modified'] ? { 'If-Modified-Since': headers['last-modified'] } : {}),
});

test('a browser that kept the files of the old version gets the new ones after an upgrade', { timeout: 90000 }, async (t) => {
  const copy = packagedCopy(t);
  const dist = join(copy.install, 'dist');
  writeVersion(dist, 1);
  const port = await freeTestPort();
  const run = copy.start('server/index.js', { PORT: String(port), AGENT_PORT: String(await freeTestPort()), COMPOSE_PACKAGED_UI: '1' });
  await pollUntil(() => /Vision WebSocket: /.test(run.output()), 'the server').catch(() => {});
  assert.match(run.output(), /Vision WebSocket: /);

  const all = [...PAGES, ...FILES];
  const old = {};
  for (const path of all) {
    old[path] = await get(port, path);
    assert.equal(old[path].status, 200, path);
    assert.match(old[path].body, /version 1/, path);
  }
  const script = await get(port, SCRIPT);
  assert.equal((await get(port, SCRIPT, again(script))).status, 304, 'a script with a hash in its name stays cached');

  const { size, mtimeMs } = statSync(join(dist, 'index.html'));
  writeVersion(dist, 2);
  assert.deepEqual([statSync(join(dist, 'index.html')).size, statSync(join(dist, 'index.html')).mtimeMs], [size, mtimeMs]);

  const stale = [];
  for (const path of all) {
    const now = await get(port, path, again(old[path]));
    if (now.status !== 200 || !/version 2/.test(now.body)) stale.push(`${path} ${now.status}`);
  }
  assert.deepEqual(stale, [], 'still the old version');

  // The mark an older Compose gave (0.7.3: size and date) must not count as a match either.
  const mark = `W/"${size.toString(16)}-${mtimeMs.toString(16)}"`;
  for (const path of PAGES) {
    const now = await get(port, path, { 'If-None-Match': mark, 'If-Modified-Since': PACKED.toUTCString() });
    assert.equal(now.status, 200, path);
    assert.match(now.body, /version 2/, path);
    assert.match(now.headers['cache-control'], /no-cache/, path);
    assert.equal((await get(port, path, again(now))).status, 304, `${path} unchanged is not sent twice`);
  }
});
