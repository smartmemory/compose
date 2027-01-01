import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkChange, roadmapIndex } from '../lib/roadmap-model.js';
import { previewImport, checkPreview } from '../lib/roadmap-import.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';

const item = (code, fields = {}) => ({
  code,
  level: 'feature',
  description: code,
  status: 'PLANNED',
  links: [],
  ...fields,
});
const plan = (...items) => ({ workspace: 'demo', project: 'demo', items });
const dep = (to_code) => ({ kind: 'depends_on', to_code });

test('one scoped record covers multiple repositories, hierarchy, old links and inverse dependencies', () => {
  const current = plan(
    item('INIT-1', { level: 'initiative' }),
    item('LIB-1', { parent: 'INIT-1', repositories: ['core', 'sdk'] }),
    item('PHASE-1', { level: 'phase', parent: 'LIB-1' }),
    item('STEP-1', { level: 'task', parent: 'PHASE-1', aliases: ['LIB-1a', 'LIB-1.0a'] }),
    item('APP-1', { links: [dep('STEP-1')] }),
  );
  const index = roadmapIndex(current);
  assert.equal(index.resolve('LIB-1a'), index.resolve('STEP-1'));
  assert.equal(index.resolve('LIB-1.0a').parent, 'PHASE-1');
  assert.deepEqual(index.unlocks('LIB-1a'), ['APP-1']);
  assert.equal(index.resolve('LIB-1A'), undefined);
  assert.equal(roadmapIndex({ ...plan(item('LIB-1')), project: 'other' }).resolve('LIB-1a'), undefined);
});

test('reject ambiguous identity, hierarchy errors, parallel representations and invalid dependencies', () => {
  for (const rows of [
    [item('LIB-1a')],
    [item('DUP-1'), item('DUP-1')],
    [item('ONE-1', { aliases: ['LIB-1a'] }), item('LIB-1A')],
    [item('ONE-1', { aliases: ['../outside'] })],
    [item('TASK-1', { level: 'task' })],
    [item('ONE-1', { parent: 'NO-1' })],
    [item('ONE-1'), item('TWO-1', { parent: 'ONE-1' })],
    [item('ONE-1', { depends_on: [] })],
    [item('ONE-1', { links: [{ kind: 'blocks', to_code: 'ONE-1' }] })],
    [item('ONE-1', { links: [dep('NONE-1')] })],
    [item('ONE-1', { links: [dep('TWO-1'), dep('TWO-1')] }), item('TWO-1')],
    [item('ONE-1', { links: [dep('TWO-1')] }), item('TWO-1', { links: [dep('ONE-1')] })],
  ])
    assert.throws(() => roadmapIndex(plan(...rows)), JSON.stringify(rows));
  // A write that closes a circle names it item by item, not the work that only waits behind it.
  const config = { version: 1, products: [{ id: 'demo', root: '.' }] };
  const rows = (first) => [plan(item('BACK-1', { links: [dep('ONE-1')] }), item('ONE-1', { links: first }),
    item('TWO-1', { links: [dep('THREE-1')] }), item('THREE-1', { links: [dep('ONE-1')] }))];
  const circle = rows([dep('TWO-1')]);
  assert.throws(() => checkChange('demo', config, rows([]), circle),
    /ONE-1 waits for TWO-1, TWO-1 waits for THREE-1, THREE-1 waits for ONE-1\./);
  checkChange('demo', config, circle, circle);
});

test('dry run keeps exact source IDs, holds unresolved rows and refuses changed inputs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-model-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'demo');
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(
    join(root, '.compose/compose.json'),
    JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { narrative: true } }),
  );
  const path = join(root, 'docs/ROADMAP.md');
  const text =
    '### LIB-1 — Parent\n**Status:** PLANNED\n    - **LIB-1a** \x60PLANNED\x60 — First child\n### LIB-1b — Another child\n**Status:** PLANNED\n**Depends On:** MISSING-1\n';
  writeFileSync(path, text);
  const read = () => capture(root).data;
  const source = read(),
    current = plan(item('LIB-1'));
  const target = item('STEP-1', { level: 'task', parent: 'LIB-1', aliases: ['LIB-1a'] });
  const preview = previewImport(current, source, new Map([['LIB-1a', target]]));
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.changes[0].source.id, 'LIB-1a');
  assert.equal(preview.changes[0].source.line, 3);
  assert.ok(preview.held.some((h) => h.id === 'LIB-1b'));
  assert.equal(read().revision, source.revision);
  assert.throws(
    () => previewImport(plan(), source, new Map([['LIB-1a', item('LIB-1', { aliases: ['LIB-1a'] })]])),
    /Existing source identity/,
  );
  assert.throws(
    () => previewImport(current, source, new Map([['LIB-1a', { ...target, status: 'COMPLETE' }]])),
    /status/,
  );
  assert.throws(
    () => previewImport(current, source, new Map([['LIB-1a', { ...target, links: [dep('LIB-1')] }]])),
    /prerequisites/,
  );
  assert.equal(checkPreview(current, read(), preview), true);
  assert.equal(current.items.length, 1);
  assert.throws(() => previewImport(current, source, new Map([['LIB-1a', item('STEP-1')]])));
  assert.throws(() => previewImport(current, source, new Map([['LIB-1b', item('STEP-2', { aliases: ['LIB-1b'] })]])));
  assert.throws(() => checkPreview({ ...current, workspace: 'other' }, source, preview));
  assert.throws(() => checkPreview(plan(item('LIB-1', { status: 'COMPLETE' })), source, preview));
  assert.throws(() => checkPreview(current, source, { ...preview, apply: true }));
  const edited = structuredClone(preview);
  edited.changes[0].after.description = 'different';
  assert.throws(() => checkPreview(current, source, edited));
  writeFileSync(path, text + '\nChanged');
  assert.throws(() => checkPreview(current, read(), preview));
});

test('informational links never unlock or block work and cross-project lookups stay local', () => {
  const shared = item('CORE-1');
  const example = item('APP-1', { links: [{ kind: 'related', to_code: 'CORE-1' }] });
  assert.deepEqual(roadmapIndex(plan(shared, example)).unlocks('CORE-1'), []);
  assert.throws(() => roadmapIndex({ ...plan(example), project: 'separate' }), /APP-1 has a link to CORE-1, which is not in this roadmap/);
});
