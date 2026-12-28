import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectIdeaSource } from '../lib/fluid/idea-source.js';
import { reconcileIdeas } from '../lib/fluid/idea-reconciliation.js';

test('review separates a joint receipt from both entries and ignores prose, examples and unrelated headings', () => {
  const review = inspectIdeaSource([
    '## Ideas', '#### IDEA-1 — A', '**Status:** PROMOTED → CORE-1 | **Priority:** P2',
    '**Maps to:** OTHER-1', '```md', '**Status:** NEW', '**Promoted to:** EXAMPLE-3', '```',
    '### A heading', '**Status:** NEW', '## Promoted Ideas', '### IDEA-2 — B → TITLE-2',
    '**Status:** NEW', '### IDEA-1 + IDEA-2 — combined → CORE-1', '### IDEA-3 → unknown',
    '## Killed Ideas', '### IDEA-1 — Different work', '**Status:** KILLED private reason',
  ].join('\n'));
  assert.equal(JSON.stringify(review).includes('private reason'), false);
  const { items } = reconcileIdeas(review, { features: [{ id: 'CORE-1', code: 'CORE-1', status: 'PLANNED' }] });
  assert.deepEqual(items[0].entries, [2, 17]);
  assert.deepEqual(items[0].receipts, [14]);
  assert.deepEqual(items[0].reasons, ['ID reused', 'Status differs']);
  assert.deepEqual(items[1].entries, [12]);
  assert.deepEqual(items[1].receipts, [14]);
  assert.deepEqual(items[1].reasons, ['Status differs', 'Section differs']);
  for (const item of items.slice(0, 2)) assert.deepEqual(item.targets, [
    { code: 'CORE-1', state: 'found', id: 'CORE-1', status: 'PLANNED' },
  ]);
  assert.deepEqual(items[2].reasons, ['Missing original', 'Target unclear']);
});

test('preserve qualified IDs and ambiguous, historical, held and absent targets without inventing a link', () => {
  const review = inspectIdeaSource([
    '## Ideas', '#### IDEA-1 — First', '**Status:** PROMOTED → one:SHARED-1',
    '#### IDEA-2 — Second', '**Status:** PROMOTED → SHARED-1 + OLD-1 + MISSING-1 + HELD-1',
    '## Promoted Ideas', '### IDEA-1 → ALIAS-1',
  ].join('\n'));
  const result = reconcileIdeas(review, {
    workspace: 'suite', revision: 'revision', membershipRevision: 'member',
    features: [
      { project: 'one', code: 'SHARED-1', id: 'one:SHARED-1', aliases: ['one:ALIAS-1'], status: 'DONE' },
      { project: 'two', code: 'SHARED-1', id: 'two:SHARED-1', status: 'NEW' },
      { id: 'HELD-1', ownershipHold: 'Unclassified' },
    ],
    references: [{ id: 'OLD-1' }],
  });
  assert.equal(result.membership, 'member');
  assert.deepEqual(result.items[0].reasons, []);
  assert.deepEqual(result.items[0].targets.map(t => t.id), ['one:SHARED-1', 'one:SHARED-1']);
  assert.deepEqual(result.items[1].reasons, ['Targets differ', 'Check roadmap']);
  assert.deepEqual(result.items[1].targets.map(t => t.state), ['ambiguous', 'reference', 'missing', 'disputed']);
  assert.ok(result.items[1].targets.every(t => !t.id));
});

test('disposable check respects child ownership, returns only metadata and keeps blocked sources intact', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_idea_check_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['.compose', 'docs/product', 'docs/features/CHILD-1']) mkdirSync(join(root, dir), { recursive: true });
  const put = (path, data) => writeFileSync(join(root, path), JSON.stringify(data));
  put('.compose/compose.json', { workspaceId: 'parent', roadmap: { narrative: true }, paths: { roadmap: 'ROADMAP.md' } });
  put('.compose/roadmap.json', { workspaces: [{ id: 'child', links: ['CHILD-1'] }], integrationItems: [] });
  put('docs/features/CHILD-1/feature.json', { code: 'CHILD-1', status: 'PLANNED', description: 'private data' });
  writeFileSync(join(root, 'ROADMAP.md'), '## Phase 1: Test\n\n| ID | Item | Status |\n|---|---|---|\n| CHILD-1 | private | PLANNED |\n');
  const path = join(root, 'docs/product/ideabox.md');
  const original = '## Ideas\n#### IDEA-4 — private title\n**Status:** NEW\n#### IDEA-4 — private duplicate\n**Status:** PROMOTED → CHILD-1\n';
  writeFileSync(path, original);
  const files = readdirSync(root, { recursive: true });
  const report = spawnSync(process.execPath, ['scripts/check-idea-source.mjs', root, '--review', '--roadmap'], { encoding: 'utf8' });
  assert.equal(report.status, 2, report.stderr);
  assert.doesNotMatch(report.stdout, /private/);
  const { comparison, imported } = JSON.parse(report.stdout);
  assert.equal(imported.ideas, 0);
  assert.equal(comparison.flagged, 1);
  assert.deepEqual(comparison.items[0].targets, [{ code: 'CHILD-1', state: 'disputed' }]);
  assert.equal(readFileSync(path, 'utf8'), original);
  assert.deepEqual(readdirSync(root, { recursive: true }), files);
});

test('a feature linking one idea back does not verify both halves of a joint claim', () => {
  const review = inspectIdeaSource('## Promoted Ideas\n### IDEA-7 + IDEA-8 → CORE-1');
  const { items } = reconcileIdeas(review, {
    features: [{ code: 'CORE-1', id: 'CORE-1', promotedFrom: 'IDEA-7', status: 'DONE' }],
  });
  assert.equal(items[0].targets[0].linked, true);
  assert.deepEqual(items[1].targets[0], { code: 'CORE-1', state: 'source differs' });
  assert.ok(items[1].reasons.includes('Check roadmap'));
});
