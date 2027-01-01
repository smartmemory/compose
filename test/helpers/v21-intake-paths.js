// Disposable world for the ten intake checks: a throwaway project, this checkout's server serving the built
// page (COMPOSE_PACKAGED_UI=1, set by ../packaged), and nothing shared. Every server and folder is removed by stop().
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';
import { observationProject } from './observation-project.js';

export const SHOTS = resolve(REPO, '../tmp/shots');

export async function intakeWorld(name = 'test-intake', seed) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') throw new Error('Run these through ../packaged.');
  const sb = makeSandbox(name);
  let project, server;
  const stop = async () => {
    stopAll(server?.child);
    if (server?.child && server.child.exitCode === null) await new Promise(done => server.child.once('exit', done));
    project?.remove();
    sb.remove();
  };
  try {
    project = observationProject(name, { version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } });
    sb.ws = project.root;
    await seed?.(project, sb);
    server = await startServer(sb, new Set());
  } catch (error) { await stop(); throw error; }
  mkdirSync(SHOTS, { recursive: true });
  return { sb, project, server, base: server.base, root: project.root, stop,
    text: file => readFileSync(join(project.root, file), 'utf8') };
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Every file of dist/ is fetched from the running server and compared byte for byte.
export async function servedIsBuilt(base) {
  const dist = join(REPO, 'dist');
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => join(e.parentPath, e.name).slice(dist.length + 1));
  const differing = [];
  for (const file of files) {
    const res = await fetch(base + '/' + (file === 'index.html' ? '' : file));
    if (!res.ok || digest(Buffer.from(await res.arrayBuffer())) !== digest(readFileSync(join(dist, file)))) differing.push(file);
  }
  const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();
  return { files: files.length, differing, head: git('rev-parse', 'HEAD'), changed: git('status', '--porcelain', '--untracked-files=no'),
    index: digest(readFileSync(join(dist, 'index.html'))) };
}
