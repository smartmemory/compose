// not tree-wide: every tar here packs or unpacks a package in the temporary workspace of the test
// T03 uses real filings, a Stratum decision, a local Git landing and an offline npm archive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { bundleIdForRules } from '@smartmemory/stratum/dist/policy/bundle.js';
import { packageEvaluator } from '../lib/work-execution-policy.js';
import { readBlob } from '../lib/work-execution-targets.js';
import { digest } from '../lib/work-contracts.js';
import { runRelease } from '../lib/release-cli.js';
import { packageFileIdentity } from '../lib/release-identity.js';
import { otherReleaseFiles, verifiedReleaseItems } from '../lib/release-items.js';
import { readReleaseRecord } from '../lib/release-view.js';
import { dispatchWorkspace } from './helpers/work-dispatch-fixture.js';
import { code, landedWork, pack, withdrawApproval } from './helpers/release-archive.js';

const entry = v => v.steps.find(s => s.step === 'packed').entries[0];
const read = w => readReleaseRecord(w.root, { workspace: w.name });
const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/release-record-contract.json'));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });
addFormats(ajv);
ajv.addSchema(contract);

// Read the persisted record back through the same projection and schema the local route uses.
async function record(w, file) {
  const messages = [];
  const out = msg => messages.push(msg);
  assert.equal(await runRelease(w.root, ['packed', file], { out, err: out }), 0, messages.join('\n'));
  const answer = read(w);
  const valid = ajv.getSchema(contract.$id + '#/definitions/record');
  assert.ok(valid({ workspaceId: w.name, ...answer }), JSON.stringify(valid.errors));
  const actual = packageFileIdentity(file);
  const version = answer.packages[0].versions.find(v => v.fingerprint === actual.fingerprint);
  assert.equal(entry(version).receipt.checksum, digest(readFileSync(file)));
  return version;
}

test('T03 qualifies a reviewed landed item by its original filing, actual changed bytes and exact package', async t => {
  const w = await landedWork(t);
  const feature = join(w.root, 'docs/features', code, 'feature.json');
  const revision = digest(readFileSync(feature));
  const other = join(w.root, 'other/docs/features', code);
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'feature.json'), JSON.stringify({ code, description: 'another project' }));
  writeFileSync(feature, JSON.stringify({ code, description: 'edited after filing' }));
  const file = pack(w, 'actual');
  const version = await record(w, file);
  const receipt = entry(version).receipt;
  assert.ok(receipt.itemization, 'verified archive should name the filed work');
  const rows = verifiedReleaseItems(version, w.name);
  assert.deepEqual(rows, [{ workspace: 'ws', project: 'app', feature: code, revision, work: 'ship-1', workVersion: 1,
    repository: 'client', reviewed: w.A.client, landed: w.A.client, commit: version.commit, fingerprint: version.fingerprint,
    checksum: digest(readFileSync(file)), version: '1.0.0', parts: { verified: 1, total: 1 } }]);
  assert.deepEqual(verifiedReleaseItems(version, 'other'), []);
  assert.deepEqual(verifiedReleaseItems(version, null), []);
  assert.deepEqual(verifiedReleaseItems({ ...version, uncommitted: null }, w.name), []);
  const changed = structuredClone(version);
  entry(changed).receipt.checksum = 'd'.repeat(64);
  assert.deepEqual(verifiedReleaseItems(changed, w.name), []);
  const legacy = structuredClone(version);
  delete entry(legacy).receipt.itemization;
  assert.deepEqual(verifiedReleaseItems(legacy, w.name), []);
  const claimed = structuredClone(version);
  entry(claimed).basis = 'claim';
  assert.deepEqual(verifiedReleaseItems(claimed, w.name), []);
  const older = structuredClone(version);
  delete entry(older).receipt.itemization.others;
  assert.deepEqual([verifiedReleaseItems(older, w.name), otherReleaseFiles(older, w.name)], [rows, null], 'never looked at is not none');
  assert.deepEqual(await record(w, file), version, 'a replay does not append a second proof');
  const store = join(w.root, '.compose/data/records.json');
  const saved = JSON.parse(readFileSync(store));
  const packed = saved.records.find(r => r.id === version.id).data.entries.find(e => e.step === 'packed');
  packed.receipt.itemization.items[0].revision = digest('a changed filing');
  writeFileSync(store, JSON.stringify(saved));
  assert.deepEqual(verifiedReleaseItems(read(w).packages[0].versions[0], w.name), [],
    'a stored list that no longer agrees with its recorded digest cannot establish inclusion');
});

