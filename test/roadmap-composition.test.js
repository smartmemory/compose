import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { capture, documentAt } from '../lib/roadmap-reader/snapshot.js';
import { bindRoadmaps, composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { parseRoadmap } from '../lib/roadmap-parser.js';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_family_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, value) => writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  function project(id, rows, typed = false) {
    const dir = join(root, id);
    mkdirSync(join(dir, '.compose'), { recursive: true });
    mkdirSync(join(dir, 'docs/features'), { recursive: true });
    put(join(dir, '.compose/compose.json'), {
      workspaceId: id,
      paths: { roadmap: 'ROADMAP.md' },
      roadmap: { narrative: !typed },
    });
    put(
      join(dir, 'ROADMAP.md'),
      '## Phase 1: Test\n\n| ID | Item | Status |\n|---|---|---|\n' +
        rows.map(([id, status]) => '| ' + id + ' | Task ' + id + ' | ' + status + ' |').join('\n') +
        '\n',
    );
    for (const [code, status] of rows) {
      if (typed) continue;
      const folder = join(dir, 'docs/features', code);
      mkdirSync(folder);
      put(join(folder, 'feature.json'), { code, status, description: 'Task ' + code });
    }
    return dir;
  }
  const suite = project('suite', [
    ['PARENT-1', 'PLANNED'],
    ['SHARED-1', 'PLANNED'],
    ['UNKNOWN-2', 'PARKED'],
  ]);
  const left = project('left', [['LEFT-1', 'PLANNED']]);
  const right = project('right', [['SHARED-1', 'DONE']]);
  const common = project('common', [['SHARED-1', 'PLANNED']], true);
  const records = join(common, 'docs/features/SHARED-1');
  mkdirSync(records);
  const file = join(records, 'feature.json');
  put(file, { code: 'SHARED-1', status: 'BLOCKED', description: 'Canonical title', promotedFrom: 'IDEA-12' });
  const define = (path, workspaces, integrationItems) =>
    put(join(path, '.compose/roadmap.json'), { workspaces, integrationItems });
  define(
    suite,
    [{ id: 'left' }, { id: 'right' }, { id: 'common', links: ['SHARED-1'] }, { id: 'closed' }],
    ['PARENT-1'],
  );
  define(left, [{ id: 'common' }], ['LEFT-1']);
  const resolve = (id) => ({ left, right, common })[id] ? { root: { left, right, common }[id] } : null;
  return {
    suite,
    left,
    right,
    common,
    resolve,
    file,
    put,
    define,
    read: () => composedRoadmaps(bindRoadmaps(suite, resolve)),
  };
}

test('independent repositories keep their statuses and identically named work. A shared child is counted once', (t) => {
  const { suite, common, file, put, read } = fixture(t);
  const parent = capture(suite);
  const entry = documentAt(parent, 'PARENT-1', 'entry');
  assert.match(entry.text, /PARENT-1/);
  assert.doesNotMatch(entry.text, /SHARED-1/);
  assert.equal(capture(common).data.features[0].status, 'BLOCKED');
  const before = readFileSync(file);
  const { workspaces, issues } = read();
  assert.equal(workspaces.find(w => w.id === 'common').rows[0].promotedFrom, 'IDEA-12');
  assert.equal(workspaces.find(w => w.id === 'right').rows[0].promotedFrom, undefined);
  assert.deepEqual(workspaces[0].rollup, { total: 4, done: 1, blocked: 1, uncertain: 0, unavailable: 1 });
  assert.equal(workspaces[0].links[0].drift, true);
  assert.equal(workspaces[0].links[0].status, 'BLOCKED');
  assert.ok(issues.some((i) => i.code === 'UNKNOWN-2'));
  assert.ok(issues.some((i) => i.workspace === 'closed'));
  assert.deepEqual(readFileSync(file), before);
  put(file, { code: 'SHARED-1', status: 'COMPLETE', description: 'Closed' });
  assert.equal(read().workspaces[0].rollup.done, 2);
  assert.equal(capture(suite).data.features.find((x) => x.id === 'SHARED-1').status, 'PLANNED');
});
test('aliases, cycles, malformed membership and actor-supplied paths cannot register workspaces', (t) => {
  const { suite, left, resolve, define, read } = fixture(t);
  define(left, [{ id: 'left' }], ['LEFT-1']);
  assert.ok(read().issues.some((i) => i.reason === 'Circular membership'));
  for (const bad of [
    [{ id: '../right' }],
    [{ id: 'right', root: left }],
    [{ id: 'right', status: 'COMPLETE' }],
    [{ id: 'right' }, { id: 'right' }],
  ]) {
    define(suite, bad, []);
    assert.throws(() => bindRoadmaps(suite, resolve), /Invalid/);
  }
  const config = join(suite, '.compose/roadmap.json');
  rmSync(config);
  symlinkSync(join(left, '.compose/roadmap.json'), config);
  assert.throws(() => read(), /Invalid/);
});
test('a bound reader requires the parent snapshot and refuses unregistered children or paths', async (t) => {
  const { suite, resolve, put } = fixture(t);
  mkdirSync(join(suite,'archive'));
  put(join(suite,'archive/ROADMAP_ARCHIVE_old.md'), '### OLD-1 — Previous item\n**Status:** COMPLETE\n\n');
  const manifest = join(suite,'.compose/roadmap.json');
  const family = JSON.parse(readFileSync(manifest, 'utf8'));
  family.integrationItems.push('OLD-1');
  put(manifest, family);
  const app = express();
  app.use((req, res, next) => {
    req.workspace = { root: suite, id: 'suite' };
    next();
  });
  attachReader(app, { resolveKnownWorkspace: resolve });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const get = (path = '', id = 'suite') =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path, {
      headers: { 'X-Compose-Workspace-Id': id },
    });
  const { cut } = await (await get()).json();
  const path = '/composition?cut=' + cut;
  assert.equal((await get(path, 'left')).status, 409);
  assert.equal((await get(path + '&root=other')).status, 400);
  assert.equal((await get('/composition?cut=no')).status, 409);
  const r = await get(path);
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.workspaces[0].rollup.total, 4);
  assert.deepEqual(data.workspaces[0].references.map(r => r.id), ['OLD-1']);
  assert.equal(data.workspaces.find((w) => w.id === 'closed').unavailable, true);
  assert.ok(!JSON.stringify(data).includes(suite));
});
test('table fallback preserves the line number of the actual entry and leaves parser defaults alone', () => {
  const text = '| ID | Item | Status |\n|---|---|---|\n| ONE-1 | just a title | DONE |';
  assert.equal(parseRoadmap(text)[0].line, undefined);
  assert.equal(parseRoadmap(text, { sourceLines: true })[0].line, 3);
});

