// Shared fixture for the V2.1 phone-path checks (flows 094-115). One throwaway project and this checkout's
// server on test ports; the packaged page in the installed Chrome, headless. No agent, provider or live service.
import { expect } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { flowEnv, makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';

export const EVIDENCE = join(dirname(REPO), 'evidence');
export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const DESKTOP = { viewport: { width: 1440, height: 900 } };

const sha = buf => createHash('sha256').update(buf).digest('hex');

export function note(flow, ...parts) {
  const line = parts.map(p => typeof p === 'string' ? p : JSON.stringify(p)).join(' ');
  mkdirSync(EVIDENCE, { recursive: true });
  appendFileSync(join(EVIDENCE, flow + '.log'), line + '\n');
  console.log(line);
}

export async function shot(page, flow, name) {
  const dir = join(EVIDENCE, 'shots');
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, flow + '-' + name + '.png') });
}

export function tree(root, dir = root, out = {}) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) tree(root, p, out);
    else if (e.isFile()) out[relative(root, p)] = sha(readFileSync(p));
  }
  return out;
}
export const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort();

export const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

/** What answers is this checkout's build: the served page and every script it names are byte-equal to dist/. */
export async function proveBuild(flow, base) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: REPO, encoding: 'utf8' }).trim();
  const html = await (await fetch(base + '/m')).text();
  expect(sha(Buffer.from(html))).toBe(sha(readFileSync(join(REPO, 'dist/index.html'))));
  const entry = html.match(/\/assets\/index-[\w-]+\.js/)[0];
  const names = [entry.slice(1), ...readdirSync(join(REPO, 'dist/assets')).filter(n => /^(App|mobile)-.*\.js$/.test(n)).map(n => 'assets/' + n)];
  for (const name of names) {
    const served = Buffer.from(await (await fetch(base + '/' + name)).arrayBuffer());
    expect(sha(served), name).toBe(sha(readFileSync(join(REPO, 'dist', name))));
  }
  note(flow, 'BUILD', head, 'tracked-changes=' + (dirty ? dirty : 'none'), 'served-equals-dist', names);
}

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/**
 * The server as a phone meets it: phone access on, so every request needs a credential. Compose counts any host text
 * other than 127.0.0.1/localhost as remote; "127.1" is such a text and still binds this computer only. Both are proved.
 */
async function startPhoneAccessServer(sb) {
  const [port, agentPort] = [await freePort(), await freePort()];
  const base = 'http://127.0.0.1:' + port;
  const env = { ...process.env, COMPOSE_TARGET: sb.ws, PORT: String(port), AGENT_PORT: String(agentPort), COMPOSE_HOST: '127.1', COMPOSE_REMOTE_AUTH: 'enabled' };
  async function launch() {
    const child = spawn(process.execPath, ['server/index.js'], { cwd: REPO, env: flowEnv(sb, env), stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', b => { err = (err + b).slice(-4000); });
    try {
      await expect.poll(async () => (await fetch(base + '/api/health').catch(() => null))?.status, { timeout: 30_000, message: () => err }).toBe(200);
      expect((await fetch(base + '/api/vision/items')).status, 'an unpaired read is refused').toBe(401);
      const listening = execFileSync('/usr/sbin/lsof', ['-n', '-P', '-a', '-p', String(child.pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' }).split('\n').filter(l => l.startsWith('n'));
      expect(listening, 'loopback only').toEqual(['n127.0.0.1:' + port]);
    } catch (error) { stopAll(child); throw error; }
    return { port, agentPort, child, base, restart: launch };
  }
  return launch();
}

/** A throwaway project with this checkout's packaged server. `seed` runs before the server starts. */
export async function world(flow, seed, { phoneAccess = !!process.env.V21_PHONE_ACCESS } = {}) {
  const sb = makeSandbox('v21-pp-' + flow);
  const previous = { ...process.env };
  let server;
  const token = randomUUID();
  try {
    mkdirSync(join(sb.ws, '.compose/data'), { recursive: true });
    await seed?.(sb);
    process.env.STRATUM_STATE_ROOT = join(sb.work, 'flows');
    process.env['COMPOSE_API_' + 'TOKEN'] = token;
    const taken = new Set();
    server = phoneAccess ? await startPhoneAccessServer(sb) : await startServer(sb, taken);
    note(flow, 'phone access ' + (phoneAccess ? 'ON (unpaired read 401, listens on 127.0.0.1 only)' : 'off'));
    await proveBuild(flow, server.base);
  } catch (error) {
    stopAll(server?.child);
    sb.remove();
    throw error;
  }
  const own = { ['x-compose-' + 'token']: token };
  return {
    sb, base: server.base, server,
    data: name => join(sb.ws, '.compose/data', name),
    api: (path, init = {}) => fetch(server.base + path, { ...init, headers: { 'content-type': 'application/json', ...own, ...init.headers } }),
    async restart() { stopAll(server.child); await new Promise(r => server.child.once('exit', r)); const next = await server.restart(); server.child = next.child; },
    async stop() {
      const gone = server.child.exitCode !== null || server.child.signalCode !== null ? null : new Promise(r => server.child.once('exit', r));
      stopAll(server.child);
      await gone;
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
      sb.remove();
    },
  };
}

/** Pair the page the way a phone is paired: a one-time code from the computer, typed in, then one tap. */
export async function pairPhone(page, w) {
  const init = await w.api('/api/auth/pair/init', { method: 'POST' });
  expect(init.status).toBe(200);
  const { code } = await init.json();
  await page.goto(w.base + '/m/pair?code=' + encodeURIComponent(code));
  await page.getByTestId('mobile-pair-submit-btn').tap();
  await expect(page).toHaveURL(/\/m\/agents/, { timeout: 20_000 });
}

/** Non-GET requests and their answers, and page errors. */
/** Reloads a page that holds an unsaved idea: the browser asks first, and the person leaves anyway. */
export async function reloadAnyway(page) {
  const asked = page.waitForEvent('dialog');
  const reloaded = page.reload();
  const dialog = await asked;
  if (dialog.type() !== 'beforeunload') throw Error('Expected the leave question, got ' + dialog.type());
  await dialog.accept();
  await reloaded;
}
export function watch(page) {
  const writes = [], errors = [];
  page.on('response', async r => {
    const q = r.request();
    if (q.method() !== 'GET') writes.push(q.method() + ' ' + new URL(r.url()).pathname + ' ' + r.status());
  });
  page.on('pageerror', e => errors.push(e.message));
  return { writes, errors };
}

/** Pixels by which anything reaches past the right edge of the screen. */
export const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
export { writeFileSync, join };
