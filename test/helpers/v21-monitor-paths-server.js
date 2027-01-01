// Start the packaged server on a disposable sandbox with a given environment, and keep every write the
// page attempts so a read-only flow can assert there were none.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect } from '@playwright/test';
import { makeSandbox, startServer, stopAll } from '../../scripts/flows/flow-env.mjs';

export async function serve(prefix, prepare) {
  const sb = makeSandbox(prefix);
  const saved = { ...process.env };
  let server;
  try {
    const fixture = await prepare(sb);
    Object.assign(process.env, fixture.env);
    server = await startServer(sb, new Set());
    const stop = async () => {
      // Wait for the server to be gone, or it writes into the sandbox while we remove it.
      const gone = server.child.exitCode !== null ? null : new Promise(done => server.child.once('exit', done));
      stopAll(server.child);
      await gone;
      sb.remove();
    };
    return { sb, fixture, base: server.base, stop };
  } catch (error) {
    if (server) stopAll(server.child);
    sb.remove();
    throw error;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

export function watch(page) {
  const writes = [], faults = [];
  page.on('pageerror', error => faults.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (!['GET', 'OPTIONS', 'HEAD'].includes(request.method()) && path.startsWith('/api/') && path !== '/api/desktop/access') writes.push([request.method(), path]);
  });
  return { writes, faults };
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** The page the server answers with is the dist/ built from this checkout's HEAD, byte for byte. */
export async function proveServed(base) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const health = await fetch(base + '/api/health');
  expect(health.ok).toBe(true);
  const { running } = await health.json();
  expect(running?.commit, 'the server must be running this exact checkout').toBe(head);
  expect(running.uncommitted).toBe(false);
  expect(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()).toBe('');
  const index = await (await fetch(base + '/')).text();
  expect(sha(index)).toBe(sha(readFileSync(resolve('dist/index.html'), 'utf8')));
  const asset = index.match(/assets\/App-[\w-]+\.js|assets\/index-[\w-]+\.js/)[0];
  const served = Buffer.from(await (await fetch(base + '/' + asset)).arrayBuffer());
  expect(sha(served)).toBe(sha(readFileSync(resolve('dist', asset))));
  return { head, asset, sha: sha(served) };
}