test('the Compose registry covers all locally owned named rows and round trips its source', async () => {
  const { generateRoadmap } = await import('../lib/roadmap-gen.js');
  const { loadExternalPrefixes } = await import('../lib/project-paths.js');
  const root = realpathSync(join(import.meta.dirname, '..'));
  const prefixes = loadExternalPrefixes(root);
  const cli = getRoadmap(root, { format: 'markdown', limit: 10000 });
  assert.equal(cli.stale, false);
  assert.equal(cli.rowsTotal, new Set(cli.rows.map((row) => row.code)).size);
  const text = readFileSync(join(root, 'ROADMAP.md'), 'utf8');
  for (const row of parseRoadmap(text)) {
    if (row.code.startsWith('_anon_') || prefixes.some((prefix) => row.code.startsWith(prefix))) continue;
    const record = JSON.parse(readFileSync(join(root, 'docs/features', row.code, 'feature.json'), 'utf8'));
    assert.equal(record.code, row.code);
    assert.equal(record.status, row.status, row.code);
  }
  assert.ok(
    generateRoadmap(root, { suppressDrift: true }) === text,
    'Generated roadmap differs from the checked-in table',
  );
});
test('a parent can hold only membership without copying any child files', (t) => {
  const { suite, put, define, read } = fixture(t);
  rmSync(join(suite, 'docs'), { recursive: true });
  rmSync(join(suite, 'ROADMAP.md'));
  put(join(suite, '.compose/compose.json'), { workspaceId: 'suite' });
  define(suite, [{ id: 'right' }], []);
  assert.deepEqual(capture(suite).data.features, []);
  const parent = read().workspaces[0];
  assert.equal(parent.unavailable, undefined);
  assert.equal(parent.rollup.total, 1);
  assert.equal(parent.rollup.done, 1);
});

import { getRoadmap } from '../lib/get-roadmap.js';
import { listFeatures, readFeature } from '../lib/feature-json.js';

test('registered roots bound configured features and subsequent document reads', (t) => {
  const { suite, common, right, read, put } = fixture(t);
  const snap = capture(common);
  const dir = join(right, 'docs/features');
  const via = join(common, 'shortcut');
  symlinkSync(join(right, 'docs'), via);
  for (const path of [dir, join(via, 'features')]) {
    put(join(common, '.compose/compose.json'), { workspaceId: 'common', paths: { features: path } });
    for (const probe of [
      () => capture(common),
      () => getRoadmap(common),
      () => listFeatures(common, path),
      () => readFeature(common, 'SHARED-1', path),
    ])
      assert.throws(probe, /outside workspace/);
    const failed = read().workspaces.find((w) => w.id === 'common');
    assert.equal(failed.unavailable, true);
    assert.deepEqual(failed.rows, []);
  }
  rmSync(join(common, 'docs'), { recursive: true });
  symlinkSync(join(right, 'docs'), join(common, 'docs'));
  assert.throws(() => documentAt(snap, 'SHARED-1', 'feature.json'), /outside workspace/);
});

