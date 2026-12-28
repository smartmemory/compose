/**
 * C9-G07-9: "Build all" said that every approval is given automatically, and then waited at five of them per feature.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { buildApprovals } from '../lib/build-approvals.js';

const SHIPPED = join(import.meta.dirname, '..', 'pipelines');

function project(t, { policies, profiles } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-approvals-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
  mkdirSync(join(cwd, 'pipelines'));
  copyFileSync(join(SHIPPED, 'build.stratum.yaml'), join(cwd, 'pipelines', 'build.stratum.yaml'));
  if (policies) writeFileSync(join(cwd, '.compose', 'data', 'settings.json'), JSON.stringify({ policies }));
  if (profiles) writeFileSync(join(cwd, 'pipelines', 'build.profiles.json'), JSON.stringify(profiles));
  return cwd;
}

const ALL = ['design_gate', 'plan_gate', 'execute_merge', 'review_lenses_gate', 'ship_gate'];

test('with no saved rule every approval waits for a person, all but the one Compose answers from the review', (t) => {
  assert.deepEqual(buildApprovals(project(t)), { asked: ALL, given: [], judged: [] });
});

test('a saved rule "flag" or "skip" gives an approval, "gate" and an unknown word ask', (t) => {
  const cwd = project(t, { policies: { design_gate: 'flag', plan_gate: 'skip', execute_merge: 'gate', ship_gate: 'perhaps' } });
  assert.deepEqual(buildApprovals(cwd), { asked: ['execute_merge', 'review_lenses_gate', 'ship_gate'], given: ['design_gate', 'plan_gate'], judged: [] });
});

test('an approval that is decided from a result is told apart', (t) => {
  assert.deepEqual(buildApprovals(project(t, { profiles: { ship_gate: { decide_from: 'ship' } } })).judged, ['ship_gate']);
});

test('rules or a pipeline nobody can read answer nothing', (t) => {
  const cwd = project(t);
  writeFileSync(join(cwd, '.compose', 'data', 'settings.json'), '{"policies":');
  assert.equal(buildApprovals(cwd), null);
  const empty = project(t);
  rmSync(join(empty, 'pipelines', 'build.stratum.yaml'));
  assert.equal(buildApprovals(empty), null);
});
