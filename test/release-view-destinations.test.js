// COMP-V21-3: each release destination is read on its own. Real Git, real npm packages and receipts read back from disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import Ajv from 'ajv';
import express from 'express';
import { recordEvidence } from '../lib/evidence.js';
import { runRelease } from '../lib/release-cli.js';
import { checksOf } from '../lib/release-destinations.js';
import { checkServer, handIn, recordPackage } from '../lib/release-record.js';
import { readReleaseRecord } from '../lib/release-view.js';
import { attachReleaseRecord } from '../server/release-record.js';
import { publicationReceipt } from '../.github/release/registry.mjs';
import { answering, releaseProject } from './helpers/release-fixture.js';

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/release-record-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });
ajv.addSchema(contract);
const meetsRecord = ajv.getSchema(`${contract.$id}#/definitions/record`);

const minute = (n) => new Date(Date.UTC(2026, 11, 24, 10, n));
const versions = (root) => readReleaseRecord(root, { destinations: true }).packages[0].versions;
const pooled = (version, step) => version.steps.find((s) => s.step === step).state;
const there = (version, environment, step) => version.destinations.find((d) => d.environment === environment).steps.find((s) => s.step === step);
const brief = ({ state, attribution, failures }) => [state, attribution, failures];

/** One reading at a destination. The command writes its answer to a log on disk, and the receipt is checked against that file. */
function saw(p, v, n, { step = 'read_back', environment, failed = false, exact = true, check, to }) {
  const log = join(p.dir, `reading-${n}.log`), line = `${step} ${environment} commit ${v.commit} package ${v.fingerprint}${to ? ` back to ${to}` : ''}`;
  writeFileSync(log, line + '\n');
  const ev = recordEvidence({ kind: 'command', command: `curl https://${environment}.example.test/${n}`, output_line: line, log, at: minute(n).toISOString(),
    by: 'reader', sha: v.commit, repo: p.root }, { store: p.store }).id;
  return handIn(p.root, { step, by: 'reader', environment, failed, ev, check, to, commit: v.commit, ...(exact ? { fingerprint: v.fingerprint } : {}) },
    { evidenceStore: p.store, now: minute(n) });
}

function packaged(t, text = 'one') {
  const p = releaseProject(t), v = p.version(text, '2.1.0');
  recordPackage(p.root, v, { now: minute(0) });
  return { p, v };
}

test('a success at one destination does not cover a failure at another, and a retry keeps the failure', (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { environment: 'old', failed: true });
  saw(p, v, 2, { environment: 'current' });
  let [version] = versions(p.root);
  assert.equal(pooled(version, 'read_back'), 'failed');
  assert.deepEqual(brief(there(version, 'old', 'read_back')), ['failed', 'package', 1]);
  assert.deepEqual(brief(there(version, 'current', 'read_back')), ['recorded', 'package', 0]);
  saw(p, v, 3, { environment: 'old' });
  [version] = versions(p.root);
  assert.equal(there(version, 'old', 'read_back').entries[0].receipt.line, readFileSync(join(p.dir, 'reading-3.log'), 'utf8').trim());
  assert.equal(pooled(version, 'read_back'), 'recorded');
  assert.deepEqual(brief(there(version, 'old', 'read_back')), ['recorded', 'package', 1]);
  assert.deepEqual(there(version, 'old', 'read_back').entries.map((e) => e.result), ['passed', 'failed']);
});

test('a destination that was deployed and not read back, or only claimed, keeps the whole from reading as successful', (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { step: 'deployed', environment: 'old' });
  saw(p, v, 2, { step: 'deployed', environment: 'current' });
  saw(p, v, 3, { environment: 'current' });
  let [version] = versions(p.root);
  assert.deepEqual([pooled(version, 'deployed'), pooled(version, 'read_back')], ['recorded', 'not_recorded']);
  assert.deepEqual(brief(there(version, 'old', 'read_back')), ['not_recorded', 'missing', 0]);
  handIn(p.root, { step: 'read_back', by: 'somebody', environment: 'old', commit: v.commit }, { now: minute(4) });
  [version] = versions(p.root);
  assert.equal(pooled(version, 'read_back'), 'claimed');
  assert.deepEqual(brief(there(version, 'old', 'read_back')), ['claimed', 'missing', 0]);
});

