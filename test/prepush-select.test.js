// tree-wide: asks Git for the files of this checkout and reads them
// COMP-PREPUSH-TOUCHED-TESTS-1: the pre-push touched-test selector.
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { select, plan, runPlan, testKind } from '../bin/prepush-select.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const trackedFiles = () => new Set(spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(Boolean));

test('positive control on the real tree: lib/status-projection.js selects its test and not an unrelated one', () => {
  const files = trackedFiles();
  const sel = select(['lib/status-projection.js'], files, (f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.ok(sel.node.includes('test/status-projection.test.js'), JSON.stringify(sel.node));
  assert.ok(!sel.node.includes('test/package-start.test.js'));
  // The tests marked tree-wide come with every push; they are what a push that touches nothing known gets.
  const always = select([], files, (f) => readFileSync(join(ROOT, f), 'utf8'));
  for (const name of ['compose-readiness', 'test-discovery', 'write-authority', 'tree-wide-marks', 'work-execution-service']) assert.ok(always.node.includes('test/' + name + '.test.js'), name);
  assert.deepEqual(always.left, ['test/package-start.test.js']);
  assert.ok(always.node.length < 60, 'tree-wide tests, not the suite: ' + always.node.length);
  const more = sel.node.filter((f) => !always.node.includes(f));
  assert.ok(more.length < 40, 'a handful of files, not the suite: ' + more.length);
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

test('a test marked tree-wide always comes along; a mark that says no, or stands inside a text, does not count', () => {
  const src = {
    'lib/a.js': '',
    'test/all.test.js': '// tree-wide: lists lib',
    'test/ui/all.test.jsx': '/**\n * tree-wide: lists src\n */',
    'test/not.test.js': '// not tree-wide: lists its own folder',
    'test/said.test.js': "const mark = '// tree-wide: lists lib'",
    'test/empty.test.js': '// tree-wide:',
    'test/slow.test.js': '// tree-wide, full run only: installs the package',
  };
  const files = new Set(Object.keys(src)), read = (f) => src[f];
  assert.deepEqual(select(['lib/a.js'], files, read), { node: ['test/all.test.js'], ui: ['test/ui/all.test.jsx'], tracker: [], left: ['test/slow.test.js'] });
  assert.deepEqual(select(['test/slow.test.js'], files, read).node, ['test/all.test.js', 'test/slow.test.js']);
  assert.deepEqual(select(['test/slow.test.js'], files, read).left, []);
});

test('runPlan runs every part after a red one, says how each ended, and is red when one is', (t) => {
  const p = { node: ['n'], ui: ['u'], tracker: ['t'] }, said = [];
  t.mock.method(console, 'log', (line) => said.push(line));
  const run = (red) => { const ran = []; return { code: runPlan(p, (_cmd, args) => { const f = args.at(-1); ran.push(f); return red.includes(f) ? 7 : 0; }), ran }; };
  assert.deepEqual(run(['n']), { code: 1, ran: ['n', 'u', 't'] });
  assert.deepEqual(said, ['pre-push node tests (1 files): FAILED, exit 7', 'pre-push page tests (1 files): passed', 'pre-push tracker tests (1 files): passed']);
  assert.deepEqual(run(['t']), { code: 1, ran: ['n', 'u', 't'] });
  assert.deepEqual(run([]), { code: 0, ran: ['n', 'u', 't'] });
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

test('plan: touched, none, and the full suite only for somebody who asks for it', () => {
  const { r, g, head } = repo();
  const base = head();
  writeFileSync(join(r, 'lib/x.js'), 'export const x = 2\n'); g('commit', '-am', 'src'); const s1 = head();
  writeFileSync(join(r, 'docs/a.md'), 'hi'); g('add', '-A'); g('commit', '-m', 'doc'); const s2 = head();
  writeFileSync(join(r, 'package.json'), '{"a":1}'); g('commit', '-am', 'pkg'); const s3 = head();
  const touched = (...ranges) => inRepo(r, () => plan(ranges, { env: {}, setting: 'touched' }));
  const p1 = touched(base + ':' + s1);
  assert.equal(p1.mode, 'touched'); assert.deepEqual(p1.node, ['test/x.test.js']); assert.equal(p1.shared, undefined);
  assert.equal(touched(s1 + ':' + s2).mode, 'none');
  assert.equal(touched().mode, 'none', 'only a branch was deleted');
  assert.equal(inRepo(r, () => plan([base + ':' + s1], { env: { COMPOSE_PREPUSH_FULL: '1' }, setting: 'touched' })).mode, 'full');
  assert.equal(inRepo(r, () => plan([base + ':' + s1], { env: {}, setting: 'full' })).mode, 'full');

  // What every test shares: the touched tests, and the shared file by name.
  const p2 = touched(s1 + ':' + s3);
  assert.equal(p2.mode, 'touched'); assert.deepEqual(p2.shared, ['package.json']); assert.deepEqual(p2.node, []);

  // A new branch, and a commit that is not here, count from where the branch left main. Without main there is no answer.
  for (const from of ['0'.repeat(40), 'deadbeef']) {
    g('update-ref', '-d', 'refs/remotes/origin/main');
    assert.throws(() => touched(from + ':' + s1), /cannot tell what this push changes: .*COMPOSE_PREPUSH_FULL=1 git push/);
    g('update-ref', 'refs/remotes/origin/main', base);
    assert.deepEqual([touched(from + ':' + s1).mode, touched(from + ':' + s1).node], ['touched', ['test/x.test.js']]);
    g('update-ref', 'refs/remotes/origin/main', s1);
    assert.equal(touched(from + ':' + s1).mode, 'none', 'main has it already');
  }
});

test('plan: a deleted or renamed file still brings the tests that import it, an odd name counts, a missing file stops the push', () => {
  const { r, g, head } = repo();
  const touched = (...ranges) => inRepo(r, () => plan(ranges, { env: {}, setting: 'touched' }));
  const base = head();
  g('mv', 'lib/x.js', 'lib/y.js'); g('commit', '-m', 'renamed'); const renamed = head();
  assert.deepEqual(touched(base + ':' + renamed).node, ['test/x.test.js']);
  g('rm', '-q', 'lib/y.js'); mkdirSync(join(r, 'lib'), { recursive: true }); writeFileSync(join(r, 'lib/\u00e9.js'), 'export {}\n'); writeFileSync(join(r, 'test/e.test.js'), "import '../lib/\u00e9.js'\n");
  g('add', '-A'); g('commit', '-m', 'odd'); const odd = head();
  writeFileSync(join(r, 'lib/\u00e9.js'), 'export const e = 1\n'); g('commit', '-am', 'odd changed'); const last = head();
  assert.deepEqual(touched(odd + ':' + last).node, ['test/e.test.js']);
  assert.equal(touched(odd + ':' + last).other, undefined);
  assert.deepEqual(touched(base + ':' + renamed).other, [renamed], 'the pushed version is not the one checked out');
  // origin/main counts before origin/HEAD, which may point somewhere else
  g('update-ref', 'refs/remotes/origin/main', odd); g('update-ref', 'refs/remotes/origin/trunk', last); g('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.deepEqual(touched('0'.repeat(40) + ':' + last).node, ['test/e.test.js']);
  rmSync(join(r, 'test/x.test.js'));
  assert.throws(() => touched(odd + ':' + last), /cannot read test\/x\.test\.js/);
});
