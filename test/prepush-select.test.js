// tree-wide: asks Git for the files of this checkout and reads them
// COMP-PREPUSH-TOUCHED-TESTS-1: the pre-push touched-test selector.
import './helpers/git-env-scrub.js';
import { pollUntil } from './helpers/poll-until.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { select, plan, runPlan, runsEveryTest, testKind } from '../bin/prepush-select.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.env.COMPOSE_PREPUSH_STORE = mkdtempSync(join(tmpdir(), 'prepush-store-')); // never the results of this computer
after(() => rmSync(process.env.COMPOSE_PREPUSH_STORE, { recursive: true, force: true }));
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

// One rule: a green belongs to all content the test could read. What no import says is read from the paths a file puts together.
test('a changed data file brings the tests that can read it, with the reason; one that nobody reads brings the tree-wide ones', () => {
  const src = {
    'test/golden/graph.test.js': "const GOLDEN = join(HERE, 'graph')\nconst load = (name) => readFileSync(join(GOLDEN, `${name}.bundle.json.gz`))",
    'test/golden/other.test.js': "readFileSync(join(HERE, 'other', `${name}.txt`))",
    'test/lists.test.js': "for (const f of readdirSync(join(ROOT, 'test', 'fixtures', 'plans'))) check(f)",
    'test/named.test.js': "const spec = read('graph.yaml')",
    'lib/presets.js': "export const preset = (name) => readFileSync(new URL('../presets/' + name + '.yaml', import.meta.url))",
    'test/preset.test.js': "import { preset } from '../lib/presets.js'",
    'lib/adapters.js': 'export const adapter = (name) => import(`./adapters/${name}.js`)',
    'test/adapter.test.js': "import { adapter } from '../lib/adapters.js'",
    'test/all.test.js': '// tree-wide: lists everything',
    'test/golden/graph/app.bundle.json.gz': '', 'test/fixtures/plans/one.json': '', 'pipelines/graph.yaml': '', 'presets/fast.yaml': '', 'lib/adapters/git.js': '', 'data/alone.bin': '',
  };
  const files = new Set(Object.keys(src));
  for (const [changed, test, why] of [
    ['test/golden/graph/app.bundle.json.gz', 'test/golden/graph.test.js', /^reads .*test\/golden\/graph\//],
    ['test/fixtures/plans/one.json', 'test/lists.test.js', /^reads test\/fixtures\/plans\//],
    ['pipelines/graph.yaml', 'test/named.test.js', /^names pipelines\/graph\.yaml/],
    ['presets/fast.yaml', 'test/preset.test.js', /^imports lib\/presets\.js/],
    ['lib/adapters/git.js', 'test/adapter.test.js', /^imports lib\/adapters\.js/],
    ['data/alone.bin', null],
  ]) {
    const sel = select([changed], files, (f) => src[f]);
    assert.deepEqual(sel.node, ['test/all.test.js', ...(test ? [test] : [])].sort(), changed);
    if (test) assert.match(sel.why[test], why);
  }
});

test('only words and pictures for people are ignored: data and code under docs/ and a text beside code are content', (t) => {
  const contract = 'docs/features/X/thing-contract.json';
  const w = world(t, { files: { [contract]: '1' }, tests: { ...GREEN, 'test/contract.test.js': probe('contract', '', "const path = '" + contract + "'\n") } });
  assert.equal(w.push().status, 0);
  w.commit({ 'docs/a.md': 'a', 'docs/b.txt': 'a', 'docs/c.png': 'a', 'CHANGELOG.md': 'a' });
  assert.deepEqual(w.planPush().files, []);
  w.commit({ [contract]: '2' });
  assert.deepEqual(w.planPush().files, T('all', 'contract'));
  assert.equal(w.planPush().p.why['test/contract.test.js'], 'names ' + contract);
  w.commit({ [contract]: '1', 'test/fixtures/note.md': 'a' });
  assert.deepEqual(w.planPush().files, T('all'));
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
  assert.deepEqual(select(['lib/a.js'], files, read), { node: ['test/all.test.js'], ui: ['test/ui/all.test.jsx'], tracker: [], left: ['test/slow.test.js'], why: { 'test/all.test.js': 'tree-wide', 'test/ui/all.test.jsx': 'tree-wide' } });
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
  const at = (commit, ranges, options) => { g('checkout', '-q', '--detach', commit); return inRepo(r, () => plan(ranges, options)); };
  const touched = (range) => at(range ? range.split(':')[1] : 'main', range ? [range] : [], { env: {}, setting: 'touched' });
  const p1 = touched(base + ':' + s1);
  assert.equal(p1.mode, 'touched'); assert.deepEqual(p1.node, ['test/x.test.js']); assert.equal(p1.shared, undefined);
  assert.equal(touched(s1 + ':' + s2).mode, 'none');
  assert.equal(touched().mode, 'none', 'only a branch was deleted');
  assert.equal(at(s1, [base + ':' + s1], { env: { COMPOSE_PREPUSH_FULL: '1' }, setting: 'touched' }).mode, 'full');
  assert.equal(at(s1, [base + ':' + s1], { env: {}, setting: 'full' }).mode, 'full');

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
  // origin/main counts before origin/HEAD, which may point somewhere else
  g('update-ref', 'refs/remotes/origin/main', odd); g('update-ref', 'refs/remotes/origin/trunk', last); g('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.deepEqual(touched('0'.repeat(40) + ':' + last).node, ['test/e.test.js']);
  g('update-index', '--skip-worktree', 'test/x.test.js'); rmSync(join(r, 'test/x.test.js')); // Git does not say that it is gone
  assert.throws(() => touched(odd + ':' + last), /cannot read test\/x\.test\.js/);
});

// ── What is known green does not run again ──────────────────────────────────
const SELECT = join(ROOT, 'bin/prepush-select.js');

/** A test file that writes down that it ran. Every one of them imports lib/x.js, so a change there plans them all. */
const probe = (name, body = '', top = '') => top + "import '../lib/x.js'\nimport { appendFileSync } from 'node:fs'\nimport { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"
  + "appendFileSync(process.env.RAN, '" + name + "\\n')\n// " + name + "\ntest('one', async () => { " + body + ' })\n';
const RED = 'assert.ok(false)';

/** A repository with a pushed base and one commit on top that changes lib/x.js; b is red. */
function world(t, { tests = {}, files = {} } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'prepush-keep-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const r = join(top, 'repo'), ran = join(top, 'ran'), planFile = join(top, 'plan.json');
  const store = join(top, 'store'), env = { ...process.env, RAN: ran, COMPOSE_PREPUSH_FULL: '', COMPOSE_PREPUSH_STORE: store };
  for (const k of ['NODE_TEST_CONTEXT', 'COMPOSE_STRATUM_TS_CLI_BIN', 'COMPOSE_STRATUM_TS_MCP_BIN']) delete env[k];
  const g = (...a) => { const x = spawnSync('git', a, { cwd: r, encoding: 'utf8' }); assert.equal(x.status, 0, a.join(' ') + ': ' + x.stderr); return x.stdout.trim(); };
  const put = (f, text) => { mkdirSync(dirname(join(r, f)), { recursive: true }); writeFileSync(join(r, f), text); };
  const commit = (what = {}) => { for (const [f, text] of Object.entries(what)) if (text === null) g('rm', '-q', f); else put(f, text); g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'c'); return g('rev-parse', 'HEAD'); };
  mkdirSync(r); g('init', '-q', '--initial-branch=main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  // The real guard: it refuses every path under this repository's .compose/data to the tests.
  const guard = readFileSync(join(ROOT, 'test/helpers/compose-data-guard.js'), 'utf8');
  const root = commit({ 'package.json': '{}' });
  const base = commit({
    '.gitignore': '.compose/data/\n', 'package.json': '{"name":"world","type":"module"}', 'lib/x.js': 'export const x = 1\n',
    'test/helpers/compose-data-guard.js': guard,
    'test/suppress-expected-drift.js': "import './helpers/compose-data-guard.js'\n",
    'test/a.test.js': probe('a'), 'test/b.test.js': probe('b', RED), 'test/c.test.js': probe('c'),
    'test/names.test.js': probe('names', '', "const other = 'b.test.js'\n"),
    'test/all.test.js': "// tree-wide: made up\n" + probe('all'), ...files, ...tests,
  });
  const first = commit({ 'lib/x.js': 'export const x = 2\n' });
  const run = (args, cwd = r) => spawnSync(process.execPath, [SELECT, ...args], { cwd, env, encoding: 'utf8' });
  const planIn = (cwd, ...ranges) => {
    const x = run(['--plan', planFile, ...(ranges.length ? ranges : [base + ':' + g('rev-parse', 'HEAD')])], cwd);
    assert.equal(x.status, 0, x.stderr);
    const p = JSON.parse(readFileSync(planFile, 'utf8'));
    return { p, words: x.stdout.split('\t')[1], files: [...p.node ?? [], ...p.ui ?? [], ...p.tracker ?? []], kept: Object.keys(p.kept ?? {}) };
  };
  const planPush = (...ranges) => planIn(r, ...ranges);
  const runPlanned = (cwd = r) => { rmSync(ran, { force: true }); const x = run(['--run', planFile], cwd); return { ...x, ran: existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').sort() : [] }; };
  const push = (...ranges) => { const planned = planPush(...ranges); return { ...planned, ...runPlanned() }; };
  const names = () => existsSync(join(store, 'world')) ? readdirSync(join(store, 'world')).filter((f) => f.endsWith('.jsonl')).sort() : [];
  const last = () => join(store, 'world', names().at(-1)); // a name starts with the time
  const record = () => readFileSync(last(), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const rewrite = (change) => { const [head, ...rest] = record(); writeFileSync(last(), [change(head) ?? head, ...rest].map((l) => JSON.stringify(l)).join('\n') + '\n'); };
  const take = (what) => { writeFileSync(join(top, 'take.json'), JSON.stringify({ node: process.version, engine: null, installed: {}, beside: {}, at: new Date().toISOString(), from: 'boxes', ...what })); return run(['--take', join(top, 'take.json')]); };
  return { top, r, env, g, put, commit, root, base, first, planFile, planIn, planPush, runPlanned, push, run, names, last, record, rewrite, take };
}
const T = (...names) => names.map((n) => 'test/' + n + '.test.js');
const ALL = T('a', 'all', 'b', 'c', 'names');
const greens = (w) => w.record().filter((l) => l.green).map((l) => l.file).sort();
/** Nothing is tested and nothing is accepted: one sentence, and an exit code of its own, so that no full run follows. */
const refused = (w, why, ...ranges) => {
  const x = w.run(['--plan', w.planFile, ...ranges]);
  assert.deepEqual([x.status, x.stdout], [4, '']); assert.match(x.stderr, why); assert.equal(x.stderr.trim().split('\n').length, 1);
};

test('keep green: after a red push a repaired test runs with what names it and the tree-wide ones, the others are kept', (t) => {
  const w = world(t);
  const red = w.push();
  assert.equal(red.status, 1, red.stdout + red.stderr);
  assert.deepEqual(red.files, ALL);
  assert.equal(red.words, '5', 'without an earlier run there is nothing to say');
  assert.deepEqual(greens(w), T('a', 'all', 'c', 'names'), red.stdout + red.stderr);
  w.commit({ 'test/b.test.js': probe('b') });
  const next = w.push();
  assert.deepEqual(next.files, T('all', 'b', 'names'));
  assert.deepEqual(next.ran, ['all', 'b', 'names']);
  assert.deepEqual(next.kept, T('a', 'c'));
  assert.match(next.words, new RegExp('^3 \\(2 more are known green: 2 from ' + w.first.slice(0, 12) + ' on this computer, \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\)$'));
  assert.equal(next.status, 0, next.stdout + next.stderr);
  assert.match(next.stdout, /green already at \w{12}: test\/a\.test\.js/);
});

test('keep green: an amended commit has the same starting point, and the same version again runs only what was not green', (t) => {
  const w = world(t); w.push();
  assert.deepEqual(w.planPush().files, T('b'), 'the tree-wide test read the same files');
  w.put('test/b.test.js', probe('b')); w.g('commit', '-q', '-a', '--amend', '-m', 'again');
  assert.deepEqual(w.planPush().kept, T('a', 'c'));
});

test('keep green: a helper that names the changed test, a new test and a deleted or renamed test count', (t) => {
  const w = world(t, { files: { 'test/helpers/h.js': "export const file = 'b.test.js'\n" }, tests: { 'test/c.test.js': probe('c', '', "import './helpers/h.js'\n"), 'test/d.test.js': probe('d') } });
  w.push();
  w.commit({ 'test/b.test.js': null, 'test/b2.test.js': probe('b2'), 'test/e.test.js': "import { test } from 'node:test'\ntest('new', () => {})\n" });
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'b2', 'c', 'e', 'names'));
  assert.deepEqual(next.kept, T('a', 'd'));
});

test('keep green: a helper that reads the changed test is followed through every helper and re-export behind it', (t) => {
  const version = (n, body = '') => probe('b', body) + 'export const version = ' + n + '\n';
  const w = world(t, {
    files: {
      'test/helpers/h.js': "import { readFileSync } from 'node:fs'\nexport const version = Number(/version = (\\d)/.exec(readFileSync('test/b.test.js', 'utf8'))[1])\n",
      'test/helpers/index.js': "export { version } from './h.js'\n",
      'test/helpers/third.js': "import * as all from './index.js'\nexport const seen = all.version\n",
      'test/helpers/other.js': 'export const seen = 1\n',
    },
    tests: {
      'test/b.test.js': version(1, RED),
      'test/a.test.js': probe('a', "assert.equal(version, 1, 'contract')", "import { version } from './helpers/index.js'\n"),
      'test/c.test.js': probe('c', 'assert.ok(seen)', "import { seen } from './helpers/third.js'\n"),
      'test/d.test.js': probe('d', '', "import { seen } from './helpers/other.js'\n"),
      'test/spawns.test.js': probe('spawns', '', "const program = 'third.js'\n"),
    },
  });
  w.push();
  assert.deepEqual(greens(w), T('a', 'all', 'c', 'd', 'names', 'spawns'));
  w.commit({ 'test/b.test.js': version(2) });
  const next = w.push();
  assert.deepEqual(next.files, T('a', 'all', 'b', 'c', 'names', 'spawns'));
  assert.deepEqual(next.kept, T('d'));
  assert.equal(next.status, 1, 'the consumer of the old version is red'); assert.match(next.stdout, /contract/);
  // Only a repair follows the chain. The ordinary selection picks what it always picked.
  const files = new Set(w.g('ls-files').split('\n')), read = (f) => readFileSync(join(w.r, f), 'utf8');
  assert.deepEqual(select(['test/b.test.js'], files, read).node, T('all', 'b'));
});

test('refused: a push from a checkout with changes, or of a commit that is not checked out, in a full run as well', (t) => {
  const w = world(t, { tests: GREEN });
  assert.equal(w.push().status, 0);
  const here = w.g('rev-parse', 'HEAD');
  for (const full of ['', '1']) {
    w.env.COMPOSE_PREPUSH_FULL = full;
    for (const change of ['lib/extra.js', 'lib/x.js']) {
      w.put(change, '1');
      refused(w, new RegExp('^pre-push: this push is refused, because ' + change + ' is not as in the commit: commit or remove'), w.base + ':' + here);
      if (change === 'lib/x.js') w.g('checkout', '-q', change); else rmSync(join(w.r, change));
    }
    refused(w, new RegExp('because ' + w.base.slice(0, 12) + ' is not the commit that is checked out here'), w.base + ':' + here, w.root + ':' + w.base);
  }
  w.env.COMPOSE_PREPUSH_FULL = '';
  w.commit({ 'docs/a.md': 'a' }); w.g('branch', 'words'); w.g('reset', '-q', '--hard', here); w.put('lib/extra.js', '');
  assert.equal(w.planPush(here + ':' + w.g('rev-parse', 'words')).p.mode, 'none', 'words for people need no test');
});

/** One reason to run the whole plan. `spoil` works between the red push and the next one and may return the ranges of it. */
function wholeWhen(name, why, spoil, options) {
  test('keep green: the whole plan runs when ' + name, (t) => {
    const w = world(t, options); w.push();
    const fixed = w.commit({ 'test/b.test.js': probe('b') });
    assert.ok(w.planPush().kept.length, 'control: kept without the change');
    const next = w.planPush(...(spoil(w, fixed) ?? []));
    for (const f of ALL) assert.ok(next.files.includes(f), f + ' in ' + next.files);
    assert.deepEqual(next.kept, []);
    assert.match(next.words, new RegExp('^\\d+ \\(none is known green: .*' + why));
  });
}
wholeWhen('a source file changed that reaches every test', 'reached by a change', (w) => { w.commit({ 'lib/x.js': 'export const x = 3\n' }); });
wholeWhen('the setup file of the tests changed', 'reached by a change', (w) => { w.commit({ 'test/suppress-expected-drift.js': "import './helpers/compose-data-guard.js'\n// changed\n" }); });
wholeWhen('the packages changed', 'packages or the test scripts in package\\.json changed', (w) => { w.commit({ 'package.json': '{"name":"world","type":"module","dependencies":{"a":"1"}}' }); });
wholeWhen('a test script changed', 'the test scripts in package\\.json changed', (w) => { w.commit({ 'package.json': '{"name":"world","type":"module","scripts":{"test:ui":"vitest run one"}}' }); });
wholeWhen('the last run has no end', 'the last run was broken off', (w) => { writeFileSync(w.last(), readFileSync(w.last(), 'utf8').replace(/.*"closed".*\n$/, '')); });
wholeWhen('something was written after the end', 'the last run was broken off', (w) => { writeFileSync(w.last(), JSON.stringify({ file: 'test/a.test.js', green: true }) + '\n', { flag: 'a' }); });
wholeWhen('the last run was spoiled, and the word about it stands first', 'moved', (w) => { const [head, ...rest] = readFileSync(w.last(), 'utf8').split('\n'); writeFileSync(w.last(), [head, '{"spoiled":"moved"}', ...rest].join('\n')); });
wholeWhen('the last run had changes', 'the last run had changes', (w) => { w.rewrite((h) => { h.clean = false; }); });
wholeWhen('node is another one', 'used node v1', (w) => { w.rewrite((h) => { h.node = 'v1'; }); });
wholeWhen('the record is from the future', 'from the future', (w) => { w.rewrite((h) => { h.at = new Date(Date.now() + 60000).toISOString(); }); });
wholeWhen('the record is damaged', 'the record is damaged', (w) => { writeFileSync(w.last(), readFileSync(w.last(), 'utf8').slice(0, -9)); });

// COMP-PREPUSH-NO-REDUNDANT-RUNS-1: the four cases of its brief.
const GREEN = { 'test/b.test.js': probe('b') };
test('known green: the same content under a new commit asks for nothing, in any clone or worktree and at any age up to 30 days', (t) => {
  const w = world(t, { tests: GREEN });
  assert.equal(w.push().status, 0);
  w.rewrite((h) => { h.at = new Date(Date.now() - 29 * 24 * 3600 * 1000).toISOString(); });
  w.g('commit', '-q', '--amend', '-m', 'another message'); w.commit({ 'docs/a.md': 'a' });
  const two = join(w.top, 'two'), three = join(w.top, 'three');
  w.g('checkout', '-q', '--orphan', 'fresh'); w.commit(); // a history that has nothing in common with the tested commit
  w.g('worktree', 'add', '-q', '--detach', two, 'HEAD');
  w.g('clone', '-q', w.r, three);
  for (const cwd of [w.r, two, three]) {
    const next = w.planIn(cwd);
    assert.deepEqual([next.p.mode, next.files, next.kept.sort()], ['none', [], ALL], cwd);
    assert.match(next.words, new RegExp('^0 \\(5 are known green: 5 from ' + w.first.slice(0, 12) + ' on this computer, '));
  }
  w.rewrite((h) => { h.at = new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(); });
  assert.deepEqual(w.planPush().files, ALL);
});

test('known green: a changed source file asks for what reaches it and for the tree-wide tests', (t) => {
  const own = (name) => probe(name).replace('../lib/x.js', '../lib/y.js');
  const w = world(t, { files: { 'lib/y.js': '', 'lib/program.js': "import './y.js'\n" }, tests: { ...GREEN, 'test/c.test.js': own('c'), 'test/runs.test.js': probe('runs', '', "const program = 'lib/program.js'\n") } });
  w.commit({ 'lib/y.js': '// 1\n' });
  assert.deepEqual(w.push().status, 0);
  w.commit({ 'lib/y.js': '// 2\n' });
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'c', 'runs'), 'also the test that starts a program with the changed file in it');
  assert.deepEqual(next.kept.sort(), T('a', 'b', 'names'));
});

test('known green: a red test stays needed until it is green, and takes back an older green result', (t) => {
  const w = world(t);
  w.push();
  assert.ok(w.push().files.includes('test/b.test.js'), 'the same content again');
  const other = world(t, { tests: GREEN });
  assert.equal(other.push().status, 0);
  assert.equal(other.planPush().files.length, 0, 'control');
  other.rewrite((h) => { h.at = new Date(Date.now() - 60000).toISOString(); });
  other.env.NODE_OPTIONS = '--require=' + join(other.top, 'red.cjs');
  writeFileSync(join(other.top, 'red.cjs'), "if (process.argv[1]?.endsWith('c.test.js')) process.exit(1)\n");
  other.commit({ 'test/c.test.js': probe('c', '1') }); assert.equal(other.push().status, 1);
  delete other.env.NODE_OPTIONS;
  other.commit({ 'test/c.test.js': probe('c') }); // the content that was green before
  assert.deepEqual(other.planPush().files, T('c'));
});

test('known green: parts of two commits from another machine add up, and only the named files count', (t) => {
  const w = world(t, { tests: GREEN });
  w.commit({ 'test/c.test.js': probe('c', '1') }); const second = w.g('rev-parse', 'HEAD');
  for (const part of [{ commit: w.first, files: T('a', 'names', 'c') }, { commit: second, files: T('all', 'b'), not: T('a', 'names') }]) { const x = w.take(part); assert.equal(x.status, 0, x.stderr); }
  const next = w.planPush();
  assert.deepEqual(next.files, T('c'), 'changed since the first part, and the second does not name it');
  assert.match(next.words, /4 more are known green: 2 from \w{12} on boxes, .*; 2 from \w{12} on boxes, /);
  assert.equal(w.take({ commit: second, files: ['test/none.test.js'] }).status, 1);
  assert.equal(w.take({ commit: second, files: ['lib/x.js'] }).status, 1);
  for (const key of ['engine', 'installed', 'beside']) assert.equal(w.take({ commit: second, files: T('a'), [key]: undefined }).status, 1, key);
  assert.equal(w.names().length, 2, 'what is refused leaves no record');
  // A later red result of another machine takes back the green one, a skipped one does not. What was not said is named.
  assert.equal(w.take({ commit: second, red: T('a'), not: T('b'), installed: null }).status, 0);
  const after = w.planPush();
  assert.deepEqual(after.files, T('a', 'c'));
  assert.match(after.p.still['test/a.test.js'], new RegExp('^red at ' + second.slice(0, 12) + ' on boxes'));
  assert.equal(w.take({ commit: second, files: T('c'), installed: null }).status, 0);
  assert.match(w.planPush().words, /; 1 of them from a machine that did not say which package versions it had\)$/);
});

test('known green: a submodule that Git is told to ignore is a difference', (t) => {
  const w = world(t, { tests: GREEN });
  mkdirSync(join(w.r, 'module')); // a pinned commit without its files: enough for a comparison
  const pin = (commit) => { w.g('update-index', '--add', '--cacheinfo', '160000,' + commit + ',module'); w.g('commit', '-q', '-m', 'pin'); };
  w.g('config', 'diff.ignoreSubmodules', 'all');
  pin(w.root); const from = w.g('rev-parse', 'HEAD'); w.push(); pin(w.base);
  assert.equal(w.g('diff', '--name-only', from + '..HEAD'), '', 'control: Git hides it');
  assert.deepEqual(w.planPush().files, T('all'));
});

const SCRIPTS = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
test('a full run is every test file, with a result for each: a skipped test is not green, a red one is written, a known green one is named and left out', (t) => {
  const skips = probe('skips') + "test.skip('later', () => {})\n";
  const w = world(t, { files: { 'package.json': JSON.stringify({ name: 'world', type: 'module', scripts: SCRIPTS }) }, tests: { 'test/skips.test.js': skips, 'test/far.test.js': probe('far').replace('../lib/x.js', '../lib/y.js'), 'lib/y.js': '' } });
  w.env.COMPOSE_PREPUSH_FULL = '1';
  const all = T('a', 'all', 'b', 'c', 'far', 'names', 'skips'), first = w.push();
  assert.deepEqual([first.p.mode, first.files, first.status], ['every', all, 1]);
  assert.match(first.stdout, /not fully green, because a test in it was skipped: test\/skips\.test\.js/);
  w.commit({ 'test/b.test.js': probe('b') });
  const next = w.push();
  assert.deepEqual([next.files, next.kept.sort(), next.status], [T('all', 'b', 'names', 'skips'), T('a', 'c', 'far'), 0], next.stdout);
  assert.match(next.stdout, /test\/skips\.test\.js: .*has a skipped test at/); assert.match(next.stdout, /green already at \w{12}: test\/far\.test\.js/);
  assert.deepEqual(w.planPush().files, T('skips'));
  w.env.COMPOSE_PREPUSH_FULL = '';
  assert.deepEqual(w.planPush().files, T('skips'), 'and the next ordinary push');
});

test('a full run with another test command is that command, and it counts for no later push', (t) => {
  assert.ok(runsEveryTest(SCRIPTS), 'the command of this repository is known');
  for (const other of [{ ...SCRIPTS, 'test:ui': 'vitest run src' }, { ...SCRIPTS, test: SCRIPTS.test.replace('test/golden/*.test.js ', '') }, { ...SCRIPTS, pretest: 'x' }, {}]) assert.ok(!runsEveryTest(other));
  const w = world(t, { tests: GREEN });
  w.env.COMPOSE_PREPUSH_FULL = '1';
  const { p } = w.planPush();
  assert.equal(p.mode, 'full'); assert.match(p.reason, /recorded for no later push/);
  assert.deepEqual(w.names(), []);
});

/** A world whose tests depend on a made-up Stratum engine: the file at `bin`. */
function engineWorld(t) {
  const w = world(t, { files: { 'package.json': '{"name":"world","type":"module","dependencies":{"@smartmemory/stratum":"1"}}' } });
  const bin = join(w.top, 'engine.js'); writeFileSync(bin, '1');
  w.env.COMPOSE_STRATUM_TS_CLI_BIN = bin; w.env.COMPOSE_STRATUM_TS_MCP_BIN = bin;
  return { w, bin };
}

test('keep green: the whole plan runs when the engine is another one', (t) => {
  const { w, bin } = engineWorld(t);
  w.push(); w.commit({ 'test/b.test.js': probe('b') });
  assert.deepEqual(w.planPush().kept, T('a', 'c'));
  writeFileSync(bin, '2');
  const next = w.planPush();
  assert.deepEqual(next.files, ALL); assert.match(next.words, /the Stratum engine changed/);
});

test('a change between the choice and the run stops the push, whether it keeps results or not', (t) => {
  const { w, bin } = engineWorld(t);
  const stops = (why, change, undo) => {
    w.planPush();
    const before = w.names(); change();
    const x = w.runPlanned();
    assert.deepEqual([x.status, x.ran, x.stdout], [1, [], '']);
    assert.equal(x.stderr, 'pre-push: stopped before the tests, because since they were chosen ' + why + '. Push again.\n');
    assert.deepEqual(w.names(), before);
    undo?.();
  };
  stops('files changed', () => w.put('lib/extra.js', ''), () => rmSync(join(w.r, 'lib/extra.js')));
  w.push(); w.commit({ 'test/b.test.js': probe('b') });
  assert.deepEqual(w.planPush().kept, T('a', 'c'));
  stops('another commit is checked out', () => w.g('checkout', '-q', '--detach', w.first), () => w.g('checkout', '-q', 'main'));
  stops('the Stratum engine changed', () => writeFileSync(bin, '3'));
  const next = w.push();
  assert.deepEqual(next.files, ALL, 'pushed again: the whole plan, with the new engine');
  assert.equal(next.status, 0, next.stdout + next.stderr);
});

test('keep green: a plan does not run in another checkout', (t) => {
  const w = world(t); w.push();
  w.commit(GREEN);
  const two = join(w.top, 'two'); w.g('worktree', 'add', '-q', '--detach', two, 'HEAD');
  assert.deepEqual(w.planPush().kept, T('a', 'c'));
  const moved = w.runPlanned(two);
  assert.deepEqual([moved.status, moved.ran], [1, []]); assert.match(moved.stderr, /this is another checkout/);
});

test('keep green: a run whose files moved while it ran is red, and nothing in it counts', (t) => {
  const w = world(t, { tests: GREEN });
  w.commit({ 'test/a.test.js': probe('a', "appendFileSync('lib/x.js', '// touched')") });
  const moved = w.push();
  assert.equal(moved.status, 1); assert.match(moved.stderr, /this run proves nothing about the pushed commit, because while it ran files changed/);
  w.g('checkout', '-q', 'lib/x.js');
  assert.deepEqual(greens(w), ALL, 'control: each file by itself was green');
  assert.deepEqual(w.planPush().files, ALL);
});

test('keep green: green takes a good end, exit 0 and no failed test; a silent red run keeps nothing', (t) => {
  const w = world(t, { tests: {
    'test/late.test.js': probe('late', '', "process.on('exit', () => { process.exitCode = 1 })\n"),
    'test/left.test.js': probe('left', 'process.exit(0)'),
    'test/hook.test.js': probe('hook') + "import { describe, after } from 'node:test'\ndescribe('d', () => { test('in', () => {}); after(() => { throw new Error('late') }) })\n",
  } });
  const x = w.push();
  assert.deepEqual(greens(w), T('a', 'all', 'c', 'names'), x.stdout + x.stderr);
  w.commit({ 'test/b.test.js': probe('b'), 'test/late.test.js': null, 'test/hook.test.js': null });
  // The runner ends red and no file is: only the process that has --test in its own arguments gets another exit code.
  writeFileSync(join(w.top, 'silent.cjs'), "if (process.execArgv.includes('--test') && !process.env.NODE_TEST_CONTEXT) process.on('exit', () => { process.exitCode = 1 })\n");
  const before = w.env.NODE_OPTIONS ?? '';
  w.env.NODE_OPTIONS = (before + ' --require=' + join(w.top, 'silent.cjs')).trim();
  const silent = w.push();
  assert.equal(silent.status, 1, silent.stdout + silent.stderr);
  assert.match(silent.stdout, /WARNING: the node tests failed and no file was named/);
  w.env.NODE_OPTIONS = before;
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'b', 'left', 'names'));
  assert.deepEqual(next.kept, T('a', 'c'), 'kept from the first run');
});

