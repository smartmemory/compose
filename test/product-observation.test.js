/**
 * COMP-ROOM-LEARNING, row B-FB: what a user saw of a release, stored apart from technical checks.
 * The real route over a disposable project. SmartMemory is a stand-in inside the process, no service is called.
 */
import { after, before, beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { INTERVIEW, interview, mark, observationProject, serve, TOKEN } from './helpers/observation-project.js';
import { listRecords, openRecord, readRecordsStore } from '../lib/records.js';
import { run } from '../lib/records-cli.js';
import { drainMirror, readOutbox } from '../lib/records-sm-mirror.js';

let project, host;
const old = process.env.COMPOSE_API_TOKEN;
before(() => { process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (old === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = old; });
beforeEach(async () => { project = observationProject(); host = await serve(project); });
afterEach(() => { host.close(); project.remove(); });

const observations = async () => (await host.get()).body.observations;

test('an observation is stored with date and release and read back after a restart, with no technical check', async () => {
  const saved = await host.post(interview());
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  host.close();
  host = await serve(project);
  const answer = await host.get();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.workspaceId, 'example');
  assert.match(answer.headers.get('cache-control'), /no-store/);
  const [row, ...rest] = answer.body.observations;
  assert.equal(rest.length, 0);
  for (const [key, value] of Object.entries({ feature: 'RD-4', seenBy: 'Warehouse planner', seenOn: '2026-12-20', expected: 'One row for each open order',
    happened: 'The file had 240 rows and no heading', sourceName: 'rd-4.md' })) assert.equal(row[key], value, key);
  assert.equal(row.release.name, 'v1.2.0');
  assert.equal(row.release.state, 'version');
  assert.deepEqual(row.earlier, []);

  const [record] = listRecords(project.dataDir);
  assert.equal(record.kind, 'observation');
  assert.deepEqual(record.evidence, []);
  assert.deepEqual(listRecords(project.dataDir, { kind: 'observation', keys: { feature: 'RD-4', release: 'v1.2.0' } }).map((r) => r.id), [record.id]);
  const ajv = new Ajv({ strict: false }); addFormats(ajv);
  const valid = ajv.compile(JSON.parse(readFileSync('contracts/records.schema.json', 'utf8')));
  assert(valid(readRecordsStore(project.dataDir)), JSON.stringify(valid.errors));
});

test('every answer and every body has the shape of the contract', async () => {
  const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-LEARNING/observation-contract.json', 'utf8'));
  const ajv = new Ajv({ strict: false }); addFormats(ajv);
  ajv.addSchema(contract, 'contract');
  const fits = (shape, value) => { const valid = ajv.getSchema(`contract#/$defs/${shape}`); assert(valid(value), shape + JSON.stringify(valid.errors)); };
  const first = interview();
  fits('change', first);
  const saved = (await host.post(first)).body;
  fits('saved', saved);
  const correction = { ...interview({ release: 'the one from Monday' }), action: 'correct', id: saved.id, reason: 'Misheard' };
  fits('change', correction);
  const { id } = (await host.post(correction)).body;
  const list = (await host.get()).body;
  assert.equal(list.observations[0].earlier.length, 1);
  fits('list', list);
  fits('choices', (await host.get('/choices')).body);
  fits('source', (await host.get('/source?id=' + encodeURIComponent(id))).body);
  fits('error', (await host.post(correction, { id: 'other' })).body);
});

test('the release is confirmed as a commit or a version, and otherwise said to be unconfirmed or not recorded', async () => {
  const names = { commit: project.commit.slice(0, 9), whole: project.commit, tag: '1.2.0', other: 'deadbeef1', word: 'the one from Monday', option: '--all', none: '' };
  for (const [seenBy, release] of Object.entries(names)) assert.equal((await host.post(interview({ seenBy, release }))).status, 200);
  const by = Object.fromEntries((await observations()).map((row) => [row.seenBy, row.release]));
  assert.equal(by.commit.state, 'commit');
  assert.equal(by.commit.key, by.whole.key);
  assert.equal(by.tag.state, 'version');
  for (const key of ['other', 'word', 'option']) { assert.equal(by[key].state, 'unconfirmed', key); assert.equal(by[key].name, names[key]); }
  assert.deepEqual(by.none, { name: null, state: 'unknown', key: null });
});

test('a project without git keeps observations and confirms no release', async () => {
  rmSync(join(project.root, '.git'), { recursive: true });
  await host.post(interview());
  assert.equal((await observations())[0].release.state, 'unconfirmed');
});

test('what was not said stays empty, and impossible values are refused in plain words', async () => {
  assert.equal((await host.post(interview({ expected: '', release: '', source: '' }))).status, 200);
  const [row] = await observations();
  assert.equal(row.expected, null);
  assert.equal(row.sourceName, null);
  const refused = [
    [{ happened: ' ' }, /Fill in what happened/], [{ seenBy: '' }, /Fill in who saw it/], [{ seenOn: '2026-02-30' }, /Fill in the date/],
    [{ seenOn: '2999-01-01' }, /not yet/], [{ feature: 'RD-99' }, /no feature RD-99/], [{ mark: 'x' }, /cannot be saved/],
    [{ source: 'docs/none.md' }, /source file/], [{ source: '../outside.md' }, /source file/], [{ source: '.env' }, /source file/],
    [{ checked: true }, /cannot be saved/],
  ];
  for (const [change, words] of refused) {
    const answer = await host.post(interview(change));
    assert.equal(answer.status, 400, JSON.stringify(change));
    assert.match(answer.body.error, words);
    assert(!answer.body.error.includes(project.root));
  }
  assert.equal((await observations()).length, 1);
});

test('a correction keeps the earlier text, may name another feature, and is refused on an old reading', async () => {
  await host.post(interview());
  const [first] = await observations();
  const correct = (id, more) => host.post({ ...interview(more), action: 'correct', id });
  assert.equal((await correct(first.id, { feature: 'RD-5', happened: 'The file had 24 rows', reason: 'Misheard the number' })).status, 200);
  const [now, ...rest] = await observations();
  assert.equal(rest.length, 0);
  assert.equal(now.feature, 'RD-5');
  assert.equal(now.happened, 'The file had 24 rows');
  assert.equal(now.earlier.length, 1);
  assert.equal(now.earlier[0].happened, 'The file had 240 rows and no heading');
  assert.equal(now.earlier[0].feature, 'RD-4');
  assert.equal(now.earlier[0].reason, 'Misheard the number');
  const stale = await correct(first.id, { happened: 'Another text' });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed since/);
  assert.equal((await correct('R-99', {})).status, 409);
  openRecord(project.dataDir, { id: 'D-1', kind: 'decision', title: 'Keep', by: 'test' });
  assert.equal((await correct('D-1', {})).status, 409);
  assert.equal(listRecords(project.dataDir, { kind: 'decision' })[0].state, 'open');
  assert.equal((await correct(now.id, { happened: 'The file had 25 rows' })).status, 200);
  assert.deepEqual((await observations())[0].earlier.map((row) => row.happened), ['The file had 24 rows', 'The file had 240 rows and no heading']);
});

