/**
 * start-holds.test.js: a start is judged the same from every door (F-11): the lifecycle route, a build of one feature, the
 * check of the page. Parked, finished, dropped, waiting, unknown and already started codes are refused in words.
 */
import { after, before, beforeEach, afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { planBuildAll } from '../lib/build-all-plan.js';

const TOKEN = 'start-holds';
const FEATURES = { 'ED-1': 'PLANNED', 'ED-2': 'IN_PROGRESS', 'ED-3': 'PLANNED', 'ED-4': 'PARKED', 'ED-5': 'COMPLETE', 'ED-6': 'KILLED', 'ED-7': 'BLOCKED' };
const REFUSED = { 'ED-3': /waits for ED-2/, 'ED-4': /ED-4 is parked/, 'ED-5': /ED-5 is already done/, 'ED-6': /ED-6 is dropped/, 'ED-7': /ED-7 is blocked/, 'NOPE-9': /no feature NOPE-9/ };

let root, store, server, base, built, saved;
before(() => { saved = process.env.COMPOSE_API_TOKEN; process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved; });

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'start-holds-'));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
  for (const [code, status] of Object.entries(FEATURES)) {
    const dir = join(root, 'docs', 'features', code);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, title: `Title of ${code}`, description: `About ${code}`, status, ...(code === 'ED-3' && { depends_on: ['ED-2'] }) }));
  }
  writeFileSync(join(root, 'docs', 'features', 'ED-1', 'plan.md'), '\n# Show the price first\n\nText\n');
  writeFileSync(join(root, 'ROADMAP.md'), `# Roadmap\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n${
    Object.entries(FEATURES).map(([code, status], i) => `| ${i + 1} | ${code} | About ${code} | ${status} |`).join('\n')}\n`);
  store = new VisionStore(join(root, '.compose', 'data'));
  built = [];
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  attachBuildRoutes(app, { runBuild: async (code) => { built.push(code); return { ok: true }; }, runGsd: async (code) => { built.push(code); return { ok: true }; },
    getTargetRoot: () => root, getDataDir: () => join(root, '.compose', 'data') });
  server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

