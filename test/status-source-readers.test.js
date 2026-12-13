/**
 * COMP-STATUS-SOURCE-READERS-1: readers honour roadmap.status_source (narrative text wins, record feature.json wins).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { scanFeatures } from '../server/feature-scan.js';
import { withProjectContext } from '../server/project-root.js';
import { pushExternalRefs } from '../lib/xref-push.js';
import { effectiveFeatureStatus } from '../lib/status-source.js';

const ROADMAP = '# Roadmap\n\n### FEAT-ONE — Thing\n\n**Status:** IN_PROGRESS\n\nBody.\n';

function workspace(statusSource, text = ROADMAP) {
  const root = mkdtempSync(join(tmpdir(), 'status-source-readers-'));
  const roadmap = { narrative: true, ...(statusSource ? { status_source: statusSource } : {}) };
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ roadmap }));
  const dir = join(root, 'docs/features/FEAT-ONE');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'feature.json'), JSON.stringify({
    code: 'FEAT-ONE', description: 'Thing', status: 'PLANNED',
    links: [{ kind: 'external', provider: 'github', repo: 'o/r', issue: 1, push: true, derive_expect: true }],
  }));
  writeFileSync(join(root, 'ROADMAP.md'), text);
  return root;
}

const scanStatus = (root) => withProjectContext({ targetRoot: root, dataDir: join(root, '.compose/data') },
  () => scanFeatures(join(root, 'docs/features')).find((f) => f.name === 'FEAT-ONE').status);

describe('feature-scan reader', () => {
  test('narrative (default): text IN_PROGRESS beats feature.json PLANNED', () => {
    assert.equal(scanStatus(workspace(null)), 'in_progress');
    assert.equal(scanStatus(workspace('narrative')), 'in_progress');
  });
  test('record: feature.json PLANNED wins', () => {
    assert.equal(scanStatus(workspace('record')), 'planned');
  });
  test('a hand edit shows with no rerun (mtime cache)', () => {
    const root = workspace('narrative');
    assert.equal(scanStatus(root), 'in_progress');
    const p = join(root, 'ROADMAP.md');
    writeFileSync(p, ROADMAP.replace('IN_PROGRESS', 'COMPLETE'));
    const t = new Date(Date.now() + 5000); utimesSync(p, t, t);
    assert.equal(scanStatus(root), 'complete');
  });
});

describe('xref push reader (roadmap_xref_push MCP tool)', () => {
  const run = (root) => pushExternalRefs(root, { resolve: async () => ({ state: 'open', labels: [] }) });
  test('narrative: text IN_PROGRESS derives open, issue already open, nothing to push', async () => {
    const r = await run(workspace('narrative'));
    assert.equal(r.pushed.length, 0);
    assert.equal(r.unchanged, 1);
  });
  test('narrative with text COMPLETE derives closed and pushes', async () => {
    const r = await run(workspace('narrative', ROADMAP.replace('IN_PROGRESS', 'COMPLETE')));
    assert.equal(r.pushed.length, 1);
  });
  test('record: feature.json PLANNED derives open, issue open, nothing to push', async () => {
    const r = await run(workspace('record', ROADMAP.replace('IN_PROGRESS', 'COMPLETE')));
    assert.equal(r.pushed.length, 0);
  });
});

test('effectiveFeatureStatus: not narrative-owned falls through to the record', () => {
  const root = mkdtempSync(join(tmpdir(), 'status-source-readers-'));
  assert.equal(effectiveFeatureStatus(root, 'X-1', 'PLANNED'), 'PLANNED');
});
