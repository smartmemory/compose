/**
 * item-record-write.test.js: a changed title, description, priority or status of an item reaches the feature's own record,
 * once, and when it cannot be written neither side changes (F-01).
 */
import './helpers/git-env-scrub.js';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { deriveId } from '../lib/discover-workspaces.js';
import { itemTitle } from '../lib/item-record.js';
import { fieldsOf } from '../src/lib/itemEdit.js';
import { applyFrontTriage } from '../lib/lane-gate.js';
import { providerFor } from '../lib/tracker/factory.js';
import { withStatusLock } from '../lib/status-lock.js';
import { writeItemRecord } from '../server/item-record-write.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { followRecords, scanFeatures, seedFeatures } from '../server/feature-scan.js';
import { SchemaValidator } from '../server/schema-validator.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionStore } from '../server/vision-store.js';

const made = [], open = [];
const policy = process.env.COMPOSE_ROADMAP_POLICY;
after(() => {
  open.forEach((server) => server.close());
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  if (policy === undefined) delete process.env.COMPOSE_ROADMAP_POLICY; else process.env.COMPOSE_ROADMAP_POLICY = policy;
});

const RECORD = { code: 'ED-2', status: 'PLANNED', description: 'Compare two prices', priority: 'P2', phase: 'One', position: 1, kept: 'as it was' };
const TEXT = '# Roadmap\n\n## One\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n| 1 | ED-2 | Compare two prices | PLANNED |\n';

/** A record with a level keeps one text, its name, in `description`; the contract forbids `title` in it. */
const LEVEL = { code: 'ED-2', level: 'feature', status: 'PLANNED', description: 'Compare two prices', priority: 'P2', links: [] };
const OTHER = { ...LEVEL, code: 'ED-3', description: 'Show the total' };
const contract = new SchemaValidator(fileURLToPath(new URL('../contracts/feature-json.schema.json', import.meta.url)));
const sound = (record) => assert.deepEqual(contract.validate('roadmapItem', record).errors, []);