test('a passing health check does not hide a failed sign-in, and each kind of check is retried on its own', async (t) => {
  const { p, v } = packaged(t);
  const url = await answering(t, () => ({ running: { version: v.version, commit: v.commit, uncommitted: false, fingerprint: v.fingerprint } }));
  const health = (n) => checkServer(p.root, { url, fingerprint: v.fingerprint, environment: 'app', now: minute(n) });
  const checks = () => Object.fromEntries(checksOf(versions(p.root)[0].destinations.find((d) => d.environment === 'app'), true).map((c) => [c.check, c.state]));
  saw(p, v, 1, { environment: 'app', failed: true, check: 'sign_in' });
  await health(2);
  assert.equal(pooled(versions(p.root)[0], 'read_back'), 'failed');
  assert.deepEqual(checks(), { health: 'recorded', sign_in: 'failed', workflow: 'not_recorded' });
  saw(p, v, 3, { environment: 'app', check: 'sign_in' });
  assert.equal(pooled(versions(p.root)[0], 'read_back'), 'recorded');
  // A failure of which nobody said the kind is not cleared by a health check either.
  saw(p, v, 4, { environment: 'app', failed: true });
  await health(5);
  assert.equal(pooled(versions(p.root)[0], 'read_back'), 'failed');
  assert.equal(checks().null, 'failed');
  assert.throws(() => handIn(p.root, { step: 'deployed', by: 'x', environment: 'app', check: 'health', commit: v.commit }), /kind of check/);
});

test('a check says nothing about a later deployment to the same place, and a failure stays open until it is tried again', async (t) => {
  const { p, v } = packaged(t);
  const app = () => versions(p.root)[0].destinations.find((d) => d.environment === 'app');
  const workflow = () => checksOf(app(), true).find((c) => c.check === 'workflow').state;
  saw(p, v, 1, { step: 'deployed', environment: 'app' });
  saw(p, v, 2, { environment: 'app', check: 'workflow' });
  assert.equal(workflow(), 'recorded');
  saw(p, v, 3, { step: 'deployed', environment: 'app' });
  assert.equal(workflow(), 'not_recorded', 'the pass is that of the deployment before');
  assert.equal(pooled(versions(p.root)[0], 'read_back'), 'not_recorded');
  const [old] = there(versions(p.root)[0], 'app', 'read_back').entries;
  assert.deepEqual([old.result, old.earlier, old.at], ['passed', true, minute(2).toISOString()], 'the old receipt is kept');
  const out = [];
  await runRelease(p.root, ['list', '--destinations'], { out: (l) => out.push(l) });
  assert.match(out.join('\n'), /read back +not checked since the latest deployment[^]*workflow passed before the latest deployment, not checked since/);
  saw(p, v, 4, { environment: 'app', check: 'workflow', failed: true });
  saw(p, v, 5, { step: 'deployed', environment: 'app' });
  assert.equal(workflow(), 'failed', 'another deployment repairs nothing by itself');
  saw(p, v, 6, { environment: 'app', check: 'workflow' });
  assert.equal(workflow(), 'recorded');
  assert.deepEqual(brief(there(versions(p.root)[0], 'app', 'read_back')), ['recorded', 'package', 1]);
  // At the same moment the order of the record decides: looked at and then deployed is before, deployed and then looked at is after.
  saw(p, v, 7, { environment: 'app', check: 'workflow' });
  saw(p, v, 7, { step: 'deployed', environment: 'app' });
  assert.equal(workflow(), 'not_recorded');
  saw(p, v, 7, { environment: 'app', check: 'workflow', failed: true });
  assert.equal(workflow(), 'failed');
  assert.deepEqual(there(versions(p.root)[0], 'app', 'read_back').entries.filter((e) => e.result === 'failed' && !e.earlier).length, 1, 'it followed the deployment');
  const answer = { workspaceId: 'ws', ...readReleaseRecord(p.root, { destinations: true }) };
  assert.equal(meetsRecord(answer), true, JSON.stringify(meetsRecord.errors));
});

