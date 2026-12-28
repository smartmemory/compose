import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStampRows } from '../server/unit-record-routes.js';
import { launchConfig, loadLaunchables } from '../server/launch-scope-routes.js';
import { executionLinks, entryHold } from '../lib/roadmap-dispatch.js';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_queues_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const queuesDir = join(root, 'queues');
  mkdirSync(queuesDir);
  const write = (lane, units) => {
    const path = join(queuesDir, lane + '-units.json');
    writeFileSync(path, JSON.stringify({ units }));
    return path;
  };
  const cfg = launchConfig({ HOME: root }, { queuesDir });
  return { read: () => loadLaunchables(cfg, { withHolds: false }), write, queuesDir };
}

test('triage keeps every copy, distinguishes risks and reads fresh evidence without touching queue files', async (t) => {
  const { write, read } = setup(t);
  const ready = { state: 'ready', feature: 'ONE', notes: 'private notes' };
  const complete = { state: 'landed', roadmap_id: 'TWO' };
  const path = write('one', { A: ready, B: complete, C: complete, ONLY: ready, sealed: ready });
  write('two', { A: ready, B: ready, C: complete, sealed: ready });
  write('three', { B: { state: 'review', dispatched_at: 'yesterday' } });
  const before = readFileSync(path);
  const { disputes, entries, sources } = await read();
  assert.equal(sources.readable, true);
  assert.deepEqual(
    entries.map((e) => e.id),
    ['ONLY'],
  );
  assert.deepEqual(entries[0].features, ['ONE']);
  assert.deepEqual(
    disputes.map((d) => [d.id, d.risk]),
    [
      ['A', 'multiple-ready'],
      ['B', 'prior-work'],
      ['C', 'other'],
    ],
  );
  assert.deepEqual(disputes[1].occurrences.map((o) => o.lane).sort(), ['one', 'three', 'two']);
  assert.deepEqual(disputes[1].occurrences.find((o) => o.lane === 'one').targets, ['TWO']);
  assert.doesNotMatch(JSON.stringify(disputes), /private notes|sealed/);
  assert.deepEqual(readFileSync(path), before);
  write('two', { B: ready, C: complete });
  assert.deepEqual(
    (await read()).entries.map((e) => e.id),
    ['A', 'ONLY'],
  );
});
test('incomplete lane data leaves queue approval unavailable, even if the other lane looks ready', async (t) => {
  const { queuesDir, write, read } = setup(t);
  write('good', { A: { state: 'ready' } });
  const broken = write('missing', [{}, null]);
  assert.equal((await read()).sources.readable, false);
  writeFileSync(broken, '{');
  assert.equal((await read()).sources.readable, false);
  rmSync(queuesDir, { recursive: true });
  await assert.rejects(() => readStampRows({ queuesDir }), /ENOENT/);
});
test('the same queue ID can name several features but cannot authorize an ambiguous start', () => {
  const data = {
    features: [
      { id: 'p:A', code: 'A', legacyId: 'OLD' },
      { id: 'p:B', code: 'B' },
    ],
  };
  const entry = { id: 'WORK', launchable: true, roadmapId: 'OLD', features: ['A'] };
  const hold = () => entryHold(entry, 'p:A', executionLinks(data, {}, [entry]));
  assert.equal(hold(), null);
  entry.features = ['B'];
  assert.match(hold(), /shared/);
  entry.features = ['MISSING'];
  assert.match(hold(), /shared/);
});

test('a supplemental lane never hides an original source or a prior landing', async (t) => {
  const { queuesDir, write } = setup(t);
  const file = write('one', { A: { state: 'landed' }, B: { state: 'landed' } });
  write('two', { A: { state: 'ready' } });
  const extra = join(queuesDir, 'alternate.json');
  for (const units of [{}, { B: { state: 'ready' } }]) {
    writeFileSync(extra, JSON.stringify({ units }));
    const { disputes, byId } = await readStampRows({
      queuesDir,
      extra: [
        ['one', extra],
        ['one', file],
      ],
    });
    assert.equal(byId.has('A'), false);
    assert.equal(disputes[0].risk, 'prior-work');
    assert.equal(disputes[0].occurrences.length, 2);
    if (units.B)
      assert.deepEqual(
        disputes[1].occurrences.map((o) => o.source),
        ['queues/one-units.json', 'extra 1/alternate.json'],
      );
  }
});
test('a mapped identity and its embedded ID must agree before starting work', async (t) => {
  const { write, read } = setup(t);
  write('one', { A: { id: 'OTHER', state: 'landed' } });
  write('two', { A: { state: 'ready' } });
  assert.equal((await read()).sources.readable, false);
});

test('Process and the unit index retain the same original and supplemental evidence', async (t) => {
  const { readStamps } = await import('../server/process-routes.js');
  const { buildUnitIndex } = await import('../lib/unit-index.js');
  const { queuesDir, write } = setup(t);
  const original = write('one', { A: { state: 'landed' } });
  const path = join(queuesDir, 'new.json');
  const sources = {
    queuesDir,
    extra: [
      ['one', path],
      ['one', original],
    ],
  };
  for (const [raw, expected] of [
    ['{"units":{"A":{"state":"ready"}}}', 2],
    ['{"units":{}}', 1],
    ['{', 1],
  ]) {
    writeFileSync(path, raw);
    const { units, coverage } = await buildUnitIndex({ ...sources, warn: () => {} });
    const { lanes } = await readStamps(sources);
    assert.equal(lanes.one.value.rows, expected);
    assert.equal(units.length, expected);
    assert.equal(units[0].state, 'landed');
    for (const w of [lanes.one.warnings, coverage.one.warnings]) {
      assert.match(w.join(' '), /Multiple sources/);
      assert.ok(!w.join(' ').includes(queuesDir));
      if (raw === '{') assert.match(w.join(' '), /not JSON/);
    }
  }
});
