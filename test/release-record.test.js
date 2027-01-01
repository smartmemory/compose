// COMP-ROOM-REVIEW B-RV and COMP-ROOM-ACCEPTANCE A11 (T6, T7, T9 to T13, G1, G2): one record for each exact version, with real
// Git, real npm packages and a real server. Expected answers: expected-A07 C16 and expected-A11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import express from 'express';
import { checkEvidenceRef, listRecords, readRecordsStore } from '../lib/records.js';
import { folderIdentity, packageFileIdentity } from '../lib/release-identity.js';
import { checkServer, handIn, recordHere, recordPackage } from '../lib/release-record.js';
import { readReleaseRecord } from '../lib/release-view.js';
import { readObservations } from '../lib/product-observation.js';
import { attachReleaseRecord, healthIdentity } from '../server/release-record.js';
import { answering, releaseProject } from './helpers/release-fixture.js';
import { dispatchWorkspace } from './helpers/work-dispatch-fixture.js';
import { listed } from './helpers/work-review-fixture.js';

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/release-record-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true }); addFormats(ajv); ajv.addSchema(contract);
const meets = (part, body) => { const check = ajv.getSchema(`${contract.$id}#/definitions/${part}`); assert.ok(check(body), JSON.stringify(check.errors)); return body; };
const NAMES = ['reviewed', 'checks', 'merged', 'packed', 'published', 'installed', 'served', 'deployed', 'read_back', 'rolled_back'];
const read = (root, running = null) => { const answer = readReleaseRecord(root, { running }); meets('record', { workspaceId: 'ws', ...answer }); return answer; };
const states = (version) => Object.fromEntries(version.steps.map((s) => [s.step, s.state]));
const step = (version, name) => version.steps.find((s) => s.step === name);
const minute = (n) => ({ now: new Date(Date.UTC(2026, 11, 24, 10, n)) });

test('G2: a package file, its installed copy and a second pack of the same commit are one version; a changed copy is not', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  assert.match(one.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(one.commit, p.run('git', ['rev-parse', 'HEAD']));
  assert.equal(one.uncommitted, false);
  assert.equal(existsSync(join(p.root, '.compose-release.json')), false, 'the stamp does not stay in the source folder');

  const place = join(p.dir, 'place'); mkdirSync(place); writeFileSync(join(place, 'package.json'), '{"private":true}');
  p.run('npm', ['install', '--offline', '--no-audit', '--no-fund', one.file.path], place);
  const copy = join(place, 'node_modules/@example/app'), installed = folderIdentity(copy);
  assert.deepEqual([installed.commit, installed.fingerprint, installed.source], [one.commit, one.fingerprint, 'package']);
  writeFileSync(join(copy, '.compose-supervisor.pid'), '{}');
  assert.equal(folderIdentity(copy).fingerprint, one.fingerprint, 'starting it writes a process file there and changes no version');
  writeFileSync(join(copy, 'index.js'), 'changed by hand');
  assert.notEqual(folderIdentity(copy).fingerprint, one.fingerprint);

  const same = p.version('two', '1.0.0');
  assert.equal(same.version, one.version);
  assert.notEqual(same.fingerprint, one.fingerprint, 'the same number, another build');
  writeFileSync(join(p.root, 'index.js'), 'not committed');
  assert.equal(folderIdentity(p.root).uncommitted, true);
  assert.equal(folderIdentity(p.root).fingerprint, null);
});

test('T6: packed, installed, served, deployed and read back are separate, and what nobody recorded says so', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  assert.deepEqual(read(p.root).packages, []);
  recordPackage(p.root, one);
  assert.equal(recordPackage(p.root, one).added, false, 'the same file is recorded once');
  let [version] = read(p.root).packages[0].versions;
  assert.deepEqual(states(version), Object.fromEntries(NAMES.map((n) => [n, n === 'packed' ? 'recorded' : 'not_recorded'])));
  assert.equal(step(version, 'packed').entries[0].receipt.fingerprint, one.fingerprint);
  assert.ok(!JSON.stringify(read(p.root)).includes(p.dir), 'no path leaves the store');

  p.land(one.commit);
  recordHere(p.root, 'installed', one, { by: 'compose init' });
  [version] = read(p.root).packages[0].versions;
  assert.equal(states(version).merged, 'recorded');
  assert.equal(step(version, 'merged').entries[0].at, null, 'Git does not say when');
  assert.deepEqual([states(version).installed, states(version).served, states(version).deployed], ['recorded', 'not_recorded', 'not_recorded']);
});

