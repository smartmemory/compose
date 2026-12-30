// The proposal is a saved revision. Filing adds backlog work, never launch permission.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readProposal, saveProposal } from '../lib/planning-proposals.js';
import { recordsDataDir, withRecordsReadLock } from '../lib/records.js';
import { whileCurrent } from '../lib/roadmap-proposal.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { filing, filingProject, weekly } from './helpers/filing-project.js';

test('two project approvals file only their own changes, with one durable receipt each', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data'), app = filing(saved, 'app');
  const before = p.graph().revision;
  const first = p.preview(data);
  assert.deepEqual(first.target, weekly.target);
  assert.deepEqual(first.changes.map(row => row.code), ['READ-1']);
  assert.equal(first.changes[0].before, null);
  assert.equal(first.changes[0].after.commitment, 'backlog');
  assert.deepEqual(first.pending.sort(), ['app', 'data']);
  assert.deepEqual(p.events(), []);
  assert.equal(p.graph().revision, before);
  assert.throws(() => p.preview(app), /data.*READ-1/);
  assert.throws(() => p.apply(data, '0'.repeat(64)), /changed/i);
  assert.throws(() => p.apply(app, first.digest));
  const partial = p.apply(data, first.digest);
  assert.deepEqual(partial.pending, ['app']);
  assert.deepEqual(partial.receipt.target, weekly.target);
  assert.equal(partial.receipt.revision, saved.revision);
  assert.deepEqual(p.apply(data, first.digest), partial);
  assert.equal(p.read('data', 'READ-1').planningFactors.remainingMinutes, 35);
  assert.equal(p.read('data', 'READ-1').links[0].to_code, 'BASE-1');
  assert.equal(existsSync(p.file('app', 'CARD-1')), false);
  assert.equal(p.events().length, 1);
  const next = p.preview(app);
  assert.deepEqual(next.changes.map(row => row.code).sort(), ['CARD-1', 'SHOW-1']);
  assert.equal(next.changes.find(row => row.code === 'SHOW-1').before.priority, 'P1');
  const complete = p.apply(app, next.digest);
  assert.deepEqual(complete.pending, []);
  assert.deepEqual(p.apply(app, next.digest), complete);
  assert.deepEqual(p.apply(data, first.digest).receipt, partial.receipt);
  assert.deepEqual(p.preview(filing(saved, 'app')).receipt, complete.receipt);
  assert.equal(p.events().length, 2);
  assert.equal(p.read('app', 'CARD-1').links.length, 1);
  assert.equal(p.read('app', 'CARD-1').links[0].to_project, 'data');
  assert.deepEqual(p.read('app', 'SHOW-1').links.map(link => link.to_code), ['BASE-1', 'CARD-1']);
  assert.equal(p.read('app', 'SHOW-1').links[0].note, 'Keep me');
  assert.equal(p.read('app', 'SHOW-1').priority, 'P1');
  for (const row of p.graph().workspaces[0].rows) assert.equal(row.status, 'PLANNED');
  assert.equal(readProposal(p.root, saved.id, {}).current, saved.revision);
  assert.ok(p.events().every(event => event.operation === 'file-proposal' && event.actor === 'reviewer'));
});