test('keep green: a file with a skipped or todo test is never kept, also when the test stands in an imported file', (t) => {
  const more = (text) => "import { describe, test as also } from 'node:test'\n" + text + '\n';
  const w = world(t, {
    files: { 'test/helpers/suite.js': "import { describe, test } from 'node:test'\ndescribe.skip('shared', () => { test('in', () => {}) })\n" },
    tests: {
      'test/skip.test.js': probe('skip') + more("also.skip('later', () => {})"),
      'test/during.test.js': probe('during') + more("also('later', (t) => { t.skip() })"),
      'test/suite.test.js': probe('suite') + more("describe.skip('d', () => { also('in', () => {}) })"),
      'test/todo.test.js': probe('todo') + more("also.todo('later')"),
      'test/import.test.js': probe('import', '', "import './helpers/suite.js'\n"),
    },
  });
  const x = w.push();
  assert.deepEqual(greens(w), T('a', 'all', 'c', 'names'), x.stdout + x.stderr);
  assert.deepEqual(w.record().filter((l) => l.green === false).map((l) => l.file), T('b'), 'which is not the same as red');
  assert.deepEqual(w.record().filter((l) => l.skipped).map((l) => l.file).sort(), T('during', 'import', 'skip', 'suite', 'todo'));
  w.commit({ 'test/b.test.js': probe('b') });
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'b', 'during', 'import', 'names', 'skip', 'suite', 'todo'));
  assert.deepEqual(next.kept, T('a', 'c'));
});

