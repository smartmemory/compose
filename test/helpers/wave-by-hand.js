/**
 * Builds that work in waves while a person writes in the project: what stands in the project afterwards, and what the build
 * says about it. The steps write b.txt, line 2, in their own folders; the person writes MINE at a line of the same file in
 * the project (COMP-V2-ACCEPTANCE-FIXES-1).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { integrateSaved } from '../../lib/build-work/actions.js';
import { listWork } from '../../lib/build-work/record.js';
import { draftsOf, git, read } from './private-build.js';
import { runtimeWaveFixture } from './routing-runtime-fixture.js';

export const LINES = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n';
export const SAME_LINE = 1;
export const FAR_LINE = 7;

/** Without what Compose keeps itself. */
const personsIn = (dir) => Object.fromEntries(Object.entries(draftsOf(dir)).filter(([file]) => !file.startsWith('.compose/')));

const setLine = (dir, at, text) => {
  const path = join(dir, 'b.txt');
  writeFileSync(path, readFileSync(path, 'utf8').split('\n').map((line, index) => (index === at ? text : line)).join('\n'));
};

/** @param {{ at?: [string, number], line?: number, both?: boolean }} opts `at`: step and round in which the person saves.
 * `works` gets the copy of the build as soon as a step is at work in it. */
export async function waveByHand(t, { checkpoint, at, line, both = false, works }) {
  let drafts = null;
  let project = null;
  const agents = new Set();
  const f = await runtimeWaveFixture(t, {
    checkpoint,
    ...(both ? { owns: { A: null, B: null } } : {}),
    setup: ({ cwd }) => { project = cwd; writeFileSync(join(cwd, 'b.txt'), LINES); },
    write: ({ cwd, id, epoch }) => {
      agents.add(cwd);
      works?.(listWork(project).at(-1).cwd);
      if (both || id === 'B') setLine(cwd, SAME_LINE, `${id}:${epoch}`);
      else writeFileSync(join(cwd, 'a.txt'), `A:${epoch}\n`);
    },
    during: ({ step, epoch, cwd }) => {
      if (drafts || !at || !step.startsWith(at[0]) || epoch !== at[1]) return;
      setLine(cwd, line, 'MINE');
      writeFileSync(join(cwd, 'mine.txt'), 'my new file\n');
      drafts = personsIn(cwd);
    },
  });
  const base = git(f.cwd, 'rev-parse', 'HEAD');
  let result = null;
  let error = null;
  try { result = await f.run(); } catch (caught) { error = caught; }
  const receipt = () => listWork(f.cwd).at(-1);
  const copies = listWork(f.cwd).filter(({ root }) => root).map(({ root }) => dirname(root));
  t.after(() => { for (const folder of copies) rmSync(folder, { recursive: true, force: true }); });
  for (const cwd of agents) assert.notEqual(cwd, f.cwd, 'no agent worked in the project');
  const history = JSON.parse(readFileSync(join(f.cwd, '.compose/data/build-history.jsonl'), 'utf8').trim().split('\n').at(-1));
  return { f, base, result, error, history, drafts, receipt, notes: (result?.notes ?? []).join('\n'),
    text: () => read(f.cwd, 'b.txt').split('\n'),
    /** The person commits what they wrote and asks for the merge again. No agent works for it. */
    async commitAndMerge(refused) {
      git(f.cwd, 'add', 'b.txt', 'mine.txt');
      git(f.cwd, 'commit', '-qm', 'my lines');
      const { id, phase, updatedAt } = receipt();
      const calls = f.calls.length;
      const merge = integrateSaved({ project: f.cwd, id, expected: { phase, updatedAt } });
      if (refused) await assert.rejects(merge, refused); else await merge;
      assert.equal(f.calls.length, calls, 'the merge asks no agent');
      return receipt();
    } };
}

/** The build is done, and waits because of a draft in a file it changed: the draft is untouched, the work is in the copy. */
export function assertWaitsForTheDraft(run) {
  const { f, base, drafts, result } = run;
  const receipt = run.receipt();
  assert.ok(drafts, 'the person wrote while the build was at work');
  assert.notEqual(result?.status, 'complete', 'work that is not merged is not called complete');
  assert.deepEqual(personsIn(f.cwd), drafts, 'the drafts are as the person left them');
  assert.equal(git(f.cwd, 'rev-parse', 'HEAD'), base, 'nothing is merged');
  assert.equal(receipt.phase, 'retained', receipt.reason);
  assert.equal(receipt.delivery ?? null, null);
  assert.match(receipt.reason, /b\.txt/);
  assert.equal(git(receipt.cwd, 'show', `${receipt.seal.commit}:b.txt`).split('\n')[SAME_LINE], 'B:1', 'the last round is saved in the copy');
  assert.equal(git(receipt.cwd, 'show', `${receipt.seal.commit}:a.txt`), 'A:0');
}

/** The person's line and the one of the build are at the same place: committing the draft makes it a conflict, and nothing is lost. */
export async function assertConflictOnceCommitted(run) {
  const { f } = run;
  const receipt = await run.commitAndMerge({ status: 409, message: /both changed b\.txt/ });
  assert.equal(receipt.phase, 'retained', receipt.reason);
  assert.deepEqual(receipt.conflict.files, ['b.txt']);
  assert.equal(git(f.cwd, 'show', 'HEAD:b.txt').split('\n')[SAME_LINE], 'MINE');
  assert.equal(run.text()[SAME_LINE], 'MINE');
  assert.equal(git(f.cwd, 'status', '--porcelain', '--', 'b.txt', 'mine.txt'), '', 'no half merge lies in the project');
  assert.equal(git(receipt.cwd, 'show', `${receipt.seal.commit}:b.txt`).split('\n')[SAME_LINE], 'B:1');
}

/** The merge approvals the build gave: what it decided and why. */
export const mergeAnswers = (f) => f.gates.filter((gate) => gate.args[1] === 'merge').map((gate) => ({ decision: gate.args[2], why: gate.args[3] }));

/** The build ended without the work: it says so and why, everywhere a person looks. */
export function assertStoppedAtConflict({ f, result, history, notes }) {
  assert.equal(result.ok, false);
  assert.equal(result.status, 'killed');
  assert.deepEqual(mergeAnswers(f).slice(-2).map((answer) => answer.decision), ['revise', 'kill']);
  for (const { why } of mergeAnswers(f).slice(-2)) assert.match(why, /MERGE_WITNESS_PRECOMPUTE_FAILED/);
  assert.match(notes, /same lines/);
  assert.ok(JSON.stringify(history).includes('same lines'), 'the history says it too');
}

/** The kept patches of the run, name to text. They lie in the copy of the build, so that has to be there still. */
export function keptWork({ f, receipt }) {
  const copy = receipt();
  assert.equal(copy.phase, 'retained', copy.reason);
  assert.equal(git(copy.cwd, 'rev-parse', 'HEAD'), copy.base, 'nothing half is saved');
  const dir = join(copy.cwd, '.compose/data/unmerged', f.flowId);
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
}

/** A kept patch fits on the state the project started from. */
export function patchFits({ f, receipt }, name) {
  execFileSync('git', ['apply', '--check', '--cached', join(receipt().cwd, '.compose/data/unmerged', f.flowId, name)], { cwd: f.cwd, stdio: 'pipe' });
}
