/**
 * A11 F1: a saved file that is there but cannot be read is never written over.
 * Settings refuse the change and say why; the small stores put the damaged file aside first.
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { SettingsStore } from '../server/settings-store.js';
import { attachSettingsRoutes } from '../server/settings-routes.js';
import { persistSession } from '../server/session-store.js';
import { attachGraphLayoutRoutes } from '../server/graph-layout-routes.js';
import { attachPipelineChatRoutes } from '../server/pipeline-chat-routes.js';
import { createNotifyStateStore } from '../server/notify-state-routes.js';
import { withProjectContext } from '../server/project-root.js';

const CONTRACT = { phases: [{ id: 'prd', defaultPolicy: 'skip' }], iterationDefaults: { review: {}, coverage: {} } };
const CUT = '{"policies":{"prd":"gate"},"capabilities":{"enforcement":"block"},"ui":{"theme":"da';
const cleanups = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()(); });

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'damaged-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function serve(attach, before = (_q, _s, next) => next()) {
  const app = express();
  app.use(express.json());
  app.use(before);
  attach(app);
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  cleanups.push(() => new Promise((done) => server.close(done)));
  return (path, method = 'GET', body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
/** The damaged text is still on disk, in a file of its own beside `name`. */
function keptBeside(dir, name, text) {
  const kept = readdirSync(dir).filter((f) => f.startsWith(`${name}.damaged-`));
  assert.equal(kept.length, 1, `one kept copy of ${name}, found: ${readdirSync(dir)}`);
  assert.equal(readFileSync(join(dir, kept[0]), 'utf-8'), text);
}

test('settings: a damaged file is kept, the answer says so, and a change is refused', async () => {
  const dir = folder(), file = join(dir, 'settings.json');
  writeFileSync(file, CUT);
  const sent = [];
  const call = await serve((app) => attachSettingsRoutes(app, { settingsStore: new SettingsStore(dir, CONTRACT), broadcastMessage: (m) => sent.push(m) }));
  const seen = await (await call('/api/settings')).json();
  assert.match(seen.unreadable, /cannot be read.*Repair it or move it away/s);
  assert.ok(!seen.unreadable.includes(dir), 'no path on the page');
  for (const [path, method, body] of [['/api/settings', 'PATCH', { ui: { theme: 'light' } }], ['/api/settings/reset', 'POST', {}], ['/api/settings/reset', 'POST', { section: 'ui' }]]) {
    const answer = await call(path, method, body);
    assert.equal(answer.status, 409);
    assert.equal((await answer.json()).error, seen.unreadable);
    assert.equal(readFileSync(file, 'utf-8'), CUT);
  }
  assert.equal(sent.length, 3, 'open pages are told');
  for (const m of sent) assert.equal(m.settings.unreadable, seen.unreadable);
});

test('settings: a file that breaks while Compose runs is named on the page, and its repair is not saved over', async () => {
  const dir = folder(), file = join(dir, 'settings.json');
  writeFileSync(file, '{"policies":{"prd":"gate"}}');
  const store = new SettingsStore(dir, CONTRACT);
  const call = await serve((app) => attachSettingsRoutes(app, { settingsStore: store, broadcastMessage: () => {} }));
  assert.equal((await (await call('/api/settings')).json()).unreadable, undefined);

  writeFileSync(file, CUT);
  const seen = await (await call('/api/settings')).json();
  assert.match(seen.unreadable, /cannot be read any more.*goes on with the settings it read before/s);
  assert.equal(seen.policies.prd, 'gate', 'the value read before, as the sentence says');
  assert.equal((await call('/api/settings', 'PATCH', { ui: { theme: 'light' } })).status, 409);
  assert.equal(readFileSync(file, 'utf-8'), CUT);

  writeFileSync(file, '{"policies":{"prd":"flag"},"models":{"summarizer":"made-up"}}');
  assert.equal((await (await call('/api/settings')).json()).policies.prd, 'flag');
  assert.equal((await call('/api/settings', 'PATCH', { ui: { theme: 'light' } })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf-8')), { policies: { prd: 'flag' }, models: { summarizer: 'made-up' }, ui: { theme: 'light' } });
});

test('settings: a repaired file is used without a restart, a removed one is a fresh start', () => {
  const dir = folder(), file = join(dir, 'settings.json');
  writeFileSync(file, CUT);
  const store = new SettingsStore(dir, CONTRACT);
  writeFileSync(file, '{"policies":{"prd":"gate"}}');
  assert.equal(store.update({ ui: { theme: 'light' } }).policies.prd, 'gate');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf-8')), { policies: { prd: 'gate' }, ui: { theme: 'light' } });

  writeFileSync(file, '[]');
  assert.throws(() => store.update({ ui: { theme: 'dark' } }), { code: 'SETTINGS_UNREADABLE' });
  assert.equal(readFileSync(file, 'utf-8'), '[]', 'damaged while running: kept too');

  const other = new SettingsStore(dir, CONTRACT);
  unlinkSync(file);
  assert.equal(other.get().unreadable, undefined);
  assert.equal(other.update({ ui: { theme: 'dark' } }).ui.theme, 'dark');
});

test('settings: a missing file stays the ordinary default', () => {
  assert.equal(new SettingsStore(folder(), CONTRACT).get().unreadable, undefined);
});

test('finished sessions: a damaged history and one of the wrong shape are kept', () => {
  for (const text of ['[{"id":"old"', '{"id":"old"}']) {
    const dir = folder(), file = join(dir, 'sessions.json');
    writeFileSync(file, text);
    persistSession({ id: 'new' }, file);
    keptBeside(dir, 'sessions.json', text);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf-8')), [{ id: 'new' }]);
  }
});

test('graph places: moving a node keeps a damaged file', async () => {
  const root = folder();
  const binding = { targetRoot: root, dataDir: root };
  const call = await serve(attachGraphLayoutRoutes, (_q, _s, next) => withProjectContext(binding, next));
  writeFileSync(join(root, 'graph-layout.json'), '{"positions":{"a":{"x":1');
  assert.equal((await call('/api/graph/layout', 'POST', { positions: { b: { x: 1, y: 2 } } })).status, 200);
  keptBeside(root, 'graph-layout.json', '{"positions":{"a":{"x":1');
});

test('pipeline chat: clearing one chat keeps a damaged file with all of them', async () => {
  const dir = folder();
  const call = await serve((app) => attachPipelineChatRoutes(app, { getDataDir: () => dir, getProjectRoot: () => dir }));
  writeFileSync(join(dir, 'pipeline-chat-sessions.json'), '{"a.stratum.yaml":{');
  assert.equal((await call('/api/pipeline/chat?file=b.stratum.yaml', 'DELETE')).status, 200);
  keptBeside(dir, 'pipeline-chat-sessions.json', '{"a.stratum.yaml":{');
});

test('notices: dismissing one keeps a damaged file', () => {
  const dir = folder(), file = join(dir, 'notify-state.json');
  writeFileSync(file, '{not json');
  const store = createNotifyStateStore({ file, warn: () => {} });
  assert.equal(store.apply({ key: 'disk', action: 'ack' }).ok, true);
  keptBeside(dir, 'notify-state.json', '{not json');
});