test('going back names the exact build, and only a later check of the workflow there calls it restored', (t) => {
  const { p, v: one } = packaged(t), two = p.version('two', '2.1.0');
  recordPackage(p.root, two, { now: minute(1) });
  saw(p, one, 2, { step: 'deployed', environment: 'app' });
  saw(p, one, 3, { environment: 'app', check: 'workflow' });
  saw(p, two, 4, { step: 'deployed', environment: 'app' });
  assert.throws(() => saw(p, two, 5, { step: 'rolled_back', environment: 'app', to: two.fingerprint }), /another build/);
  saw(p, two, 5, { step: 'rolled_back', environment: 'app', to: one.fingerprint });
  const [group] = readReleaseRecord(p.root).packages;
  assert.equal(group.inUse, group.versions.find((v) => v.fingerprint === one.fingerprint).id, 'the restored build is in use, not the one that was left');
  const back = () => there(versions(p.root).find((v) => v.fingerprint === two.fingerprint), 'app', 'rolled_back').entries[0];
  const restored = () => pooled(versions(p.root).find((v) => v.fingerprint === one.fingerprint), 'read_back');
  assert.equal(restored(), 'not_recorded', 'put in place again by going back, and not looked at since');
  assert.deepEqual(back().to, { version: '2.1.0', commit: one.commit, fingerprint: one.fingerprint });
  assert.equal(back().recheck.state, 'missing', 'the check of before says nothing about now');
  saw(p, one, 6, { environment: 'app', check: 'health' });
  saw(p, one, 7, { environment: 'elsewhere', check: 'workflow' });
  saw(p, two, 8, { environment: 'app', check: 'workflow' });
  assert.equal(back().recheck.state, 'missing', 'neither a health check, another place nor another build');
  saw(p, one, 9, { environment: 'app', check: 'workflow' });
  assert.deepEqual(back().recheck, { state: 'passed', at: minute(9).toISOString() });
  saw(p, one, 10, { environment: 'app', check: 'sign_in', failed: true });
  assert.equal(back().recheck.state, 'failed');
  const answer = { workspaceId: 'ws', ...readReleaseRecord(p.root, { destinations: true }) };
  assert.equal(meetsRecord(answer), true, JSON.stringify(meetsRecord.errors));
});

test('only the exact archive that was downloaded from the registry is published, not another build of its version', (t) => {
  const { p, v: one } = packaged(t), two = p.version('two', '2.1.0');
  recordPackage(p.root, two, { now: minute(1) });
  const listing = { name: one.package, 'dist-tags': { latest: '2.0.0' }, versions: { '2.1.0': { version: '2.1.0', dist: { integrity: 'same' } } } };
  const wanted = { name: one.package, version: '2.1.0', latest: '2.0.0', tag: 'release-2-1-0', integrity: 'same', sha: one.file.sha256 };
  const line = 'Verified publication ' + JSON.stringify(publicationReceipt(wanted, listing, readFileSync(one.file.path)));
  const log = join(p.dir, 'publish.log');
  writeFileSync(log, line + '\n');
  const ev = recordEvidence({ kind: 'command', command: 'node publish.mjs', output_line: line, log, at: minute(2).toISOString(), by: 'workflow' }, { store: p.store }).id;
  const publish = (v, more = { ev }) => handIn(p.root, { step: 'published', by: 'workflow', fingerprint: v.fingerprint, ...more }, { evidenceStore: p.store, now: minute(3) });
  const state = (v) => pooled(versions(p.root).find((x) => x.fingerprint === v.fingerprint), 'published');
  assert.equal(state(one), 'not_recorded', 'packed is not published');
  publish(one);
  assert.throws(() => publish(two), /not about this archive/);
  assert.deepEqual([state(one), state(two)], ['recorded', 'not_recorded']);
  publish(two, {});
  assert.equal(state(two), 'claimed');
  assert.throws(() => handIn(p.root, { step: 'published', by: 'x', commit: one.commit }), /Name the package/);
});

test('evidence of the commit alone is told apart and does not clear a failure of the exact package', (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { environment: 'old', failed: true });
  saw(p, v, 2, { environment: 'old', exact: false });
  saw(p, v, 3, { environment: 'current', exact: false });
  const version = versions(p.root).find((x) => x.fingerprint);
  assert.deepEqual(brief(there(version, 'old', 'read_back')), ['failed', 'package', 1]);
  assert.deepEqual(brief(there(version, 'current', 'read_back')), ['recorded', 'commit', 0]);
  assert.equal(pooled(version, 'read_back'), 'failed');
});

test('a deployment on this computer beside a real one asks for no read back and hides none', (t) => {
  const { p, v } = packaged(t);
  handIn(p.root, { step: 'deployed', by: 'harness', environment: 'This computer', commit: v.commit,
    ev: p.receipt(v.commit, { command: 'curl http://127.0.0.1:1/version' }) }, { evidenceStore: p.store, now: minute(1) });
  saw(p, v, 2, { step: 'deployed', environment: 'current' });
  saw(p, v, 3, { environment: 'current' });
  const [version] = versions(p.root);
  assert.deepEqual([pooled(version, 'deployed'), pooled(version, 'read_back')], ['recorded', 'recorded']);
});