// A request to read or change a different feature must not publish a receipt
// or remove a partially written feature on behalf of the reviewing project.
for (const partial of [false, true]) {
  test('an unrelated preview leaves an interrupted ' + (partial ? 'partial' : 'installed') + ' filing for its original approval', async t => {
    const p = filingProject(t);
    const saved = await p.save(weekly);
    const data = filing(saved, 'data'), app = filing(saved, 'app');
    p.apply(data, p.preview(data).digest);
    const { digest } = p.preview(app);
    p.apply(app, digest);
    const pending = join(p.root, '.compose/roadmap-changes/pending.json');
    const earlier = p.events()[1].changes.find(change => change.before !== null);
    renameSync(join(p.root, '.compose/roadmap-changes/0000000002.json'), pending);
    if (partial) writeFileSync(join(p.root, earlier.path), earlier.before);
    const prior = [pending, p.file('app', 'CARD-1'), p.file('app', 'SHOW-1')].map(path => [path, readFileSync(path)]);
    const other = { workspace: data.workspace, project: 'data', code: 'BASE-1', operation: 'edit',
      reason: 'Separate review', request: randomUUID(), values: { priority: 'P3' } };
    assert.throws(() => p.apply(app, '0'.repeat(64)), /exact approved request/i);
    assert.throws(() => p.preview(other), /exact approved request/i);
    assert.throws(() => p.apply(other, digest), /exact approved request/i);
    assert.throws(() => capture(p.root, { readOnly: false }), /exact approved request/i);
    for (const [path, snapshot] of prior) assert.deepEqual(readFileSync(path), snapshot);
    assert.equal(p.events().length, 1);
    assert.deepEqual(p.apply(app, digest).pending, []);
    assert.equal(p.events().length, 2);
  });
}

// Reconstruct the disk images on either side of the last write. The first
// project is already durable and must never be filed again.
for (const interruption of ['before creation', 'after creation', 'after both writes', 'independent edit']) {
  test('recover a proposal filing interrupted ' + interruption, async t => {
    const p = filingProject(t);
    const saved = await p.save(weekly);
    const data = filing(saved, 'data'), app = filing(saved, 'app');
    const original = p.apply(data, p.preview(data).digest).receipt;
    const review = p.preview(app);
    const result = p.apply(app, review.digest);
    const entry = p.events().at(-1);
    const pending = join(p.root, '.compose/roadmap-changes/pending.json');
    renameSync(join(p.root, '.compose/roadmap-changes/0000000002.json'), pending);
    const update = entry.changes.find(change => change.before !== null);
    const created = p.file('app', 'CARD-1');
    if (interruption !== 'after both writes') writeFileSync(join(p.root, update.path), update.before);
    if (interruption === 'before creation') unlinkSync(created);
    if (interruption === 'independent edit') {
      p.write('app', 'CARD-1', { description: 'Someone changed this' });
      const attempted = readFileSync(pending);
      assert.throws(() => p.apply(app, review.digest), /conflict/i);
      assert.equal(p.read('app', 'CARD-1').description, 'Someone changed this');
      assert.deepEqual(readFileSync(pending), attempted);
      assert.equal(p.events().length, 1);
      return;
    }
    const replay = p.apply(app, review.digest);
    assert.deepEqual(replay.pending, []);
    assert.equal(replay.receipt.count, 2);
    if (interruption === 'after both writes') assert.deepEqual(replay, result);
    assert.equal(p.events().length, 2);
    assert.equal(p.events()[0].checksum, original.checksum);
    assert.equal(existsSync(pending), false);
    assert.equal(p.read('app', 'CARD-1').description, 'Show the totals');
    assert.equal(p.read('app', 'SHOW-1').links.length, 2);
  });
}

test('a newer proposal, a stale roadmap and a project change each invalidate a reviewed write', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data');
  const { digest } = p.preview(data);
  assert.throws(() => p.apply({ ...data, code: 'BASE-1' }, digest), /changed/);
  assert.throws(() => p.preview({ ...data, values: { ...data.values, approved: true } }), /Unexpected/);
  assert.throws(() => p.preview({ ...data, project: 'third' }), /denied/);
  p.write('app', 'BASE-1', { status: 'PARKED' });
  assert.throws(() => p.apply(data, digest), /changed/);
  p.write('app', 'BASE-1');
  await saveProposal(p.root, { id: saved.id, of: saved.revision, action: 'set-aside', request: randomUUID() }, 'reviewer', p.graph);
  assert.throws(() => p.apply(data, digest), /changed/);
  assert.deepEqual(p.events(), []);
  assert.equal(existsSync(p.file('data', 'READ-1')), false);
});