// node reports the files in their order: what comes after a file that hangs has no result, also when it ended.
test('keep green: a run that is broken off keeps nothing: nobody looked whether the files stayed the same', async (t) => {
  const w = world(t, { tests: { 'test/b.test.js': probe('b', 'await new Promise((r) => setTimeout(r, 60000))') } });
  w.planPush();
  const child = spawn(process.execPath, [SELECT, '--run', w.planFile], { cwd: w.r, env: w.env, stdio: 'ignore', detached: true });
  const gone = new Promise((done) => child.on('exit', done));
  try {
    await pollUntil(() => w.names().length && greens(w).length === 2, 'the two files before the hanging one are recorded');
  } finally { process.kill(-child.pid, 'SIGKILL'); await gone; }
  assert.deepEqual(greens(w), T('a', 'all'));
  w.commit({ 'test/c.test.js': probe('c', '1') });
  assert.deepEqual(w.planPush().files, ALL);
});

// What a test reads beside the commit: the installed packages and the checkouts next to this one.
test('known green: another installed version brings the tests that use the package, also through another package', (t) => {
  const uses = (name) => probe(name, '', "const used = 'direct'\n");
  const w = world(t, { files: { '.gitignore': '.compose/data/\nnode_modules/\n' }, tests: { ...GREEN, 'test/uses.test.js': uses('uses') } });
  const pack = (name, more) => w.put('node_modules/' + name + '/package.json', JSON.stringify({ name, ...more }));
  pack('deep', { version: '1.0.0' }); pack('direct', { version: '1.0.0', dependencies: { deep: '^1' } }); pack('far', { version: '1.0.0' });
  assert.equal(w.push().status, 0); assert.deepEqual(w.planPush().files, [], 'control');
  pack('far', { version: '1.0.1' });
  assert.deepEqual(w.planPush().files, T('all'), 'nobody names it: the tree-wide tests');
  pack('deep', { version: '1.0.1' });
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'uses')); assert.match(next.p.still['test/uses.test.js'], /and since then: uses direct$/);
});

