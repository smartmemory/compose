/** C6-D-10: a plain project's page promises "Remove this link", so the link can be removed there: the broken one and nothing else. */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { attachRoadmapLinkRemove } from '../server/roadmap-link-remove.js';

const undo = [];
after(() => undo.forEach((fn) => fn()));
const needs = (to_code, more) => ({ kind: 'depends_on', to_code, ...more });

async function project(links) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'link-remove-')));
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  const file = (code) => join(root, 'docs/features', code, 'feature.json');
  for (const [code, own] of Object.entries(links)) {
    mkdirSync(join(root, 'docs/features', code), { recursive: true });
    writeFileSync(file(code), JSON.stringify({ code, level: 'feature', description: 'Item ' + code, status: 'PLANNED', links: own }));
  }
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.workspace = { id: 'plain', root }; next(); });
  attachRoadmapLinkRemove(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const token = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'test-only';
  undo.push(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
    if (token === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = token;
  });
  return {
    links: (code) => JSON.parse(readFileSync(file(code), 'utf8')).links,
    row: (code) => capture(root).data.features.find((r) => r.id === code),
    remove: async (code, link, key = 'test-only') => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/links/remove', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': key, 'X-Compose-Workspace-Id': 'plain' },
        body: JSON.stringify({ code, kind: 'depends_on', ...link }),
      });
      return { status: res.status, body: await res.json() };
    },
  };
}

test('a link to an item that is not there is removed, and the roadmap is sound again', async () => {
  const at = await project({ 'ED-1': [], 'ED-5': [needs('ED-1', { note: 'mine' }), needs('NOPE-9')] });
  assert.match(at.row('ED-5').linkFaults[0], /Remove this link/);
  assert.deepEqual(at.row('ED-5').removableLinks, [needs('NOPE-9')]);
  assert.equal((await at.remove('ED-5', { to_code: 'NOPE-9' }, 'wrong')).status, 401);
  assert.deepEqual(await at.remove('ED-5', { to_code: 'NOPE-9' }), { status: 200, body: { ok: true } });
  assert.deepEqual(at.links('ED-5'), [needs('ED-1', { note: 'mine' })]);
  assert.deepEqual([at.row('ED-5').linkFaults, at.row('ED-5').depends_on], [undefined, ['ED-1']]);
  const again = await at.remove('ED-5', { to_code: 'NOPE-9' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /gone already/);
});

test('a link that fits is never removed this way', async () => {
  const at = await project({ 'ED-1': [], 'ED-5': [needs('ED-1'), needs('NOPE-9')] });
  assert.equal((await at.remove('ED-5', { to_code: 'ED-1' })).status, 409);
  assert.equal((await at.remove('../../x', { to_code: 'ED-1' })).status, 409);
  assert.equal(at.links('ED-5').length, 2);
});

test('every fault that says "Remove this link" can be put right: itself, twice, another kind, two unknown ones, a circle', async () => {
  const informs = { kind: 'related', to_code: 'NOPE-8' };
  const at = await project({
    'ED-1': [needs('ED-1')], 'ED-2': [needs('ED-3', { note: 'first' }), needs('ED-3')], 'ED-3': [informs],
    'ED-4': [needs('NOPE-1'), needs('NOPE-2')], 'ED-6': [needs('ED-7'), needs('ED-3')], 'ED-7': [needs('ED-6')],
  });
  for (const code of ['ED-1', 'ED-2', 'ED-3', 'ED-4', 'ED-6']) {
    for (let left = 3; at.row(code).linkFaults; left--) {
      assert.ok(left && at.row(code).removableLinks.length, code + ': ' + at.row(code).linkFaults);
      assert.ok(at.row(code).linkFaults.every((text) => !text.includes('in its feature record')));
      assert.deepEqual((await at.remove(code, at.row(code).removableLinks[0])).body, { ok: true });
    }
  }
  assert.deepEqual(at.links('ED-2'), [needs('ED-3', { note: 'first' })]);
  assert.deepEqual(at.links('ED-6'), [needs('ED-3')]);
  assert.deepEqual(at.row('ED-7').linkFaults, undefined);
});
