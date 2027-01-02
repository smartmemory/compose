// COMP-PREPUSH-NO-REDUNDANT-RUNS-1: which tests can read a changed file through a path that is put together in the code, and which cannot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { select } from '../bin/prepush-reach.js';

const picks = (src, changed) => select([changed], new Set(Object.keys(src)), (f) => src[f], { named: true }).why;
const using = (name) => `import '../lib/${name}.js'`;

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

test('a folder that product code only compares with is not read, one that a test picks its files by is', () => {
  const src = {
    'data/one.json': '', 'lib/scope.js': "export const ours = (f) => f.startsWith('data/') || f.includes('data/one.json')", 'test/scope.test.js': using('scope'),
    'test/list.test.js': "for (const f of tracked().filter((f) => f.startsWith('data/'))) check(f)",
  };
  assert.deepEqual(picks(src, 'data/one.json'), { 'test/list.test.js': 'reads data/' });
});

test('the next field of an object does not go on with the path, the next part of a call does', () => {
  const src = {
    'lib/ops/looks/A.js': '', 'lib/index.js': "fetchOnce({ name: 'ops', url: URL_OF, also })", 'test/index.test.js': using('index'),
    'lib/show.js': "readFileSync(join(HERE, 'ops', wanted))", 'test/show.test.js': using('show'),
  };
  assert.deepEqual(picks(src, 'lib/ops/looks/A.js'), { 'test/show.test.js': 'imports lib/show.js' });
});

test('a file name alone counts only when nobody names the folder it lies in', () => {
  const src = {
    'release/kit/manifest.json': '', 'lib/backup.js': "readFileSync(join(runDir, 'manifest.json'))", 'test/backup.test.js': using('backup'),
  };
  assert.deepEqual(picks(src, 'release/kit/manifest.json'), { 'test/backup.test.js': 'imports lib/backup.js' });
  const named = { ...src, 'release/kit/suite.mjs': "new URL('./manifest.json', import.meta.url)", 'test/suite.test.js': "import '../release/kit/suite.mjs'" };
  assert.deepEqual(picks(named, 'release/kit/manifest.json'), { 'test/suite.test.js': 'imports release/kit/suite.mjs' });
  // A folder further up is not where it lies: then both can be meant.
  const above = { ...src, 'test/up.test.js': "readdirSync(join(ROOT, 'release'))" };
  assert.deepEqual(Object.keys(picks(above, 'release/kit/manifest.json')).sort(), ['test/backup.test.js', 'test/up.test.js']);
});