test('typed records retain their own status, table-only rows remain visible with uncertain totals', (t) => {
  const { common, read } = fixture(t);
  const path = join(common, 'ROADMAP.md');
  writeFileSync(path, readFileSync(path, 'utf8') + '| GHOST-1 | Historical | DONE |\n');
  const data = capture(common);
  assert.match(documentAt(data, 'GHOST-1', 'entry').text, /Historical/);
  const w = read().workspaces.find((w) => w.id === 'common');
  assert.deepEqual(w.rollup, { total: 2, blocked: 1, done: 0, uncertain: 1, unavailable: 0 });
  assert.match(w.rows.find((r) => r.id === 'SHARED-1').note, /PLANNED.+BLOCKED/);
  const unknown = w.rows.find((r) => r.id === 'GHOST-1');
  assert.equal(unknown.uncertain, true);
  assert.match(unknown.note, /no readable/);
  assert.equal(unknown.source, 'Roadmap table');
  const cli = getRoadmap(common, { status: 'DONE' });
  assert.ok(cli.diagnostics.some((r) => r.code === 'GHOST-1' && r.reason === 'table-only'));
  assert.ok(cli.rows.some((r) => r.code === 'GHOST-1'));
});

test('narrative status without matching evidence cannot count as a confirmed completion', (t) => {
  const { right, read } = fixture(t);
  rmSync(join(right, 'docs/features/SHARED-1/feature.json'));
  const w = read().workspaces.find((w) => w.id === 'right');
  assert.equal(w.rollup.uncertain, 1);
  assert.equal(w.rollup.done, 0);
  assert.equal(w.rows[0].status, 'DONE');
});

test('unresolved parents stay visible alongside intact features and recorded prerequisites', (t) => {
  const { common, put, read } = fixture(t);
  for (const [code, extra] of [
    ['SHARED-1', { links: [{ kind: 'depends_on', to_code: 'LOST-1' }] }],
    ['LOST-1', { parent: 'ABSENT-1' }],
    ['TASK-1', { level: 'task' }],
  ]) {
    const dir = join(common, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    put(join(dir, 'feature.json'), {
      level: 'feature',
      description: code,
      code,
      links: [],
      status: 'PLANNED',
      ...extra,
    });
  }
  const rows = capture(common).data.features;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.find((r) => r.id === 'SHARED-1').depends_on, ['LOST-1']);
  assert.equal(rows.find((r) => r.id === 'LOST-1').declaredParent, 'ABSENT-1');
  const child = read().workspaces.find((w) => w.id === 'common');
  assert.equal(child.rows.filter((r) => r.uncertain && r.group === '@unresolved-parent').length, 2);
  assert.equal(child.rollup.uncertain, 3);
  const dependent = child.rows.find((r) => r.id === 'SHARED-1');
  assert.deepEqual(dependent.depends_on, []);
  assert.match(dependent.note, /Check prerequisite LOST-1/);
});

test('mixed typed and legacy files preserve the unresolved parent in reader, rollup and CLI', (t) => {
  const { common, read, put } = fixture(t);
  const code = 'CHILD-1',
    dir = join(common, 'docs/features', code);
  mkdirSync(dir);
  put(join(dir, 'feature.json'), {
    code,
    level: 'phase',
    parent: 'GONE-1',
    status: 'PLANNED',
    description: code,
    links: [],
  });
  const row = capture(common).data.features.find((r) => r.id === code);
  assert.equal(row.declaredParent, 'GONE-1');
  assert.equal(row.itemLevel, 'phase');
  assert.equal(row.invalidRecord, true);
  const child = read().workspaces.find((w) => w.id === 'common');
  assert.equal(child.rollup.uncertain, 1);
  assert.equal(child.rows.find((r) => r.id === code).uncertain, true);
  const cli = getRoadmap(common, { limit: 50 });
  assert.ok(cli.diagnostics.some((d) => d.code === code && d.reason === 'unresolved-parent' && d.parent === 'GONE-1'));
  assert.equal(cli.rows.find((r) => r.code === code).declaredParent, 'GONE-1');
});