// Keep the stamp and package metadata intact while replacing the payload of a real archive.
function repack(w, file, folder, content) {
  const cwd = join(w.parent, folder);
  mkdirSync(cwd);
  const options = { cwd, env: { ...process.env, COPYFILE_DISABLE: '1' } };
  execFileSync('tar', ['-xzf', file], options);
  writeFileSync(join(cwd, 'package/c.txt'), content);
  execFileSync('tar', ['-czf', 'changed.tgz', 'package'], options);
  return join(cwd, 'changed.tgz');
}

test('T03 same version cannot carry proof across an omitted change or a later revert', async t => {
  const w = await landedWork(t);
  const original = pack(w, 'included');
  const actual = await record(w, original);
  assert.ok(entry(actual).receipt.itemization);
  const changed = await record(w, repack(w, original, 'altered', 'different payload'));
  assert.equal(changed.commit, actual.commit);
  assert.notEqual(changed.fingerprint, actual.fingerprint);
  assert.deepEqual(verifiedReleaseItems(changed, w.name), []);
  const omitted = await record(w, pack(w, 'omitted', ['a.txt']));
  assert.deepEqual(verifiedReleaseItems(omitted, w.name), []);
  assert.ok(!entry(omitted).receipt.itemization);
  const moved = structuredClone(omitted);
  entry(moved).receipt.itemization = entry(actual).receipt.itemization;
  assert.deepEqual(verifiedReleaseItems(moved, w.name), []);
  w.git(w.client.path, 'revert', '--no-edit', w.A.client);
  const after = pack(w, 'reverted', ['a.txt', 'c.txt']);
  const reverted = await record(w, repack(w, after, 'stale-output', 'client A\n'));
  assert.equal(w.git(w.client.path, 'merge-base', w.A.client, reverted.commit), w.A.client);
  assert.deepEqual(verifiedReleaseItems(reverted, w.name), []);
  assert.equal(read(w).packages[0].versions.flatMap(v => verifiedReleaseItems(v, w.name)).length, 1);
});

test('release proof reads the original binary bytes and untrimmed whitespace from a full blob id', t => {
  const w = dispatchWorkspace(t);
  const bytes = Buffer.from([32, 0, 0xff, 0xfe, 9, 13, 10]);
  writeFileSync(join(w.client.path, 'raw.bin'), bytes);
  const oid = w.git(w.client.path, 'hash-object', '-w', 'raw.bin');
  assert.deepEqual(readBlob(w.client.path, oid), bytes);
  for (const invalid of [oid.slice(0, 12), 'main:raw.bin', 'HEAD', null]) {
    assert.throws(() => readBlob(w.client.path, invalid), /full Git object id/);
  }
});

test('a stamped package with an added or altered unreviewed file cannot certify a change', async t => {
  const w = await landedWork(t);
  const source = pack(w, 'original', ['c.txt', 'a.txt']);
  const clean = await record(w, source);
  assert.equal(verifiedReleaseItems(clean, w.name).length, 1);
  const dir = join(w.parent, 'changed-package');
  mkdirSync(dir);
  for (const [i, name] of ['a.txt', 'extra.js'].entries()) {
    execFileSync('tar', ['-xzf', source, '-C', dir]);
    // Start each case from a fresh tree of the same stamp. The reviewed file is untouched.
    const root = join(dir, 'package');
    writeFileSync(join(root, name), 'not in this build');
    const archive = join(dir, 'edition-' + i + '.tgz');
    execFileSync('tar', ['-czf', archive, '-C', dir, 'package']);
    const altered = await record(w, archive);
    assert.notEqual(altered.fingerprint, clean.fingerprint);
    assert.deepEqual(verifiedReleaseItems(altered, w.name), []);
    assert.ok(!entry(altered).receipt.itemization);
  }
});