async function project({ enrolled = false, record = RECORD, more = [], config, roadmap = TEXT, oldNotes } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'item-write-')));
  made.push(root);
  mkdirSync(join(root, 'docs/features/ED-2'), { recursive: true });
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' }, ...config }));
  writeFileSync(join(root, 'docs/ROADMAP.md'), enrolled ? '### ED-2 — Compare two prices\n**Status:** PLANNED\n**Priority:** P2\n' : roadmap);
  if (record) writeFileSync(join(root, 'docs/features/ED-2/feature.json'), JSON.stringify(record));
  for (const other of more) {
    mkdirSync(join(root, 'docs/features', other.code));
    writeFileSync(join(root, 'docs/features', other.code, 'feature.json'), JSON.stringify(other));
  }
  let store = new VisionStore(join(root, '.compose/data'));
  if (record) seedFeatures(scanFeatures(join(root, 'docs/features')), store);
  else store.createItem({ type: 'feature', title: 'Compare two prices', featureCode: 'ED-2' });
  if (oldNotes !== undefined) {
    const file = join(root, '.compose/data/vision-state.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(state.items.length, 1);
    Object.assign(state.items[0], { description: oldNotes, ownDescription: true });
    writeFileSync(file, JSON.stringify(state));
    store = new VisionStore(join(root, '.compose/data'));
  }
  if (enrolled) {
    const review = { decisions: { sourceRevision: capture(root).data.revision, links: [] }, work: [] };
    enroll(root, review, prepareEnrollment(root, review).receipt.digest);
  }
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  open.push(server);
  const id = [...store.items.values()].find((item) => item.lifecycle?.featureCode === 'ED-2' || item.featureCode === 'ED-2').id;
  const file = join(root, 'docs/features/ED-2/feature.json'), text = join(root, 'docs/ROADMAP.md');
  return {
    root, store, file, text, item: () => store.items.get(id),
    create: (body) => fetch(`http://127.0.0.1:${server.address().port}/api/vision/items`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
    record: () => JSON.parse(readFileSync(file, 'utf8')),
    shared: () => capture(root).data.features[0],
    names: () => Object.fromEntries(capture(root).data.features.map((row) => [row.code ?? row.id, row.title])),
    scan: () => seedFeatures(scanFeatures(join(root, 'docs/features')), store),
    onDisk: () => JSON.parse(readFileSync(join(root, '.compose/data/vision-state.json'), 'utf8')).items.find((row) => row.id === id),
    patch: async (body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/vision/items/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
  };
}

describe('an item with a feature folder', () => {
  test('notes entered when creating a card stay with it when its record first appears', async () => {
    const at = await project();
    const created = await at.create({ type: 'feature', featureCode: 'ED-3', title: 'Prices', description: 'Personal notes' });
    assert.equal(created.status, 201);
    const { id } = await created.json();
    at.store.updateLifecycle(id, { featureCode: 'ED-3', currentPhase: 'explore_design' });
    const dir = join(at.root, 'docs/features/ED-3');
    mkdirSync(dir);
    writeFileSync(join(dir, 'feature.json'), JSON.stringify({ ...RECORD, code: 'ED-3' }));
    at.scan();
    assert.equal(new VisionStore(join(at.root, '.compose/data')).items.get(id).description, 'Personal notes');
  });

  test('notes written before the first build survive real triage, a live refresh and a restart', async () => {
    const at = await project({ record: null });
    const notes = 'Ask Kim which currency to keep.\n\nUse the prior display through March.';
    assert.equal((await at.patch({ description: notes })).status, 200);
    at.store.updateLifecycle(at.item().id, { featureCode: 'ED-2', currentPhase: 'explore_design' });
    await applyFrontTriage({ featureCode: 'ED-2', request: RECORD.description, cachedFeature: null,
      provider: await providerFor(at.root), cwd: at.root, featuresDir: 'docs/features' });
    assert.equal(at.record().description, RECORD.description);
    const features = scanFeatures(join(at.root, 'docs/features'));
    followRecords(features, at.store);
    assert.equal(at.item().description, notes);
    const reopened = new VisionStore(join(at.root, '.compose/data'));
    seedFeatures(features, reopened);
    assert.equal(reopened.items.get(at.item().id).description, notes);
    assert.equal(at.onDisk().description, notes);
    assert.equal(at.record().description, RECORD.description);
  });

  for (const update of ['watch', 'reload']) {
    test(`a ${update} shows independent feature text without authorizing its replacement`, async () => {
      const at = await project({ record: null });
      assert.equal((await at.patch({ description: 'Notes' })).status, 200);
      at.store.updateLifecycle(at.item().id, { featureCode: 'ED-2', currentPhase: 'explore_design' });
      writeFileSync(at.file, JSON.stringify(RECORD));
      at.scan();
      const external = 'Hand-edited requirements';
      writeFileSync(at.file, JSON.stringify({ ...RECORD, description: external }));
      if (update === 'reload') at.scan();
      else followRecords(scanFeatures(join(at.root, 'docs/features')), at.store);
      const patch = { description: 'Use euros' };
      const was = fieldsOf(at.item(), patch);
      assert.deepEqual([was.description, was.recordFields.description], ['Notes', external]);
      const clash = await at.patch({ ...patch, was });
      assert.deepEqual([clash.status, clash.body.code], [409, 'ItemChanged']);
      assert.deepEqual([clash.body.item.description, clash.body.item.recordFields.description], ['Notes', external]);
      assert.equal((await at.patch({ group: 'Retail' })).status, 200);
      assert.equal(at.record().description, external);
      writeFileSync(at.file, JSON.stringify({ ...at.record(), description: 'Newer' }));
      assert.equal((await at.patch({ ...patch, was: { ...was, reviewedDescription: external } })).status, 409);
      assert.equal(at.record().description, 'Newer');
      at.scan();
      assert.equal((await at.patch({ ...patch, was: { ...fieldsOf(at.item(), patch), reviewedDescription: 'Newer' } })).status, 200);
      assert.deepEqual([at.record().description, at.onDisk().description], [patch.description, patch.description]);
    });
  }

  test('a group edited by hand in a levelled record cannot be overwritten by an earlier panel', async () => {
    const at = await project({ record: { ...LEVEL, group: 'Original' } });
    const patch = { group: 'Panel' };
    const was = fieldsOf(at.item(), patch);
    writeFileSync(at.file, JSON.stringify({ ...at.record(), group: 'Hand edit' }));
    assert.equal((await at.patch({ ...patch, was })).status, 409);
    assert.equal(at.record().group, 'Hand edit');
  });

  test('the design track is not silently replaced by an ineffective group edit', async () => {
    const at = await project({ record: { ...RECORD, group: 'Original' } });
    writeFileSync(join(at.root, 'docs/features/ED-2/design.md'), '---\ntrack: Documents\n---\n# Price');
    at.scan();
    assert.equal(at.item().group, 'Documents');
    const answer = await at.patch({ group: 'Panel' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /track.*design\.md/i);
    assert.equal(at.record().group, 'Original');
    assert.equal(at.item().group, 'Documents');
  });

  for (const key of ['description', 'group']) {
    test('a removed ' + key + ' cannot be restored by a stale panel and a fresh edit works', async () => {
      const at = await project({ record: { ...RECORD, title: 'Prices', group: 'Retail' } });
      const patch = { [key]: 'New value' };
      const was = fieldsOf(at.item(), patch);
      const next = at.record();
      delete next[key];
      writeFileSync(at.file, JSON.stringify(next));
      if (key === 'description') assert.equal((await at.patch({ ...patch, was: { description: was.description } })).status, 409);
      assert.equal((await at.patch({ ...patch, was })).status, 409);
      assert.equal(at.record()[key], undefined);
      at.scan();
      assert.notEqual(at.item()[key], was[key]);
      assert.equal((await at.patch({ ...patch, was: fieldsOf(at.item(), patch) })).status, 200);
      assert.equal(at.record()[key], 'New value');
    });
  }

  test('title, description, priority and status reach the record and the item; the rest of the record stays', async () => {
    const at = await project();
    for (const body of [{ title: 'Compare prices side by side' }, { description: 'Two prices in one row' }, { priority: 'P0' }, { status: 'in_progress' }]) {
      const answer = await at.patch(body);
      assert.equal(answer.status, 200, answer.body.error);
    }
    const { title, description, priority, status, kept, position } = at.record();
    assert.deepEqual({ title, description, priority, status, kept, position }, {
      title: 'Compare prices side by side', description: 'Two prices in one row', priority: 'P0', status: 'IN_PROGRESS', kept: 'as it was', position: 1,
    });
    assert.deepEqual([at.onDisk().title, at.onDisk().status, at.onDisk().record], ['Compare prices side by side', 'in_progress', { title: 'Compare prices side by side', priority: 'P0' }]);
    assert.match(readFileSync(at.text, 'utf8'), /ED-2 \| Two prices in one row \| IN_PROGRESS/);
  });

  for (const key of ['description', 'group']) {
    test('a newer ' + key + ' on disk is shown and cannot be overwritten from an old panel', async () => {
      const at = await project();
      if (key === 'description') assert.equal(at.item().description, RECORD.description);
      assert.equal((await at.patch({ [key]: 'First' })).status, 200);
      const patch = { [key]: 'Third' };
      const was = fieldsOf(at.item(), patch);
      writeFileSync(at.file, JSON.stringify({ ...at.record(), [key]: 'Second' }));
      const answer = await at.patch({ ...patch, was });
      assert.equal(answer.status, 409);
      assert.equal(answer.body.code, 'ItemChanged');
      assert.equal(answer.body.item[key], 'Second');
      assert.equal(at.record()[key], 'Second');
      at.scan();
      assert.equal(at.item()[key], 'Second');
      assert.equal((await at.patch({ ...patch, was: fieldsOf(at.item(), patch) })).status, 200);
      assert.equal(at.record()[key], 'Third');
    });
  }

  test('a metadata-only change reaches the live panel without resetting build status', async () => {
    const at = await project();
    at.store.updateItem(at.item().id, { status: 'in_progress' });
    writeFileSync(at.file, JSON.stringify({ ...at.record(), title: 'Visible now', priority: 'P0' }));
    const records = scanFeatures(join(at.root, 'docs/features'));
    const prior = new Map([['ED-2', { status: 'PLANNED' }]]);
    assert.equal(followRecords(records, at.store, prior), true);
    assert.equal(followRecords(records, at.store, prior), false);
    assert.deepEqual(at.item().record, { title: 'Visible now', priority: 'P0' });
    assert.equal(at.item().status, 'in_progress');
  });

  test('a new description does not rename the item', async () => {
    const at = await project();
    assert.equal((await at.patch({ description: 'A wrote this' })).status, 200);
    assert.equal(itemTitle(at.item()), 'Compare two prices');
    assert.equal(at.record().description, 'A wrote this');
  });

  test('a title and its record become visible in one durable revision', async () => {
    const at = await project();
    const before = at.store.revision.number;
    const answer = await at.patch({ title: 'Side by side' });
    assert.equal(answer.status, 200, answer.body.error);
    assert.equal(at.store.revision.number - before, 1);
    assert.equal(at.onDisk().title, 'Side by side');
    assert.equal(at.onDisk().record.title, 'Side by side');
  });

  test('changing the group persists once in the feature of this project', async () => {
    const at = await project();
    assert.equal((await at.patch({ group: 'Pricing' })).status, 200);
    assert.equal(at.record().group, 'Pricing');
    assert.equal(at.onDisk().group, 'Pricing');
  });

  test('an edit begun on a record title cannot overwrite a newer title on disk', async () => {
    const at = await project({ record: { ...RECORD, title: 'First' } });
    const was = { title: at.item().title, record: { title: 'First' } };
    writeFileSync(at.file, JSON.stringify({ ...at.record(), title: 'Second' }));
    const answer = await at.patch({ title: 'Third', was });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, 'ItemChanged');
    assert.equal(answer.body.item.record.title, 'Second');
    assert.equal(at.record().title, 'Second');
    assert.equal((await at.patch({ title: 'Third', was: { ...was, record: { title: 'Second' } } })).status, 200);
    assert.equal(at.record().title, 'Third');
  });

  test('a finer step on the board that the record already covers writes nothing', async () => {
    const at = await project(), before = readFileSync(at.file, 'utf8');
    assert.equal((await at.patch({ status: 'ready' })).status, 200);
    assert.equal(at.item().status, 'ready');
    assert.equal(readFileSync(at.file, 'utf8'), before);
  });

  test('an empty title is refused and both sides stay', async () => {
    const at = await project(), before = readFileSync(at.file, 'utf8');
    for (const title of ['', '   ', null]) {
      const answer = await at.patch({ title });
      assert.equal(answer.status, 400);
      assert.match(answer.body.error, /needs a title/);
    }
    assert.equal(itemTitle(at.item()), 'Compare two prices');
    assert.equal(readFileSync(at.file, 'utf8'), before);
    assert.throws(() => at.store.updateItem(at.item().id, { title: ' ' }), /needs a title/);
  });

  test('a step the record does not allow is refused with the steps it does, and nothing of the edit is saved', async () => {
    const at = await project(), before = readFileSync(at.file, 'utf8');
    const answer = await at.patch({ status: 'blocked', description: 'half an edit' });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error, 'This was not saved: An item that is planned can go to in progress, killed or parked, not to blocked.');
    const refusal = (await at.patch({ status: 'complete' })).body.error;
    assert.match(refusal, /finished work is recorded/);
    assert.match(refusal, /compose record-completion.*Enrolled projects/);
    assert.deepEqual([at.item().status, at.item().description, readFileSync(at.file, 'utf8')], ['planned', at.onDisk().description, before]);
    assert.notEqual(at.item().description, 'half an edit');
  });

  test('a status the roadmap text decides is changed there', async () => {
    const at = await project({ config: { roadmap: { narrative: true } }, roadmap: '### ED-2 — Compare two prices\n**Status:** PLANNED\n' });
    const answer = await at.patch({ status: 'in_progress' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /roadmap text/);
    assert.deepEqual([at.item().status, at.record().status], ['planned', 'PLANNED']);
  });

  test('a record that cannot be written leaves the item as it was', async () => {
    const at = await project();
    chmodSync(at.file, 0o444);
    const answer = await at.patch({ priority: 'P0' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /^This was not saved: /);
    assert.match(answer.body.error, /write permissions/);
    assert.doesNotMatch(answer.body.error, /EACCES|feature\.json|\//);
    assert.deepEqual([at.item().record.priority, at.record().priority], ['P2', 'P2']);
    chmodSync(at.file, 0o644);
    assert.equal((await at.patch({ priority: 'P0' })).status, 200);
  });

  test('an item that cannot be saved puts the record and the roadmap text back', async () => {
    const at = await project(), before = [at.file, at.text].map((file) => readFileSync(file, 'utf8'));
    const save = at.store.updateItem;
    at.store.updateItem = () => { throw new Error('Disk is full'); };
    assert.equal((await at.patch({ title: 'New', description: 'Other words', status: 'in_progress' })).status, 400);
    at.store.updateItem = save;
    assert.deepEqual([at.file, at.text].map((file) => readFileSync(file, 'utf8')), before);
  });

  test('an item absent from the composed roadmap explains how to classify it on the page and in the CLI', async () => {
    const at = await project();
    writeFileSync(join(at.root, '.compose/roadmap.json'), JSON.stringify({ workspaces: [{ id: 'member' }], integrationItems: [] }));
    const answer = await at.patch({ priority: 'P0' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /classify ED-2/i);
    const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
    const run = spawnSync(process.execPath, [cli, 'feature', 'ED-3', 'More work'], {
      cwd: at.root, encoding: 'utf8', env: { ...process.env, HOME: at.root, COMPOSE_NO_UPDATE_CHECK: '1' },
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /classify ED-3/i);
    assert.doesNotMatch(run.stderr, /^\s+at |node:internal/m);
    assert.ok(!existsSync(join(at.root, 'docs/features/ED-3')));
    assert.deepEqual(at.record(), RECORD);
  });

  test('rollback of a queued edit preserves both files written by the preceding status change', async () => {
    const at = await project();
    const feature = JSON.stringify({ ...at.record(), status: 'IN_PROGRESS' });
    const roadmap = TEXT.replace('PLANNED', 'IN_PROGRESS');
    let pending;
    await withStatusLock(at.root, async () => {
      pending = writeItemRecord(at.root, at.item(), { priority: 'P0' });
      // Let the edit reach the held lock before the first writer completes.
      await new Promise(resolve => setImmediate(resolve));
      writeFileSync(at.file, feature);
      writeFileSync(at.text, roadmap);
    });
    const saved = await pending;
    assert.equal(at.record().priority, 'P0');
    await saved.undo();
    assert.equal(readFileSync(at.file, 'utf8'), feature);
    assert.equal(readFileSync(at.text, 'utf8'), roadmap);
  });

  test('rolling back one record preserves another feature and its new roadmap row', async () => {
    const at = await project();
    const saved = await writeItemRecord(at.root, at.item(), { description: 'Refused' });
    const sibling = join(at.root, 'docs/features/ED-3');
    mkdirSync(sibling);
    writeFileSync(join(sibling, 'feature.json'), JSON.stringify({ ...RECORD, code: 'ED-3', position: 2, description: 'Keep this row' }));
    writeFileSync(at.text, readFileSync(at.text, 'utf8') + '| 2 | ED-3 | Keep this row | PLANNED |\n');
    await saved.undo();
    assert.deepEqual(at.record(), RECORD);
    const text = readFileSync(at.text, 'utf8');
    assert.doesNotMatch(text, /Refused/);
    assert.match(text, /ED-2.*Compare two prices/);
    assert.match(text, /ED-3.*Keep this row/);
  });

  test('undo removes a newly generated roadmap only if it is still our write', async () => {
    const at = await project();
    rmSync(at.text);
    const saved = await writeItemRecord(at.root, at.item(), { status: 'in_progress' });
    assert.ok(existsSync(at.text));
    await saved.undo();
    assert.ok(!existsSync(at.text));
    assert.deepEqual(at.record(), RECORD);
  });

  test('rollback never overwrites a later writer on a mixed edit', async () => {
    const at = await project();
    const saved = await writeItemRecord(at.root, at.item(), { priority: 'P0', status: 'in_progress' });
    const later = JSON.stringify({ ...at.record(), priority: 'P1' });
    writeFileSync(at.file, later);
    await saved.undo();
    assert.equal(readFileSync(at.file, 'utf8'), later);
    assert.match(readFileSync(at.text, 'utf8'), /ED-2 \| Compare two prices \| IN_PROGRESS/);
  });

  test('a hand save right after the record swap is never mistaken for the refused write', async t => {
    const at = await project();
    const rename = fs.renameSync;
    t.after(() => { fs.renameSync = rename; });
    const manual = JSON.stringify({ ...RECORD, priority: 'P1', description: 'My new work' });
    let edited = false;
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (to !== at.file || edited) return;
      edited = true;
      writeFileSync(at.file, manual);
    };
    at.store.updateItem = () => { throw new Error('Store full'); };
    const answer = await at.patch({ priority: 'P0' });
    assert.equal(edited, true);
    assert.equal(readFileSync(at.file, 'utf8'), manual);
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, 'ItemRollbackIncomplete');
    assert.match(answer.body.error, /check.*record/i);
    assert.ok(!answer.body.error.includes(at.root));
  });

  test('a newer change to the same record before undo is preserved and explained', async () => {
    const at = await project();
    at.store.updateItem = () => {
      writeFileSync(at.file, JSON.stringify({ ...at.record(), priority: 'P1' }));
      throw new Error('Store full');
    };
    const answer = await at.patch({ description: 'Requested title' });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, 'ItemRollbackIncomplete');
    assert.match(answer.body.error, /check.*record/i);
    assert.equal(at.record().priority, 'P1');
  });

  test('a partial undo due to an unreadable sibling never claims nothing was saved', async () => {
    const at = await project();
    at.store.updateItem = () => {
      const sibling = join(at.root, 'docs/features/ED-3');
      mkdirSync(sibling);
      writeFileSync(join(sibling, 'feature.json'), '{');
      writeFileSync(at.text, readFileSync(at.text, 'utf8') + '\nA hand edit to keep.\n');
      throw new Error('Store full');
    };
    const answer = await at.patch({ description: 'Requested title' });
    assert.deepEqual(at.record(), RECORD);
    assert.match(readFileSync(at.text, 'utf8'), /A hand edit to keep/);
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, 'ItemRollbackIncomplete');
    assert.match(answer.body.error, /roadmap/i);
    assert.ok(!answer.body.error.includes(at.root));
  });

  test('two edits of one field at once: the second one sees what the first wrote', async () => {
    const at = await project();
    const answers = await Promise.all(['one', 'two'].map((title) => at.patch({ title, was: { title: 'ED-2' } })));
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
    const won = answers.find((a) => a.status === 200).body.title;
    assert.deepEqual([at.item().title, at.record().title], [won, won]);
  });
});

describe('an item whose record has a level (C6-D-1)', () => {
  const start = (record = LEVEL, more = [OTHER]) => project({ record, more });

  test('a new title is the new name in the record, and the roadmap stays readable', async () => {
    const at = await start();
    const answer = await at.patch({ title: 'Compare prices side by side' });
    assert.equal(answer.status, 200, answer.body.error);
    sound(at.record());
    assert.deepEqual(at.names(), { 'ED-2': 'Compare prices side by side', 'ED-3': 'Show the total' });
    assert.match(readFileSync(at.text, 'utf8'), /Compare prices side by side/);
  });

  test('a new description keeps the name, and the text stays on the item through the next scan', async () => {
    const at = await start();
    writeFileSync(join(at.root, 'docs/features/ED-2/design.md'), '# Design\n\nWords of the design.\n');
    const answer = await at.patch({ description: 'Two prices in one row' });
    assert.equal(answer.status, 200, answer.body.error);
    sound(at.record());
    assert.equal((await at.patch({ title: 'Side by side' })).status, 200);
    at.scan();
    assert.deepEqual([at.names()['ED-2'], itemTitle(at.item()), at.onDisk().description], ['Side by side', 'Side by side', 'Two prices in one row']);
    assert.equal((await at.patch({ description: '' })).status, 200);
    sound(at.record());
  });

  test('renaming a short heading cannot replace older structured notes with the long feature text', async () => {
    const oldNotes = { text: 'Only in my notes', links: ['Order 42'] };
    const long = 'Compare prices. ' + 'An explanation that must stay with this feature. '.repeat(4).trim();
    const at = await project({ record: { ...LEVEL, description: long }, oldNotes });
    const saved = at.onDisk();
    const feature = at.record();
    const roadmap = readFileSync(at.text, 'utf8');
    assert.deepEqual(saved.description, oldNotes);
    for (const patch of [{ title: 'Price detail' }, { title: 'Price detail', description: JSON.stringify(oldNotes) }]) {
      const answer = await at.patch(patch);
      assert.equal(answer.status, 409);
      assert.match(answer.body.error, /notes/i);
      assert.deepEqual(at.onDisk(), saved);
      assert.deepEqual(at.item().description, oldNotes);
      assert.deepEqual(at.record(), feature);
      assert.equal(readFileSync(at.text, 'utf8'), roadmap);
    }
    const ordinary = await project({ record: LEVEL, oldNotes });
    assert.equal((await ordinary.patch({ title: 'Price detail' })).status, 200);
    assert.deepEqual(ordinary.onDisk().description, oldNotes);
    assert.equal(ordinary.record().description, 'Price detail');
  });

  test('a priority edit held back for older notes is not called a rename', async () => {
    const oldNotes = { text: 'Only in my notes', links: ['Order 42'] };
    const long = 'Compare prices. ' + 'An explanation that must stay with this feature. '.repeat(4).trim();
    // An earlier edit left a title beside the longer text.
    const at = await project({ record: { ...LEVEL, title: 'Compare prices', description: long }, oldNotes });
    const saved = at.onDisk(), feature = at.record(), roadmap = readFileSync(at.text, 'utf8');
    const unchanged = () => assert.deepEqual([at.onDisk(), at.item().description, at.record(), readFileSync(at.text, 'utf8')],
      [saved, oldNotes, feature, roadmap]);

    const answer = await at.patch({ priority: 'P0' });
    assert.equal(answer.status, 409);
    assert.doesNotMatch(answer.body.error, /renam/i, 'nothing was renamed');
    assert.match(answer.body.error, /overwrite older notes/i);
    assert.match(answer.body.error, /save the notes as text first/i);
    unchanged();

    const renamed = await at.patch({ title: 'Price detail', priority: 'P0' });
    assert.equal(renamed.status, 409);
    assert.match(renamed.body.error, /Renaming would overwrite older notes/, 'a rename still says so');
    unchanged();

    const plain = await project({ record: { ...LEVEL, title: 'Compare prices', description: long }, oldNotes: 'My text' });
    assert.equal((await plain.patch({ priority: 'P0' })).status, 200, 'notes that are text hold nothing back');
    assert.equal(plain.onDisk().description, 'My text\n\n' + long);
  });

  test('a new name does not drop the rest of a long text: it goes to the description of the item', async () => {
    const long = 'Compare two prices. ' + 'The person sees both in one row and picks the lower one. '.repeat(3).trim();
    const at = await start({ ...LEVEL, description: long });
    assert.equal((await at.patch({ title: 'Side by side' })).status, 200);
    assert.deepEqual([at.names()['ED-2'], at.onDisk().description], ['Side by side', long]);
    const before = readFileSync(at.file, 'utf8');
    const answer = await at.patch({ title: 'x'.repeat(121) });
    assert.deepEqual([answer.status, readFileSync(at.file, 'utf8')], [409, before]);
    assert.match(answer.body.error, /too long/);
  });

  test('every field with every value of the panel leaves a record the roadmap reads', async () => {
    for (const record of [LEVEL, RECORD]) for (const from of ['PLANNED', 'IN_PROGRESS', 'BLOCKED', 'PARKED', 'PARTIAL']) {
      const at = await start({ ...record, status: from }, []);
      const edits = [{ title: 'New name' }, { description: 'New words' }, { description: '' }, { group: 'Shop' }, { group: '' },
        ...['P0', 'P1', 'P2', 'P3', null].map((priority) => ({ priority })),
        ...['planned', 'ready', 'in_progress', 'review', 'blocked', 'parked', 'complete', 'killed', 'superseded'].map((status) => ({ status }))];
      for (const body of edits) {
        const answer = await at.patch(body);
        assert.ok([200, 409, 422].includes(answer.status), JSON.stringify([body, answer]));
        if (record.level) sound(at.record()); else assert.equal(contract.validateRoot(at.record()).valid, true);
        assert.equal(at.names()['ED-2'], 'New name', JSON.stringify([record.level, from, body]));
      }
    }
  });

  test('a value the roadmap could not read is refused in plain words and nothing changes', async () => {
    const at = await start(), before = readFileSync(at.file, 'utf8');
    const answer = await at.patch({ priority: 'urgent', title: 'Half an edit' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /^This was not saved: .*priority/);
    assert.doesNotMatch(answer.body.error, /data\/|schema|enum/);
    assert.deepEqual([readFileSync(at.file, 'utf8'), itemTitle(at.item())], [before, 'Compare two prices']);
  });

  test('a record that is damaged already is named, the others stay, and the next edit puts it right', async () => {
    const at = await start({ ...LEVEL, title: 'Side by side', description: 'Two prices in one row' });
    const [hurt, fine] = capture(at.root).data.features;
    assert.deepEqual([hurt.title, hurt.invalidRecord, fine.title, fine.invalidRecord], ['Side by side', true, 'Show the total', undefined]);
    assert.match(hurt.recordFault, /save/);
    assert.doesNotMatch(hurt.recordFault, /feature\.json|schema|\//);
    assert.equal((await at.patch({ status: 'in_progress' })).status, 200);
    sound(at.record());
    assert.deepEqual([at.names()['ED-2'], at.onDisk().description, capture(at.root).data.features[0].recordFault], ['Side by side', 'Two prices in one row', undefined]);
  });
});

describe('an item of a shared plan', () => {
  const allowed = (at) => {
    const config = JSON.parse(readFileSync(join(at.root, '.compose/roadmap-portfolio.json'), 'utf8'));
    const { id, records } = config.products[0].projects[0];
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ root: at.root, workspace: deriveId({ root: at.root }).id, actor: 'planner', projects: { [id]: { records } } });
  };

  test('title and priority reach the plan; an item that cannot be saved takes its change back', async () => {
    const at = await project({ enrolled: true });
    allowed(at);
    const answer = await at.patch({ title: 'Compare prices side by side', priority: 'P0' });
    assert.equal(answer.status, 200, answer.body.error);
    assert.deepEqual([at.shared().title, at.shared().priority, at.onDisk().record.title], ['Compare prices side by side', 'P0', 'Compare prices side by side']);
    const save = at.store.updateItem;
    at.store.updateItem = () => { throw new Error('Disk is full'); };
    assert.equal((await at.patch({ priority: 'P3' })).status, 400);
    at.store.updateItem = save;
    assert.equal(at.shared().priority, 'P0');
  });

  test('a new description after a new title keeps the name on the roadmap, and the roadmap stays readable (C6-D-2)', async () => {
    const at = await project({ enrolled: true });
    allowed(at);
    for (const body of [{ title: 'Compare prices side by side' }, { description: 'Two prices in one row' }, { group: 'Shop' }]) {
      const answer = await at.patch(body);
      assert.equal(answer.status, 200, answer.body.error);
    }
    at.scan();
    assert.deepEqual([at.shared().title, itemTitle(at.item()), at.onDisk().description], ['Compare prices side by side', 'Compare prices side by side', 'Two prices in one row']);
  });

  test('one damaged record of the plan is named, the others stay, and the plan is not written until it is put right (C6-D-1)', async () => {
    const at = await project({ enrolled: true });
    allowed(at);
    const dir = join(at.root, JSON.parse(readFileSync(join(at.root, '.compose/roadmap-portfolio.json'), 'utf8')).products[0].projects[0].records);
    const good = { code: 'ED-9', level: 'feature', status: 'PLANNED', description: 'Show the total', links: [] };
    const file = join(dir, 'ED-9/feature.json');
    mkdirSync(join(dir, 'ED-9'));
    writeFileSync(file, JSON.stringify({ ...good, title: 'Total' }));
    const rows = Object.fromEntries(capture(at.root).data.features.map((row) => [row.code, row]));
    assert.deepEqual([rows['ED-2'].title, rows['ED-2'].recordFault], ['Compare two prices', undefined]);
    assert.match(rows['ED-9'].recordFault, /Total/);
    assert.equal((await at.patch({ title: 'Other' })).status, 409, 'a write stays strict');
    writeFileSync(file, JSON.stringify(good));
    assert.equal((await at.patch({ title: 'Other' })).status, 200);
  });

  test('a plan that may not be changed here says so and nothing changes', async () => {
    const at = await project({ enrolled: true });
    delete process.env.COMPOSE_ROADMAP_POLICY;
    const answer = await at.patch({ title: 'Other' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /cannot be changed from this computer/);
    assert.deepEqual([itemTitle(at.item()), at.shared().title], ['Compare two prices', 'Compare two prices']);
  });

  test('work that was not chosen for the active plan is not started from its card', async () => {
    const at = await project({ enrolled: true });
    allowed(at);
    const answer = await at.patch({ status: 'in_progress' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /active plan in Roadmap first/);
    assert.deepEqual([at.item().status, at.shared().status], ['planned', 'PLANNED']);
  });
});