test('known green: another commit of the Cadence checkout, or changes in it, bring the tests that load its screens', (t) => {
  const w = world(t, { files: { 'lib/cadence-ui-link.js': '', 'src/Tab.js': "import '@cadence/ui'\n" }, tests: { ...GREEN, 'test/tab.test.js': probe('tab', '', "const page = 'src/Tab.js'\n") } });
  const ui = join(w.top, 'cadence'), g = (...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: ui });
  mkdirSync(join(ui, 'src'), { recursive: true }); writeFileSync(join(ui, 'src/index.ts'), '1'); g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'a');
  w.env.COMPOSE_CADENCE_UI_DIR = ui;
  assert.equal(w.push().status, 0); assert.deepEqual(w.planPush().files, [], 'control');
  writeFileSync(join(ui, 'src/index.ts'), '2');
  assert.deepEqual(w.planPush().files, T('all', 'tab'), 'changes');
  g('commit', '-qam', 'b');
  const next = w.planPush();
  assert.deepEqual(next.files, T('all', 'tab')); assert.match(next.p.still['test/tab.test.js'], /since then: names src\/Tab\.js/);
  w.env.COMPOSE_CADENCE_UI_DIR = 'none';
  assert.deepEqual(w.planPush().files, T('all', 'tab'), 'none at all');
});

