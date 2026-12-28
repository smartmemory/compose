/** A build whose save was refused never reached its last steps. A later merge asks for them and never records them as done. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { git, put } from './helpers/build-work.js';
import { start } from './helpers/private-case.js';
import { integrateSaved } from '../lib/build-work/actions.js';
import { checkpoint, listWork, readWork } from '../lib/build-work/record.js';
import { recoverWorkspaces } from '../lib/build-work/recovery.js';

const GATE = `      - id: ship_gate
        after: [ship]
        gate:
          on_approve: null
          on_revise: null
          on_kill: null
`;
const STEP = `      - id: announce
        after: [ship]
        agent: claude
        do: "announce"
        out: PhaseResult
        attempts: 1
`;
const visionWriter = { updateItemStatus: async () => {} };
const head = cwd => git(cwd, 'rev-parse', 'HEAD');
const receipt = f => listWork(f.cwd)[0];
const merge = (f, more = {}) => {
  const work = receipt(f);
  return integrateSaved({ project: f.cwd, id: work.id, expected: { phase: work.phase, updatedAt: work.updatedAt }, visionWriter, ...more });
};

/** One paid step, then a commit hook that refuses until the person allows it. */
async function refused(t, options) {
  const made = { runs: 0 };
  const f = Object.assign(made, start(t, ({ folder }) => { made.runs += 1; put(folder, 'result.txt', 'worker'); return 'result.txt'; }, options));
  put(f.cwd, 'cache/note', '');
  put(f.cwd, '.git/hooks/pre-commit', '#!/bin/sh\n[ -e "' + join(f.cwd, 'cache/allowed') + '" ] || { echo "the linter says no" >&2; exit 1; }\n');
  chmodSync(join(f.cwd, '.git/hooks/pre-commit'), 0o755);
  f.base = head(f.cwd);
  try { await f.go(); } catch (error) { assert.equal(error.code, 'BUILD_WORK_HELD', error.stack); }
  assert.match(receipt(f).reason, /the linter says no/);
  put(f.cwd, 'cache/allowed', '');
  return f;
}

function nothingMerged(f) {
  assert.equal(head(f.cwd), f.base);
  const work = receipt(f);
  assert.equal(work.delivery, undefined);
  assert.equal(work.completion ?? null, null);
  assert.equal(f.runs, 1, 'a paid step ran again');
  return work;
}

test('a build with an open last approval and a health limit it does not reach is not merged later', async t => {
  const f = await refused(t, { after: GATE, settings: { health: { gate_threshold: 101 } } });
  await assert.rejects(merge(f), { status: 409, message: /health score of this build is \d+ of 100.*at least 101.*Nothing was merged/s });
  const { seal } = nothingMerged(f);
  await assert.rejects(merge(f, { approve: seal?.commit ?? 'any' }), { status: 409, message: /health score/ });
  nothingMerged(f);
});

test('the last approval is asked at the later merge, for exactly the version that was saved', async t => {
  const f = await refused(t, { after: GATE });
  await assert.rejects(merge(f), { status: 409, message: /ship_gate.*was never asked/s });
  const work = nothingMerged(f);
  assert.equal(work.hold.kind, 'approval');
  assert.equal(work.hold.commit, work.seal.commit);
  assert.deepEqual(work.hold.owed, ['ship_gate']);
  await assert.rejects(merge(f, { approve: f.base }), { status: 409, message: /was never asked/ });
  nothingMerged(f);
  await merge(f, { approve: work.seal.commit });
  const merged = receipt(f);
  assert.equal(git(f.cwd, 'show', 'HEAD:result.txt'), 'worker');
  assert.deepEqual(merged.ready.settled.approvals, ['ship_gate']);
  assert.equal(merged.ready.settled.commit, work.seal.commit);
  assert.equal(f.runs, 1);
});

test('an approval that the project answers by itself is not asked later either', async t => {
  for (const policy of ['skip', 'flag']) {
    const f = await refused(t, { after: GATE, settings: { policies: { ship_gate: policy } } });
    await merge(f);
    assert.equal(git(f.cwd, 'show', 'HEAD:result.txt'), 'worker');
    assert.deepEqual(receipt(f).ready.settled.auto, ['ship_gate']);
  }
});

test('a step behind the save that never ran is named, and only a yes to that merges without it', async t => {
  const f = await refused(t, { after: STEP });
  await assert.rejects(merge(f), { status: 409, message: /announce.*never ran.*by hand/s });
  const work = nothingMerged(f);
  await merge(f, { approve: work.seal.commit });
  assert.deepEqual(receipt(f).ready.settled.steps, ['announce']);
  assert.equal(f.runs, 1);
});

test('the limit that counts is the one of today: a person who lowers it can merge, one who raises it cannot', async t => {
  const f = await refused(t, { settings: { health: { gate_threshold: 101 } } });
  await assert.rejects(merge(f), /health score/);
  put(f.cwd, '.compose/data/settings.json', '{ broken');
  await assert.rejects(merge(f), /at least 101/);
  put(f.cwd, '.compose/data/settings.json', JSON.stringify({ health: { gate_threshold: 1 } }));
  await merge(f);
  assert.equal(git(f.cwd, 'show', 'HEAD:result.txt'), 'worker');
});

test('a program that ended between the save and the last steps owes them as well', async t => {
  const f = await refused(t, { after: GATE, settings: { health: { gate_threshold: 101 } } });
  const work = readWork(f.cwd, receipt(f).id);
  checkpoint(work, 'sealed', { hold: null, reason: null, status: undefined });
  await recoverWorkspaces(f.cwd);
  assert.equal(receipt(f).phase, 'retained');
  await assert.rejects(merge(f), /health score/);
  put(f.cwd, '.compose/data/settings.json', '{}');
  await assert.rejects(merge(f), /was never asked/);
  nothingMerged(f);
});
