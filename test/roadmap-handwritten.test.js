// A hand-written status in a record-backed project is already a place for the feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { addMissingRow, addRoadmapEntry } from '../lib/feature-writer.js';
import { itemCode } from '../lib/item-record.js';
import { withBuildClaim, SWEEP } from '../lib/build-start-claim.js';
import { generateRoadmap, generateRoadmapFromBase, writeRoadmap } from '../lib/roadmap-gen.js';
import { staleRoadmapRows } from '../lib/roadmap-stale.js';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';

const code = 'REGION-1';
const line = '**Status:** `PLANNED` · **Priority:** P1';
const text = ['# Roadmap', '', 'Keep this introduction.', '', '## Current', '', '### REGION-1 — Storage region', line,
  '', 'Only change the status above.', '', '### MAIL-1 — Export notice', line, '', '## Notes', '', 'A final note.', ''].join('\n');
const table = '\n## Features\n\n| # | Code | Description | Status |\n|---|---|---|---|\n| 1 | REGION-1 | Storage region | IN_PROGRESS |\n';

function project(t, base = text, roadmap = {}) {
  const sb = makeSandbox('handwritten');
  t.after(sb.remove);
  const file = join(sb.ws, 'docs/ROADMAP.md');
  writeFileSync(join(sb.ws, '.compose/compose.json'), JSON.stringify({
    workspaceId: 'test-written', version: 2, paths: { roadmap: 'docs/ROADMAP.md' }, roadmap,
    capabilities: { guard: false, lifecycle: false, stratum: false },
  }));
  const record = (id) => join(sb.ws, 'docs/features', id, 'feature.json');
  for (const [id, description] of [[code, 'Storage region'], ['MAIL-1', 'Export notice']]) {
    mkdirSync(join(sb.ws, 'docs/features', id), { recursive: true });
    writeFileSync(record(id), JSON.stringify({ code: id, description, status: 'PLANNED', priority: 'P1' }));
  }
  writeFileSync(file, base);
  const cli = (...args) => spawnSync(process.execPath, [resolve('bin/compose.js'), 'roadmap', ...args], {
    cwd: sb.ws, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, HOME: sb.home, COMPOSE_TARGET: sb.ws, COMPOSE_NO_PLUGIN_INSTALL: '1', COMPOSE_PORT: '1' },
  });
  return { ...sb, cli, read: () => readFileSync(file, 'utf8'), record: (id) => JSON.parse(readFileSync(record(id))) };
}

test('CLI changes only the one written status word and check accepts the result without a second table', t => {
  const before = text.replaceAll('\n', '\r\n');
  const p = project(t, before);
  const result = p.cli('set-status', code, 'IN_PROGRESS');
  assert.equal(result.status, 0, result.stderr);
  const expected = before.replace('PLANNED', 'IN_PROGRESS');
  assert.equal(p.read(), expected);
  assert.equal(generateRoadmap(p.ws), expected);
  assert.deepEqual(staleRoadmapRows(p.ws), []);
  const check = p.cli('check');
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(p.read(), expected);
});

test('a legacy conflicting section and row are reported together, neither copy is deleted or repaired', t => {
  const p = project(t, text + table);
  const check = p.cli('check');
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.match(check.stdout, /REGION-1.*PLANNED.*IN_PROGRESS/);
  assert.doesNotMatch(check.stdout, /are in sync/);
  writeRoadmap(p.ws);
  assert.equal(p.read(), text + table);
});

test('matching one copy cannot clear another stop or silently choose between old copies', t => {
  const before = text + table.replace('IN_PROGRESS', 'BLOCKED');
  const p = project(t, before);
  const result = p.cli('set-status', code, 'PARKED');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read(), before);
  assert.equal(p.record(code).status, 'PARKED');
  assert.match(result.stderr, /ambiguous entries were left intact/);
  assert.equal(p.cli('check').status, 1);
});