test('only the typed identity contributes to CLI counts and filters when an old table survives in another phase', (t) => {
  const { common, put, file } = fixture(t);
  put(file, { code: 'SHARED-1', description: 'New title', status: 'PLANNED' });
  put(
    join(common, 'ROADMAP.md'),
    '## Old phase\n\n| ID | Item | Status |\n|---|---|---|\n| SHARED-1 | Stale | DONE |\n| LEGACY-1 | Lost | BLOCKED |\n',
  );
  const cli = getRoadmap(common, { limit: 50, format: 'markdown' });
  assert.equal(cli.rowsTotal, 2);
  assert.equal(cli.rows.filter((r) => r.code === 'SHARED-1').length, 1);
  const row = cli.rows.find((r) => r.code === 'SHARED-1');
  assert.equal(row.status, 'PLANNED');
  assert.equal(row.description, 'New title');
  assert.equal(cli.summary.planned, 1);
  assert.equal(cli.summary.blocked, 1);
  assert.equal(getRoadmap(common, { status: 'DONE' }).rowsTotal, 0);
  assert.equal(parseRoadmap(cli.markdown).filter((r) => r.code === 'SHARED-1').length, 1);
  assert.ok(cli.diagnostics.some((d) => d.reason === 'status-mismatch' && d.table === 'DONE'));
});

test('malformed folder-only records are reported by both library readers and CLI without exposing contents', (t) => {
  const { common, put } = fixture(t);
  const code = 'BAD-1',
    folder = join(common, 'docs/features', code);
  mkdirSync(folder);
  put(join(folder, 'feature.json'), 'private invalid text');
  const problems = [];
  const warn = (d) => problems.push(d);
  assert.equal(readFeature(common, code, undefined, warn), null);
  assert.deepEqual(
    listFeatures(common, undefined, warn).map((r) => r.code),
    ['SHARED-1'],
  );
  const problem = { code, reason: 'unreadable-record', detail: 'feature.json is not valid JSON' };
  assert.deepEqual(problems, [problem, problem]);
  const cli = getRoadmap(common, { limit: 50 });
  assert.ok(cli.diagnostics.some((d) => d.code === code && d.reason === 'unreadable-record'));
  assert.ok(!JSON.stringify(cli).includes('private invalid text'));
});

test('the shared generator removes a stale phase copy and preserves the other rows and prose', async (t) => {
  const { common, put, file } = fixture(t);
  const { generateRoadmap, generateRoadmapFromBase } = await import('../lib/roadmap-gen.js');
  const source =
    '## Old phase\n\nCurated intro\n\n| ID | Item | Status |\n|---|---|---|\n| SHARED-1 | Historical | DONE |\n| LEGACY-1 | Hold | BLOCKED |\n\nClosing words\n';
  put(file, { code: 'SHARED-1', description: 'Revised', status: 'PLANNED' });
  put(join(common, 'ROADMAP.md'), source);
  const opts = { suppressDrift: true };
  const features = listFeatures(common);
  for (const text of [generateRoadmap(common, opts), generateRoadmapFromBase(source, features, opts)]) {
    assert.deepEqual(
      parseRoadmap(text).map((r) => [r.code, r.status]),
      [
        ['LEGACY-1', 'BLOCKED'],
        ['SHARED-1', 'PLANNED'],
      ],
    );
    assert.match(text, /Curated intro/);
    assert.match(text, /Closing words/);
    assert.equal(generateRoadmapFromBase(text, features, opts) === text, true);
  }
  assert.equal(readFileSync(join(common, 'ROADMAP.md'), 'utf8'), source);
});

test('mirror and registry diagnostics agree about malformed and misfiled records', async (t) => {
  const { common, put } = fixture(t);
  const { readFeatureRecords } = await import('../lib/roadmap-sm-mirror.js');
  const dir = join(common, 'docs/features');
  mkdirSync(join(dir, 'BAD-1'));
  for (const [value, detail] of [
    ['', /not valid JSON/],
    [{ code: 'GHOST-1', status: 'DONE' }, /field "code" does not match the folder name/],
    [{ status: 'DONE' }, /field "code" is missing/],
    [{ code: 'BAD-1' }, /field "status" is missing/],
    [{ code: 'BAD-1', status: '' }, /field "status" is empty/],
    [{ code: 'BAD-1', status: 3 }, /field "status" is not text/],
  ]) {
    put(join(dir, 'BAD-1', 'feature.json'), value);
    const errors = [],
      warn = (e) => errors.push(e);
    assert.deepEqual(
      readFeatureRecords(dir, warn).map((r) => r.code),
      ['SHARED-1'],
    );
    assert.deepEqual(
      listFeatures(common, undefined, warn).map((r) => r.code),
      ['SHARED-1'],
    );
    assert.equal(readFeature(common, 'BAD-1', undefined, warn), null);
    assert.equal(errors.length, 3);
    assert.ok(errors.every((e) => e.code === 'BAD-1' && e.reason === 'unreadable-record'));
    for (const e of errors) assert.match(e.detail, detail);
    assert.ok(!errors.some((e) => e.detail.includes('GHOST-1')));
    assert.ok(!getRoadmap(common, { limit: 50 }).rows.some((r) => r.code === 'GHOST-1'));
  }
});