test('T7: a receipt for another commit, a merge receipt or no receipt never becomes a deployment', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0'), two = p.version('two', '1.1.0');
  p.land(two.commit); recordPackage(p.root, two);
  const give = (change) => handIn(p.root, { step: 'deployed', by: 'deployer', environment: 'app.example.test', commit: two.commit, ...change }, { evidenceStore: p.store });
  assert.throws(() => give({ ev: p.receipt(one.commit) }), new RegExp(`about commit ${one.commit.slice(0, 7)}, not ${two.commit.slice(0, 7)}`));
  assert.throws(() => give({ ev: 'ev:0000000000000000' }));
  assert.throws(() => give({ fingerprint: two.fingerprint, ev: p.receipt(two.commit) }), /does not name the package/);
  assert.throws(() => give({ environment: null }), /Say where/);
  assert.throws(() => give({ commit: 'f'.repeat(40) }), /no commit/);
  assert.equal(states(read(p.root).packages[0].versions[0]).deployed, 'not_recorded', 'a refusal leaves nothing');

  give({ note: 'said in the chat' });
  assert.equal(states(read(p.root).packages[0].versions[0]).deployed, 'claimed');
  give({ ev: p.receipt(two.commit) });
  const [version] = read(p.root).packages[0].versions, deployed = step(version, 'deployed');
  assert.equal(deployed.state, 'recorded');
  assert.deepEqual(deployed.entries.map((e) => [e.basis, e.about]).sort(), [['claim', 'commit'], ['evidence', 'commit']]);
  assert.equal(version.fingerprint, two.fingerprint);
});

test('T12: a deployment on this computer is not called one', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  handIn(p.root, { step: 'deployed', by: 'harness', environment: 'test', commit: one.commit, ev: p.receipt(one.commit, { command: 'curl http://127.0.0.1:4001/api/health' }) }, { evidenceStore: p.store });
  assert.equal(states(read(p.root).packages[0].versions[0]).deployed, 'only_here');
});

test('T9, T10, T13: a failed read back stays beside the good one, after a new start and after going back', async (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0'), two = p.version('two', '1.1.0');
  let running = one;
  const url = await answering(t, () => ({ ok: true, remote: false, running }));
  recordPackage(p.root, one, minute(0)); recordPackage(p.root, two, minute(1));
  recordHere(p.root, 'served', one, minute(2));
  assert.equal(read(p.root, one).packages[0].goBackTo, null, 'nothing earlier worked here');

  const failed = await checkServer(p.root, { url, fingerprint: two.fingerprint, ...minute(3) });
  assert.equal(failed.passed, false);
  assert.match(failed.note, new RegExp(one.commit.slice(0, 7)));
  running = two; recordHere(p.root, 'served', two, minute(4));
  assert.equal((await checkServer(p.root, { url, fingerprint: two.fingerprint.slice(0, 12), ...minute(5) })).passed, true);
  let answer = read(p.root, two), [candidate] = answer.packages[0].versions;
  assert.equal(candidate.running, true);
  assert.deepEqual([step(candidate, 'read_back').state, step(candidate, 'read_back').entries.map((e) => e.result)], ['recorded', ['passed', 'failed']]);
  assert.deepEqual([answer.packages[0].goBackTo.commit, answer.packages[0].goBackTo.packageFile], [one.commit, 'there']);
  rmSync(one.file.path);
  assert.equal(read(p.root, two).packages[0].goBackTo.packageFile, 'gone');

  assert.equal(recordHere(p.root, 'served', two, minute(6)).added, false, 'the same version again is no news');
  recordHere(p.root, 'served', one, minute(7));
  answer = read(p.root, one); [candidate] = answer.packages[0].versions;
  assert.deepEqual([candidate.commit, candidate.running, step(candidate, 'rolled_back').state], [two.commit, false, 'recorded']);
  assert.equal(step(candidate, 'rolled_back').entries[0].to.commit, one.commit);
  assert.deepEqual(step(candidate, 'read_back').entries.map((e) => e.result), ['passed', 'failed']);
  assert.equal(states(answer.packages[0].versions[1]).rolled_back, 'not_recorded');
  assert.equal(answer.packages[0].goBackTo, null, 'the version that was left is not offered');
});

