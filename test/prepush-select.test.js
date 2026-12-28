// COMP-PREPUSH-TOUCHED-TESTS-1: the pre-push touched-test selector.
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { select, plan, testKind } from '../bin/prepush-select.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const trackedFiles = () => new Set(spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(Boolean));

test('positive control on the real tree: lib/status-projection.js selects its test and not an unrelated one', () => {
  const files = trackedFiles();
  const sel = select(['lib/status-projection.js'], files, (f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.ok(sel.node.includes('test/status-projection.test.js'), JSON.stringify(sel.node));
  assert.ok(!sel.node.includes('test/package-start.test.js'));
  assert.ok(sel.node.length < 40, 'a handful of files, not the suite: ' + sel.node.length);
});

test('classification matches the npm test globs', () => {
  assert.equal(testKind('test/a.test.js'), 'node');
  assert.equal(testKind('test/golden/a.test.js'), 'node');
  assert.equal(testKind('test/ui/A.test.jsx'), 'ui');
  assert.equal(testKind('src/x/A.test.jsx'), 'ui');
  assert.equal(testKind('tests/tracker/cli.test.js'), 'tracker');
  assert.equal(testKind('test/helpers/x.js'), null);
});

test('direct import, one-level re-export, path string, changed test; not two-level', () => {
  const src = {
    'lib/a.js': 'export const a = 1',
    'lib/b.js': "export * from './a.js'",
    'lib/c.js': "export { a } from './b.js'",
    'test/direct.test.js': "import { a } from '../lib/a.js'",
    'test/viaReexport.test.js': "import { a } from '../lib/b.js'",
    'test/twoLevel.test.js': "import { a } from '../lib/c.js'",
    'test/spawn.test.js': "const p = resolve(d, 'lib', 'a.js')",
    'test/other.test.js': "import x from '../lib/zzz.js'",
    'src/A.jsx': "import { a } from '../lib/a.js'",
    'src/A.test.jsx': "import A from './A.jsx'",
  };
  const files = new Set(Object.keys(src));
  const sel = select(['lib/a.js'], files, (f) => src[f]);
  assert.deepEqual(sel.node, ['test/direct.test.js', 'test/spawn.test.js', 'test/viaReexport.test.js']);
  assert.deepEqual(select(['test/other.test.js'], files, (f) => src[f]).node, ['test/other.test.js']);
  assert.deepEqual(select(['src/A.jsx'], files, (f) => src[f]).ui, ['src/A.test.jsx']);
});

function repo() {
  const r = mkdtempSync(join(tmpdir(), 'prepush-sel-'));
  const g = (...a) => spawnSync('git', a, { cwd: r, encoding: 'utf8' });
  g('init', '--initial-branch=main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  mkdirSync(join(r, 'lib')); mkdirSync(join(r, 'test')); mkdirSync(join(r, 'docs'));
  writeFileSync(join(r, 'lib/x.js'), 'export const x = 1\n');
  writeFileSync(join(r, 'test/x.test.js'), "import { x } from '../lib/x.js'\n");
  writeFileSync(join(r, 'package.json'), '{}');
  g('add', '-A'); g('commit', '-m', 'a');
  return { r, g, head: () => g('rev-parse', 'HEAD').stdout.trim() };
}
const inRepo = (r, fn) => { const c = process.cwd(); process.chdir(r); try { return fn(); } finally { process.chdir(c); } };

test('plan: touched, none (docs only), and every full fallback', () => {
  const { r, g, head } = repo();
  const base = head();
  writeFileSync(join(r, 'lib/x.js'), 'export const x = 2\n'); g('commit', '-am', 'src'); const s1 = head();
  writeFileSync(join(r, 'docs/a.md'), 'hi'); g('add', '-A'); g('commit', '-m', 'doc'); const s2 = head();
  writeFileSync(join(r, 'package.json'), '{"a":1}'); g('commit', '-am', 'pkg'); const s3 = head();
  const p1 = inRepo(r, () => plan([base + ':' + s1], { env: {}, setting: 'touched' }));
  assert.equal(p1.mode, 'touched'); assert.deepEqual(p1.node, ['test/x.test.js']);
  assert.equal(inRepo(r, () => plan([s1 + ':' + s2], { env: {}, setting: 'touched' })).mode, 'none');
  assert.equal(inRepo(r, () => plan([s2 + ':' + s3], { env: {}, setting: 'touched' })).mode, 'full');
  assert.equal(inRepo(r, () => plan(['0'.repeat(40) + ':' + s1], { env: {}, setting: 'touched' })).mode, 'full');
  assert.equal(inRepo(r, () => plan([base + ':' + s1], { env: { COMPOSE_PREPUSH_FULL: '1' }, setting: 'touched' })).mode, 'full');
  assert.equal(inRepo(r, () => plan([base + ':' + s1], { env: {}, setting: 'full' })).mode, 'full');
  assert.equal(inRepo(r, () => plan(['deadbeef:' + s1], { env: {}, setting: 'touched' })).mode, 'full'); // unreadable
});
