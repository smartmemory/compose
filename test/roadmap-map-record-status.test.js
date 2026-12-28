// The map and the page name one status for one feature (acceptance A04, F3). A project that keeps its roadmap in one text
// also has a record per feature: units, entry, rows, counts and find follow the same rule as Records, and name a difference.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';
import { captureSource } from '../lib/roadmap-reader/snapshot.js';

const TEXT = `# Roadmap

## Work

### TG-1 — Both say planned
**Status:** PLANNED

### TG-4 — The record names another item
**Status:** PLANNED

### TG-9 — Only in the text
**Status:** COMPLETE

### TG-10 — Text and record differ
**Status:** COMPLETE
`;
let root, server, base;
const warnings = [];
const put = (file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
};
const record = (id, status, code = id) => put('docs/features/' + id + '/feature.json', { code, description: id, status, links: [] });
const rule = (status_source) =>
  put('.compose/compose.json', { paths: { roadmap: 'docs/ROADMAP.md', features: 'docs/features' }, roadmap: { narrative: true, status_source } });

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'map-record-status-'));
  put('docs/ROADMAP.md', TEXT);
  record('TG-1', 'PLANNED');
  record('TG-4', 'PLANNED', 'TG-44');
  record('TG-10', 'PLANNED');
  rule('record');
  const app = express();
  attachRoadmapMapRoutes(app, { getRoot: () => root, warn: (m) => warnings.push(m) });
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = 'http://127.0.0.1:' + server.address().port + '/api/roadmap/map';
});
after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
const get = async (path = '') => { const r = await fetch(base + path); assert.equal(r.status, 200, path); return r.json(); };
const everywhere = async (id) => {
  const [units, entry, find, level] = [await get('/units'), await get('/entry?id=' + id), await get('/find?q=' + id), await get()];
  const row = (await get('?block=' + encodeURIComponent(level.children[0].id))).children.find((x) => x.id === id);
  return { units: units.units[id], entry, find: find.matches.find((m) => m.id === id), row, block: level.children[0] };
};

test('where the record rules, every map read says what the record says and names the difference', async () => {
  const page = captureSource(root).data.features.find((x) => x.id === 'TG-10');
  assert.equal(page.status, 'PLANNED');
  const map = await everywhere('TG-10');
  for (const from of ['units', 'entry', 'find', 'row']) assert.equal(map[from].status, page.status, from);
  for (const from of ['units', 'entry', 'row']) assert.equal(map[from].statusNote, 'Roadmap: COMPLETE · Record: PLANNED', from);
  // Counts and flags follow the same status: open work with no task.
  assert.deepEqual(map.block.by_status, { PLANNED: 3, COMPLETE: 1 });
  assert.deepEqual(map.entry.flags, ['open-with-no-task']);
});

test('a record that names another item keeps the text status and says so', async () => {
  const map = await everywhere('TG-4');
  assert.equal(map.units.status, 'PLANNED');
  for (const from of ['units', 'entry', 'row'])
    assert.equal(map[from].statusNote, 'Feature record unreadable or mismatched. Showing the roadmap status.');
});

test('the same status carries no note, and a missing record is not invented', async () => {
  const same = await everywhere('TG-1');
  assert.equal(same.units.status, 'PLANNED');
  assert.ok(!('statusNote' in same.units) && !('statusNote' in same.entry) && !('statusNote' in same.row));
  const text = await everywhere('TG-9');
  assert.equal(text.units.status, 'COMPLETE');
  assert.equal(text.units.statusNote, 'Roadmap status only. No matching status record.');
});

test('a changed record and a changed rule show on the next read', async () => {
  record('TG-10', 'IN_PROGRESS');
  assert.equal((await get('/units')).units['TG-10'].status, 'IN_PROGRESS');
  rule('narrative');
  const map = await everywhere('TG-10');
  assert.equal(map.units.status, 'COMPLETE');
  assert.equal(map.entry.statusNote, 'Roadmap: COMPLETE · Record: IN_PROGRESS');
});

test('unreadable records leave the text statuses, with a warning that says what is lost', async () => {
  put('.compose/compose.json', { paths: { roadmap: 'docs/ROADMAP.md', features: '../outside' }, roadmap: { status_source: 'record' } });
  warnings.length = 0;
  assert.equal((await get('/units')).units['TG-10'].status, 'COMPLETE');
  assert.match(warnings.join(), /feature records unreadable .*showing the statuses of the roadmap text/);
});

test('Work and the live Map agree after a feature is filed beside headings, including a changed preference', async () => {
  const paths = { roadmap: 'docs/ROADMAP.md', features: 'docs/features' };
  put('.compose/compose.json', { paths });
  put('docs/ROADMAP.md', TEXT + '\n## Features\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n'
    + '| 1 | TG-11 | Calendar | PLANNED |\n| 2 | TG-1 | Existing title | COMPLETE |\n');
  record('TG-1', 'COMPLETE');
  record('TG-11', 'IN_PROGRESS');
  const check = async (id, status) => {
    assert.equal(captureSource(root).data.features.find(f => f.id === id).status, status);
    const map = await everywhere(id);
    for (const source of ['units', 'entry', 'find', 'row']) assert.equal(map[source].status, status, source);
  };
  await check('TG-1', 'COMPLETE');
  await check('TG-11', 'IN_PROGRESS');
  await check('TG-10', 'COMPLETE'); // No matching table row, so the heading still wins.
  record('TG-11', 'COMPLETE');
  await check('TG-11', 'COMPLETE');
  unlinkSync(join(root, 'docs/features/TG-1/feature.json'));
  await check('TG-1', 'PLANNED');
  record('TG-1', 'COMPLETE');
  await check('TG-1', 'COMPLETE');
  put('.compose/compose.json', { paths, roadmap: { status_source: 'narrative' } });
  await check('TG-1', 'PLANNED');
  await check('TG-11', 'PLANNED');
});

test('a long filed title never takes other Map routes down or includes the next row as part of its document', async () => {
  put('.compose/compose.json', { paths: { roadmap: 'docs/ROADMAP.md', features: 'docs/features' } });
  put('docs/ROADMAP.md', TEXT + '\n## Features\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n'
    + '| 1 | TG-12 | ' + 'a'.repeat(270) + ' | PLANNED |\n| 2 | TG-13 | Entirely different | COMPLETE |\n');
  record('TG-12', 'PLANNED');
  const item = await everywhere('TG-12');
  assert.ok(item.row.title.length <= 200);
  assert.ok(item.entry.entry.text.includes('a'.repeat(270)));
  assert.ok(!item.entry.entry.text.includes('TG-13'));
  assert.ok((await everywhere('TG-1')).row.title);
});