test('A11-Nb: a check of an old version afterwards takes neither the place of the version in use nor of the candidate', (t) => {
  const p = releaseProject(t), old = p.commit('old'), good = p.commit('good', '1.1.0'), broken = p.commit('broken', '1.2.0');
  const saw = (step, commit, n) => handIn(p.root, { step, by: 'tester', environment: 'test', commit, ev: p.receipt(commit, { command: `curl https://app.example.test/${step}/${n}` }) }, { evidenceStore: p.store, ...minute(n) });
  const use = () => { const [{ inUse, candidate, versions }] = read(p.root).packages; const of = (id) => versions.find((v) => v.id === id)?.commit ?? null; return [of(inUse), of(candidate)]; };
  saw('served', good, 1);
  saw('served', broken, 2);
  assert.deepEqual(use(), [broken, broken]);
  saw('served', good, 3);
  assert.deepEqual(use(), [good, broken]);
  saw('read_back', old, 4);
  assert.deepEqual(use(), [good, null]);
  assert.notEqual(read(p.root).packages[0].goBackTo?.commit, good, 'the version in use is not the one to go back to');
});

test('a version that was only packed before is no going back, and a server that cannot be read is a failed check', async (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0'), two = p.version('two', '1.1.0');
  recordPackage(p.root, two, minute(0)); recordHere(p.root, 'served', one, minute(1)); recordHere(p.root, 'served', two, minute(2));
  assert.ok(read(p.root).packages[0].versions.every((v) => states(v).rolled_back === 'not_recorded'));
  const old = await answering(t, () => ({ ok: true, remote: true }));
  const { passed, note } = await checkServer(p.root, { url: old, fingerprint: two.fingerprint, environment: 'office' });
  assert.equal(passed, false); assert.match(note, /does not say which version/);
  await assert.rejects(checkServer(p.root, { url: 'file:///etc/hosts', fingerprint: two.fingerprint }), /http/);
});

test('a version found in place again after another one was only installed is noted once, at the first start (C13)', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0'), two = p.version('two', '1.1.0');
  recordHere(p.root, 'served', one, minute(1));
  recordHere(p.root, 'installed', two, minute(2));
  for (const n of [3, 4, 5]) recordHere(p.root, 'served', one, minute(n));
  const versions = read(p.root, one).packages[0].versions, of = (commit, name) => step(versions.find((v) => v.commit === commit), name).entries.length;
  assert.equal(of(two.commit, 'rolled_back'), 1, 'one going back, not one for each start');
  assert.equal(of(one.commit, 'served'), 2, 'and the return is on the version that is back');
});

test('a package of which nobody knows whether it holds other changes takes nothing of its commit either (C12)', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  p.land(one.commit);
  handIn(p.root, { step: 'deployed', by: 'deployer', environment: 'app.example.test', commit: one.commit }, { evidenceStore: p.store });
  recordPackage(p.root, { ...one, uncommitted: null });
  const { versions } = read(p.root).packages[0], packed = versions.find((v) => v.fingerprint);
  assert.deepEqual([packed.uncommitted, states(packed).merged, states(packed).deployed], [null, 'not_recorded', 'not_recorded']);
  assert.equal(states(versions.find((v) => !v.fingerprint)).deployed, 'claimed', 'what was noted for the commit stays readable');
});