const send = async (path, body) => {
  const res = await fetch(base + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': TOKEN }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const loose = (fields = {}) => store.createItem({ type: 'feature', title: 'Loose item', ...fields });
const startItem = (item, featureCode, more) => send(`/api/vision/items/${item.id}/lifecycle/start`, { featureCode, ...more });

describe('one judgement for every start', () => {
  for (const [code, why] of Object.entries(REFUSED)) {
    test(`${code} is refused by the item, by a build and by the check, and nothing is changed`, async () => {
      const item = loose();
      const byItem = await startItem(item, code);
      assert.ok([404, 409].includes(byItem.status), JSON.stringify(byItem));
      assert.match(byItem.body.error, why);
      assert.match(byItem.body.error, /Nothing was started/);
      assert.equal(store.items.get(item.id).lifecycle, undefined);
      const byBuild = await send('/api/build/start', { featureCode: code, mode: 'feature' });
      assert.match(byBuild.body.error, why);
      assert.deepEqual(built, []);
      assert.deepEqual(await send(`/api/build/feature-check?featureCode=${code}`), { status: 200, body: { state: 'held', why: byItem.body.error } });
    });
  }

  // The advice of a refusal must work: what the page tells a person to do is done here as they would do it.
  for (const code of ['ED-4', 'ED-7']) {
    test(`${code}: its status goes back to planned as the refusal says, and then it may start`, async () => {
      const item = loose({ title: `Title of ${code}`, featureCode: code, status: FEATURES[code].toLowerCase() });
      assert.match((await send(`/api/build/feature-check?featureCode=${code}`)).body.why, /To build it, first set its status back to planned/);
      const res = await fetch(`${base}/api/vision/items/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"status":"planned"}' });
      assert.equal(res.status, 200, await res.text());
      assert.equal(JSON.parse(readFileSync(join(root, 'docs', 'features', code, 'feature.json'), 'utf8')).status, 'PLANNED');
      assert.equal((await send(`/api/build/feature-check?featureCode=${code}`)).body.state, 'ready');
    });
  }

  for (const code of ['ED-5', 'ED-6']) {
    test(`${code} is final: the refusal does not send a person to a status it cannot get`, async () => {
      const { why } = (await send(`/api/build/feature-check?featureCode=${code}`)).body;
      assert.doesNotMatch(why, /back to planned/);
      assert.match(why, /that is final\. Make a new item for more work/);
    });
  }

  test('"Build all" leaves out the same ones, and keeps the waiting one for after what it waits for', () => {
    assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['ED-1', 'ED-2', 'ED-3']);
  });

  test('an open one starts once, and its code cannot be started on another item', async () => {
    const first = loose({ title: 'The first' });
    assert.equal((await startItem(first, 'ED-1')).status, 200);
    const second = loose();
    const again = await startItem(second, 'ED-1');
    assert.equal(again.status, 409);
    assert.match(again.body.error, /already belongs to the item "The first"/);
    assert.equal(store.items.get(second.id).lifecycle, undefined);
  });

  test('a parked item is refused also when the code is open', async () => {
    const item = loose({ status: 'parked' });
    assert.match((await startItem(item, 'ED-1')).body.error, /is parked/);
  });

  test('a build at work was let in: its own request passes, and only while it is at work', async () => {
    const release = claimBuildStart(root, 'ED-3', 'feature');
    try { assert.equal((await startItem(loose(), 'ED-3')).status, 200); } finally { release(); }
    assert.equal(existsSync(join(root, '.compose', 'data', 'build-claims', 'ED-3.json')), false);
    assert.equal((await startItem(loose(), 'ED-4')).status, 409);
  });
});

describe('what stays possible', () => {
  test('the check names title and plan', async () => {
    assert.deepEqual((await send('/api/build/feature-check?featureCode=ED-1')).body, { state: 'ready', title: 'Title of ED-1', plan: 'Show the price first' });
    assert.deepEqual((await send('/api/build/feature-check?featureCode=ED-2')).body, { state: 'ready', title: 'Title of ED-2', plan: null });
    // A completed design without a title begins with the line that names it: that is no plan
    writeFileSync(join(root, 'docs', 'features', 'ED-2', 'design.md'), '*Design of ED-2, complete since 2026-12-26, design version 3, project version c7f6bda.*\n\nShow the total first\n');
    assert.equal((await send('/api/build/feature-check?featureCode=ED-2')).body.plan, 'Show the total first');
  });

  test('the preview skips unavailable plans, respects project document rules and uses a safe fallback', async () => {
    const dir = join(root, 'docs', 'features', 'ED-1');
    const check = async () => (await send('/api/build/feature-check?featureCode=ED-1')).body;
    rmSync(join(dir, 'plan.md'));
    writeFileSync(join(root, '.env'), 'fixture only');
    symlinkSync(join(root, '.env'), join(dir, 'plan.md'));
    writeFileSync(join(root, '.compose', 'data', 'private.md'), 'unrelated note');
    symlinkSync(join(root, '.compose', 'data', 'private.md'), join(dir, 'blueprint.md'));
    const planWarning = 'Could not read plan.md, blueprint.md for this preview.';
    assert.deepEqual(await check(), { state: 'ready', title: 'Title of ED-1', plan: null, planWarning });
    writeFileSync(join(root, 'docs', 'intro.md'), '# A real heading\n');
    symlinkSync(join(root, 'docs', 'intro.md'), join(dir, 'design.md'));
    assert.deepEqual(await check(), { state: 'ready', title: 'Title of ED-1', plan: 'A real heading', planWarning });
  });

  test('a loose item starts under its own id, a new bug under any code', async () => {
    const item = loose();
    assert.equal((await send('/api/build/start', { featureCode: item.id, mode: 'feature' })).status, 200);
    assert.equal((await send(`/api/build/feature-check?featureCode=${item.id}`)).body.title, 'Loose item');
    assert.equal((await send('/api/build/start', { featureCode: 'BUG-NEW-1', mode: 'bug' })).status, 200);
    assert.deepEqual(built, [item.id, 'BUG-NEW-1']);
  });

  test('GSD goes over a finished feature again, never over a parked one', async () => {
    for (const code of ['ED-4', 'ED-5']) writeFileSync(join(root, 'docs', 'features', code, 'blueprint.md'), '# B\n');
    assert.equal((await send('/api/build/start', { featureCode: 'ED-5', mode: 'gsd' })).status, 200);
    assert.match((await send('/api/build/start', { featureCode: 'ED-4', mode: 'gsd' })).body.error, /parked/);
    assert.equal((await send('/api/build/gsd-check?featureCode=ED-4')).status, 409);
    assert.deepEqual(built, ['ED-5']);
  });

  test('a roadmap that cannot be read names a way on', async () => {
    writeFileSync(join(root, '.compose', 'data', 'vision-state.json'), '{ broken');
    const refused = await send('/api/build/start', { featureCode: 'ED-1', mode: 'feature' });
    assert.equal(refused.status, 503);
    assert.match(refused.body.error, /in the terminal: compose build ED-1/);
  });
});