test('two packages of one version number and a changed revision keep their own readings', (t) => {
  const { p, v: first } = packaged(t);
  const second = p.version('two', '2.1.0');
  assert.equal(second.version, first.version);
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.notEqual(second.commit, first.commit);
  recordPackage(p.root, second, { now: minute(2) });
  saw(p, first, 3, { environment: 'old', failed: true });
  saw(p, second, 4, { environment: 'current' });
  const of = (v) => versions(p.root).find((x) => x.fingerprint === v.fingerprint);
  assert.deepEqual([first, second].map((v) => pooled(of(v), 'read_back')), ['failed', 'recorded']);
  assert.deepEqual(of(first).destinations.map((d) => d.environment), ['old']);
  assert.deepEqual(of(second).destinations.map((d) => d.environment), ['current']);
});

test('both answers meet the contract, and an unknown attribution does not', (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { environment: 'old', failed: true });
  saw(p, v, 2, { environment: 'current', exact: false });
  handIn(p.root, { step: 'served', by: 'somebody', environment: 'old', commit: v.commit }, { now: minute(3) });
  for (const destinations of [false, true]) {
    const answer = { workspaceId: 'ws', ...readReleaseRecord(p.root, { destinations }) };
    assert.equal(meetsRecord(answer), true, JSON.stringify(meetsRecord.errors));
  }
  const answer = { workspaceId: 'ws', ...readReleaseRecord(p.root, { destinations: true }) };
  answer.packages[0].versions[0].destinations[0].steps[0].attribution = 'version';
  assert.equal(meetsRecord(answer), false);
});

test('the command and the route give destinations only when asked, and say when the record is broken', async (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { environment: 'old', failed: true });
  saw(p, v, 2, { step: 'deployed', environment: 'current' });
  saw(p, v, 3, { step: 'served', environment: 'edge', exact: false });
  const list = async (...args) => {
    const out = [], err = [];
    const code = await runRelease(p.root, ['list', ...args], { out: (l) => out.push(l), err: (l) => err.push(l) });
    return { code, text: out.join('\n'), error: err.join('\n') };
  };
  const plain = (await list()).text, asked = (await list('--destinations')).text;
  assert.doesNotMatch(plain, /^ {4}at /m);
  for (const list of [plain, asked]) {
    assert.match(list, /^ {4}served +recorded, commit only/m);
    assert.doesNotMatch(list, /^ {4}packed +recorded, commit only/m);
  }
  assert.match(asked, /at old\n {6}read back +FAILED\n/);
  assert.match(asked, /at current\n {6}deployed +recorded\n {6}read back +not recorded/);
  assert.match(asked, /at edge\n {6}served +recorded, commit only/);
  assert.equal('destinations' in JSON.parse((await list('--json')).text)[0].versions[0], false);
  assert.equal(JSON.parse((await list('--json', '--destinations')).text)[0].versions[0].destinations.length, 3);

  const app = express();
  app.use((req, _res, next) => { req.workspace = { id: 'ws', root: p.root }; next(); });
  attachReleaseRecord(app, { identity: () => null });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = async (query) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/release-record${query}`, { headers: { 'X-Compose-Workspace-Id': 'ws' } });
    return { status: res.status, body: await res.json() };
  };
  for (const query of ['', '?destinations=0']) assert.equal('destinations' in (await get(query)).body.packages[0].versions[0], false);
  const full = await get('?destinations=1');
  assert.equal(full.body.packages[0].versions[0].destinations.length, 3);
  assert.equal(meetsRecord(full.body), true, JSON.stringify(meetsRecord.errors));

  writeFileSync(join(p.root, '.compose/data/records.json'), '{ broken');
  t.mock.method(console, 'warn', () => {});
  assert.equal((await get('?destinations=1')).status, 503);
  const broken = await list('--destinations');
  assert.equal(broken.code, 1);
  assert.equal(broken.text, '');
});

test('the default answer has no new field and reading changes no stored record', (t) => {
  const { p, v } = packaged(t);
  saw(p, v, 1, { environment: 'old' });
  const store = join(p.root, '.compose/data/records.json'), before = readFileSync(store, 'utf8');
  assert.equal('destinations' in readReleaseRecord(p.root).packages[0].versions[0], false);
  versions(p.root);
  assert.equal(readFileSync(store, 'utf8'), before);
});