test('keep green: after a second red each result stays with its own commit, and the difference counts from there', (t) => {
  const w = world(t); w.push();
  const second = w.commit({ 'test/b.test.js': probe('b', RED + '; 1') });
  assert.equal(w.push().status, 1);
  w.commit({ 'test/c.test.js': probe('c', '1') });
  const third = w.push();
  assert.deepEqual(third.files, T('all', 'b', 'c'), 'b was red, c changed after the first run');
  assert.deepEqual(Object.fromEntries(Object.entries(third.p.kept).map(([f, { commit }]) => [f, commit])), { 'test/a.test.js': w.first, 'test/names.test.js': second });
  assert.equal(third.status, 1);
});

test('keep green: page tests are recorded by vitest, and an error outside of a test keeps none of them', (t) => {
  const page = (body) => "import { x } from '../lib/x.js'\nimport { test, expect } from 'vitest'\ntest('one', async () => { " + body + ' })\n';
  const w = world(t, { files: { 'vitest.config.js': "export default { test: { include: ['src/**/*.test.js'], maxWorkers: 1 } }\n",
    'src/good.test.js': page('expect(x).toBe(2)'), 'src/bad.test.js': page('expect(x).toBe(3)'),
    'src/skip.test.js': page('') + "test.skip('later', () => {})\n", 'src/during.test.js': page('') + "test('later', (t) => { t.skip() })\n",
    'src/todo.test.js': page('') + "test.todo('later')\n", 'src/suite.test.js': page('') + "import { describe } from 'vitest'\ndescribe.skip('d', () => { test('in', () => {}) })\ndescribe.todo('e')\n" } });
  symlinkSync(join(ROOT, 'node_modules'), join(w.r, 'node_modules')); // as in a linked checkout: no change of the version
  const red = w.push();
  assert.deepEqual(greens(w).filter((f) => f.startsWith('src/')), ['src/good.test.js'], 'not the red one, and none with a skipped or todo test: ' + red.stdout + red.stderr);
  w.put('src/bad.test.js', page('expect(x).toBe(2)')); w.g('commit', '-q', '-a', '-m', 'c'); // the link stays untracked
  const next = w.planPush();
  assert.deepEqual(next.p.ui, ['src/bad.test.js', 'src/during.test.js', 'src/skip.test.js', 'src/suite.test.js', 'src/todo.test.js']);
  assert.ok(next.kept.includes('src/good.test.js'));
  w.put('src/bad.test.js', page("setTimeout(() => { throw new Error('loose') }, 0); await new Promise((r) => setTimeout(r, 50))")); w.g('commit', '-q', '-a', '-m', 'c');
  w.g('commit', '-q', '--allow-empty', '-m', 'c');
  rmSync(join(w.env.COMPOSE_PREPUSH_STORE, 'world'), { recursive: true });
  const loose = w.push();
  assert.equal(loose.status, 1, loose.stdout + loose.stderr);
  assert.deepEqual(greens(w).filter((f) => f.startsWith('src/')), []);
});