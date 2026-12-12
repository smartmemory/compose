import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPOSE_BIN = join(ROOT, 'bin', 'compose.js');
const THROWING_VERSION_CHECK_LOADER = join(ROOT, 'test', 'fixtures', 'version-nudge-throwing-loader.mjs');

/** A cache pre-seeded fresh, so the CLI never reaches the network. */
function seedCache(t, doc) {
  const dir = mkdtempSync(join(tmpdir(), 'nudge-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'version-cache.json');
  writeFileSync(file, JSON.stringify(doc));
  return file;
}

function workspace(t, config = { version: 1, workspaceId: 'nudge-ws' }) {
  const dir = mkdtempSync(join(tmpdir(), 'nudge-ws-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.compose'), { recursive: true });
  writeFileSync(
    join(dir, '.compose', 'compose.json'),
    typeof config === 'string' ? config : JSON.stringify(config),
  );
  return dir;
}

/** A fake install holding a stratum, so the tests do not depend on whether this
 * checkout has node_modules (a clean worktree has none). */
function fakeStratumRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'nudge-stratum-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'node_modules', '@smartmemory', 'stratum');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@smartmemory/stratum', version: '0.7.4' }));
  return root;
}

function runCompose(args, { cwd, cacheFile, loader, stratumRoot } = {}) {
  const nodeArgs = loader ? ['--experimental-loader', loader] : [];
  return spawnSync(process.execPath, [...nodeArgs, COMPOSE_BIN, ...args], {
    cwd, encoding: 'utf8', timeout: 60_000,
    env: {
      ...process.env,
      HOME: join(cwd, '.home'),
      COMPOSE_VERSION_CACHE: cacheFile,
      COMPOSE_VERSION_CHECK_OFFLINE: '1',
      ...(stratumRoot ? { COMPOSE_STRATUM_LOOKUP_ROOT: stratumRoot } : {}),
    },
  });
}

const AHEAD = { fetchedAt: Date.now(), latest: '999.0.0' };
const behindCache = () => ({ '@smartmemory/compose': AHEAD, '@smartmemory/stratum': AHEAD });

test('compose init prints the nudge when behind', (t) => {
  const r = runCompose(['init'], { cwd: workspace(t), cacheFile: seedCache(t, behindCache()) });
  assert.match(`${r.stdout}${r.stderr}`, /update available: .*999\.0\.0.*run: compose update/);
});

test('compose plan prints the nudge when behind', (t) => {
  const r = runCompose(['plan'], { cwd: workspace(t), cacheFile: seedCache(t, behindCache()) });
  assert.match(`${r.stdout}${r.stderr}`, /update available: .*run: compose update/);
});

// The nudge is the FIRST statement in the dispatch block, ahead of argument
// parsing, so `build` with no feature code prints it and then errors out. That
// is exactly what we want to assert: the nudge does not depend on the command
// succeeding, and no real build is started here.
test('compose build prints the nudge when behind', (t) => {
  const r = runCompose(['build'], { cwd: workspace(t), cacheFile: seedCache(t, behindCache()) });
  assert.match(`${r.stdout}${r.stderr}`, /update available: .*run: compose update/);
});

test('capabilities.stratum false suppresses only the stratum segment', (t) => {
  const cwd = workspace(t, {
    version: 1,
    workspaceId: 'nudge-ws',
    capabilities: { stratum: false },
  });
  const r = runCompose(['build', '--cwd'], { cwd, cacheFile: seedCache(t, behindCache()), stratumRoot: fakeStratumRoot(t) });
  const output = `${r.stdout}${r.stderr}`;
  assert.match(output, /update available: compose .*999\.0\.0.*run: compose update/);
  assert.doesNotMatch(output, /stratum .*999\.0\.0/);
});

for (const [label, config] of [
  ['true', { version: 1, workspaceId: 'nudge-ws', capabilities: { stratum: true } }],
  ['absent', { version: 1, workspaceId: 'nudge-ws' }],
  ['a malformed config', '{{{'],
]) {
  test(`capabilities.stratum ${label} still checks stratum`, (t) => {
    const r = runCompose(['build', '--cwd'], {
      cwd: workspace(t, config),
      cacheFile: seedCache(t, behindCache()),
      stratumRoot: fakeStratumRoot(t),
    });
    assert.match(`${r.stdout}${r.stderr}`, /stratum .*999\.0\.0.*run: compose update/);
  });
}

for (const command of ['build', 'plan']) {
  test(`compose ${command} prints the nudge before rejecting a missing --cwd value`, (t) => {
    const r = runCompose([command, '--cwd'], {
      cwd: workspace(t),
      cacheFile: seedCache(t, behindCache()),
    });
    const output = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1);
    assert.match(output, /Error: --cwd requires a path argument/);
    assert.match(output, /update available: .*run: compose update/);
  });
}

// Current on both ends: the nudge must be absent, not merely different.
test('no nudge when both are current', (t) => {
  const current = { fetchedAt: Date.now(), latest: '0.0.1' };  // below anything installed
  const cacheFile = seedCache(t, {
    '@smartmemory/compose': current, '@smartmemory/stratum': current,
  });
  const r = runCompose(['init'], { cwd: workspace(t), cacheFile });
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /update available/);
});

test('non-entry-point commands stay silent even when behind', (t) => {
  const cacheFile = seedCache(t, behindCache());
  const r = runCompose(['roadmap'], { cwd: workspace(t), cacheFile });
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /update available/);
});

test('an unusable cache never breaks the command', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nudge-bad-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'version-cache.json');
  writeFileSync(cacheFile, 'garbage{{{');
  const r = runCompose(['init'], { cwd: workspace(t), cacheFile });
  assert.equal(r.status, 0, `init must still succeed: ${r.stderr}`);
});

test('a nudge dependency failure never breaks init', (t) => {
  const r = runCompose(['init'], {
    cwd: workspace(t),
    cacheFile: seedCache(t, behindCache()),
    loader: THROWING_VERSION_CHECK_LOADER,
  });
  assert.equal(r.status, 0, `init must survive a nudge dependency failure: ${r.stderr}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /nudge test injected resolver failure/);
});