// A second package of the repository, in its own folder and without a stamp. Its reviewed change has a source, a test and a note.
async function landedKit(t) {
  const evaluator = packageEvaluator();
  const bundle = { bundle_id: bundleIdForRules([]), workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z', selector: { status: ['active'] }, rules: [] };
  const w = dispatchWorkspace(t, { filed: [code], bundle, evaluator });
  w.git(w.client.path, 'reset', '-q', '--hard', w.client.base);
  mkdirSync(join(w.client.path, 'kit/src/parts'), { recursive: true });
  const put = (name, text) => writeFileSync(join(w.client.path, 'kit', name), text);
  put('package.json', JSON.stringify({ name: 'test-kit', version: '1.0.0', files: ['src/*.js', 'src/parts/**/*.{js,md}'] }));
  put('src/parts/kit.test.js', 'a test\n');
  put('src/parts/note.md', 'a note\n');
  w.git(w.client.path, 'add', 'kit');
  const target = { client: w.client.commit('kit/src/index.js', 'the kit\n') };
  w.build('worker', { client: [target.client] });
  const origin = w.propose(target);
  w.review(origin, target);
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'), { evaluator });
  w.wake();
  assert.equal(w.tip('client'), target.client);
  return w;
}

function packKit(w, name) {
  const folder = join(w.parent, name);
  mkdirSync(folder);
  const output = execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', folder],
    { cwd: join(w.client.path, 'kit'), encoding: 'utf8', env: { ...process.env, npm_config_cache: join(w.parent, 'cache'), npm_config_update_notifier: 'false' } });
  return join(folder, JSON.parse(output)[0].filename);
}

test('a package from a folder of a registered repository proves its change, and not without the test or the note of it', async t => {
  const w = await landedKit(t);
  const whole = await record(w, packKit(w, 'whole'));
  assert.equal(whole.commit, w.tip('client'));
  assert.deepEqual(verifiedReleaseItems(whole, w.name).map(i => [i.feature, i.repository, i.parts]), [[code, 'client', { verified: 1, total: 1 }]]);
  // What no listed review covers is said beside the change, and holds nothing back.
  assert.deepEqual(otherReleaseFiles(whole, w.name), { total: 0, names: [] });
  w.client.commit('kit/src/late.js', 'export const late = true;\n');
  const later = await record(w, packKit(w, 'later'));
  assert.equal(verifiedReleaseItems(later, w.name).length, 1);
  assert.deepEqual(otherReleaseFiles(later, w.name), { total: 1, names: ['src/late.js'] });
  assert.match(await listed(w), /proves .*\n +1 other file in this package, not covered by a review listed here: src\/late\.js/);
  // Built with a file its commit does not have: nobody can say where that came from.
  writeFileSync(join(w.client.path, 'kit/src/built.js'), 'generated\n');
  const built = await record(w, packKit(w, 'built'));
  assert.deepEqual([built.commit, verifiedReleaseItems(built, w.name)], [null, []]);
  rmSync(join(w.client.path, 'kit/src/built.js'));
  // Each of these matches its commit exactly and still lacks one file of the reviewed change.
  for (const [lacks, files] of [['test', ['src/*.js', 'src/parts/*.md']], ['note', ['src/*.js', 'src/parts/*.js']]]) {
    const commit = w.client.commit('kit/package.json', JSON.stringify({ name: 'test-kit', version: '1.0.0', files }));
    const short = await record(w, packKit(w, 'without-' + lacks));
    assert.equal(short.commit, commit);
    assert.deepEqual(verifiedReleaseItems(short, w.name), [], lacks);
  }
});

