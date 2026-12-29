// Every shape runs the actual filing and completion paths. Their observations
// are local to one case. No build agent, live project or provider is involved.
import './helpers/own-port.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { completionGate } from '../lib/completion-gate.js';
import { addRoadmapEntry } from '../lib/feature-writer.js';
import { proposeFollowup } from '../lib/followup-writer.js';
import { openPrerequisites } from '../lib/build-all-plan.js';
import { writerProject, layouts, load, observations } from './helpers/sweep-writers.js';

function* shapes() {
  const axes = ['reworded', 'started', 'filed', 'moved', 'followup', 'offList'];
  for (const layout of layouts) {
    for (let i = 0; i < 2 ** axes.length; i++) {
      const on = axes.filter((_, bit) => (i & 2 ** bit) !== 0);
      yield [layout + ' / ' + (on.join(' ') || 'original'), { layout, ...Object.fromEntries(on.map(key => [key, true])) }];
    }
  }
}

for (const [name, shape] of shapes()) {
  test('three confirmed features survive writers: ' + name, async t => {
    const { cwd, plan, confirmation } = writerProject(t, shape);
    assert.deepEqual(confirmation.features.toSorted(), ['TEST-1', 'TEST-2', 'TEST-3']);
    assert.deepEqual(plan.order.map(row => row.code), confirmation.features);
    const before = observations(cwd, plan);
    const built = new Map();
    const check = (rows, writer, earlier) => {
      const after = observations(cwd);
      for (const row of rows) {
        const { code, sourceRevision } = row;
        const changed = Object.keys(before.get(code)).filter(part => !isDeepStrictEqual(before.get(code)[part], after.get(code)[part]));
        const issue = openPrerequisites({ cwd, code, built: earlier, sweep: plan.sweep, requireOpen: true, sourceRevision });
        assert.equal(issue, null, [name, writer, code, changed.join(', ') || 'no input change', issue].join(' / '));
      }
    };
    for (const [i, row] of plan.order.entries()) {
      const { code, status, sourceRevision } = row;
      assert.equal(openPrerequisites({ cwd, code, built, sweep: plan.sweep, requireOpen: true, sourceRevision }), null);
      const untouched = plan.order.slice(i + 1);
      const result = await completionGate({ workspaceRoot: cwd, featureCode: code, testsPass: true });
      assert.equal(result.ok, true, result.reason);
      assert.equal(load(cwd, code).status, 'COMPLETE');
      built.set(code, status);
      if (untouched.length) check(untouched, 'completionGate', built);
      if (!i) {
        // Filing refuses to overwrite a drifted table. Complete the first
        // item normally, then file more work between actual starts.
        await addRoadmapEntry(cwd, { code: 'EXTRA-1', phase: 'Now', description: 'Another item' });
        check(untouched, 'addRoadmapEntry', built);
        if (shape.followup) {
          const followup = await proposeFollowup(cwd, { parent_code: 'EXTRA-1', phase: 'Now',
            description: 'Related finding', rationale: 'Found in review' });
          assert.equal(followup.link.to_code, 'EXTRA-1');
          check(untouched, 'proposeFollowup', built);
        }
      }
    }
    assert.deepEqual([...built.keys()], confirmation.features);
    assert.equal(load(cwd, 'EXTRA-1').status, 'PLANNED');
  });
}
