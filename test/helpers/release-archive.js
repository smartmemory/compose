// Real release input shared by service checks and packaged browser acceptance.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bundleIdForRules } from '@smartmemory/stratum/dist/policy/bundle.js';
import { packageEvaluator } from '../../lib/work-execution-policy.js';
import { writeStamp, removeStamp } from '../../lib/release-identity.js';
import { dispatchWorkspace } from './work-dispatch-fixture.js';
import { listed } from './work-review-fixture.js';

export const code = 'RD-4';

// One independently reviewed and confirmed main-branch landing in the registered client repository.
// With `parts: 2` the same reviewed work also lands in corelib, which no client archive carries.
export async function landedWork(t, { parts = 1 } = {}) {
  const evaluator = packageEvaluator();
  const bundle = { bundle_id: bundleIdForRules([]), workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z',
    selector: { status: ['active'] }, rules: [] };
  const w = dispatchWorkspace(t, { filed: [code], bundle, evaluator });
  const target = parts === 2 ? w.B : { client: w.A.client };
  const origin = w.propose(target);
  w.review(origin, target);
  // Each repository consumes its own allow: the first landing makes the earlier one stale.
  for (const name of Object.keys(target)) {
    await w.dispatch(w.claimOf(origin, await w.allow(origin), name), { evaluator });
    w.wake();
    assert.equal(w.tip(name), target[name]);
  }
  const [item] = w.system().reviewEvidence(row => row.work === 'ship-1');
  assert.equal(item.evidence.details[0].landing.state, 'landed');
  assert.ok(item.evidence.reviews.some(r => r.covers && r.basis === 'exact'));
  return { ...w, origin, target };
}

// The same reviewer comes back to the landed commits and asks for changes.
export function withdrawApproval(w) {
  const findings = listed({ id: 'F1', severity: 'HIGH' });
  w.review(w.origin, w.target, { verdict: 'changes_requested', findings });
}

// Keep the same version throughout. Each pack has an independent destination.
export function pack(w, name, files = ['c.txt']) {
  const folder = join(w.parent, name);
  mkdirSync(folder);
  w.client.commit('package.json', JSON.stringify({ name: 'test-release-items', version: '1.0.0', files: [...files, '.compose-release.json'] }));
  writeStamp(w.client.path);
  try {
    const output = execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', folder],
      { cwd: w.client.path, encoding: 'utf8', env: { ...process.env, npm_config_cache: join(w.parent, 'cache'), npm_config_update_notifier: 'false' } });
    return join(folder, JSON.parse(output)[0].filename);
  } finally { removeStamp(w.client.path); }
}