test('sending the same again after a lost answer saves once, other text under the same mark is refused', async () => {
  const body = interview();
  assert.equal((await host.post(body)).status, 200);
  assert.equal((await host.post(body)).status, 200);
  assert.equal((await host.post({ ...body, happened: 'Something else' })).status, 409);
  const [first] = await observations();
  const correction = { ...interview({ happened: 'Corrected' }), action: 'correct', id: first.id };
  assert.equal((await host.post(correction)).status, 200);
  assert.equal((await host.post(correction)).status, 200);
  const rows = await observations();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].earlier.length, 1);
});

test('another project, a missing token and an unreadable store change nothing', async () => {
  assert.equal((await host.get('', 'other')).status, 409);
  assert.equal((await host.get('?root=/')).status, 400);
  assert.equal((await host.post(interview(), { id: 'other' })).status, 409);
  assert.equal((await host.post(interview(), { token: null })).status, 401);
  assert.equal(existsSync(join(project.dataDir, 'records.json')), false);
  assert.equal((await host.post(interview())).status, 200);
  writeFileSync(join(project.dataDir, 'records.json'), '{');
  assert.equal((await host.get()).status, 503);
  assert.equal((await host.post(interview())).status, 503);
  assert.equal(readFileSync(join(project.dataDir, 'records.json'), 'utf8'), '{');
  const server = readFileSync('server/index.js', 'utf8');
  assert.match(server, /if \(!remoteMode\) \{[^}]*attachProductObservation\(app\);[^}]*\}/);
});

