/**
 * COMP-V2-GAPS-WAVE-2, B-IT2 (acceptance E18): the item answers with its real title, its priority and the version it stands
 * at, from its own project only, and reading writes nothing.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';

import { scanFeatures, seedFeatures } from '../server/feature-scan.js';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { itemTitle, itemPriority, codeBeside, recordOf } from '../lib/item-record.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { isolatedGitEnv } from './helpers/git-sandbox.js';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function project(records) {
  const root = mkdtempSync(join(tmpdir(), 'item-record-'));
  made.push(root);
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', env: isolatedGitEnv() }).trim();
  for (const [code, record] of Object.entries(records)) write(root, code, record);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'one');
  const store = new VisionStore(join(root, '.compose', 'data'));
  seedFeatures(scanFeatures(join(root, 'docs', 'features')), store);
  return { root, store, head: git('rev-parse', 'HEAD') };
}

function write(root, code, record) {
  const dir = join(root, 'docs', 'features', code);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, status: 'PLANNED', ...record }));
}

async function serve({ root, store }, run) {
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast: () => {}, broadcastMessage: () => {}, projectRoot: root });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await run(async (path) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      return { status: res.status, body: await res.json() };
    });
  } finally { await new Promise((resolve) => server.close(resolve)); }
}

const only = (store) => [...store.items.values()][0];

describe('GET /api/vision/items/:id', () => {
  test('answers with the title, the priority and the version of the record', async () => {
    const at = project({ 'PR-HELD-1': { description: 'Hold the parcel until the address is checked', priority: 'P1' } });
    const file = readFileSync(join(at.root, 'docs/features/PR-HELD-1/feature.json'));
    const state = JSON.stringify(at.store.getState());
    await serve(at, async (get) => {
      const { body } = await get(`/api/vision/items/${only(at.store).id}`);
      assert.equal(body.title, 'Hold the parcel until the address is checked');
      assert.equal(body.priority, 'P1');
      assert.equal(body.version.commit, at.head);
      assert.equal(body.version.record, createHash('sha256').update(file).digest('hex'));
      assert.equal(body.lifecycle.featureCode, 'PR-HELD-1');
    });
    assert.equal(JSON.stringify(at.store.getState()), state, 'reading writes nothing');
  });

  test('a record changed after the scan is answered as it is now', async () => {
    const at = project({ 'PR-HELD-1': { description: 'Old name', priority: 'P2' } });
    write(at.root, 'PR-HELD-1', { description: 'New name', priority: 'P0' });
    await serve(at, async (get) => {
      const { body } = await get(`/api/vision/items/${only(at.store).id}`);
      assert.deepEqual([body.title, body.priority, body.version.uncommitted], ['New name', 'P0', true]);
    });
  });

  test('the answer names the status of the record beside the one of the item, and stores neither anew', async () => {
    const at = project({ 'PR-HELD-1': { description: 'Hold the parcel', status: 'IN_PROGRESS' } });
    const item = only(at.store);
    at.store.updateItem(item.id, { status: 'review' });
    const state = JSON.stringify(at.store.getState());
    await serve(at, async (get) => {
      const { body } = await get(`/api/vision/items/${item.id}`);
      assert.deepEqual([body.status, body.recordStatus], ['review', 'IN_PROGRESS']);
      writeFileSync(join(at.root, 'docs/features/PR-HELD-1/feature.json'), '{');
      assert.equal((await get(`/api/vision/items/${item.id}`)).body.recordStatus, null, 'a record that cannot be read says nothing');
    });
    assert.equal(JSON.stringify(at.store.getState()), state);
  });

  test('nothing recorded stays unknown: no title, no priority', async () => {
    const at = project({ 'PR-BARE-1': {} });
    await serve(at, async (get) => {
      const { body } = await get(`/api/vision/items/${only(at.store).id}`);
      assert.deepEqual([body.title, body.priority], ['PR-BARE-1', null]);
    });
  });

  test('an enrolled project answers from its shared roadmap, where its records are kept', async () => {
    const at = project({ 'PR-HELD-1': { description: 'Hold the parcel', priority: 'P1' } });
    writeFileSync(join(at.root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
    writeFileSync(join(at.root, 'docs/ROADMAP.md'), '### PR-HELD-1 — Hold the parcel\n**Status:** PLANNED\n**Priority:** P1\n');
    const { data } = capture(at.root);
    const review = { decisions: { sourceRevision: data.revision, links: [] }, work: [] };
    enroll(at.root, review, prepareEnrollment(at.root, review).receipt.digest);
    rmSync(join(at.root, 'docs/features/PR-HELD-1'), { recursive: true });
    await serve(at, async (get) => {
      const { body } = await get(`/api/vision/items/${only(at.store).id}`);
      assert.deepEqual([body.title, body.priority], ['Hold the parcel', 'P1']);
      assert.match(body.version.record, /^[0-9a-f]{64}$/);
    });
  });

  test('an item of another project is not found', async () => {
    const mine = project({ 'PR-HELD-1': { description: 'Mine' } });
    const other = project({ 'PR-HELD-1': { description: 'Theirs' } });
    await serve(mine, async (get) => {
      assert.equal((await get(`/api/vision/items/${only(other.store).id}`)).status, 404);
      assert.equal((await get(`/api/vision/items/${only(mine.store).id}`)).body.title, 'Mine');
    });
  });
});

describe('the record beside the item', () => {
  test('the scan keeps it and leaves the stored title, code and group alone; it survives a reload', () => {
    const { root, store } = project({ 'PR-HELD-1': { description: 'Hold the parcel', priority: 'P1' } });
    for (const item of [only(store), only(new VisionStore(join(root, '.compose', 'data')))]) {
      assert.equal(item.title, 'PR-HELD-1');
      assert.deepEqual(item.record, { title: 'Hold the parcel', priority: 'P1' });
      assert.deepEqual([itemTitle(item), codeBeside(item), itemPriority(item)], ['Hold the parcel', 'PR-HELD-1', 'P1']);
    }
  });

  test('a second scan takes over a changed record, and a name given by a person wins on screen', () => {
    const { root, store } = project({ 'PR-HELD-1': { description: 'Hold the parcel' } });
    write(root, 'PR-HELD-1', { description: 'Hold two parcels', priority: 'P0' });
    seedFeatures(scanFeatures(join(root, 'docs', 'features')), store);
    assert.deepEqual(only(store).record, { title: 'Hold two parcels', priority: 'P0' });
    store.updateItem(only(store).id, { title: 'My own name', record: { title: 'forged' } });
    assert.equal(itemTitle(only(store)), 'My own name');
    assert.equal(only(store).record.title, 'Hold two parcels', 'an ordinary update cannot write the record');
  });

  test('a long description becomes a heading, a short one stays whole', () => {
    assert.equal(recordOf({ description: `Ship it. ${'x'.repeat(200)}` }).title, 'Ship it.');
    assert.equal(recordOf({ description: 'y'.repeat(300) }).title.length, 120);
    assert.equal(recordOf({ description: 'One. Two.' }).title, 'One. Two.');
    assert.deepEqual(recordOf({}), { title: null, priority: null });
  });
});