test('A07-X5: the package of a project without the stamp names its commit when its files are those of the commit', (t) => {
  const p = releaseProject(t);
  p.commit('one');
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0', files: ['index.js', 'dist/'] }));
  p.run('git', ['add', '-A']); p.run('git', ['commit', '-q', '-m', 'plain']);
  const commit = p.run('git', ['rev-parse', 'HEAD']), to = join(p.dir, 'plain-1.0.0.tgz');
  const packed = () => { p.run('npm', ['pack', '--pack-destination', p.dir]); return packageFileIdentity(to, { project: p.root }); };
  const { commit: named, uncommitted } = packed();
  assert.deepEqual([named, uncommitted], [commit, false]);
  mkdirSync(join(p.root, 'dist')); writeFileSync(join(p.root, 'dist/out.js'), 'built');
  const built = packed();
  assert.deepEqual([built.commit, built.uncommitted], [commit, null], 'nobody knows what a built file was made from');
  writeFileSync(join(p.root, 'index.js'), 'changed');
  assert.equal(packed().commit, null, 'files of no commit name none');
});

test('an unstamped package cannot claim the checkout when a declared tracked file is missing', t => {
  const p = releaseProject(t);
  p.commit('one');
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0', files: ['index.js', 'lib/'] }));
  p.run('git', ['add', '-A']);
  p.run('git', ['commit', '-q', '-m', 'plain']);
  const stage = join(p.dir, 'package');
  mkdirSync(stage);
  for (const filename of ['index.js', 'package.json']) {
    writeFileSync(join(stage, filename), readFileSync(join(p.root, filename)));
  }
  const archive = join(p.dir, 'partial.tgz');
  p.run('tar', ['-czf', archive, '-C', p.dir, 'package']);
  const item = packageFileIdentity(archive, { project: p.root });
  assert.equal(item.commit, null);
  assert.equal(item.uncommitted, null);
});

test('C5-A11-1: a package of a later commit is not recorded as the commit the checkout stands on, and its commit is named once known', (t) => {
  const p = releaseProject(t);
  p.commit('one');
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0' }));
  p.run('git', ['add', '-A']); p.run('git', ['commit', '-q', '-m', 'plain']);
  const before = p.run('git', ['rev-parse', 'HEAD']);
  mkdirSync(join(p.root, 'more')); writeFileSync(join(p.root, 'more/export.js'), 'exports'); writeFileSync(join(p.root, 'export.test.js'), 'test');
  p.run('git', ['add', '-A']); p.run('git', ['commit', '-q', '-m', 'export']);
  const later = p.run('git', ['rev-parse', 'HEAD']);
  p.run('npm', ['pack', '--pack-destination', p.dir]);
  const identity = () => packageFileIdentity(join(p.dir, 'plain-1.0.0.tgz'), { project: p.root });
  p.run('git', ['checkout', '-q', before]);
  assert.equal(identity().commit, null, 'two files of the package are not in this commit, and nothing here says they were built');
  recordPackage(p.root, identity());
  assert.deepEqual(read(p.root).packages[0].versions.map((v) => v.commit), [null]);
  p.run('git', ['checkout', '-q', later]);
  assert.deepEqual([identity().commit, identity().uncommitted], [later, false]);
  recordPackage(p.root, identity());
  assert.deepEqual(read(p.root).packages[0].versions.map((v) => v.commit), [later], 'one package, one line');
});

test('a package made with uncommitted changes takes no review, check or merge of its commit', (t) => {
  const p = releaseProject(t), commit = p.commit('one'); p.land(commit);
  writeFileSync(join(p.root, 'index.js'), 'later');
  const file = p.pack();
  const out = spawnSync(process.execPath, ['bin/compose.js', 'release', 'packed', file], { encoding: 'utf8', env: { ...p.env, COMPOSE_TARGET: p.root } });
  assert.equal(out.status, 0, out.stderr); assert.match(out.stdout, /changes its commit does not have/);
  const [version] = read(p.root).packages[0].versions;
  assert.deepEqual([version.commit, version.uncommitted, states(version).merged], [commit, true, 'not_recorded']);
});