test('the source is read through its observation, and a changed, removed or exchanged file is said', async () => {
  await host.post(interview());
  const [{ id }] = await observations();
  const source = () => host.get(`/source?id=${encodeURIComponent(id)}`);
  const first = await source();
  assert.equal(first.status, 200);
  assert.match(first.body.text, /expected one row/);
  assert.equal(first.body.changed, false);
  project.put(INTERVIEW, 'Another text');
  assert.equal((await source()).body.changed, true);
  rmSync(join(project.root, INTERVIEW));
  assert.equal((await source()).status, 404);
  symlinkSync(join(project.root, '.env'), join(project.root, INTERVIEW));
  assert.notEqual((await source()).status, 200);
  assert.equal((await host.get('/source?id=nothing')).status, 404);
});

test('features and files of this project are offered for the form', async () => {
  const { status, body } = await host.get('/choices');
  assert.equal(status, 200);
  assert.deepEqual(body.features.map((f) => [f.id, f.title]), [['RD-4', 'Export the open rows'], ['RD-5', 'Print the open rows']]);
  assert(body.files.includes(INTERVIEW));
});

test('an observation written without its fields shows what is unknown', async () => {
  openRecord(project.dataDir, { kind: 'observation', title: 'Old note', text: 'It was slow', by: 'test' });
  const [row] = await observations();
  assert.equal(row.happened, 'It was slow');
  for (const key of ['feature', 'seenBy', 'seenOn', 'expected', 'sourceName']) assert.equal(row[key], null, key);
  assert.equal(row.release.state, 'unknown');
});

function memory() {
  const calls = [];
  return { calls, client: {
    listItems: async () => ({ items: [] }),
    createItem: async (body) => { calls.push(['create', body]); return { id: `item-${calls.length}` }; },
    updateItem: async (id, body) => { calls.push(['update', id, body]); return {}; },
    supersedeLink: async (...ids) => { calls.push(['link', ...ids.slice(0, 2)]); },
  } };
}

test('without the SmartMemory consent nothing is queued', async () => {
  await host.post(interview());
  assert.deepEqual(readOutbox(project.dataDir), []);
  const { client, calls } = memory();
  await drainMirror(project.dataDir, { client });
  assert.deepEqual(calls, []);
});

test('with the consent decisions use, an observation goes the same way, as an event and never as a decision', async () => {
  host.close(); project.remove();
  project = observationProject('example', { smartmemory: { enabled: true, records_mirror: true, records_mirror_replacements: 'hold' } });
  host = await serve(project);
  await host.post(interview());
  const [{ id }] = await observations();
  const { client, calls } = memory();
  assert.equal((await drainMirror(project.dataDir, { client: { ...client, createItem: async () => { throw new Error('down'); } }, warn: () => {} })).left, 1);
  await drainMirror(project.dataDir, { client });
  assert.equal(calls.length, 1);
  const [, item] = calls[0];
  assert.equal(item.memoryType, 'episodic');
  assert.equal(item.metadata.record_kind, 'compose_record_observation');
  assert(!('compose_feature_code' in item.metadata)); // the roadmap mirror finds a feature's own item by that name
  for (const words of ['240 rows', 'One row for each open order', 'Warehouse planner', '2026-12-20', 'v1.2.0', 'RD-4', INTERVIEW]) assert(item.content.includes(words), words);
  await host.post({ ...interview({ happened: 'The file had 24 rows' }), action: 'correct', id });
  await drainMirror(project.dataDir, { client });
  assert.deepEqual(calls.slice(1).map(([kind]) => kind).sort(), ['create', 'link', 'update']);
  openRecord(project.dataDir, { id: 'D-1', kind: 'decision', title: 'Keep', by: 'test' });
  await drainMirror(project.dataDir, { client });
  assert.equal(calls.at(-1)[1].memoryType, 'decision');
});

test('an agent may neither write nor withdraw an observation on the command line', async () => {
  await host.post(interview());
  const [{ id }] = await observations();
  const as = (profile, ...argv) => run([...argv, '--root', project.root, '--by', 'agent'], { env: { COMPOSE_SESSION_PROFILE: profile } });
  const add = ['open', '--kind', 'observation', '--title', 'Made up', '--text', 'Made up', '--id', 'observation:made-up'];
  for (const argv of [add, ['void', id, '--why', 'gone']]) await assert.rejects(async () => as('implementer', ...argv), (error) => error.refused === true);
  const rows = await observations();
  assert.deepEqual(rows.map((row) => [row.id, row.withdrawn]), [[id, false]]);
  await run([...add, '--root', project.root, '--by', 'agent'], { env: {} });
  assert.equal((await observations()).length, 2, 'only the profile was in the way');
});
