/** A run in which Devin worked without protection says so in its answer, and a guided run in all it writes about itself. */
import './helpers/git-env-scrub.js';
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { join } from 'node:path';

import { noteUnprotected } from '../lib/build-work/unprotected.js';
import { readGsdEvents } from '../lib/gsd-events.js';
import { buildGsdQuery, readGsdState } from '../lib/gsd-state.js';
import { put } from './helpers/build-work.js';
import { guidedProject, runGuided } from './helpers/guided-case.js';
import { start } from './helpers/private-case.js';
import { OPTS } from './helpers/private-build.js';

const OFF = { status: 'off', reason: 'devin-allowed-in-user-config' };
const CODE = 'FE-1';
const TASKS = [{ id: 'one', description: 'write one.js', files_owned: ['one.js'], files_read: [], depends_on: [] }];

for (const fact of [OFF, undefined]) {
  const words = fact ? 'without protection' : 'with protection, nothing is said';

  test('the answer of a build, ' + words, OPTS, async t => {
    const f = start(t, ({ folder }) => { noteUnprotected(fact); put(folder, 'result.txt', 'worker'); return 'result.txt'; });
    const result = await f.go();
    assert.equal(result.status, 'complete', JSON.stringify(result));
    assert.deepEqual(result.writeProtection, fact);
  });

  test('the answer, state, events, query and report of a guided run, ' + words, OPTS, async t => {
    const p = guidedProject(t, { codes: [CODE] });
    const lane = { one: dir => { noteUnprotected(fact); put(dir, 'one.js', 'one\n'); } };
    const run = await runGuided(p, CODE, { tasks: TASKS, lane });
    assert.equal(run.result?.status, 'complete', run.why());
    assert.deepEqual(run.result.writeProtection, fact);
    assert.deepEqual(readGsdState(p.dir, CODE).writeProtection, fact);
    assert.deepEqual(buildGsdQuery(p.dir, CODE).writeProtection, fact);
    const events = readGsdEvents(p.dir, CODE);
    assert.deepEqual(events.find(event => event.kind === 'completed').writeProtection, fact);
    assert.equal(events.find(event => event.kind === 'run_started').writeProtection, undefined);
    const report = readFileSync(join(p.dir, 'docs', 'gsd-reports', CODE + '.html'), 'utf8');
    assert.equal(report.includes('Devin worked in this build without the protection'), Boolean(fact));
  });
}