test('reviews, checks and the landing come from the work journal, each for its own commit', async (t) => {
  const w = dispatchWorkspace(t, { filed: ['RD-4'] });
  const proposed = w.propose(w.A);
  w.review(proposed, w.A, { report: w.report('open'), verdict: 'findings', findings: listed({ id: 'M1', severity: 'MEDIUM' }) });
  w.system();
  const identity = { package: 'client', version: '1.0.0', commit: w.A.client, uncommitted: false, fingerprint: 'a'.repeat(64) };
  recordHere(w.root, 'installed', identity);
  let [version] = read(w.root).packages[0].versions;
  assert.equal(states(version).reviewed, 'failed');
  assert.match(step(version, 'reviewed').entries[0].note, /1 open finding/);
  recordHere(w.root, 'installed', { ...identity, commit: w.client.base, fingerprint: 'b'.repeat(64) });
  version = read(w.root).packages[0].versions.find((v) => v.commit === w.client.base);
  assert.equal(states(version).reviewed, 'not_recorded', 'never the review of another commit');
});

test('the command records, refuses and lists, and a hand-made release record is refused', (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  p.land(one.commit);
  const cli = (...args) => spawnSync(process.execPath, ['bin/compose.js', 'release', ...args], { encoding: 'utf8', env: { ...p.env, COMPOSE_TARGET: p.root, COMPOSE_EVIDENCE_STORE: p.store, HOME: p.dir } });
  assert.equal(cli('packed', one.file.path).status, 0);
  assert.equal(cli('add', 'served', '--commit', one.commit, '--by', 'me').status, 1);
  assert.equal(cli('add', 'served', '--comit', one.commit).status, 2);
  assert.equal(cli('add', 'packed', '--commit', one.commit, '--by', 'me').status, 1);
  const log = join(p.dir, 'deploy.log'); writeFileSync(log, `live: ${one.commit}\n`);
  const receipt = { kind: 'command', command: 'ssh app.example.test version', output_line: `live: ${one.commit}`, log, at: new Date().toISOString(), by: 'deployer', sha: one.commit, repo: p.root };
  const add = cli('add', 'deployed', '--commit', one.commit, '--by', 'deployer', '--environment', 'app.example.test', '--receipt', JSON.stringify(receipt));
  assert.equal(add.status, 0, add.stderr);
  assert.equal(cli('add', 'deployed', '--commit', one.commit, '--by', 'x', '--environment', 'y', '--receipt', JSON.stringify({ ...receipt, output_line: 'live: not in the log' })).status, 1);
  const out = cli('list'); assert.match(out.stdout, /deployed +recorded/); assert.match(out.stdout, /read back +not recorded/); assert.match(out.stdout, /Go back to: not known/);
  assert.equal(cli('add', 'checks', '--commit', one.commit, '--by', 'tester', '--environment', 'test machine', '--failed').status, 0);
  assert.match(cli('list').stdout, /checks +claimed FAILED, no receipt/);
  const hand = spawnSync(process.execPath, ['lib/records-cli.js', 'open', '--kind', 'release', '--title', 'x', '--by', 'me', '--root', p.root], { encoding: 'utf8', env: { ...p.env, COMPOSE_SESSION_PROFILE: 'orchestrator' } });
  assert.notEqual(hand.status, 0); assert.match(hand.stderr + hand.stdout, /compose release/);
  const valid = ajv.compile(JSON.parse(readFileSync('contracts/records.schema.json', 'utf8')));
  assert.ok(valid(readRecordsStore(join(p.root, '.compose/data'))), JSON.stringify(valid.errors));
});

