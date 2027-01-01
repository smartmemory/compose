// Disposable sandbox for the v21 fleet-paths browser cases: this checkout's server, the built
// page, and real files read by the real readers. No live service, provider or project is touched.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';

export { REPO };
export const EVIDENCE = resolve(REPO, '../evidence');

export function put(file, body) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  return file;
}

/** seed(sb) writes the fixtures and returns the environment overrides the server is started with. */
export async function stage(prefix, seed = () => ({})) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') throw new Error('Run through ../packaged: these cases need the built page.');
  const sb = makeSandbox(prefix);
  let server;
  const previous = { ...process.env };
  try {
    const env = await seed(sb);
    Object.assign(process.env, env);
    server = await startServer(sb);
  } catch (error) {
    sb.remove();
    throw error;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
  return { sb, base: server.base, child: server.child, stop() { stopAll(server.child); sb.remove(); } };
}

export async function shot(page, name) {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE, name + '.png') });
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Byte comparison of what the server answers with against dist/ of this checkout. */
export async function servedBuild(at) {
  const dist = join(REPO, 'dist');
  if (!existsSync(join(dist, 'index.html'))) throw new Error('no dist/: build first');
  const files = ['index.html', ...readdirSync(join(dist, 'assets')).map((n) => 'assets/' + n)];
  const different = [];
  for (const name of files) {
    const answer = await fetch(at.base + (name === 'index.html' ? '/' : '/' + name));
    if (!answer.ok || hash(Buffer.from(await answer.arrayBuffer())) !== hash(readFileSync(join(dist, name)))) different.push(name);
  }
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: REPO, encoding: 'utf8' }).stdout.trim();
  return {
    files: files.length, different,
    index: hash(readFileSync(join(dist, 'index.html'))).slice(0, 16),
    head: run('git', ['rev-parse', 'HEAD']),
    tracked: run('git', ['status', '--porcelain', '--untracked-files=no']),
    serverCwd: run('lsof', ['-a', '-p', String(at.child.pid), '-d', 'cwd', '-Fn']).split('\n').find((l) => l.startsWith('n'))?.slice(1),
  };
}