test('first filing refuses a stale source even before any preview has been approved', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  p.write('app', 'BASE-1', { description: 'New information from another project' });
  assert.throws(() => p.preview(filing(saved, 'data')), /roadmap changed/i);
  assert.deepEqual(p.events(), []);
  assert.equal(existsSync(p.file('data', 'READ-1')), false);
});

test('a required output cannot silently strengthen an existing advisory link', async t => {
  const p = filingProject(t);
  const original = [{ kind: 'depends_on', to_code: 'BASE-1', strength: 'soft', note: 'Optional' }];
  p.write('app', 'SHOW-1', { links: original });
  const output = { producer: { ...weekly.target, work: 'BASE-1' }, consumer: weekly.target,
    name: 'Source data', check: 'A total is available.' };
  const saved = await p.save({ ...weekly, outputs: [...weekly.outputs, output] });
  // The conflict blocks the whole proposal before even its first project is filed.
  assert.throws(() => p.preview(filing(saved, 'data')), /conflicting link on SHOW-1/i);
  assert.deepEqual(p.read('app', 'SHOW-1').links, original);
  assert.deepEqual(p.events(), []);
});

test('filing waits for the proposal writer and rechecks the revision inside the lock', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const command = filing(saved, 'data');
  const { digest } = p.preview(command);
  const dir = recordsDataDir({ root: p.root });
  withRecordsReadLock(dir, () => {
    assert.throws(() => p.apply(command, digest), /records store is locked/);
    assert.equal(existsSync(p.file('data', 'READ-1')), false);
    assert.deepEqual(p.events(), []);
  });
  whileCurrent(p.root, command, () => assert.ok(existsSync(join(dir, 'records.lock'))));
  await saveProposal(p.root, { id: saved.id, of: saved.revision, action: 'set-aside',
    request: randomUUID() }, 'reviewer', p.graph);
  assert.throws(() => whileCurrent(p.root, command, () => assert.fail('stale commit')), /proposal or its target changed/i);
  assert.equal(existsSync(join(dir, 'records.lock')), false);
  assert.deepEqual(p.events(), []);
});

test('new work never overwrites a held or active consumer', async t => {
  const p = filingProject(t);
  for (const changed of [{ status: 'PARKED' }, { status: 'IN_PROGRESS' }, { commitment: 'active' }]) {
    p.write('app', 'SHOW-1', changed);
    const saved = await p.save(weekly);
    assert.throws(() => p.preview(filing(saved, 'data')), /Protect SHOW-1/);
    assert.deepEqual(p.events(), []);
  }
});

test('partial filing refuses drift and keeps the already recorded receipt', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data'), app = filing(saved, 'app');
  const { digest } = p.preview(data);
  const approved = p.apply(data, digest);
  const next = p.preview(app);
  p.write('data', 'READ-1', { status: 'PARKED' });
  assert.throws(() => p.apply(app, next.digest), /Previously filed work changed/);
  assert.deepEqual(p.apply(data, digest), approved);
  assert.equal(p.events().length, 1);
  assert.equal(p.read('data', 'READ-1').status, 'PARKED');
  assert.equal(existsSync(p.file('app', 'CARD-1')), false);
});

test('the same short code in two projects keeps its qualified links and the private checks stay local', async t => {
  const p = filingProject(t);
  const content = structuredClone(weekly);
  const other = content.items[1].id;
  other.work = 'CARD-1';
  content.items[0].needs = [other];
  content.outputs[0].producer = other;
  content.items[0].remainingMinutes = 0;
  const saved = await p.save(content);
  for (const project of ['data', 'app']) {
    const cmd = filing(saved, project);
    p.apply(cmd, p.preview(cmd).digest);
  }
  assert.deepEqual(p.read('app', 'CARD-1').links, [{ kind: 'depends_on', to_project: 'data', to_code: 'CARD-1' }]);
  assert.equal(p.read('app', 'CARD-1').planningFactors.remainingMinutes, 0);
  assert.equal(p.read('data', 'CARD-1').links[0].to_code, 'BASE-1');
  const text = JSON.stringify(p.events());
  for (const privateText of [content.brief, ...content.outputs.flatMap(row => [row.name, row.check])])
    assert.ok(!text.includes(privateText), privateText);
  assert.match(p.events()[1].source.outputDigest, /^[a-f0-9]{64}$/);
});