test('a key in a command, its answer or a note is in no store and no output, and the receipt still holds', (t) => {
  const KEY = 'made1up2value3for4this5test', p = releaseProject(t), one = p.version('one', '1.0.0');
  p.land(one.commit);
  const cli = (...args) => spawnSync(process.execPath, ['bin/compose.js', 'release', ...args], { encoding: 'utf8', env: { ...p.env, COMPOSE_TARGET: p.root, COMPOSE_EVIDENCE_STORE: p.store, HOME: p.dir } });
  const line = JSON.stringify({ token: KEY, commit: one.commit }), log = join(p.dir, 'deploy.log'); writeFileSync(log, line + '\n');
  const receipt = { kind: 'command', command: `curl -H "Authorization: Bearer ${KEY}" https://app.example.test/version`, output_line: line, log, at: new Date().toISOString(), by: 'deployer', sha: one.commit, repo: p.root };
  const add = (more) => cli('add', 'deployed', '--commit', one.commit, '--by', 'deployer', '--environment', `https://name:${KEY}@app.example.test`, '--note', `with --token ${KEY}`, '--receipt', JSON.stringify({ ...receipt, ...more }));
  const added = add(), wrong = add({ output_line: line + ' not there' });
  assert.equal(added.status, 0, added.stderr);
  assert.equal(wrong.status, 1);
  const stores = [readFileSync(p.store, 'utf8'), JSON.stringify(readRecordsStore(join(p.root, '.compose/data')))];
  const answers = [added, wrong, cli('list'), cli('list', '--json')].map((r) => r.stdout + r.stderr);
  for (const [i, text] of [...stores, ...answers].entries()) assert.ok(!text.includes(KEY), `the key is in text ${i}`);
  const [entry] = step(read(p.root).packages[0].versions[0], 'deployed').entries;
  assert.equal(entry.basis, 'evidence');
  assert.match(stores[1], new RegExp(one.commit), 'the commit stays readable');
  const { id, evidence } = JSON.parse(stores[0].trim().split('\n')[0]);
  assert.match(evidence.output_line, /\*\*\*/);
  assert.match(checkEvidenceRef(id, { store: p.store }).check, /^rechecked command/, 'the masked line is still found in its log');
});

test('an observation about a packaged version is confirmed by its release record', async (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0');
  recordPackage(p.root, one); p.commit('two', '2.0.0');
  const { saveObservation } = await import('../lib/product-observation.js');
  assert.equal(typeof saveObservation, 'function');
  const { openRecord } = await import('../lib/records.js');
  openRecord(join(p.root, '.compose/data'), { id: 'obs-1', kind: 'observation', title: 'seen', by: 'me', why: 'test', data: { release: 'v1.0.0' } });
  assert.equal((await readObservations(p.root))[0].release.state, 'version');
});

async function host(t, root, options) {
  const app = express();
  app.use((req, _res, next) => { req.workspace = { id: 'ws', root }; next(); });
  attachReleaseRecord(app, options);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return (id = 'ws') => fetch(`http://127.0.0.1:${server.address().port}/api/release-record`, { headers: { 'X-Compose-Workspace-Id': id } });
}

test('the route answers this project only, says when it cannot read, and is absent for a remote client', async (t) => {
  const p = releaseProject(t), one = p.version('one', '1.0.0'), identity = () => one;
  recordHere(p.root, 'served', one);
  const get = await host(t, p.root, { identity });
  const res = await get();
  assert.equal(res.status, 200); assert.match(res.headers.get('cache-control'), /no-store/);
  const body = meets('record', await res.json());
  assert.equal(body.packages[0].versions[0].running, true);
  assert.deepEqual([body.running.version, body.running.commit, body.running.fingerprint], [one.version, one.commit, one.fingerprint]);
  assert.equal((await get('other')).status, 409);
  assert.equal(listRecords(join(p.root, '.compose/data')).length, 1, 'reading writes nothing');
  writeFileSync(join(p.root, '.compose/data/records.json'), '{ broken');
  t.mock.method(console, 'warn', () => {});
  const bad = await get(); assert.equal(bad.status, 503); assert.equal((await bad.json()).unavailable, true);
  assert.equal((await (await host(t, p.root, { identity, remote: true }))()).status, 404);
  meets('health', { ok: true, remote: false, ...healthIdentity(false, identity) });
  assert.deepEqual(healthIdentity(true, identity), {});
});
