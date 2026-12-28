/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A05-N10, A05-N11): a design starts for an item of an enrolled roadmap, tied to the revision of
 * its record. The record is in the shared roadmap, not in a feature folder.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes } from '../server/design-routes.js';
import { itemNow } from '../server/item-now.js';
import { isKnownFeature } from '../lib/known-feature.js';
import { startedWords } from '../lib/design-version.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { hash } from '../lib/roadmap-journal.js';

const SHA = 'a'.repeat(64);
const RECORDS = '.compose/roadmaps/cut/records';
let enrolled, several, server, manager, root;
const write = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
};
const record = (dir, code, extra = {}) => write(join(dir, code, 'feature.json'), { code, description: 'Work ' + code, status: 'PLANNED', level: 'feature', links: [], ...extra });

before(async () => {
  enrolled = realpathSync(mkdtempSync(join(tmpdir(), 'design-enrolled-')));
  write(join(enrolled, '.compose/compose.json'), { workspaceId: 'desk', paths: { roadmap: 'docs/ROADMAP.md' } });
  const evidence = { source: 'docs/ROADMAP.md', rows: [], entries: [], changes: [], tasks: [], groups: [], claims: [], history: { events: [], invalid: 0, hasLog: false } };
  write(join(enrolled, '.compose/roadmaps', SHA, 'evidence.json'), evidence);
  write(join(enrolled, '.compose/roadmap-portfolio.json'), {
    version: 1,
    enrollment: { workspace: 'desk', project: 'report-desk', digest: SHA, revision: SHA, catalog: SHA, evidence: hash(evidence) },
    products: [{ id: 'report-desk', root: '.', projects: [{ id: 'report-desk', records: RECORDS, resources: [{ kind: 'folder', path: '.' }] }] }],
  });
  record(join(enrolled, RECORDS), 'RD-4');
  record(join(enrolled, RECORDS), 'RD-5', { aliases: ['OLD-5'] });

  // One roadmap over several projects, nothing enrolled: the records are in the folders of the projects.
  several = realpathSync(mkdtempSync(join(tmpdir(), 'design-several-')));
  write(join(several, '.compose/compose.json'), { workspaceId: 'all' });
  write(join(several, '.compose/roadmap-portfolio.json'), { version: 1, products: [{ id: 'app', root: 'app', projects: [
    { id: 'api', resources: [{ kind: 'folder', path: 'api' }] }, { id: 'engine', resources: [{ kind: 'folder', path: 'engine' }] }] }] });
  for (const project of ['api', 'engine']) {
    write(join(several, 'app', project, 'code.js'), '');
    record(join(several, 'app/docs/features', project), 'BASE-1');
  }
  record(join(several, 'app/docs/features/engine'), 'ONLY-1');

  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
});
after(async () => {
  server.closeAllConnections?.();
  await new Promise((done) => server.close(done));
  for (const dir of [enrolled, several]) rmSync(dir, { recursive: true, force: true });
});
const open = (dir) => { root = dir; manager = new DesignSessionManager(join(dir, 'data')); };
const start = async (featureCode) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/design/start`, {
    method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ scope: 'feature', featureCode }),
  });
  return { status: res.status, body: await res.json() };
};

test('N10: an item of the enrolled roadmap can be designed, also under an earlier name, an invented one cannot', async () => {
  open(enrolled);
  assert.deepEqual(capture(enrolled).data.features.map((row) => row.id).sort(), ['report-desk:RD-4', 'report-desk:RD-5']);
  for (const code of ['RD-4', 'OLD-5']) assert.equal((await start(code)).status, 200, code);
  for (const code of ['RD-99', 'RD', 'rd-4']) {
    const { status, body } = await start(code);
    assert.equal(status, 404, code);
    assert.match(body.error, new RegExp(`${code} is not a feature of this project`));
    assert.equal(manager.getSession('feature', code), null);
  }
});

test('N10: the long name of an item is answered with the short one to use', async () => {
  open(enrolled);
  const { status, body } = await start('report-desk:RD-4');
  assert.equal(status, 400);
  assert.match(body.error, /short code.*RD-4/);
});

test('N10: a roadmap over several projects: an item of one is known, a name two of them have is refused with both names', async () => {
  open(several);
  assert.equal(isKnownFeature(several, 'ONLY-1'), true);
  assert.equal((await start('ONLY-1')).status, 200);
  const { status, body } = await start('BASE-1');
  assert.equal(status, 409);
  assert.match(body.error, /more than one project: api, engine/);
  assert.equal(manager.getSession('feature', 'BASE-1'), null);
});

test('N11: the design names the revision of the record, the same one the item shows', async () => {
  for (const [dir, code] of [[enrolled, 'RD-5'], [several, 'ONLY-1']]) {
    rmSync(join(dir, 'data'), { recursive: true, force: true });
    open(dir);
    const { session } = (await start(code)).body;
    assert.match(session.startedFrom.record ?? '', /^[0-9a-f]{64}$/, code);
    assert.equal(session.startedFrom.record, itemNow(dir, { featureCode: code, lifecycle: { featureCode: code } }).version.record);
    assert.match(startedWords(session), new RegExp(`the record of ${code}, version ${session.startedFrom.record.slice(0, 6)}`));
  }
});

test('N10: an enrolled roadmap that cannot be read refuses nobody', () => {
  const broken = realpathSync(mkdtempSync(join(tmpdir(), 'design-unread-')));
  try {
    write(join(broken, '.compose/compose.json'), { workspaceId: 'desk' });
    write(join(broken, '.compose/roadmap-portfolio.json'), '{ cut off');
    assert.equal(isKnownFeature(broken, 'RD-4'), true);
  } finally { rmSync(broken, { recursive: true, force: true }); }
});

test('N10: an enrolled roadmap whose evidence is gone still knows its items, and only them', () => {
  rmSync(join(enrolled, '.compose/roadmaps', SHA), { recursive: true });
  assert.deepEqual(['RD-4', 'RD-99'].map((code) => isKnownFeature(enrolled, code)), [true, false]);
});