test('detect a circular filing order even when the individual work is acyclic', async t => {
  const p = filingProject(t);
  const content = structuredClone(weekly);
  const input = { workspace: 'test-filing', project: 'app', work: 'INPUT-1' };
  content.items[1].needs = [input];
  content.items.push({ id: input, title: 'Sample input', needs: [] });
  // The work is acyclic: INPUT-1, READ-1, CARD-1. A single batch per project is not.
  const saved = await p.save(content);
  for (const project of ['app', 'data']) assert.throws(() => p.preview(filing(saved, project)), /split.*proposal/i);
  assert.deepEqual(p.events(), []);
});

for (const [disposition, strength] of [['accepted', 'hard'], ['accepted', 'soft'], ['rejected', 'hard']]) {
  test('a ' + disposition + ' ' + strength + ' suggestion only contributes its reviewed link', async t => {
    const p = filingProject(t);
    p.write('app', 'OTHER-1');
    const initial = await p.save({ ...weekly, brief: 'SHOW-1 needs OTHER-1.', items: [], outputs: [] });
    const { selected } = readProposal(p.root, initial.id, {});
    assert.equal(selected.suggestions.length, 1);
    assert.throws(() => p.preview(filing(initial, 'app')), /No new work/);
    const saved = await saveProposal(p.root, { id: initial.id, source: selected.source, of: initial.revision,
      request: randomUUID(), content: selected.content, review: { key: selected.suggestions[0].key,
        disposition, strength, reason: 'This is the reviewed dependency' } }, 'planner', p.graph);
    const command = filing(saved, 'app');
    if (disposition === 'rejected') {
      assert.throws(() => p.preview(command), /No new work/);
      assert.deepEqual(p.events(), []);
      return;
    }
    const preview = p.preview(command);
    assert.deepEqual(preview.changes.map(row => row.code), ['SHOW-1']);
    p.apply(command, preview.digest);
    const links = p.read('app', 'SHOW-1').links;
    assert.equal(links.length, 2);
    assert.equal(links[0].note, 'Keep me');
    assert.equal(links[1].to_code, 'OTHER-1');
    assert.equal(links[1].strength ?? 'hard', strength);
    assert.throws(() => p.apply(filing(saved, 'app'), preview.digest), /conflict/);
    assert.equal(p.events().length, 1);
  });
}

test('a separate journal entry after the first owner holds the remainder without losing the first receipt', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data'), app = filing(saved, 'app');
  const first = p.apply(data, p.preview(data).digest);
  const second = p.preview(app);
  const change = { workspace: 'test-filing', project: 'app', operation: 'edit', request: randomUUID(),
    code: 'BASE-1', reason: 'Separate change', values: { priority: 'P3' } };
  p.apply(change, p.preview(change).digest);
  assert.throws(() => p.apply(app, second.digest), /changed after partial/);
  assert.deepEqual(p.preview(data), first);
  assert.equal(p.events().length, 2);
  assert.equal(existsSync(p.file('app', 'CARD-1')), false);
});

test('a composed parent or a changed writer binding never files on behalf of its child', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data');
  const before = p.preview(data);
  const membership = join(p.root, '.compose/roadmap.json');
  writeFileSync(membership, JSON.stringify({ workspaces: [{ id: 'another', links: ['data:READ-1'] }] }));
  assert.throws(() => p.apply(data, before.digest), /owning project/i);
  unlinkSync(membership);
  const changed = structuredClone(p.policy);
  delete changed.projects.data;
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(changed);
  assert.throws(() => p.apply(data, before.digest), /denied/);
  assert.deepEqual(p.events(), []);
});
