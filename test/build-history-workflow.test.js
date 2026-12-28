/** A past build keeps the workflow and the agents it ran with, so that starting it again runs the same (A05-N1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendBuildHistory, readBuildHistory } from '../lib/build-history.js';
import { keepRun } from '../lib/unfinished-runs.js';

const row = { featureCode: 'RD-3', flowId: 'run-1', mode: 'feature', status: 'complete' };
const record = { featureCode: 'RD-3', flowId: 'run-1', specPath: 'pipelines/local_check.stratum.yaml', implementerAgent: 'claude', reviewerAgent: 'codex' };
const project = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'history-workflow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, active: (r) => writeFileSync(join(dir, 'active-build.json'), JSON.stringify(r)), written: () => { appendBuildHistory(dir, row); return readBuildHistory(dir)[0]; } };
};

test('the workflow comes from the record of the same run, agents only where they are not the usual ones', (t) => {
  const p = project(t);
  p.active(record);
  assert.deepEqual(p.written(), { ...row, workflow: 'local_check' });
  p.active({ ...record, implementerAgent: 'codex', reviewerAgent: 'claude' });
  assert.deepEqual(p.written(), { ...row, workflow: 'local_check', implementer: 'codex', reviewer: 'claude' });
});

test('another build took the place meanwhile: its workflow is never written, the own file of the run still says it', (t) => {
  const p = project(t);
  p.active({ ...record, flowId: 'run-2', specPath: 'pipelines/build.stratum.yaml' });
  assert.equal(p.written().workflow, undefined);
  keepRun(p.dir, record, { stopped: false });
  assert.equal(p.written().workflow, 'local_check');
});
