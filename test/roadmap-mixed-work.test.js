import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture, documentAt } from '../lib/roadmap-reader/snapshot.js';
import { readPlans } from '../lib/roadmap-reader/history.js';
import { buildLiveRecords, liveRecordsConfig } from '../lib/roadmap-live-records.js';
import { resolveRoadmapPath, resolveFeaturesPath } from '../lib/project-paths.js';
import { itemStatusOf } from '../lib/item-statuses.js';
import { withShown } from '../lib/shown-status.js';
import { getRoadmap } from '../lib/get-roadmap.js';

const headings = '# Calendar\n\n### AA-1 — Calendar export\n**Status:** PLANNED\n\n### AA-2 — Calendar import\n**Status:** PLANNED\n';
const table = '\n## Features\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n';
const row = '| 1 | AA-3 | Show meeting conflicts | PLANNED |\n';
const read = file => JSON.parse(readFileSync(file, 'utf8'));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'test_compose_mixed_'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const git = (...args) => run('git', args);
  const cli = (...args) => run(process.execPath, [join(import.meta.dirname, '../bin/compose.js'), ...args]);
  git('init', '-q');
  git('config', 'user.name', 'Calendar');
  git('config', 'user.email', 'calendar@example.invalid');
  cli('init');
  const path = resolveRoadmapPath(dir);
  const commit = text => {
    writeFileSync(path, text);
    git('add', path);
    git('commit', '-q', '-m', 'Update calendar');
    return git('rev-parse', 'HEAD').trim();
  };
  const work = () => {
    const { data } = capture(dir, { allowEmpty: true });
    return withShown(data.features, itemStatusOf(dir, data.project));
  };
  const map = () => buildLiveRecords(liveRecordsConfig(dir)).records.filter(r => r.level === 'feature');
  return { dir, cli, path, commit, work, map };
}

test('Work, Map and committed history retain a feature filed beside handwritten headings', t => {
  const { dir, cli, path, commit, work, map } = setup(t);
  const before = commit(headings);
  assert.equal(work().length, 2);
  cli('feature', 'AA-3', 'Show meeting conflicts');
  const record = join(resolveFeaturesPath(dir), 'AA-3', 'feature.json');
  assert.equal(read(record).code, 'AA-3');
  const text = readFileSync(path, 'utf8');
  const after = commit(text);
  const ids = ['AA-1', 'AA-2', 'AA-3'];
  const rows = work();
  assert.deepEqual(rows.map(r => r.id).sort(), ids);
  assert.ok(rows.every(r => (r.shown || r.status) === 'PLANNED'));
  assert.equal(rows.find(r => r.id === 'AA-3').title, 'Show meeting conflicts');
  assert.deepEqual(map().map(r => r.id).sort(), ids);
  const summary = getRoadmap(dir, { limit: 20 });
  assert.equal(summary.summary.planned, 3);
  assert.deepEqual(summary.rows.map(r => r.code).sort(), ids);
  const history = readPlans({ path }, before, after);
  assert.equal(history.readable, true);
  assert.deepEqual(history.later.map(r => r.id).sort(), ids);
  assert.deepEqual(history.changes.map(r => r.id), ['AA-3']);
  assert.equal(readFileSync(path, 'utf8'), text);
});

test('A matching heading retains its title and source, and the typed feature supplies its current status once', t => {
  const { dir, cli, path, work, map } = setup(t);
  writeFileSync(path, headings);
  cli('feature', 'AA-1', 'Export calendars');
  const record = join(resolveFeaturesPath(dir), 'AA-1', 'feature.json');
  writeFileSync(record, JSON.stringify({ ...read(record), status: 'COMPLETE' }));
  writeFileSync(path, headings + table + '| 1 | AA-1 | Export calendars | COMPLETE |\n');
  for (const rows of [work(), map()]) {
    assert.equal(rows.length, 2);
    const feature = rows.find(r => r.id === 'AA-1');
    assert.match(feature.title, /Calendar export/);
    assert.equal(feature.source.line, 3);
    assert.equal(feature.shown || feature.status, 'COMPLETE');
  }
});

