/**
 * build-world.js: lay the invented inputs of world.json out on disk (git repos with two refs and local edits, an ops
 * folder, wave claims, runs, briefs, a job record), so the loader reads them the way it reads real ones.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const HERE = import.meta.dirname;
export const readWorld = () => JSON.parse(readFileSync(join(HERE, 'world.json'), 'utf8'));
export const readExpected = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'));

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: '2030-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
export const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { env: { ...clean, ...GIT_ENV }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

export function put(root, files) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof body === 'string' ? body : JSON.stringify(body, null, 2) + '\n');
  }
}

function buildRepo(dir, { main, held, tree }) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, main);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'main');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  if (Object.keys(held).length) {
    git(dir, 'checkout', '-q', '-b', 'held');
    put(dir, held);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'held');
    git(dir, 'checkout', '-q', 'main');
  }
  put(dir, tree);
}

/** A claims record names its plan file by full path: `~/` in the world becomes the built home. */
const atHome = (home, files) => Object.fromEntries(Object.entries(files).map(([path, body]) => [path,
  typeof body?.wave_file === 'string' ? { ...body, wave_file: body.wave_file.replace(/^~\//, home + '/') } : body]));

/** Build `world` under `home`; returns {home, env, paths(workspace)}: what the loader needs to read it. */
export function buildWorld(home, world = readWorld()) {
  for (const [path, repo] of Object.entries(world.repos)) buildRepo(join(home, path), repo);
  put(home, atHome(home, world.home));
  return {
    home, env: { HOME: home, PATH: process.env.PATH },
    paths: (workspace = 'work/alpha', over = {}) => ({
      targetRoot: join(home, workspace), featuresDir: join(home, workspace, 'docs/features'), opsRoot: join(home, 'ops'),
      stratumRoot: join(home, '.stratum/ts/flows'), claimsDir: join(home, '.claude/session-state/wave-claims'), ...over,
    }),
  };
}

const LEVELS = { 'work/alpha': 'features', 'work/beta': 'docs/plan/features' };

/** The same world with features folders one and three levels deep, and two entries whose local edit disputes running work. */
export function leveledWorld() {
  const world = readWorld();
  const local = (repo, code, status) => { const at = 'docs/features/' + code + '/feature.json'; world.repos[repo].tree[at] = { ...world.repos[repo].main[at], status }; };
  local('work/alpha', 'SAIL-1', 'PARKED'); // its job runs on
  local('work/beta', 'OVEN-1', 'PARKED'); // its plan step runs on
  for (const source of world.home['ops/status/initiative-graph.json'].sources) {
    const key = source.repo.slice(2); source.features = LEVELS[key];
    for (const [part, files] of Object.entries(world.repos[key])) {
      world.repos[key][part] = Object.fromEntries(Object.entries(files).map(([path, body]) => [path.replace('docs/features', LEVELS[key]), body]));
    }
  }
  return world;
}

/** The same world with inputs missing on purpose: a ref that does not exist and a job record that is gone. */
export function incompleteWorld() {
  const world = readWorld();
  world.home['ops/status/initiative-graph.json'].sources[1].refs = ['origin/main', 'origin/never-pushed'];
  delete world.home['ops/units/SAIL-1/sail-build.job.json'];
  return world;
}
