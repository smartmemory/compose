/** What a try learned about a bug stays in the project. The private copy of that try may be gone when the next one starts. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { emitBugCheckpointOnTerminalFailure, recordDiagnoseSuccessIfBugMode } from '../lib/build.js';
import { appendHypothesisEntry, readHypotheses } from '../lib/bug-ledger.js';
import { tier2FreshAgent } from '../lib/bug-escalation.js';
import { buildStepPrompt } from '../lib/step-prompt.js';
import { git, project, put, read } from './helpers/build-work.js';

const code = 'BUG-7';
const notes = 'docs/bugs/' + code;

function folders(t) {
  const home = project(t), copy = project(t);
  return { home, copy, context: { mode: 'bug', bug_code: code, featureCode: code, cwd: copy, projectCwd: home, stepHistory: [] } };
}

test('the diagnosis and the stop report are in the project, the changes shown come from the copy', async t => {
  const { home, copy, context } = folders(t);
  recordDiagnoseSuccessIfBugMode(context, 'diagnose', { root_cause: 'stale cache' });
  assert.equal(readHypotheses(home, code)[0].hypothesis, 'stale cache');
  put(copy, 'app/first', 'tried repair\n');
  const path = await emitBugCheckpointOnTerminalFailure(context, 'fix', []);
  assert.equal(path, join(home, notes, 'checkpoint.md'));
  assert.match(read(home, notes + '/checkpoint.md'), /tried repair/);
  assert.equal(git(copy, 'status', '--short'), 'M app/first'.padStart(12), 'the copy holds the repair and none of the notes');
});

test('the next try is told which causes were ruled out before', t => {
  const { home, context } = folders(t);
  appendHypothesisEntry(home, code, { attempt: 1, ts: '2026-12-27T00:00:00Z', hypothesis: 'the clock is wrong', verdict: 'rejected' });
  const prompt = buildStepPrompt({ step_id: 'diagnose', intent: 'find it', inputs: {}, output_fields: {} }, context);
  assert.match(prompt, /the clock is wrong/);
});

test('a drafted patch is filed beside the bug and is no part of the repair', async t => {
  const { home, copy, context } = folders(t);
  put(home, notes + '/escalation-patch-1.md', 'earlier');
  const stratum = { runAgentText: async (_type, prompt) => {
    const path = prompt.match(/single artifact at `([^`]+)`/)[1];
    assert.ok(path.startsWith(copy), 'the agent may write in the copy only');
    put('/', path, 'draft');
    return 'done';
  } };
  const { patch_path: path } = await tier2FreshAgent(stratum, context, { summary: 'lock order', findings: [] }, [], null);
  assert.equal(path, join(home, notes, 'escalation-patch-2.md'));
  assert.equal(read(home, notes + '/escalation-patch-2.md'), 'draft');
  assert.equal(read(home, notes + '/escalation-patch-1.md'), 'earlier');
  assert.equal(existsSync(join(copy, notes, 'escalation-patch-1.md')), false);
});