test('receipt-only history remains accessible without a fabricated roadmap status', async (t) => {
  const { common, put } = fixture(t);
  const { readFeatureRecords } = await import('../lib/roadmap-sm-mirror.js');
  const code = 'RECEIPT-1',
    folder = join(common, 'docs/features', code);
  mkdirSync(folder);
  const receipt = { code, completions: [{ completion_id: 'prior' }] };
  put(join(folder, 'feature.json'), receipt);
  assert.deepEqual(readFeature(common, code), receipt);
  const cli = getRoadmap(common, { limit: 50 });
  assert.ok(!cli.rows.some((r) => r.code === code));
  assert.ok(cli.diagnostics.some((d) => d.code === code && d.reason === 'missing-status'));
  const issues = [];
  assert.deepEqual(
    readFeatureRecords(join(common, 'docs/features'), (d) => issues.push(d)).map((r) => r.code),
    ['SHARED-1'],
  );
  assert.deepEqual(issues, [{ code, reason: 'missing-status' }]);
});

test('a parent keeps plan references inspectable without changing legacy build inputs or rollup ownership', (t) => {
  const { suite, put, read } = fixture(t);
  const path = join(suite, 'ROADMAP.md');
  const text =
    readFileSync(path, 'utf8').trimEnd() +
    '\n' +
    [
      '| [PLAN-1](docs/features/PLAN-1/plan.md) | First | PLANNED |',
      '| PLAN-2 (plan: ops `units/PLAN-2/plan.md`) | Second | PLANNED |',
      '| [PLAN-3](docs/features/OTHER/plan.md) | Wrong owner | PLANNED |',
      '| [PLAN-4](https://example.org/PLAN-4/plan.md) | External | PLANNED |',
      '| PLAN-5 (plan: ops `units/OTHER/plan.md`) | Unrelated | PLANNED |',
    ].join('\n');
  put(path, text);
  assert.ok(
    parseRoadmap(text)
      .slice(-5)
      .every((r) => r.code.startsWith('_anon_')),
  );
  const { data } = capture(suite, { readOnly: true });
  assert.equal(data.skipped.length, 3);
  assert.deepEqual(
    data.features.filter((r) => r.id.startsWith('PLAN-')).map((r) => r.id),
    ['PLAN-1', 'PLAN-2'],
  );
  const cli = getRoadmap(suite, { status: 'PLANNED' });
  assert.deepEqual(
    cli.rows.filter((r) => r.code.startsWith('PLAN-')).map((r) => r.code),
    ['PLAN-1', 'PLAN-2'],
  );
  const {
    workspaces: [parent],
  } = read();
  assert.deepEqual(
    parent.unclassified.map((r) => r.id),
    ['UNKNOWN-2', 'PLAN-1', 'PLAN-2'],
  );
  assert.deepEqual(
    parent.rows.map((r) => r.id),
    ['PARENT-1'],
  );
  assert.equal(parent.rollup.total, 4);
  assert.equal(readFileSync(path, 'utf8'), text);
});

test('quoted and fenced plan examples stay outside CLI and combined totals, without hiding subsequent real rows', (t) => {
  const { suite, put, read } = fixture(t);
  const table = (id) => [
    '| ID | Item | Status |',
    '|---|---|---|',
    '| [' + id + '](docs/features/' + id + '/plan.md) | Example | PLANNED |',
  ];
  const text = [
    '~~~md', ...table('DEMO-1'), '~~~',
    '   ````md', '```', ...table('DEMO-2'), '   ````',
    '  ~~~~', '~~~', ...table('DEMO-3'), '~~~~',
    ...table('DEMO-4').map(line=>'    '+line),
    ...table('DEMO-5').map(line=>'> '+line),
    ...table('DEMO-6').map(line=>'\t'+line),
    ...table('REAL-1'),
  ].join('\n');
  put(join(suite,'ROADMAP.md'),text);
  assert.ok(parseRoadmap(text).every(r=>!/^(DEMO|REAL)-/.test(r.code)));
  assert.deepEqual(getRoadmap(suite,{status:'PLANNED'}).rows.map(r=>r.code), ['REAL-1']);
  assert.deepEqual(read().workspaces[0].unclassified.map(r=>r.id), ['REAL-1']);
  assert.equal(capture(suite).data.features[0].source.line, text.split('\n').length);
});

test('distinguish a registered design-only checkout from an unbound child', t => {
  const { suite,common,define,read }=fixture(t);
  rmSync(join(common,'docs/features/SHARED-1/feature.json'));
  rmSync(join(common,'ROADMAP.md'));
  writeFileSync(join(common,'docs/features/SHARED-1/design.md'),'# A design alone');
  define(suite,[{id:'common'},{id:'closed'}],['PARENT-1']);
  const {workspaces}=read();
  assert.match(workspaces.find(w=>w.id==='common').unavailableReason,/No readable roadmap records/);
  assert.match(workspaces.find(w=>w.id==='closed').unavailableReason,/Open this workspace/);
  assert.equal(workspaces[0].rollup.unavailable,2);
  writeFileSync(join(common,'.compose/compose.json'),JSON.stringify({workspaceId:'common',paths:{features:'docs/features'}}));
  assert.match(read().workspaces.find(w=>w.id==='common').unavailableReason,/Design documents/);
});

