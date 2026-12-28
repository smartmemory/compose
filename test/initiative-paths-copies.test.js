/**
 * initiative-paths-copies.test.js (A04-N3): on the Dependencies page the status of an item that belongs to another project
 * comes from that project, and a copy nobody confirmed never counts as done. Invented work in an mkdtemp folder.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { checkReason } from '../src/overview/initiativePick.js';
import { buildWorld, readWorld } from './fixtures/initiative-paths/build-world.js';

const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));
const path = (code) => 'docs/features/' + code + '/feature.json';

async function read(edit) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-copies-')); homes.push(home);
  const world = readWorld(); const { 'work/alpha': alpha, 'work/beta': beta } = world.repos;
  beta.main['.compose/compose.json'] = { workspaceId: 'beta' };
  delete alpha.tree[path('LAMP-1')];
  edit(alpha, beta);
  const { env, paths } = buildWorld(home, world);
  return loadInitiativePaths({ paths: paths(), env, log: () => {} });
}
const links = (id, ...codes) => ({ workspaces: [{ id, links: codes }], integrationItems: [] });

test("a copy counts by its own project's record when that project is a source", async () => {
  const doc = await read((alpha, beta) => {
    alpha.tree['.compose/roadmap.json'] = links('beta', 'beta:DOCK-1');
    alpha.main[path('DOCK-1')].status = 'COMPLETE';
    beta.main[path('DOCK-1')].status = 'PLANNED';
  });
  const { 'DOCK-1': dock, 'FERRY-1': ferry } = doc.entries;
  assert.deepEqual([dock.status, dock.done, dock.record.source], ['PLANNED', false, 'beta']);
  assert.ok(ferry.waits.includes('DOCK-1'));
  assert.ok(doc.problems.includes('DOCK-1: recorded in beta and alpha. The beta record is used.'));
});

test('a copy whose own project is no source is not confirmed, holds what waits for it and says what to do', async () => {
  const doc = await read((alpha) => { alpha.tree['.compose/roadmap.json'] = links('desk', 'LAMP-1'); });
  const { 'LAMP-1': lamp, 'WICK-1': wick } = doc.entries;
  assert.deepEqual([lamp.done, lamp.effective, lamp.kind, lamp.start.answer], [false, 'UNCONFIRMED', 'conflict', 'not_confirmed']);
  assert.match(lamp.start.reasons[0].text, /belongs to desk.*only a copy.*add that project to the sources/);
  assert.match(checkReason(lamp), /a copy that its own project has not confirmed/);
  assert.deepEqual(wick.waits, ['LAMP-1']);
  assert.ok(doc.problems.some((p) => p.startsWith('LAMP-1: belongs to desk')));
});

test('a list of child projects that cannot be read is said, and the page still answers', async () => {
  const doc = await read((alpha) => { alpha.tree['.compose/roadmap.json'] = 'not a list'; });
  assert.equal(doc.state, 'ready');
  assert.equal(doc.complete, false);
  assert.ok(doc.warnings.some((w) => /child projects could not be read/.test(w.what)));
});
