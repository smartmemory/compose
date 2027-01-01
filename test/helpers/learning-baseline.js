// A disposable workspace with a real Stratum history and the real desktop writer of a saved lesson comparison.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from './lesson-server.js';
import { reviewStore } from './lesson-review.js';

export async function savedBaseline(t) {
  const s = reviewStore();
  t.after(s.remove);
  const folder = join(s.root, '.compose');
  mkdirSync(folder);
  writeFileSync(join(folder, 'compose.json'), JSON.stringify({ workspaceId: 'test-history',
    project: { name: 'test-history', modules: [], lanes: [] }, capabilities: { phaseScopedTools: true } }));
  const api = await serve(t, s.root, s.env);
  const sample = (await api.read()).learning?.available?.find(r => r.revisionId === s.ids.first && r.stepId === 'plan');
  assert.ok(sample, 'real Stratum offers and matching unoffered rows form a selectable sample');
  const saved = await api.post({ action: 'freeze', mark: randomUUID(), revisionId: s.ids.first, stepId: 'plan',
    source: sample.source, exclusions: [{ runId: s.ids.failed, reason: 'Test runner was offline.' }] });
  assert.equal(saved.status, 200);
  return { ...api, s, file: join(folder, 'data', 'records.json') };
}
