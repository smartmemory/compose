/**
 * The files that builds running side by side write besides their record (C9-G11-6, the class): a note of its own for each
 * item, and nothing lost in the files they share.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { persistPriorDirtyLenses, priorDirtyLensesPath } from '../lib/build.js';
import { notePath, readNote, writeNote } from '../lib/build-notes.js';
import { BuildStreamWriter } from '../lib/build-stream-writer.js';
import { buildStepPrompt } from '../lib/step-prompt.js';
import { BuildStreamBridge } from '../server/build-stream-bridge.js';

const run = promisify(execFile);
const LIB = new URL('../lib/', import.meta.url).href;
const TIMES = 25;

function folder(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-side-by-side-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
  return cwd;
}

/** Two programs at once, each running `code` (with `cwd`, `me` and `i`) TIMES times. */
const twoPrograms = (cwd, imports, code) => Promise.all(['A-1', 'B-1'].map((me) => run(process.execPath, ['--input-type=module', '-e',
  `${imports}; const cwd = ${JSON.stringify(cwd)}, me = '${me}'; for (let i = 0; i < ${TIMES}; i++) { ${code} }`], { cwd: fileURLToPath(new URL('..', import.meta.url)) })));

test('the lenses that found something in one build are not the ones of another', (t) => {
  const composeDir = join(folder(t), '.compose');
  persistPriorDirtyLenses(composeDir, 'A-1', ['security']);
  assert.deepEqual(JSON.parse(readFileSync(priorDirtyLensesPath(composeDir, 'A-1'), 'utf8')), ['security']);
  assert.throws(() => readFileSync(priorDirtyLensesPath(composeDir, 'B-1')), { code: 'ENOENT' });
  const step = { step_id: 'review_triage', intent: 'RETRY PATH: if .compose/prior_dirty_lenses.json exists, read it. If .compose/prior_dirty_lenses.json does not exist, take all.', inputs: {} };
  const prompt = buildStepPrompt(step, { dirtyLensesPath: notePath('B-1', 'dirty-lenses.json') });
  assert.ok(!prompt.includes('prior_dirty_lenses'));
  assert.equal(prompt.split('.compose/data/build-notes/B-1/dirty-lenses.json').length, 3);
});

test('how often a repair was tried is kept for each item', (t) => {
  const composeDir = join(folder(t), '.compose');
  writeNote(composeDir, 'A-1', 'debug-state.json', { attempt: { 'A-1': { count: 4 } } });
  writeNote(composeDir, 'B-1', 'debug-state.json', { attempt: {} });
  assert.equal(readNote(composeDir, 'A-1', 'debug-state.json').attempt['A-1'].count, 4);
});

test('the live stream: a second build keeps the lines of the first, and the page gets the events of both', async (t) => {
  const composeDir = join(folder(t), '.compose');
  const heard = [];
  const bridge = new BuildStreamBridge(composeDir, (message) => heard.push([message.flowId, message.subtype]), { pollIntervalMs: 20 });
  bridge.start();
  t.after(() => bridge.stop());
  const a = new BuildStreamWriter(composeDir, 'A-1', { truncate: true, flowId: 'run-a' });
  a.write({ type: 'build_start', featureCode: 'A-1' });
  for (let i = 0; i < 5; i++) a.write({ type: 'build_step_start', stepId: 's' + i });
  const b = new BuildStreamWriter(composeDir, 'B-1', { truncate: false, flowId: 'run-b' });
  b.write({ type: 'build_start', featureCode: 'B-1' });
  for (let i = 0; i < 5; i++) a.write({ type: 'build_step_start', stepId: 't' + i });
  b.write({ type: 'build_step_start', stepId: 'first' });
  b.close('complete');
  const again = new BuildStreamWriter(composeDir, 'A-1', { flowId: 'run-a' });
  again.write({ type: 'build_resume', featureCode: 'A-1' });
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(heard.filter(([flowId]) => flowId === 'run-a').length, 12);
  assert.deepEqual(heard.filter(([flowId]) => flowId === 'run-b').map(([, what]) => what), ['build_start', 'build_step', 'build_end']);
});

test('the live stream: a driver that exited is reported as crashed by its own name, and the other one goes on', async (t) => {
  const composeDir = join(folder(t), '.compose');
  const heard = [];
  const bridge = new BuildStreamBridge(composeDir, (message) => heard.push(message), { pollIntervalMs: 20, crashTimeoutMs: 200 });
  bridge.start();
  t.after(() => bridge.stop());
  // This driver exits without writing a result. A quiet driver in the parent is still alive.
  await run(process.execPath, ['--input-type=module', '-e', `
    import { BuildStreamWriter } from '${LIB}build-stream-writer.js';
    const a = new BuildStreamWriter(${JSON.stringify(composeDir)}, 'A-1', { truncate: true, flowId: 'run-a' });
    a.write({ type: 'build_start', featureCode: 'A-1' });
    a.write({ type: 'build_step_start', stepId: 'work' });
  `]);
  const b = new BuildStreamWriter(composeDir, 'B-1', { flowId: 'run-b' });
  b.write({ type: 'build_start', featureCode: 'B-1' });
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual(heard.filter((m) => m.status === 'crashed').map((m) => m.flowId), ['run-a']);
  b.write({ type: 'build_step_start', stepId: 'work' });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(heard.at(-1).flowId, 'run-b');
});

test('two programs write the shared files at the same moment: no entry is lost', { timeout: 120_000 }, async (t) => {
  const cwd = folder(t);
  const data = join(cwd, '.compose', 'data');
  mkdirSync(join(cwd, 'docs', 'context'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'context', 'decisions.md'), '# Decisions\n');
  writeFileSync(join(cwd, 'CHANGELOG.md'), '# Changelog\n');
  await twoPrograms(cwd, `import { recordScore } from '${LIB}health-history.js'; import { recordGateSavings, appendDecisionEntry } from '${LIB}build.js'; import { addChangelogEntry } from '${LIB}changelog-writer.js'`, `
    recordScore(cwd, { featureCode: me, score: i });
    recordGateSavings(cwd + '/.compose/data', { featureCode: me, i });
    appendDecisionEntry(cwd + '/docs/context', me, 'step' + i, 'approve');
    if (i < 8) await addChangelogEntry(cwd, { date_or_version: '2026-12-26', code: me + '-' + (i + 10), summary: 'entry' });`);
  const count = (items, code) => items.filter((item) => item.featureCode === code).length;
  const scores = JSON.parse(readFileSync(join(data, 'health-scores.json'), 'utf8'));
  const { entries } = JSON.parse(readFileSync(join(data, 'gate-savings.json'), 'utf8'));
  assert.deepEqual([count(scores, 'A-1'), count(scores, 'B-1')], [TIMES, TIMES], 'health scores');
  assert.deepEqual([count(entries, 'A-1'), count(entries, 'B-1')], [TIMES, TIMES], 'gate savings');
  const decisions = readFileSync(join(cwd, 'docs', 'context', 'decisions.md'), 'utf8');
  assert.equal(decisions.match(/^## \[/gm).length, 2 * TIMES, 'decisions');
  assert.equal(readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8').match(/^### [AB]-1-1\d/gm).length, 16, 'changelog');
});