test('two written entries with different statuses stay intact and cannot be reported in sync', t => {
  const before = text + '\n### REGION-1 — Previous entry\n**Status:** BLOCKED\n';
  const p = project(t, before);
  assert.ok(staleRoadmapRows(p.ws).some(issue => issue.code === code && issue.reason === 'conflict'));
  writeRoadmap(p.ws);
  assert.equal(p.read(), before);
});

test('a consistent older row and section both retain their annotations through a status change', t => {
  const old = table.replace('| Code |', '| Feature |').replace('IN_PROGRESS', 'PLANNED (reviewed)').replace('Storage region', 'Storage \\| region');
  const p = project(t, text + old);
  const result = p.cli('set-status', code, 'IN_PROGRESS');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read(), text.replace('PLANNED', 'IN_PROGRESS') + old.replace('PLANNED', 'IN_PROGRESS'));
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('recognized written list and inline statuses keep their original form', t => {
  const old = '# Roadmap\n\n- **REGION-1** `PLANNED` · Storage region\n\n### MAIL-1 — Export notice `PLANNED`\n';
  const p = project(t, old);
  for (const id of [code, 'MAIL-1']) {
    const result = p.cli('set-status', id, 'IN_PROGRESS');
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(p.read(), old.replaceAll('PLANNED', 'IN_PROGRESS'));
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('recovery adds only a required generated mirror, retaining the ordinary written item', async t => {
  const p = project(t, text);
  const file = join(p.ws, 'docs/features', code, 'feature.json');
  writeFileSync(file, JSON.stringify({ ...p.record(code), source: 'roadmap-narrative' }));
  assert.equal(await addMissingRow(p.ws, 'MAIL-1'), null);
  assert.equal(p.read(), text);
  assert.equal(await addMissingRow(p.ws, code), null);
  assert.match(p.read(), /\| REGION-1 \|.*PLANNED/);
  assert.doesNotMatch(p.read(), /\| MAIL-1 \|/);
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('a fenced example and a preserved section do not take the place of a record', t => {
  const p = project(t, '# Roadmap\n\n## Notes\n\n~~~\n' + text + '~~~\n\n<!-- preserved-section: old -->\n' + text + '<!-- /preserved-section -->\n');
  const result = p.cli('set-status', code, 'IN_PROGRESS');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read().split(text).length, 3);
  assert.match(p.read(), /\| REGION-1 \|.*IN_PROGRESS/);
});

for (const [name, config, writable] of [
  ['default', {}, true], ['text-owned', { narrative: true }, false],
  ['explicit record authority', { narrative: true, status_source: 'record' }, true],
]) test('the actual item route follows ' + name + ' ownership on edits and returns from holds', async t => {
  const sb = project(t, text, config);
  const token = randomUUID();
  const previous = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = token;
  let app;
  try {
    app = await startServer(sb);
    const items = async () => { const data = await (await fetch(app.base + '/api/vision/items')).json(); return data.items ?? data; };
    const item = async id => (await items()).find(row => itemCode(row) === id);
    let expected = text;
    for (const [id, from, to] of [[code, 'PLANNED', 'IN_PROGRESS'], ['MAIL-1', 'PLANNED', 'IN_PROGRESS'],
      [code, 'IN_PROGRESS', 'PARKED'], [code, 'PARKED', 'PLANNED']]) {
      const current = await item(id);
      assert.ok(current, id);
      const result = await fetch(app.base + '/api/vision/items/' + current.id, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'x-compose-token': token },
        body: JSON.stringify({ status: to.toLowerCase() }),
      });
      assert.equal(result.status, writable ? 200 : 409, await result.text());
      if (writable) expected = expected.replace(from, to);
      assert.equal(sb.read(), expected);
      assert.equal(sb.record(id).status, writable ? to : 'PLANNED');
      assert.equal((await item(id)).status, writable ? to.toLowerCase() : 'planned');
      if (!writable) break;
    }
  } finally {
    if (previous === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = previous;
    await stopAll(app?.child);
  }
});

test('written review: a phase stop is still visible when its feature has a section but no row', t => {
  const p = project(t, text.replace('## Current', '## Storage (REGION-1) — PARKED'));
  assert.deepEqual(staleRoadmapRows(p.ws), [{ code, reason: 'heading', row: 'PARKED', record: 'PLANNED' }]);
});

for (const [name, extra] of [['list pointer', '- **REGION-1** `BLOCKED`'], ['second line', '**Status:** `BLOCKED`']]) {
  test('written review: preserve and flag a conflicting ' + name, t => {
    const before = text.replace(line, line + '\n' + extra);
    const p = project(t, before);
    assert.deepEqual(staleRoadmapRows(p.ws), [
      { code, reason: 'conflict', statuses: ['PLANNED', 'BLOCKED'], record: 'PLANNED' },
    ]);
    const result = p.cli('set-status', code, 'IN_PROGRESS');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /Conflicting or ambiguous/);
    assert.equal(p.read(), before);
  });
}

test('written review: a cross reference without a status is not a duplicate', t => {
  const before = text + '- **REGION-1** see `BLOCKED` in the notes\n';
  const p = project(t, before);
  const result = p.cli('set-status', code, 'IN_PROGRESS');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read(), before.replace('PLANNED', 'IN_PROGRESS'));
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('written review: warn when Build all keeps a manual stop in a record-led narrative', async t => {
  const before = text.replace('PLANNED', 'PARKED');
  const p = project(t, before, { narrative: true, status_source: 'record' });
  await withBuildClaim(p.ws, SWEEP, 'all', () => {
    // The CLI has its own text-authority preflight. The record writer used by
    // the item API can encounter this hold after the edit has been accepted.
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', [
      "import { setFeatureStatus } from './lib/feature-writer.js';",
      "await setFeatureStatus(process.argv[1], { code: process.argv[2], status: 'IN_PROGRESS', projected: true });",
    ].join(' '), p.ws, code], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HOME: p.home, COMPOSE_PORT: '1' } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(p.record(code).status, 'IN_PROGRESS');
    assert.equal(p.read(), before);
    assert.match(result.stderr, /manual edit for REGION-1 remains in place/);
  }, undefined, [[code, { section: true }]]);
});

test('written review: a parenthetical note using the same word stays intact', t => {
  const before = '# Roadmap\n## Current\n- **REGION-1** (was `PLANNED`) `PLANNED` · `PLANNED`\n' +
    '- **MAIL-1** `PLANNED`\n';
  const p = project(t, before);
  const result = p.cli('set-status', code, 'IN_PROGRESS');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read(), before.replace(') `PLANNED`', ') `IN_PROGRESS`'));
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('written review: refreshing a numbered Code table keeps its label and unrelated rows', () => {
  const raw = '# Roadmap\n' + table + '| 2 | OTHERS-1 | Their notes | PLANNED |\n';
  const updated = generateRoadmapFromBase(raw, [{ code, position: 1, status: 'COMPLETE', description: 'Storage region' }]);
  assert.match(updated, /\| # \| Code \| Description \| Status \|/);
  assert.match(updated, /\| 1 \| REGION-1 \| Storage region \| COMPLETE \|/);
  assert.ok(updated.includes('| 2 | OTHERS-1 | Their notes | PLANNED |'));
});

test('written review: the phase total includes an open written item alongside a finished row', () => {
  const before = '# Roadmap\n\n## Phase 1\n\n### REGION-1\n**Status:** IN_PROGRESS\n';
  const result = generateRoadmapFromBase(before, [
    { code, phase: 'Phase 1', status: 'IN_PROGRESS' },
    { code: 'MAIL-1', phase: 'Phase 1', status: 'COMPLETE', position: 2 },
  ]);
  assert.match(result, /## Phase 1 — PARTIAL/);
  assert.doesNotMatch(result, /\| REGION-1 \|/);
  assert.match(result, /\| MAIL-1 \|/);
  assert.match(result, /### REGION-1\n\*\*Status:\*\* IN_PROGRESS/);
});

test('a matching dated copy that prevents an edit is also visible to roadmap check', t => {
  const before = text.replace(line, line + '\n**Status (2026-10-01):** PLANNED');
  const p = project(t, before);
  assert.deepEqual(staleRoadmapRows(p.ws), [{ code, reason: 'duplicate', count: 2, expected: 1 }]);
  assert.equal(p.read(), before);
});

test('when an ordinary build has started, an explicit stop reaches the previously planned section and row', t => {
  const before = text + table.replace('IN_PROGRESS', 'PLANNED');
  const p = project(t, before);
  writeFileSync(join(p.ws, 'docs/features', code, 'feature.json'), JSON.stringify({ ...p.record(code), status: 'IN_PROGRESS' }));
  const result = p.cli('set-status', code, 'PARKED');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.read(), text.replace('PLANNED', 'PARKED') + table.replace('IN_PROGRESS', 'PARKED'));
  assert.deepEqual(staleRoadmapRows(p.ws), []);
});

test('a row protected by Build all is kept in the phase total without being regenerated', async t => {
  const before = '# Roadmap\n\n## Phase 1\n\n| # | Code | Description | Status |\n|---|---|---|---|\n' +
    '| 1 | REGION-1 | Keep this edit | PARKED |\n| 2 | MAIL-1 | Export notice | COMPLETE |\n';
  const p = project(t, before);
  for (const id of [code, 'MAIL-1']) {
    writeFileSync(join(p.ws, 'docs/features', id, 'feature.json'),
      JSON.stringify({ ...p.record(id), phase: 'Phase 1', status: id === code ? 'PLANNED' : 'COMPLETE' }));
  }
  await withBuildClaim(p.ws, SWEEP, 'all', () => {
    writeRoadmap(p.ws);
    assert.ok(p.read().includes('| 1 | REGION-1 | Keep this edit | PARKED |'));
    assert.match(p.read(), /## Phase 1 — PARTIAL/);
  }, undefined, [[code, { table: true }]]);
});

test('new work is filed beside an older row that differs from its written entry, and both copies stay and are reported', async t => {
  const p = project(t, text + table);
  await addRoadmapEntry(p.ws, { code: 'NEW-1', description: 'Another item', phase: 'Features', complexity: 'S' });
  assert.equal(p.record('NEW-1').status, 'PLANNED');
  const after = p.read().split('\n');
  for (const row of (text + table).split('\n')) {
    if (row !== '## Features') assert.ok(after.includes(row), 'not rewritten: ' + row); // that heading gains the status of its group
  }
  assert.ok(after.some(row => row.includes('| NEW-1 |')));
  assert.ok(staleRoadmapRows(p.ws).some(issue => issue.code === code && issue.reason === 'conflict'));
});

test('a generated row changed by hand still stops a filing when another item has a written entry', async t => {
  const own = '\n## Features\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | OWN-1 | Changed by hand | PLANNED |\n';
  const p = project(t, text + own);
  mkdirSync(join(p.ws, 'docs/features/OWN-1'), { recursive: true });
  writeFileSync(join(p.ws, 'docs/features/OWN-1/feature.json'), JSON.stringify({ code: 'OWN-1', description: 'The saved words', status: 'PLANNED' }));
  await assert.rejects(addRoadmapEntry(p.ws, { code: 'NEW-1', description: 'Another item', phase: 'Features', complexity: 'S' }),
    err => err.code === 'ROADMAP_ROW_DRIFT' && err.drift.length === 1 && err.drift[0].code === 'OWN-1');
  assert.equal(p.read(), text + own);
});
