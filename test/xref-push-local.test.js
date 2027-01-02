/**
 * xref-push-local.test.js — COMP-ROADMAP-XREF-PUSH-2 local-provider push.
 *
 * A `local` push-opted link writes the SIBLING repo's status to match `expect`,
 * by delegating to the sibling's own setFeatureStatus (transition policy +
 * ROADMAP roundtrip apply, never force). Golden flow uses a real temp sibling.
 */
import './helpers/own-port.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { pushExternalRefs } from '../lib/xref-push.js';
import { writeFeature, readFeature } from '../lib/feature-json.js';

// Lay out parent/<repo> (cwd) + parent/sib so the local resolver finds
// ../sib/docs/features/X-1/feature.json.
function layout(siblingStatus) {
  const parent = mkdtempSync(join(tmpdir(), 'xref-push-local-'));
  const cwd = join(parent, 'repo');
  mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
  mkdirSync(join(parent, 'sib', 'docs', 'features'), { recursive: true });
  writeFeature(join(parent, 'sib'), {
    code: 'X-1', description: 'd', status: siblingStatus, phase: 'P', position: 1,
    created: '2026-06-07', updated: '2026-06-07',
  });
  return { parent, cwd };
}
function seedLocalLink(cwd, expect, repo = 'sib') {
  writeFeature(cwd, {
    code: 'A-1', description: 'd', status: 'PLANNED', phase: 'P', position: 1,
    created: '2026-06-07', updated: '2026-06-07',
    links: [{ kind: 'external', provider: 'local', repo, to_code: 'X-1', expect, push: true }],
  }, 'docs/features', { validate: false });
}

describe('pushExternalRefs — local provider (sibling delegation)', () => {
  test('--apply flips the sibling status via its own setFeatureStatus', async () => {
    const { parent, cwd } = layout('IN_PROGRESS');
    seedLocalLink(cwd, 'PARTIAL');
    const res = await pushExternalRefs(cwd, { apply: true });
    assert.equal(res.pushed.length, 1);
    assert.deepEqual(res.pushed[0].state, { from: 'IN_PROGRESS', to: 'PARTIAL' });
    assert.equal(readFeature(join(parent, 'sib'), 'X-1').status, 'PARTIAL');
  });

  test('expect COMPLETE is degrade-skipped: the sibling refuses COMPLETE outside its gate (COMP-COMPLETION-GATE AC-9)', async () => {
    // Path 9 of the gate design, local half. A cross-repo push cannot carry the
    // sibling's commit/test evidence, so the sibling's setFeatureStatus refuses
    // and xref-push reports a skip rather than minting a completion next door.
    const { parent, cwd } = layout('IN_PROGRESS');
    seedLocalLink(cwd, 'COMPLETE');
    const res = await pushExternalRefs(cwd, { apply: true });
    assert.equal(res.pushed.length, 0);
    assert.equal(res.skipped.length, 1);
    assert.match(JSON.stringify(res.skipped[0]), /completion gate|COMPLETE/);
    assert.equal(readFeature(join(parent, 'sib'), 'X-1').status, 'IN_PROGRESS', 'sibling untouched');
  });

  test('dry-run reports but does NOT change the sibling', async () => {
    const { parent, cwd } = layout('IN_PROGRESS');
    seedLocalLink(cwd, 'COMPLETE');
    const res = await pushExternalRefs(cwd, { apply: false });
    assert.equal(res.pushed.length, 1);
    assert.equal(readFeature(join(parent, 'sib'), 'X-1').status, 'IN_PROGRESS');
  });

  test('idempotent: sibling already at expect → unchanged, no write', async () => {
    const { cwd } = layout('COMPLETE');
    seedLocalLink(cwd, 'COMPLETE');
    let called = false;
    const res = await pushExternalRefs(cwd, { apply: true, setStatus: async () => { called = true; } });
    assert.equal(res.unchanged, 1);
    assert.equal(res.pushed.length, 0);
    assert.equal(called, false);
  });

  test('disallowed sibling transition → skipped with reason (never force)', async () => {
    // Sibling COMPLETE has no allowed transitions; expect PLANNED is rejected.
    const { parent, cwd } = layout('COMPLETE');
    seedLocalLink(cwd, 'PLANNED');
    const res = await pushExternalRefs(cwd, { apply: true });
    assert.equal(res.pushed.length, 0);
    assert.equal(res.skipped.length, 1);
    assert.match(res.skipped[0].reason, /invalid transition/i);
    assert.equal(readFeature(join(parent, 'sib'), 'X-1').status, 'COMPLETE'); // untouched
  });

  test('containment-escape repo token → skipped, sibling never resolved', async () => {
    const { cwd } = layout('IN_PROGRESS');
    seedLocalLink(cwd, 'COMPLETE', '../evil');
    let called = false;
    const res = await pushExternalRefs(cwd, { apply: true, setStatus: async () => { called = true; } });
    assert.equal(res.pushed.length, 0);
    assert.equal(res.skipped.length, 1);
    assert.match(res.skipped[0].reason, /not a valid sibling/);
    assert.equal(called, false);
  });

  test('setStatus is called once with (siblingRoot, to_code, expect)', async () => {
    const { parent, cwd } = layout('IN_PROGRESS');
    seedLocalLink(cwd, 'COMPLETE');
    const calls = [];
    await pushExternalRefs(cwd, { apply: true, setStatus: async (root, code, status) => { calls.push({ root, code, status }); } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].code, 'X-1');
    assert.equal(calls[0].status, 'COMPLETE');
    assert.equal(calls[0].root, join(parent, 'sib'));
  });
});

// BUG-COMPOSE-CHECK-SOURCE-SCHEMA-1 round 4: an enrolled sibling's status is its roadmap record.
test('an enrolled sibling with a stale feature.json is judged by its record', async () => {
  const { parent, cwd } = layout('IN_PROGRESS');
  const sib = join(parent, 'sib');
  const records = '.compose/roadmaps/cut/records';
  const sha = 'a'.repeat(64);
  mkdirSync(join(sib, records, 'X-1'), { recursive: true });
  writeFileSync(join(sib, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'desk' }));
  writeFileSync(join(sib, '.compose', 'roadmap-portfolio.json'), JSON.stringify({
    version: 1,
    enrollment: { workspace: 'desk', project: 'app', digest: sha, revision: sha, catalog: sha, evidence: sha },
    products: [{ id: 'app', root: '.', projects: [{ id: 'app', records, resources: [{ kind: 'folder', path: '.' }] }] }],
  }));
  writeFileSync(join(sib, records, 'X-1', 'feature.json'),
    JSON.stringify({ code: 'X-1', description: 'd', status: 'PARTIAL', level: 'feature', links: [] }));
  seedLocalLink(cwd, 'PARTIAL');
  const res = await pushExternalRefs(cwd, { apply: true });
  assert.deepEqual([res.pushed, res.skipped, res.unchanged], [[], [], 1]);
});
