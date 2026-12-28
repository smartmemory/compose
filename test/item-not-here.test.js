/**
 * item-not-here.test.js: an item without a record on disk (C9-G12-4, C9-G12-6). A change that would not reach the plan is
 * refused, an item that is not in this checkout says so everywhere and cannot be started, and it is whole again afterwards.
 */
import './helpers/git-env-scrub.js';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { runBuild } from '../lib/build.js';
import { runGsd } from '../lib/gsd.js';
import { migrateRoadmap } from '../lib/migrate-roadmap.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { scanFeatures, seedFeatures } from '../server/feature-scan.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionStore } from '../server/vision-store.js';

const made = [], open = [], TOKEN = 'item-not-here', saved = process.env.COMPOSE_API_TOKEN;
process.env.COMPOSE_API_TOKEN = TOKEN;
after(() => {
  open.forEach((server) => server.close());
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved;
});

const HEAD = '# Roadmap\n\n## One\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n';
const ROWS = `${HEAD}| 1 | ED-1 | Show the price | PLANNED |\n| 2 | ED-2 | Compare two prices | PLANNED |\n`;
const RECORD = { code: 'ED-2', title: 'Compare', status: 'PLANNED', description: 'Compare two prices', phase: 'One' };

async function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'item-not-here-')));
  made.push(root);
  const dir = join(root, 'docs/features'), text = join(root, 'ROADMAP.md');
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  for (const code of ['ED-1', 'ED-2']) mkdirSync(join(dir, code), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  writeFileSync(text, ROWS);
  writeFileSync(join(dir, 'ED-1/design.md'), '# Show the price\n\nText\n');
  writeFileSync(join(dir, 'ED-2/feature.json'), JSON.stringify(RECORD));
  const store = new VisionStore(join(root, '.compose/data')), scan = () => seedFeatures(scanFeatures(dir), store);
  scan();
  const built = [], app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  attachBuildRoutes(app, { runBuild: async (code) => { built.push(code); return { ok: true }; }, runGsd: async (code) => { built.push(code); return { ok: true }; }, getTargetRoot: () => root, getDataDir: () => join(root, '.compose/data') });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  open.push(server);
  const send = async (path, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-compose-token': TOKEN }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const item = (code) => store.getItemByFeatureCode(code) ?? [...store.items.values()].find((one) => one.featureCode === code);
  return {
    root, dir, text, store, scan, built, send, item,
    patch: (code, body) => send(`/api/vision/items/${item(code).id}`, 'PATCH', body),
    listed: async (id) => (await send('/api/vision/items')).body.items.find((one) => one.id === id),
    leave() { renameSync(join(dir, 'ED-2'), join(root, 'aside')); writeFileSync(text, ROWS.replace(/^\| 2 .*\n/m, '')); },
    back() { renameSync(join(root, 'aside'), join(dir, 'ED-2')); writeFileSync(text, ROWS); },
  };
}

describe('a line in the roadmap without a record', () => {
  for (const [field, value] of [['status', 'complete'], ['title', 'Another name'], ['group', 'Two']]) {
    test(`a changed ${field} is refused and says what to do; neither side changes`, async () => {
      const at = await project(), was = structuredClone(at.item('ED-1'));
      const answer = await at.patch('ED-1', { [field]: value });
      assert.equal(answer.status, 409, JSON.stringify(answer.body));
      assert.match(answer.body.error, /ROADMAP\.md.*compose roadmap migrate/);
      assert.deepEqual(at.item('ED-1'), was);
      assert.equal(readFileSync(at.text, 'utf8'), ROWS);
    });
  }

  test('what the line has no place for is saved on the item, and a record is changed as before', async () => {
    const at = await project();
    assert.equal((await at.patch('ED-1', { priority: 'P1' })).status, 200);
    assert.equal(at.item('ED-1').priority, 'P1');
    assert.equal((await at.patch('ED-2', { status: 'in_progress' })).status, 200);
    assert.equal(JSON.parse(readFileSync(join(at.dir, 'ED-2/feature.json'), 'utf8')).status, 'IN_PROGRESS');
  });

  test('the way the refusal names works: after "compose roadmap migrate" the change is saved', async () => {
    const at = await project();
    migrateRoadmap(at.root, {});
    assert.ok(existsSync(join(at.dir, 'ED-1/feature.json')));
    const answer = await at.patch('ED-1', { status: 'in_progress' });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(JSON.parse(readFileSync(join(at.dir, 'ED-1/feature.json'), 'utf8')).status, 'IN_PROGRESS');
  });
});

test('a killed item with no feature record stays closed on the page and in direct starts', async () => {
  const at = await project();
  const item = at.store.createItem({ type: 'feature', title: 'Closed', featureCode: 'CLOSED-1', status: 'killed',
    lifecycle: { featureCode: 'CLOSED-1', currentPhase: 'killed', killedAt: new Date().toISOString() } });
  at.store.updateItem(item.id, { status: 'killed' });
  for (const mode of ['feature', 'gsd']) {
    const answer = await at.send('/api/build/start', 'POST', { featureCode: 'CLOSED-1', mode });
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.match(answer.body.error, /killed|dropped/);
  }
  await assert.rejects(runBuild('CLOSED-1', { cwd: at.root }), /Refusing to start: .*killed/);
  await assert.rejects(runGsd('CLOSED-1', { cwd: at.root }), /Refusing to start: .*killed/);
  assert.deepEqual(at.built, []);
  assert.equal(existsSync(join(at.dir, 'CLOSED-1')), false);
});

describe('an item that is not in this checkout', () => {
  test('says so, refuses every change and every start, and is whole again after switching back', async () => {
    const at = await project(), { id } = at.item('ED-2');
    const other = at.store.createItem({ type: 'idea', title: 'Beside it' });
    at.store.createConnection({ fromId: id, toId: other.id, type: 'informs' });
    assert.equal((await at.patch('ED-2', { confidence: 3 })).status, 200);
    const was = structuredClone(at.item('ED-2'));
    at.leave();
    at.scan();
    assert.equal((await at.listed(id)).notHere, true);
    assert.equal((await at.listed(other.id)).notHere, undefined);
    const detail = (await at.send(`/api/vision/items/${id}`)).body;
    assert.equal(detail.now?.title ?? detail.title, 'Compare');
    const removed = await at.send(`/api/vision/items/${id}`, 'DELETE');
    assert.equal(removed.status, 409, JSON.stringify(removed.body));
    assert.match(removed.body.error, /not in this checkout/);
    for (const body of [{ status: 'complete' }, { title: 'New' }, { description: 'New' }, { priority: 'P0' }, { group: 'Two' }]) {
      const answer = await at.patch('ED-2', body);
      assert.equal(answer.status, 409, JSON.stringify([body, answer.body]));
      assert.match(answer.body.error, /not in this checkout/);
    }
    for (const [path, method, body] of [
      ['/api/build/start', 'POST', { featureCode: 'ED-2', mode: 'feature' }],
      ['/api/build/start', 'POST', { featureCode: 'ED-2', mode: 'gsd' }],
    ]) {
      const answer = await at.send(path, method, body);
      assert.equal(answer.status, 409, `${path} ${JSON.stringify(answer.body)}`);
      assert.match(answer.body.error, /not in this checkout/);
    }
    const byItem = await at.send(`/api/vision/items/${other.id}/lifecycle/start`, 'POST', { featureCode: 'ED-2' });
    assert.ok([404, 409].includes(byItem.status), JSON.stringify(byItem.body));
    const check = await at.send('/api/build/feature-check?featureCode=ED-2');
    assert.match(check.body.why, /not in this checkout/);
    await assert.rejects(runBuild('ED-2', { cwd: at.root }), /Refusing to start: ED-2 is not in this checkout/);
    assert.deepEqual(at.built, []);
    assert.ok(!existsSync(join(at.dir, 'ED-2')), 'nothing put it back');
    assert.deepEqual(at.item('ED-2'), was);
    assert.equal(at.store.connections.size, 1);

    at.back();
    at.scan();
    assert.equal((await at.listed(id)).notHere, undefined);
    assert.equal(at.item('ED-2').confidence, 3);
    assert.equal(at.store.connections.size, 1);
    assert.equal((await at.patch('ED-2', { status: 'in_progress' })).status, 200);
  });

  test('files that Git leaves behind do not hide it, and do not change its words', async () => {
    const at = await project(), { id } = at.item('ED-2');
    at.leave();
    mkdirSync(join(at.dir, 'ED-2'));
    writeFileSync(join(at.dir, 'ED-2/notes.md'), '# Left behind\n\nAnother text\n');
    const was = structuredClone(at.item('ED-2'));
    writeFileSync(join(at.dir, 'ED-2/blueprint.md'), '# Left behind\n');
    assert.match((await at.send('/api/build/start', 'POST', { featureCode: 'ED-2', mode: 'gsd' })).body.error, /not in this checkout/);
    await assert.rejects(runGsd('ED-2', { cwd: at.root }), /Refusing to start: ED-2 is not in this checkout/);
    at.scan();
    assert.deepEqual(at.item('ED-2'), was);
    assert.equal((await at.listed(id)).notHere, true);
  });

  test('its line alone keeps it in the plan', async () => {
    const at = await project(), { id } = at.item('ED-2');
    rmSync(join(at.dir, 'ED-2'), { recursive: true });
    assert.equal((await at.listed(id)).notHere, undefined);
    assert.equal((await at.patch('ED-2', { status: 'complete' })).status, 409);
    assert.equal(at.item('ED-2').status, 'planned');
  });

  test('items that never had a folder stay as they are', async () => {
    const at = await project();
    for (const fields of [{ type: 'idea', title: 'An idea' }, { type: 'question', title: 'Why' }, { type: 'feature', title: 'By hand', featureCode: 'HAND-1' }]) {
      const { id } = at.store.createItem(fields);
      assert.equal((await at.listed(id)).notHere, undefined);
      assert.equal((await at.send(`/api/vision/items/${id}`, 'PATCH', { status: 'in_progress', title: 'Changed' })).status, 200);
    }
    const hand = at.item('HAND-1');
    const started = await at.send(`/api/vision/items/${hand.id}/lifecycle/start`, 'POST', { featureCode: 'HAND-1' });
    assert.doesNotMatch(started.body.error ?? '', /not in this checkout/);
  });
});
