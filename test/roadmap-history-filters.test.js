// A02-N13: the roadmap history filters by item and time, and no list read ignores a filter it does not know.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isolatedGitEnv } from './helpers/git-sandbox.js';
import { attachReader } from '../server/roadmap-reader.js';
import { attachJournalRoutes } from '../server/journal-routes.js';

async function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'compose-history-filters-'));
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  const git = (date, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Ann', '-c', 'user.email=ann@example.test',
    '-c', 'commit.gpgsign=false', ...args], { env: { ...isolatedGitEnv(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  git('', 'init', '-q');
  const plan = (day, ship, base) => {
    writeFileSync(join(root, 'docs/ROADMAP.md'),
      `### SHIP-1 — Ship\n**Status:** ${ship}\n\n### BASE-1 — Base\n**Status:** ${base}\n`);
    git(day + 'T12:00:00Z', 'add', 'docs/ROADMAP.md');
    git(day + 'T12:00:00Z', 'commit', '-qm', day);
  };
  plan('2026-01-01', 'PLANNED', 'PLANNED');
  plan('2026-01-02', 'BLOCKED', 'PLANNED');
  plan('2026-01-03', 'BLOCKED', 'BLOCKED');
  writeFileSync(join(root, '.compose/data/feature-events.jsonl'), [['01', 'SHIP-1'], ['02', 'BASE-1'], ['03', 'SHIP-1']]
    .map(([d, code]) => JSON.stringify({ ts: `2026-01-${d}T12:00:00Z`, tool: 'set_feature_status', code })).join('\n'));
  const app = express();
  app.use((req, _res, next) => { req.workspace = { id: 'sample', root }; next(); });
  attachReader(app);
  attachJournalRoutes(app, { projectRoot: root, requireSensitiveToken: (_q, _s, next) => next() });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
  const get = async (path) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { headers: { 'X-Compose-Workspace-Id': 'sample' } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const { body: { cut } } = await get('/api/roadmap/reader');
  return { get, cut, history: (query) => get('/api/roadmap/reader/history?cut=' + cut + query) };
}

test('the history answers with the item and the time that were asked for', async (t) => {
  const { history } = await world(t);
  const shape = ({ body }) => [body.events.map((e) => e.ts.slice(8, 10) + e.code), body.revisions.map((r) => r.reason.slice(8))];
  assert.deepEqual(shape(await history('')), [['01SHIP-1', '02BASE-1', '03SHIP-1'], ['03', '02', '01']]);
  const ship = await history('&item=SHIP-1');
  assert.deepEqual(shape(ship), [['01SHIP-1', '03SHIP-1'], ['02']]);
  assert.deepEqual(ship.body.revisions[0].changes.map((c) => c.id), ['SHIP-1']);
  assert.equal(ship.body.filtered, true);
  assert.deepEqual(shape(await history('&since=2026-01-02')), [['02BASE-1', '03SHIP-1'], ['03', '02']]);
  assert.deepEqual(shape(await history('&until=2026-01-02')), [['01SHIP-1', '02BASE-1'], ['02', '01']]); // the whole day
  assert.deepEqual(shape(await history('&item=SHIP-1&since=2026-01-02T00:00:00Z&until=2026-01-03T00:00:00Z')), [[], ['02']]);
});

test('a filter that is not known or not readable is refused by name', async (t) => {
  const { get, history, cut } = await world(t);
  for (const name of ['feature', 'code', 'from']) {
    const { status, body } = await history('&' + name + '=SHIP-1');
    assert.deepEqual([status, body.unknown], [400, [name]]);
    assert.ok(['item', 'since', 'until'].every((known) => body.error.includes(known)));
  }
  assert.equal((await history('&since=yesterday')).status, 400);
  assert.equal((await history('&item=')).status, 400);
  assert.equal((await history('&item=A&item=B')).status, 400);
  for (const path of ['/api/roadmap/reader?item=A', '/api/roadmap/reader/activity?item=A&cut=' + cut,
    '/api/roadmap/reader/export?item=A&cut=' + cut, '/api/roadmap/reader/file?item=A&cut=' + cut,
    '/api/roadmap/reader/history/plans?item=A&cut=' + cut, '/api/journal?item=A', '/api/changelog?item=A']) {
    const { status, body } = await get(path);
    assert.deepEqual([path, status, body?.unknown], [path, 400, ['item']]);
  }
});
