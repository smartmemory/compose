// The built page of this checkout over a disposable project, and proof that it is the one answering.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';
import { preparePlanProject, snapshot, changed } from './v21-plan-paths-project.js';

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export async function startApp(name, prepare) {
  const sb = makeSandbox('v21-plan-paths-' + name);
  try {
    // A case may bring its own project folder (a seeded work journal lives in one with its own repositories).
    const made = await prepare(sb.ws);
    if (made?.root && made.cleanup) sb.ws = made.root;
    const server = await startServer(sb);
    const stop = async () => { await stopAll(server.child); sb.remove(); made?.cleanup?.(); };
    return { root: sb.ws, base: server.base, server, sb, stop };
  } catch (error) {
    sb.remove();
    throw error;
  }
}

export const EVIDENCE = process.env.V21_EVIDENCE || join(REPO, '../evidence');

/**
 * One browser case over its own app and project. The case fails on any page error, and reports every non-GET request and
 * every project file that differs afterwards, so each case states exactly what it wrote.
 */
export async function withApp(page, name, body, { prepare = preparePlanProject, width = 1280, height = 900 } = {}) {
  const app = await startApp(name, prepare);
  const errors = [], writes = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    // Opening a local page checks desktop access with one empty POST (server/desktop-access.js).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && path !== '/api/desktop/access')
      writes.push(request.method() + ' ' + path);
  });
  const shot = (label) => page.screenshot({ path: join(EVIDENCE, name, label + '.png') });
  try {
    mkdirSync(join(EVIDENCE, name), { recursive: true });
    const proof = await proveBuild(app.base);
    expect(proof).toMatchObject({ indexSame: true, assetSame: true });
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width, height });
    const before = snapshot(app.root);
    await body({ page, app, shot, writes, changes: () => changed(before, snapshot(app.root)) });
    expect(errors).toEqual([]);
  } finally {
    await app.stop();
  }
}

/** The page and its scripts come byte for byte from this checkout's dist, and the checkout is at the named commit. */
export async function proveBuild(base) {
  const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  const served = await (await fetch(base + '/')).text();
  const built = readFileSync(join(REPO, 'dist/index.html'), 'utf8');
  const asset = served.match(/src="\/(assets\/[^"]+\.js)"/)?.[1];
  const script = asset ? await (await fetch(base + '/' + asset)).text() : '';
  return { commit, indexSame: served === built, asset,
    assetSame: !!asset && hash(script) === hash(readFileSync(join(REPO, 'dist', asset), 'utf8')) };
}