test('Adding the first heading keeps earlier table entries in history, excluding examples and unrelated tables', t => {
  const { path, commit, work } = setup(t);
  const before = commit(table + row);
  const extras = '\n| Who | Feature | Subject | Status |\n|---|---|---|---|\n| Bob | BB-4 | Example | PLANNED |\n'
    + '\n~~~md\n' + table + row.replace('AA-3', 'BB-5') + '~~~\n'
    + '\n<!-- preserved-section: sample -->\n' + table + row.replace('AA-3', 'BB-6') + '<!-- /preserved-section -->\n';
  const after = commit(headings + table + row + extras);
  assert.deepEqual(work().map(r => r.id).sort(), ['AA-1', 'AA-2', 'AA-3']);
  const history = readPlans({ path }, before, after);
  assert.equal(history.readable, true);
  assert.deepEqual(history.changes.map(r => r.id).sort(), ['AA-1', 'AA-2']);
});

test('Mixed entry details stop at their own row and real duplicate rows are still reported', t => {
  const { dir, path } = setup(t);
  const escaped = row.replace('meeting conflicts', 'team \\| meeting conflicts');
  writeFileSync(path, headings + table + escaped + row.replace('AA-3', 'AA-4') + row);
  const snapshot = capture(dir);
  const item = snapshot.data.features.find(r => r.id === 'AA-3');
  assert.equal(item.title, 'Show team | meeting conflicts');
  assert.ok(item.ambiguous);
  assert.equal(snapshot.data.skipped.filter(r => r.reason === 'duplicate-id').length, 1);
  assert.equal(documentAt(snapshot, 'AA-3', 'entry').text, escaped.trimEnd());
});

test('An explicitly curated roadmap keeps its text membership and history', t => {
  const { dir, path, commit, work, map } = setup(t);
  const file = join(dir, '.compose/compose.json');
  writeFileSync(file, JSON.stringify({ ...read(file), roadmap: { narrative: true } }));
  const before = commit(headings);
  const after = commit(headings + table + row);
  for (const rows of [work(), map()]) assert.deepEqual(rows.map(r => r.id).sort(), ['AA-1', 'AA-2']);
  assert.deepEqual(readPlans({ path, mixedTables: capture(dir).mixedTables }, before, after).changes, []);
});

test('An incomplete heading stays diagnosable even when only table rows are readable', t => {
  const { dir, path } = setup(t);
  writeFileSync(path, '### RD-90 A thought of mine\n' + table + row);
  const { data } = capture(dir, { allowEmpty: true });
  assert.deepEqual(data.features.map(r => r.id), ['AA-3']);
  assert.ok(data.skipped.some(r => r.id === 'RD-90' && r.reason === 'no-status-line'));
  writeFileSync(path, headings + table + row.replace('AA-3', 'MEET'));
  assert.ok(capture(dir).data.features.some(r => r.id === 'MEET'));
});

test('A long filed description keeps the full source and never breaks the Map', t => {
  const { dir, cli, path, map } = setup(t);
  writeFileSync(path, headings);
  const description = 'Calendar preparation '.repeat(13) + 'before release';
  cli('feature', 'AA-3', description);
  const rows = map();
  assert.equal(rows.length, 3);
  assert.ok(rows.find(r => r.id === 'AA-3').title.length <= 200);
  const snapshot = capture(dir);
  assert.ok(documentAt(snapshot, 'AA-3', 'entry').text.includes(description));
  assert.ok(snapshot.data.features.find(r => r.id === 'AA-3').source.table);
});

test('An old table cannot flip a named heading without a record, including in committed history and MCP', t => {
  const { dir, path, work, map, commit } = setup(t);
  const base = headings.replace('PLANNED', 'COMPLETE');
  const before = commit(base);
  const summary = '\n## Overview\n\n| ID | Item | Status |\n|---|---|---|\n| AA-1 | Export | PLANNED |\n| AA-2 | Import | COMPLETE |\n';
  const after = commit(base + summary);
  const expected = { 'AA-1': 'COMPLETE', 'AA-2': 'PLANNED' };
  const byId = rows => Object.fromEntries(rows.map(r => [r.id ?? r.code, r.status]));
  for (const rows of [work(), map(), getRoadmap(dir, { limit: 20 }).rows]) {
    assert.equal(rows.length, 2);
    assert.deepEqual(byId(rows), expected);
  }
  assert.deepEqual(readPlans({ path }, before, after).changes, []);
  const last = commit(base + summary.replace('PLANNED', '').replace('COMPLETE', 'not yet'));
  const history = readPlans({ path }, before, last);
  assert.deepEqual(history.omitted, []);
  assert.deepEqual(byId(history.later), expected);
  assert.deepEqual(byId(work()), expected);
  writeFileSync(path, (base + table + row).replaceAll('\n', '\r\n'));
  assert.deepEqual(map().map(r => r.id).sort(), ['AA-1', 'AA-2', 'AA-3']);
});
