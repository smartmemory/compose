import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { attachIdeaboxRoutes } from '../server/ideabox-routes.js';
import { compareIdeaClaims } from '../lib/fluid/idea-claims.js';
import { inspectIdeaSource } from '../lib/fluid/idea-source.js';
import { captureSource } from '../lib/roadmap-reader/snapshot.js';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';

function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_idea_claims_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['.compose/data', 'docs/product', 'docs/features', 'docs/archive'])
    mkdirSync(join(root, name), { recursive: true });
  const put = (name, data) => writeFileSync(join(root, name), typeof data === 'string' ? data : JSON.stringify(data));
  put('.compose/compose.json', { workspaceId: 'suite', paths: { roadmap: 'docs/ROADMAP.md' } });
  put('docs/ROADMAP.md', '### CURRENT-1 — Active item\n**Status:** PLANNED\n');
  const source = [
    '## Ideas', '#### IDEA-2 — Private heading', '**Status:** PROMOTED → PAST-1',
    '#### IDEA-20 — Another', '**Status:** PROMOTED → PAST-1',
    '#### IDEA-4 — Current', '**Status:** PROMOTED → CURRENT-1',
    '#### IDEA-5 — Foreign', '**Status:** PROMOTED → child:PAST-1',
  ].join('\n');
  const path = 'docs/product/ideabox.md';
  put(path, source);
  const archive = 'docs/archive/ROADMAP_ARCHIVE_done.md';
  const text = [
    '### PAST-1 — Private history', '**Status:** SUPERSEDED', 'From IDEA-20',
    '```', 'From IDEA-2', '```', '', '### CURRENT-1 — old', '**Status:** COMPLETE', 'From IDEA-4', '',
  ].join('\n');
  put(archive, text);
  const review = inspectIdeaSource(source);
  return { root, put, path, source, archive, text, compare: () => compareIdeaClaims(root, review) };
}

test('source comparison returns revision-bound metadata and never turns historical evidence into current work', async t => {
  const { root, put, path, source, archive, text, compare } = project(t);
  const app = express();
  attachIdeaboxRoutes(app, { getProjectRoot: () => root });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/ideabox';
  const { sourceReview } = await (await fetch(base)).json();
  const url = base + '/claims?source=' + sourceReview.revision;
  const get = (workspace = 'suite', target = url) =>
    fetch(target, { headers: { 'X-Compose-Workspace-Id': workspace } });
  assert.equal((await get('other')).status, 409);
  assert.equal((await get('suite', url + '&code=USER-1')).status, 400);
  const res = await get();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /no-store/);
  const { at, ...result } = await res.json();
  assert.ok(Date.parse(at));
  assert.deepEqual(result, compare());
  assert.doesNotMatch(JSON.stringify(result), /Private|docs\/archive|From IDEA/);
  const [a, b, current, foreign] = result.items;
  assert.deepEqual(a.targets[0], {
    code: 'PAST-1', state: 'missing',
    history: { file: 'ROADMAP_ARCHIVE_done.md', line: 1, status: 'SUPERSEDED' },
  });
  assert.ok(a.reasons.includes('Archive code match'));
  assert.ok(b.reasons.includes('Archive mentions idea'));
  assert.equal(b.targets[0].history.mention, 3);
  assert.equal(current.targets[0].state, 'found');
  assert.equal(current.targets[0].history, undefined);
  assert.deepEqual(foreign.targets, [{ code: 'child:PAST-1', state: 'missing' }]);
  assert.deepEqual(captureSource(root, ['PAST-1']).data.references, []);
  assert.equal(readFileSync(join(root, path), 'utf8'), source);
  assert.equal(readFileSync(join(root, archive), 'utf8'), text);
  const provider = await new LocalFluidProvider().init(root);
  assert.deepEqual(await provider.listRecords(), []);
  put(archive, text.replace('From IDEA-20', 'From IDEA-2'));
  const newer = compare();
  assert.notEqual(newer.archive, result.archive);
  assert.equal(newer.roadmap, result.roadmap);
  assert.equal(newer.items[0].targets[0].history.mention, 3);
  put(path, source + '\n');
  assert.equal((await get()).status, 409);
  put(path, source);
  await provider.createRecord({ kind: 'idea', title: 'Existing' });
  assert.equal((await get()).status, 409);
});

test('unreadable or duplicate archives cannot confirm a claim and child ownership stays local', t => {
  const { root, put, archive, text, compare } = project(t);
  const other = 'docs/archive/ROADMAP_ARCHIVE_another.md';
  put(other, text);
  assert.equal(compare().items[0].targets[0].history, undefined);
  rmSync(join(root, other));
  symlinkSync(join(root, archive), join(root, other));
  const partial = compare();
  assert.equal(partial.archive, 'unavailable');
  assert.equal(partial.items[0].targets[0].history, undefined);
  rmSync(join(root, other));
  put('.compose/roadmap.json', { workspaces: [{ id: 'child', links: ['PAST-1'] }], integrationItems: ['CURRENT-1'] });
  assert.equal(compare().items[0].targets[0].history, undefined);
});
