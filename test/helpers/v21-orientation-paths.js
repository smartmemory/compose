// Disposable two-project world for the orientation checks (V2.1). The packaged
// page is served by this checkout's own server. Only throwaway records are written.
// The one stand-in: Compose's documented COMPOSE_FLEET_SM_STATUS reader override,
// pointed at a local file so that one local alert exists to inspect and snooze.
import { expect } from '@playwright/test';
import { existsSync, mkdirSync, copyFileSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';
import { addIdea, ideaboxContext } from '../../lib/fluid/ideabox-ops.js';
import { gitSync } from './git-sandbox.js';

export const SESSION = 'test_writer-main';
const json = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(value, null, 2)); };

function feature(root, code, description, status) {
  json(join(root, 'docs/features', code, 'feature.json'), { code, description, level: 'feature', status, links: [] });
}

const READER = (ctx) => `import json, time
print(json.dumps({"generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "sources": {
  "sessions": {"value": [{"session_id": "test_session", "name": "${SESSION}", "ctx": ${ctx}}], "error": None},
  "jobs": {"value": [], "error": None}, "queue": {"value": [], "error": None},
  "df": {"value": {"free_gb": 900}, "error": None}, "spend": {"value": {}, "error": None},
  "ceiling": {"value": {}, "error": None}, "ledger": {"value": [], "error": None}}}))
`;

/** Byte comparison of what the server answers with against this build's dist files. */
export async function proveBuild(base) {
  const html = await (await fetch(base + '/')).text();
  expect(html).toBe(readFileSync(join(REPO, 'dist/index.html'), 'utf8'));
  const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map(m => m[1]);
  expect(assets.length).toBeGreaterThan(0);
  for (const path of assets) {
    const served = Buffer.from(await (await fetch(base + '/' + path)).arrayBuffer());
    expect(served.equals(readFileSync(join(REPO, 'dist', path))), path).toBe(true);
  }
  const git = (...args) => gitSync(REPO, args);
  expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
  return { revision: git('rev-parse', 'HEAD'), assets };
}

export async function world({ ctx = 900000 } = {}) {
  expect(process.env.COMPOSE_PACKAGED_UI, 'run through ../packaged').toBe('1');
  const sb = makeSandbox('test-v21-orient');
  const before = new Map();
  let server;
  const cleanup = async () => {
    stopAll(server?.child);
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    sb.remove();
  };
  try {
    const first = realpathSync(sb.ws);
    const second = join(dirname(first), 'test_second');
    mkdirSync(join(second, '.compose'), { recursive: true });
    copyFileSync(join(first, '.compose/compose.json'), join(second, '.compose/compose.json'));
    feature(first, 'TEST-1', 'Publish the monthly report', 'IN_PROGRESS');
    feature(first, 'TEST-2', 'Archive old invoices', 'PLANNED');
    feature(second, 'TEST-1', 'Render the launch video', 'PLANNED');
    // A real local history for the first project: TEST-1 was planned, then started.
    const git = (...args) => gitSync(first, ['-c', 'user.name=test_editor', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args]);
    feature(first, 'TEST-1', 'Publish the monthly report', 'PLANNED');
    git('init', '-q');
    git('add', 'docs');
    git('commit', '-qm', 'Plan the monthly report');
    feature(first, 'TEST-1', 'Publish the monthly report', 'IN_PROGRESS');
    git('commit', '-qam', 'Start the monthly report');
    const a = join(first, 'ops/queues/build-units.json');
    const b = join(second, 'status/units.json');
    const landed = new Date(Date.now() - 3600000).toISOString();
    json(a, { units: { 'TEST-1': { title: 'Publish report', state: 'landed', landed_at: landed } } });
    json(b, { units: { 'TEST-1': { title: 'Render video', state: 'landed', landed_at: landed } } });
    const reader = join(sb.work, 'fixture_sm_status.py');
    writeFileSync(reader, READER(ctx));
    // An empty owner queue, so that the alert count is known rather than "a source is unavailable".
    const asks = join(sb.work, 'test_owner_queue.jsonl');
    writeFileSync(asks, '');
    const env = { COMPOSE_OWNER_QUEUE_FILE: asks, COMPOSE_PROCESS_QUEUES_DIR: dirname(a), COMPOSE_PROCESS_EXTRA: 'studio=' + b, COMPOSE_FLEET_SM_STATUS: reader };
    for (const key of Object.keys(env)) before.set(key, process.env[key]);
    Object.assign(process.env, env);
    server = await startServer(sb);
    const build = await proveBuild(server.base);
    return {
      sb, first, second, base: server.base, build, cleanup,
      async restart() {
        const gone = new Promise(done => server.child.once('exit', done));
        stopAll(server.child);
        await gone;
        server = await server.restart();
      },
      idea: async (title, extra = {}) => addIdea(await ideaboxContext(first), { title, ...extra }),
      ideas: async () => (await ideaboxContext(first)).provider.listRecords({ kind: 'idea' }),
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** Every file under a folder with its bytes, to show what a step wrote. */
export function snapshot(root) {
  const out = {};
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[path.slice(root.length + 1)] = readFileSync(path, 'utf8');
  }
  return out;
}

export function watch(page) {
  const seen = { errors: [], writes: [], outside: [] };
  page.on('pageerror', e => seen.errors.push(e.message));
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') seen.outside.push(url.origin);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) seen.writes.push(req.method() + ' ' + url.pathname);
  });
  return seen;
}

export const shot = (page, name) => page.screenshot({ path: join(REPO, '..', 'shots', name + '.png') });

/** Move with the Tab key, as a keyboard reader does, until the control has focus. */
export async function tabTo(page, target, { back = false, limit = 200 } = {}) {
  await expect(target).toBeVisible({ timeout: 30000 });
  for (let i = 0; i < limit; i += 1) {
    if (await target.evaluate(el => el === document.activeElement)) return i;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  throw new Error('The control was not reached with the Tab key: ' + target);
}
