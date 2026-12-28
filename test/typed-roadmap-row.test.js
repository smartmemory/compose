// A row typed by hand in ROADMAP.md has no record yet. Its first build makes one, and must keep what the row says (C9-G12-3).
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { applyFrontTriage } from '../lib/lane-gate.js';
import { LocalFileProvider } from '../lib/tracker/local-provider.js';
import { generateRoadmap } from '../lib/roadmap-gen.js';
import { SIMPLE_BUILD_SPEC, agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

const ROADMAP = `# Sums

## Phase 1: Rounding — PLANNED

| # | Feature | Item | Status |
|---|---------|------|--------|
| 1 | SUM-8 | Add two numbers | PLANNED |
| 2 | SUM-9 | Round every sum to two places | PLANNED |

## Phase 2: Later — PLANNED

| # | Feature | Item | Status |
|---|---------|------|--------|
| 3 | SUM-10 | Print a table | PLANNED |
`;

function project(t) {
  const cwd = makeBuildWorkspace('OTHER-1');
  writeFileSync(join(cwd, 'ROADMAP.md'), ROADMAP);
  writeFileSync(join(cwd, 'pipelines/build.stratum.yaml'), SIMPLE_BUILD_SPEC.replaceAll('bug_fix', 'build'));
  commitProject(cwd, t);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
const record = (cwd, code) => JSON.parse(readFileSync(join(cwd, 'docs/features', code, 'feature.json'), 'utf8'));
async function triage(cwd, extra = {}) {
  const provider = await new LocalFileProvider().init(cwd, {});
  return applyFrontTriage({ featureCode: 'SUM-9', provider, cachedFeature: null, cwd, featuresDir: 'docs/features', ...extra });
}

test('the first record of a typed row has its sentence and its group', async (t) => {
  const cwd = project(t);
  await triage(cwd);
  assert.equal(record(cwd, 'SUM-9').description, 'Round every sum to two places');
  assert.equal(record(cwd, 'SUM-9').phase, 'Phase 1: Rounding');
  const text = generateRoadmap(cwd);
  const first = text.slice(text.indexOf('## Phase 1'), text.indexOf('## Phase 2'));
  assert.match(first, /SUM-8 \| Add two numbers/);
  assert.match(first, /SUM-9 \| Round every sum to two places/);
  assert.match(text, /SUM-10 \| Print a table/);
  assert.equal(text.match(/SUM-9/g).length, 1);
});

test('a task given with the start does not replace the sentence of the row', async (t) => {
  const cwd = project(t);
  await triage(cwd, { request: 'only the page this time' });
  assert.equal(record(cwd, 'SUM-9').description, 'Round every sum to two places');
});

test('a code without a row has the text of its start, as before', async (t) => {
  const cwd = project(t);
  await triage(cwd, { featureCode: 'NEW-1', request: 'say hello' });
  assert.equal(record(cwd, 'NEW-1').description, 'say hello');
  assert.equal(record(cwd, 'NEW-1').phase, undefined);
});

for (const skipTriage of [false, true]) {
  test(`the agents are told the sentence of the row (${skipTriage ? 'without' : 'with'} the estimate)`, async (t) => {
    const cwd = project(t);
    let input;
    const stratum = fakeBuildStratum({
      plan: (...args) => { input = JSON.stringify(args); return { status: 'completed', runId: 'flow-1' }; },
      agentRun: async () => agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'),
      audit: () => ({ status: 'completed', events: [], steps: {} }),
    });
    await runBuild('SUM-9', { cwd, stratum, skipTriage }).catch(() => {});
    assert.match(input ?? '', /Round every sum to two places/);
    if (existsSync(join(cwd, 'docs/features/SUM-9/feature.json'))) assert.equal(record(cwd, 'SUM-9').description, 'Round every sum to two places');
  });
}
