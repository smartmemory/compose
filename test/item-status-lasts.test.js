/** C6-D-4: what a person set on an item lasts over a server restart, unless its record or its documents say something new. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanFeatures, seedFeatures } from '../server/feature-scan.js';
import { VisionStore } from '../server/vision-store.js';

function project(t, name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'status-lasts-')), data = join(dir, 'data'), folder = join(dir, 'features', 'S-1');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(folder, { recursive: true });
  const write = (words) => writeFileSync(join(folder, name), words);
  write(text);
  // Each start reads the saved state again, as the server does.
  const start = () => { const store = new VisionStore(data); seedFeatures(scanFeatures(join(dir, 'features')), store); return store; };
  const status = (store) => [...store.items.values()][0].status;
  return { write, start, status: () => status(start()), set(value) { const store = start(); store.updateItem([...store.items.keys()][0], { status: value }); } };
}
const record = (status) => JSON.stringify({ code: 'S-1', description: 'One', status });

for (const [set, says, later, then] of [
  ['review', 'IN_PROGRESS', 'BLOCKED', 'blocked'], ['review', 'PARTIAL', 'PARKED', 'parked'],
  ['ready', 'PLANNED', 'IN_PROGRESS', 'in_progress'], ['superseded', 'SUPERSEDED', 'PLANNED', 'planned'],
]) {
  test('an item set to ' + set + ' stays so while its record says ' + says + ', and follows a real change', (t) => {
    const at = project(t, 'feature.json', record(says));
    at.set(set);
    assert.deepEqual([at.status(), at.status()], [set, set]);
    at.write(record(later));
    assert.equal(at.status(), then);
  });
}

test('an item that contradicts its record still follows the record', (t) => {
  const at = project(t, 'feature.json', record('PARKED'));
  at.set('review');
  assert.equal(at.status(), 'parked');
});

test('without a record: blocked lasts until the documents say something new', (t) => {
  const at = project(t, 'design.md', '# One\n\n**Status:** In progress\n');
  assert.equal(at.status(), 'in_progress');
  at.set('blocked');
  assert.deepEqual([at.status(), at.status()], ['blocked', 'blocked']);
  at.write('# One\n\n**Status:** Parked\n');
  assert.equal(at.status(), 'parked');
});

for (const set of ['blocked', 'killed']) {
  test('C9-G04-3: ' + set + ', set by a build whose record went back to planned, lasts over a restart', (t) => {
    const at = project(t, 'feature.json', record('PLANNED'));
    at.set(set);
    assert.deepEqual([at.status(), at.status()], [set, set]);
    at.write(record('IN_PROGRESS'));
    assert.equal(at.status(), 'in_progress');
  });

  test('a record that said ' + set + ' itself takes it back', (t) => {
    const at = project(t, 'feature.json', record(set.toUpperCase()));
    assert.equal(at.status(), set);
    at.write(record('PLANNED'));
    assert.equal(at.status(), 'planned');
  });
}