// The list command is read the way a person reads it.
async function listed(w) {
  const lines = [];
  const out = line => lines.push(line);
  assert.equal(await runRelease(w.root, ['list'], { out, err: out }), 0, lines.join('\n'));
  return lines.join('\n');
}

test('work of two repositories says how many of its parts this package verifies, and an older list says unknown', async t => {
  const w = await landedWork(t, { parts: 2 });
  const version = await record(w, pack(w, 'one-half'));
  assert.deepEqual(entry(version).receipt.itemization.items.map(i => i.parts), [{ verified: 1, total: 2 }]);
  assert.deepEqual(verifiedReleaseItems(version, w.name).map(i => [i.repository, i.parts]), [['client', { verified: 1, total: 2 }]]);
  assert.match(await listed(w), new RegExp(`proves ${code} · client .*1 of 2 parts verified`));
  const older = structuredClone(version);
  delete entry(older).receipt.itemization.items[0].parts;
  const valid = ajv.getSchema(contract.$id + '#/definitions/itemization');
  assert.ok(valid(entry(older).receipt.itemization), JSON.stringify(valid.errors));
  assert.deepEqual(verifiedReleaseItems(older, w.name).map(i => [i.feature, i.parts]), [[code, undefined]]);
  // Reading both an older receipt and a newer one of the same archive names the change once, with its parts.
  const both = structuredClone(version);
  both.steps.find(s => s.step === 'packed').entries.push(entry(older));
  assert.deepEqual(verifiedReleaseItems(both, w.name).map(i => i.parts), [{ verified: 1, total: 2 }]);
  const impossible = structuredClone(version);
  entry(impossible).receipt.itemization.items[0].parts = { verified: 3, total: 2 };
  assert.deepEqual(verifiedReleaseItems(impossible, w.name), []);
});

test('a later request for changes flags the approval on the current reading and leaves the receipt as it was', async t => {
  const w = await landedWork(t);
  const before = await record(w, pack(w, 'approved'));
  assert.deepEqual(before.approvals, [{ work: 'ship-1', workVersion: 1, state: 'standing' }]);
  assert.equal(verifiedReleaseItems(before, w.name)[0].approval, undefined);
  const store = join(w.root, '.compose/data/records.json'), saved = readFileSync(store, 'utf8');
  withdrawApproval(w);
  const [version] = read(w).packages[0].versions;
  assert.deepEqual(version.approvals, [{ work: 'ship-1', workVersion: 1, state: 'withdrawn' }]);
  assert.deepEqual(verifiedReleaseItems(version, w.name).map(i => [i.feature, i.approval]), [[code, 'withdrawn']],
    'the bytes are still in the package, so the change stays listed');
  assert.deepEqual(entry(version).receipt, entry(before).receipt);
  assert.equal(readFileSync(store, 'utf8'), saved);
  assert.match(await listed(w), new RegExp(`proves ${code} · client .*approval withdrawn`));
  const valid = ajv.getSchema(contract.$id + '#/definitions/record');
  assert.ok(valid({ workspaceId: w.name, ...read(w) }), JSON.stringify(valid.errors));
  w.review(w.origin, w.target);
  assert.equal(read(w).packages[0].versions[0].approvals[0].state, 'standing', 'the reviewer passed the same commits again');
});

test('an approval that can no longer be proved reads unknown, not standing', async t => {
  const w = await landedWork(t);
  await record(w, pack(w, 'approved'));
  for (const name of readdirSync(w.root).filter(n => /^report-\d+\.md$/.test(n))) writeFileSync(join(w.root, name), 'replaced');
  const [version] = read(w).packages[0].versions;
  assert.deepEqual(version.approvals.map(a => a.state), ['unknown']);
  assert.match(await listed(w), /approval cannot be checked now/);
});
