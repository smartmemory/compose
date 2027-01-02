// The mockup library over its real route: two projects, and a library that only grows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { mark, observationProject, TOKEN } from '../helpers/observation-project.js';
import { appendRow, openRow } from '../../lib/research-record.js';
import { readMessage } from '../../lib/design-review/messages.js';
import { attachDesignReview } from '../../server/design-review/routes.js';

const page = (words) => `<!doctype html><title>Made up</title><main><p>${words}</p></main>`;
const control = { frame: '', path: 'select', value: '0' };
const reading = { id: 'scene-1', label: '23:13', kind: 'reading', time: '1 January 2027, 23:13 SGT', control };

process.env.COMPOSE_API_TOKEN = TOKEN;

async function open(t, name) {
  const project = observationProject(name);
  mkdirSync(join(project.root, 'docs/features/MOCK-1'), { recursive: true });
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((req, _res, next) => { req.workspace = { root: project.root, id: project.id }; next(); });
  attachDesignReview(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); project.remove(); });
  const call = async (path, { id = project.id, ...options } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/design-review${path}`,
      { ...options, headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, 'x-compose-token': TOKEN } });
    return { status: response.status, body: await response.json() };
  };
  const post = (body) => call('', { method: 'POST', body: JSON.stringify({ mark: mark(), ...body }) });
  const bring = (html, more) => post({ action: 'import', feature: 'MOCK-1', title: 'Releases', file: 'a.html', html, ...more });
  const library = async () => (await call('?feature=MOCK-1')).body;
  return { ...project, call, post, bring, library };
}

test('the ids of one project open nothing in another one, for reading and for writing', async (t) => {
  const [one, two] = [await open(t, 'one'), await open(t, 'two')];
  const { id } = (await one.bring(page('first'))).body;
  const revision = (await one.library()).mockups[0].revisions[0].hash;
  const note = (await one.post({ action: 'note', mockup: id, revision, text: 'this is where I got lost' })).body.id;
  assert.equal((await one.call(`/return?id=${note}`)).status, 200);

  const query = `/page?mockup=${id}&revision=${revision}`;
  const asked = await Promise.all([two.call(query), two.call(`/return?id=${note}`), two.post({ action: 'note', mockup: id, revision, text: 'x' }),
    two.bring(page('next'), { mockup: id, after: revision }), two.call('/return?id=discussion:never')]);
  assert.deepEqual(asked.map(({ status, body }) => [status, body.error]), asked.map(() => [404, 'This is not in this project.']));
  assert.deepEqual((await two.library()).mockups, []);
  assert.equal((await two.call(query, { id: one.id })).status, 409, 'a page of one project cannot ask while another is open');
});

test('a later revision, scene list or note leaves the earlier revision and its note as they were', async (t) => {
  const { root, call, post, bring, library } = await open(t);
  const first = { mark: mark() };
  const { id } = (await bring(page('first'), first)).body;
  assert.equal((await bring(page('first'), first)).body.id, id, 'an import sent twice is kept once');
  const old = (await library()).mockups[0].revisions[0].hash;
  await post({ action: 'scenes', mockup: id, revision: old, scenes: [reading] });
  const state = { project: 'Made up', release: null, filters: { lane: 'all' }, selected: 'row 3', inspector: null };
  const note = (await post({ action: 'note', mockup: id, revision: old, scene: reading, state, text: 'this is where I got lost',
    element: { frame: '', path: 'main > p', label: 'first', tag: 'p' } })).body.id;
  const before = (await call(`/return?id=${note}`)).body;
  assert.deepEqual([before.row.notKept, before.row.cut], [['release', 'inspector'], []]);

  const next = { mockup: id, after: old, title: null, mark: mark() };
  assert.equal((await bring(page('second'), next)).status, 200);
  assert.equal((await bring(page('second'), next)).status, 200, 'a revision sent twice is kept once');
  assert.equal((await bring(page('third'), { mockup: id, after: old })).status, 409, 'a successor of a revision that is not the last is refused');
  await post({ action: 'scenes', mockup: id, revision: old, scenes: [{ ...reading, label: 'renamed' }] });
  const { mockups: [mockup] } = await library();
  assert.deepEqual(mockup.revisions.map((row) => row.successorOf), [null, old]);

  const after = (await call(`/return?id=${note}`)).body;
  assert.deepEqual(after.row, before.row);
  assert.match((await call(`/page?mockup=${id}&revision=${old}`)).body.document, /first/);

  // The kept file is not the one that was reviewed any more: it is never shown as if it were.
  const folder = join(root, '.compose/data/design-review');
  assert.equal(readdirSync(folder).filter((name) => name.endsWith('.html')).length, 2);
  writeFileSync(join(folder, `${old}.html`), page('changed by hand'));
  assert.equal((await call(`/return?id=${note}`)).body.page, 'changed');
  assert.equal((await call(`/page?mockup=${id}&revision=${old}`)).status, 410);
});

test('a retry that brings another page is refused, for a first mockup and for a later revision', async (t) => {
  const { root, bring, library } = await open(t);
  const kept = () => readdirSync(join(root, '.compose/data/design-review')).filter((name) => name.endsWith('.html')).length;
  const [first, next] = [{ mark: mark() }, { mark: mark(), title: null }];
  const { id } = (await bring(page('one'), first)).body;
  const other = await bring(page('two'), first); // the same name, length and number of addresses
  assert.equal(other.status, 409);
  assert.match(other.body.error, /^Another page was already saved with this form, so this one was not saved\./);
  assert.equal((await bring(page('one'), first)).body.id, id, 'the same page again is still the same import');

  const old = (await library()).mockups[0].revisions[0].hash;
  Object.assign(next, { mockup: id, after: old });
  assert.equal((await bring(page('six'), next)).status, 200);
  const changed = await bring(page('ten'), next);
  assert.deepEqual([changed.status, changed.body.error], [409, other.body.error]);
  assert.equal((await bring(page('six'), next)).status, 200);
  const { mockups } = await library();
  assert.deepEqual(mockups.map((row) => row.revisions.length), [2]);
  assert.equal(kept(), 2, 'a refused page leaves nothing behind');

  // Two saves at the same moment pass the first look together. The comparison of the records decides then.
  const entry = { type: 'revision', mark: mark(), successorOf: null, file: 'a.html', hash: 'a', bytes: 1, outside: 0 };
  openRow(root, 'design-mockup', { subject: 'MOCK-1', keys: {}, title: 'x', entry, by: 'x' });
  assert.throws(() => openRow(root, 'design-mockup', { subject: 'MOCK-1', keys: {}, title: 'x', entry: { ...entry, hash: 'b' }, by: 'x' }), /already saved/);
  const more = { ...entry, mark: mark(), successorOf: mockups[0].revisions[1].hash };
  appendRow(root, 'design-mockup', id, more, { by: 'x', check() {} });
  assert.throws(() => appendRow(root, 'design-mockup', id, { ...more, hash: 'b' }, { by: 'x', check() {} }), /already saved/);
});

test('a note and a design choice keep the scene they were written about, also when it was named anew meanwhile', async (t) => {
  const { post, bring, library, call } = await open(t);
  const { id } = (await bring(page('first'))).body;
  const revision = (await library()).mockups[0].revisions[0].hash;
  const name = (scene) => post({ action: 'scenes', mockup: id, revision, scenes: [scene] });
  await name(reading);
  await name({ ...reading, label: 'Evening', time: '1 January 2027, 20:00 SGT', control: { ...control, value: '1' } });
  const about = { mockup: id, revision, scene: reading };
  for (const sent of [{ action: 'note', text: 'this morning is empty' }, { action: 'choose', reason: 'the morning is calm' }]) {
    const saved = await post({ ...sent, ...about });
    assert.equal(saved.status, 200);
    assert.deepEqual((await call(`/return?id=${saved.body.id}`)).body.row.scene, reading, sent.action);
    const never = await post({ ...sent, ...about, scene: { ...reading, time: 'some other time' } });
    assert.equal(never.status, 409, 'a scene this revision never had');
    assert.match(never.body.error, /^This scene was never named like this\./);
  }
});

test('what a page tells beyond the limits is named, and a note keeps that it was cut', async (t) => {
  const read = (more) => readMessage({ compose: 'design-review', view: 'v', ...more }, { view: 'v', frame: '' });
  const many = (count, make) => Array.from({ length: count }, (_, n) => make(n));
  const filters = (count) => Object.fromEntries(many(count, (n) => ['f' + n, 'on']));
  const scenes = (count) => many(count, (n) => ({ id: 's' + n, label: 'Scene', kind: 'example' }));
  const answer = (more) => read({ type: 'answer', ask: 'a', ...more });
  const whole = answer({ scenes: scenes(40), scene: 's1', state: { project: 'x'.repeat(300), filters: filters(20), selected: null } });
  assert.deepEqual([whole.scenes.length, whole.scenesLeft, whole.cut], [40, 0, []]);
  const cut = answer({ scenes: [...scenes(41), { id: 'nameless' }], scene: 'x'.repeat(81), state: { project: 'x'.repeat(301), filters: filters(21), selected: 7, inspector: '' } });
  assert.deepEqual([cut.scenes.length, cut.scenesLeft, cut.cut], [40, 2, ['scene', 'project', 'filters', 'selected']]);
  assert.deepEqual(answer({ state: { filters: { on: true } } }).cut, ['filters']);
  const control = (count, total) => read({ type: 'picked', element: { path: 'p', label: 'l', tag: 'select' },
    control: { path: 'p', value: '0', total, options: many(count, (n) => ({ value: String(n), label: 'Hour' })) } }).control;
  assert.deepEqual([control(40, 40).left, control(41, 41).left, control(40, 90).left], [0, 1, 50]);

  const { post, bring, library, call } = await open(t);
  const { id } = (await bring(page('first'))).body;
  const revision = (await library()).mockups[0].revisions[0].hash;
  await post({ action: 'scenes', mockup: id, revision, scenes: [reading], left: 1 });
  assert.equal((await library()).mockups[0].revisions[0].scenesLeft, 1);
  const note = (await post({ action: 'note', mockup: id, revision, state: cut.state, cut: cut.cut, text: 'x' })).body.id;
  const { row } = (await call(`/return?id=${note}`)).body;
  assert.deepEqual([Object.keys(row.state.filters).length, row.cut, row.notKept], [20, cut.cut, ['release']]);
});