test('a parent copy of an enrolled child item is compared with the child, whichever way the id is written', async (t) => {
  const { suite, left, put, define, resolve, read } = fixture(t);
  const { prepareEnrollment, enroll } = await import('../lib/roadmap-enrollment.js');
  const { combinedIndex, workKey } = await import('../src/components/roadmap/reader/shortlist.js');
  rmSync(join(left, '.compose/roadmap.json'));
  const review = { decisions: { sourceRevision: capture(left).data.revision }, work: [] };
  enroll(left, review, prepareEnrollment(left, review).receipt.digest);
  assert.equal(capture(left).data.features[0].id, 'left:LEFT-1');
  const parentSays = (status) => {
    put(join(suite, 'ROADMAP.md'), '## Phase 1: Test\n\n| ID | Item | Status |\n|---|---|---|\n' +
      '| PARENT-1 | Joint step | PLANNED |\n| LEFT-1 | Copy | ' + status + ' |\n');
    mkdirSync(join(suite, 'docs/features/LEFT-1'), { recursive: true });
    put(join(suite, 'docs/features/LEFT-1/feature.json'), { code: 'LEFT-1', status, description: 'Copy' });
  };
  put(join(suite, 'docs/features/PARENT-1/feature.json'),
    { code: 'PARENT-1', status: 'PLANNED', description: 'Joint step', depends_on: ['LEFT-1'] });
  parentSays('COMPLETE');
  for (const code of ['LEFT-1', 'left:LEFT-1']) {
    define(suite, [{ id: 'left', links: [code] }], ['PARENT-1']);
    const family = read(), [link] = family.workspaces[0].links;
    assert.deepEqual([link.drift, link.status, link.recorded], [true, 'PLANNED', 'COMPLETE'], code);
    assert.deepEqual(family.issues.map(({ reason, recorded, owner, status }) => ({ reason, recorded, owner, status })),
      [{ reason: 'Child status changed', recorded: 'COMPLETE', owner: 'left', status: 'PLANNED' }], code);
    assert.deepEqual(family.workspaces[0].unclassified, [], 'the copy is not a second item');
    assert.equal(family.workspaces[0].rollup.total, 2);
    const index = combinedIndex(family);
    assert.deepEqual(index.byId.get(workKey('suite', 'PARENT-1')).depends_on, ['left / left:LEFT-1'], 'the child itself is waited for');
  }

  // The parent's own page names it as well.
  const app = express();
  app.use((req, res, next) => { req.workspace = { root: suite, id: 'suite' }; next(); });
  attachReader(app, { resolveKnownWorkspace: resolve });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const row = async () => (await (await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader',
    { headers: { 'X-Compose-Workspace-Id': 'suite' } })).json()).features.find((f) => f.id === 'LEFT-1');
  assert.deepEqual((await row()).ownerSays, { workspace: 'left', status: 'PLANNED' });

  parentSays('PLANNED');
  assert.deepEqual(read().issues, []);
  assert.equal((await row()).ownerSays, undefined);
});

