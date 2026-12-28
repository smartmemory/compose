import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { setFeatureStatus } from '../lib/feature-writer.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';

const CODE = 'FIX-1';
const SPEC = `
version: 1
contracts:
  R: { phase: string, artifact: string, outcome: string, summary: string }
flows:
  entry: build
  build:
    input: { featureCode: "string?", description: "string?", implementer_agent: "string?", reviewer_agent: "string?" }
    output: { from: "\${ship.output}", contract: R }
    steps:
      - { id: work, agent: claude, do: "write the code", out: R, attempts: 1 }
      - { id: ship, after: [work], agent: claude, do: "commit the work", out: R, attempts: 1 }
`;

/** A git project whose roadmap was enrolled: the old feature records take no more writes. */
function project(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'build-enrolled-')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'sample');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  for (const dir of ['.compose/data', 'pipelines', 'docs/features/FIX-1', 'bin']) mkdirSync(join(root, dir), { recursive: true });
  const put = (path, text) => writeFileSync(join(root, path), text);
  put('.compose/compose.json', JSON.stringify({ version: 2, paths: { roadmap: 'docs/ROADMAP.md', features: 'docs/features' }, capabilities: { guard: false } }));
  put('pipelines/build.stratum.yaml', SPEC);
  put('pytest.ini', '[pytest]\n');
  put('bin/pytest', '#!/bin/sh\necho "========== 5 passed in 0.10s =========="\n');
  chmodSync(join(root, 'bin/pytest'), 0o755);
  put('docs/ROADMAP.md', '### FIX-1 — Keep source\n**Status:** PLANNED\n\n### FIX-2 — Second\n**Status:** PLANNED\n');
  put('docs/features/FIX-1/design.md', 'Original design');
  put('docs/features/FIX-1/feature.json', JSON.stringify({ code: CODE, status: 'PLANNED', roadmap: { kind: 'Bug' } }));
  const review = { decisions: { sourceRevision: capture(root).data.revision }, work: [] };
  enroll(root, review, prepareEnrollment(root, review).receipt.digest);
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const path = process.env.PATH;
  process.env.PATH = `${join(root, 'bin')}:${path}`;
  const said = [];
  const warn = console.warn;
  console.warn = (...args) => said.push(args.join(' '));
  t.after(() => { process.env.PATH = path; console.warn = warn; });
  return { root, said, record: (code) => join(root, 'docs/features', code, 'feature.json') };
}

const engine = (over = {}) => ({
  plan: async () => ({ status: 'ready', runId: 'flow-1', ready: [{ id: 'work', agent: 'claude', do: 'x', dispatchToken: 'tok-1' }] }),
  agentRun: async (_agent, _prompt, { cwd }) => {
    writeFileSync(join(cwd, 'made.txt'), 'by the agent\n'); // a build that changes nothing says nothing about the item
    return { text: JSON.stringify({ phase: 'work', artifact: 'made.txt', outcome: 'complete', summary: 'done' }) };
  },
  stepDone: async (_run, step) => step === 'work'
    ? { status: 'ready', runId: 'flow-1', ready: [{ id: 'ship', agent: 'claude', do: 'x', dispatchToken: 'tok-2' }] }
    : { status: 'completed', runId: 'flow-1', trace: [] },
  audit: async () => ({ status: 'completed' }),
  onEvent: () => () => {},
  close: async () => {},
  ...over,
});

const states = [];
const board = {
  ensureFeatureItem: async (code) => code,
  updateItemStatus: async (_id, status) => { states.push(status); },
  updateItemPhase: async () => {},
  completeItem: async () => { throw new Error('a build may not complete an item of an enrolled roadmap'); },
};

const build = (root, code, stratum, extra) =>
  runBuild(code, { cwd: root, stratum, visionWriter: board, template: 'build', skipTriage: true, description: 'x', ...extra });

test('a build runs over an enrolled roadmap, writes no old record and says which status it could not set', async (t) => {
  const { root, said, record } = project(t);
  const before = readFileSync(record(CODE), 'utf8');
  const result = await build(root, CODE, engine());
  assert.equal(result.status, 'complete');
  assert.equal(result.completionHeld, true);
  assert.match(result.roadmapNote, /still says PLANNED/);
  assert.equal(readFileSync(record(CODE), 'utf8'), before);
  assert.equal(capture(root).data.features[0].status, 'PLANNED', 'the roadmap is changed only by its own command');
  assert.ok(said.some((line) => /FIX-1 is done.*roadmap still says PLANNED.*Set FIX-1 to COMPLETE there/.test(line)), said.join('\n'));
  assert.equal(states.at(-1), 'review');
  const [row] = readBuildHistory(join(root, '.compose/data'));
  assert.equal(row.status, 'complete');
  assert.equal(row.completionHeld, true);
  assert.match(row.roadmapNote, /still says PLANNED/);
  // The guard is as strict as before for everybody else.
  await assert.rejects(setFeatureStatus(root, { code: CODE, status: 'IN_PROGRESS' }), /Enrolled/);
});

test('a feature that never had an old record is built, and gets none', async (t) => {
  const { root, record } = project(t);
  assert.equal((await build(root, 'FIX-2', engine())).status, 'complete');
  assert.equal(existsSync(record('FIX-2')), false);
});

test('the size of a feature is worked out and kept beside the roadmap, not in the old record', async (t) => {
  const { root, record } = project(t);
  const before = readFileSync(record(CODE), 'utf8');
  await build(root, CODE, engine(), { template: undefined, skipTriage: false });
  assert.equal(readFileSync(record(CODE), 'utf8'), before);
  const notes = JSON.parse(readFileSync(join(root, '.compose/data/build-notes/FIX-1.json'), 'utf8'));
  assert.ok(notes.triageTimestamp);
  assert.equal(notes.status, undefined, 'the status belongs to the roadmap');
});

test('a build that dies before its run exists is in the history, with an unknown cost', async (t) => {
  const { root } = project(t);
  await assert.rejects(build(root, CODE, engine({ plan: async () => { throw new Error('the engine is not there'); } })), /not there/);
  const rows = readBuildHistory(join(root, '.compose/data'));
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].status, rows[0].failureReason, rows[0].cost_usd, rows[0].flowId], ['failed', 'the engine is not there', null, null]);
});
