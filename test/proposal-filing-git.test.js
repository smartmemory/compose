// Verify the exact files that one filing contributes to the enrolled project.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { fixture, git } from './helpers/durable-roadmap.js';
import { roadmapService } from '../lib/roadmap-service.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { saveProposal } from '../lib/planning-proposals.js';
import { durability } from '../lib/roadmap-durability.js';

async function reviewed(t) {
  const { root, records, clone } = fixture(t);
  const graph = () => composedRoadmaps([{ id: 'sample', root }]);
  const target = { workspace: 'sample', project: 'sample', work: 'FIX-1' };
  const producer = { ...target, work: 'DATA-2' };
  const content = { name: 'Weekly plan', brief: 'Private text held in the project', workers: 2, machine: 1, target,
    items: [{ id: producer, title: 'Produce one file', needs: [] }],
    outputs: [{ name: 'Weekly file', producer, consumer: target, check: 'Private acceptance notes' }] };
  const saved = await saveProposal(root, { source: graph().revision, content, request: '53260158-9b5b-4acf-8de9-a846639dec81' },
    'planner', graph);
  const command = { workspace: 'sample', project: 'sample', code: target.work, operation: 'file-proposal',
    reason: 'Reviewed two items', request: 'test-approve', values: { proposal: saved.id }, revision: saved.revision };
  const preview = roadmapService(root, 'preview', command);
  const approved = { ...command, digest: preview.digest };
  writeFileSync(join(root, 'other'), 'Leave my unrelated file alone.');
  git(root, 'add', 'other');
  return { root, records, clone, approved };
}

test('an approved filing checkpoints the new work, existing consumer and receipt together, then replays in a clone', async t => {
  const { root, records, clone, approved } = await reviewed(t);
  const result = roadmapService(root, 'apply', approved);
  const event = '.compose/roadmap-changes/0000000001.json';
  assert.deepEqual(git(root, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n'),
    [event, records + '/DATA-2/feature.json', records + '/FIX-1/feature.json']);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'other');
  assert.doesNotMatch(git(root, 'show', 'HEAD:' + event), /Private text|Private acceptance/);
  assert.equal(result.receipt.count, 2);
  const restored = clone();
  assert.deepEqual(roadmapService(restored, 'apply', approved), result);
  assert.equal(git(restored, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(capture(restored).history.events.filter(e => e.operation === 'file-proposal').length, 2);
  assert.equal(git(restored, 'status', '--porcelain'), '');
});

for (const pending of [true, false]) {
  test('recovery preserves the original approval and unrelated staged work ' +
    (pending ? 'before receipt promotion' : 'after receipt promotion'), async t => {
    const { root, records, approved } = await reviewed(t);
    const lock = join(root, '.git/index.lock');
    writeFileSync(lock, '');
    assert.throws(() => roadmapService(root, 'apply', approved), /Git checkpoint/);
    unlinkSync(lock);
    const receipt = '.compose/roadmap-changes/0000000001.json';
    const saved = readFileSync(join(root, receipt), 'utf8');
    if (pending) renameSync(join(root, receipt), join(root, '.compose/roadmap-changes/pending.json'));
    renameSync(join(root, '.compose/data/records.json'), join(root, '.compose/data/saved'));
    const policy = JSON.parse(process.env.COMPOSE_ROADMAP_POLICY);
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...policy, projects: {} });
    assert.throws(() => durability(root, 'recover'), /denied/);
    assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '1');
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...policy, actor: 'another reviewer' });
    const answer = durability(root, 'recover');
    assert.equal(answer.head, git(root, 'rev-parse', 'HEAD'));
    assert.equal(answer.receipts, 1);
    assert.equal(git(root, 'show', 'HEAD:' + receipt), saved);
    assert.deepEqual(git(root, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n'),
      [receipt, records + '/DATA-2/feature.json', records + '/FIX-1/feature.json']);
    assert.equal(git(root, 'diff', '--cached', '--name-only'), 'other');
    assert.equal(durability(root, 'recover').head, answer.head);
    assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
  });
}