test('a copy whose own project was not confirmed in this run of the server never counts as done', async (t) => {
  const { suite, put, define, resolve } = fixture(t);
  const { catalog, dependencyPlan, done } = await import('../src/components/roadmap/reader/model.js');
  const { ordering } = await import('../src/components/roadmap/reader/schedule.js');
  put(join(suite, 'ROADMAP.md'), '## Phase 1: Test\n\n| ID | Item | Status |\n|---|---|---|\n' +
    '| PARENT-1 | Joint step | PLANNED |\n| LEFT-1 | Copy | COMPLETE |\n');
  mkdirSync(join(suite, 'docs/features/LEFT-1'), { recursive: true });
  put(join(suite, 'docs/features/LEFT-1/feature.json'), { code: 'LEFT-1', status: 'COMPLETE', description: 'Copy' });
  put(join(suite, 'docs/features/PARENT-1/feature.json'),
    { code: 'PARENT-1', status: 'PLANNED', description: 'Joint step', depends_on: ['LEFT-1'] });
  define(suite, [{ id: 'left', links: ['LEFT-1'] }], ['PARENT-1']);

  // As after a restart: the child is known by its name only. Then somebody opens it.
  const opened = new Set();
  const app = express();
  app.use((req, res, next) => { req.workspace = { root: suite, id: 'suite' }; next(); });
  attachReader(app, { resolveKnownWorkspace: (id) => (opened.has(id) ? resolve(id) : null) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const features = async () => (await (await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader',
    { headers: { 'X-Compose-Workspace-Id': 'suite' } })).json()).features;
  const copy = (rows) => rows.find((r) => r.id === 'LEFT-1');

  const closed = await features(), index = catalog(closed);
  assert.deepEqual(copy(closed).ownerSays, { workspace: 'left', status: 'UNCONFIRMED',
    reason: 'Open this workspace separately to confirm its identity' });
  assert.equal(done(copy(closed)), false);
  assert.deepEqual(ordering(index).layers, [], 'nothing is ready behind it');
  assert.deepEqual(ordering(index).check.map((r) => r.id).sort(), ['LEFT-1', 'PARENT-1']);
  assert.equal(dependencyPlan(index, 'PARENT-1').steps, null, 'no length is claimed');

  opened.add('left');
  assert.deepEqual(copy(await features()).ownerSays, { workspace: 'left', status: 'PLANNED' });
});

test('the combined planning revision covers every owner, validated factors and membership without observation times', t => {
  const { read, put, file, suite, left, define } = fixture(t);
  const inputs = { version: 1, people: ['A'], remainingMinutes: 20 };
  const record = { code: 'SHARED-1', status: 'PLANNED', description: 'Draft', planningFactors: inputs };
  put(file, record);
  const before = read();
  assert.match(before.revision, /^[0-9a-f]{64}$/);
  assert.equal(read().revision, before.revision);
  const shared = family => family.workspaces.find(w => w.id === 'common').rows[0];
  assert.deepEqual(shared(before).planningFactors, inputs);
  put(file, { ...record, planningFactors: { ...inputs, remainingMinutes: 30 } });
  const changed = read();
  assert.notEqual(changed.revision, before.revision);
  assert.equal(changed.workspaces[0].revision, before.workspaces[0].revision);
  define(left, [{ id: 'common', links: ['SHARED-1'] }], ['LEFT-1']);
  assert.notEqual(read().revision, changed.revision);
  put(file, { ...record, planningFactors: { ...inputs, remainingMinutes: -1 } });
  const invalid = shared(read());
  assert.equal(invalid.uncertain, true);
  assert.equal(invalid.planningFactors, undefined);
  assert.ok(readFileSync(join(suite, 'ROADMAP.md'), 'utf8').includes('PARENT-1'));
});

test('archive evidence follows its owner without counting history as another feature or clearing a child hold', async t => {
  const { read, left, put, define } = fixture(t);
  const { combinedIndex, shortlistPlan, workKey } = await import('../src/components/roadmap/reader/shortlist.js');
  const key = workKey('left','LEFT-1');
  const archive = join(left,'archive');
  mkdirSync(archive);
  const entry = '### SHARED-1 — Previous item\n**Status:** COMPLETE\n\n';
  put(join(archive,'ROADMAP_ARCHIVE_old.md'),entry);
  put(join(left,'docs/features/LEFT-1/feature.json'),{code:'LEFT-1',status:'PLANNED',description:'Goal',depends_on:['SHARED-1']});
  define(left,[{id:'common'}],['LEFT-1','SHARED-1']);
  const family = read(), owner = family.workspaces.find(w=>w.id==='left');
  assert.equal(owner.rollup.total, 2); // local goal and the common workspace's blocked item
  assert.equal(owner.rows.length,1);
  assert.deepEqual(owner.references.map(row=>row.id),['SHARED-1']);
  assert.equal(shortlistPlan(combinedIndex(family),[key],2).holds.size,0);
  define(left,[{id:'common',links:['SHARED-1']}],['LEFT-1']);
  assert.match(shortlistPlan(combinedIndex(read()),[key],2).holds.get(key),/common.*blocked/i);
  define(left,[{id:'common'}],['LEFT-1','SHARED-1']);
  put(join(archive,'ROADMAP_ARCHIVE_duplicate.md'),entry);
  assert.match(shortlistPlan(combinedIndex(read()),[key],2).holds.get(key),/missing/i);
});

test('incoming links find archived child evidence even without an active child consumer and stop on reopening', async t => {
  const { read, suite, left, put, define } = fixture(t);
  const { combinedIndex, shortlistPlan, workKey } = await import('../src/components/roadmap/reader/shortlist.js');
  const key = workKey('suite', 'PARENT-1');
  const plan = family => shortlistPlan(combinedIndex(family), [key], 2);
  put(join(suite,'docs/features/PARENT-1/feature.json'), {
    code: 'PARENT-1', status: 'PLANNED', description: 'Goal', depends_on: ['OLD-1'],
  });
  rmSync(join(left,'.compose/roadmap.json'));
  define(suite, [{ id: 'left', links: ['OLD-1'] }], ['PARENT-1']);
  mkdirSync(join(left,'archive'));
  put(join(left,'archive/ROADMAP_ARCHIVE_old.md'), '### OLD-1 — Previous item\n**Status:** COMPLETE\n\n');
  const family = read();
  assert.equal(family.workspaces[0].links[0].status, 'COMPLETE');
  assert.equal(family.workspaces[0].rollup.total, 2);
  assert.equal(plan(family).holds.size, 0);
  const local = capture(left).data;
  assert.equal(local.references.length, 0);
  const child = family.workspaces.find(w => w.id === 'left');
  assert.notEqual(child.revision, local.revision);
  assert.equal(child.ownerRevision, local.revision);
  const { saveOwnerPlan, readOwnerPlan } = await import('../src/components/roadmap/reader/ownerPlan.js');
  const records = new Map();
  const store = { setItem: records.set.bind(records), getItem: records.get.bind(records) };
  const { batch } = saveOwnerPlan({ owner: child, ids: ['LEFT-1'] }, family, 3, store);
  assert.deepEqual([...readOwnerPlan(batch,local,store).ids], ['LEFT-1']);
  mkdirSync(join(left,'docs/features/OLD-1'));
  put(join(left,'docs/features/OLD-1/feature.json'), { code: 'OLD-1', status: 'PLANNED', description: 'Reopened' });
  const changed = read();
  assert.notEqual(changed.revision, family.revision);
  assert.equal(changed.workspaces[0].links[0].status, null);
  assert.ok(plan(changed).holds.has(key));
  put(join(left,'docs/features/LEFT-1/feature.json'), {
    code: 'LEFT-1', status: 'PLANNED', description: 'Local goal', depends_on: ['OLD-1'],
  });
  const archived = capture(left).data.references[0];
  assert.match(archived.statusNote, /COMPLETE.*PLANNED/);
  assert.ok(plan(read()).holds.has(key));
});

test('the portfolio graph follows an explicit prerequisite to its owner once, even through a shared child', async t => {
  const { read, suite, put } = fixture(t);
  const { combinedIndex } = await import('../src/components/roadmap/reader/shortlist.js');
  const { network, subgraph, focusGraph } = await import('../src/components/roadmap/reader/network.js');
  const graph = () => {
    const family = read();
    return network(family.workspaces, combinedIndex(family), row => row.workspace);
  };
  const before = graph();
  assert.equal(before.links.length, 0);
  assert.ok(before.index.byId.has('right / SHARED-1'));
  assert.ok(before.index.byId.has('common / SHARED-1'));
  assert.ok(!before.index.byId.has('suite / UNKNOWN-2'));
  put(join(suite, 'docs/features/PARENT-1/feature.json'), {
    code: 'PARENT-1', status: 'PLANNED', description: 'Integration', depends_on: ['SHARED-1'],
  });
  const after = graph();
  assert.deepEqual(after.links, [{ from: 'common / SHARED-1', to: 'suite / PARENT-1', count: 1 }]);
  assert.deepEqual([...focusGraph(after, 'common / SHARED-1', 'impact').ids],
    ['common / SHARED-1', 'suite / PARENT-1']);
  assert.equal(subgraph(after, 'suite').external, 1);
  assert.equal(subgraph(after, 'right').links.length, 0);
});

test('C6-D-7: a link to an item the parent declares as a child link is no fault, any other unknown one still is', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_child_link_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, value) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, JSON.stringify(value)); };
  const project = (id, rows) => {
    put(join(root, id, '.compose/compose.json'), { workspaceId: id });
    for (const [code, ...deps] of rows)
      put(join(root, id, 'docs/features', code, 'feature.json'), { code, level: 'feature', status: 'PLANNED', description: 'Task ' + code,
        links: deps.map((to_code) => ({ kind: 'depends_on', to_code })) });
    return join(root, id);
  };
  const child = project('hist-desk', [['HD-4']]);
  const parent = project('pair-desk', [['PA-1', 'HD-4'], ['PA-2', 'HD-5'], ['PA-3', 'NOPE-9']]);
  // HD-5 is declared but its project does not have it: the portfolio says so.
  put(join(parent, '.compose/roadmap.json'), { workspaces: [{ id: 'hist-desk', links: ['hist-desk:HD-4', 'HD-5'] }], integrationItems: ['PA-1', 'PA-2', 'PA-3'] });
  const rows = Object.fromEntries(capture(parent).data.features.map((row) => [row.id, row]));
  assert.deepEqual([rows['PA-1'].linkFaults, rows['PA-1'].removableLinks, rows['PA-1'].depends_on], [undefined, undefined, ['HD-4']]);
  assert.equal(rows['PA-2'].linkFaults, undefined);
  assert.match(rows['PA-3'].linkFaults[0], /NOPE-9, which is not in this roadmap/);
  const family = composedRoadmaps(bindRoadmaps(parent, (id) => (id === 'hist-desk' ? { root: child } : null)));
  assert.deepEqual(family.issues.map(({ code, reason }) => [code, reason]), [['HD-5', 'Child link unresolved']]);
});
