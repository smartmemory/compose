import './helpers/git-env-scrub.js';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';
import { parseIdeabox, serializeIdeabox } from '../lib/ideabox.js';
import { ideaboxContext, updateIdea, setPriority, killIdea, resurrectIdea } from '../lib/fluid/ideabox-ops.js';
import { ideaboxView } from '../lib/fluid/ideabox-view.js';
import { renderIdeaboxFrom } from '../lib/fluid/render-ideabox.js';
import { ensureIdeaboxMigrated } from '../lib/fluid/ideabox-migrate.js';

const source = [
  '# Ideas for next year', '', '## Ideas', '',
  '#### IDEA-1 — No group', '**Status:** NEW (needs input) | **Priority:** P3',
  '### Unclustered', '**Theme:** An actual group',
  '#### IDEA-2 — Inside', '**Status:** NEW | **Priority:** P2 (tentative)',
  '#### IDEA-3 — Old', '**Status:** KILLED (scope changed) | **Priority:** P1',
  '**Maps to:** ARCH-1', '**Note:** keep me', '## Killed Ideas', '',
  '#### IDEA-4 — Historical', '**Status:** KILLED | **Priority:** HIGH',
  '**Killed:** 2026-03-04 — resolved', '',
].join('\n');

async function create(t, text) {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_idea_projection_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ideaboxPath = join(root, 'ideabox.md');
  writeFileSync(ideaboxPath, text);
  const provider = await new LocalFluidProvider().init(root);
  await ensureIdeaboxMigrated(provider, ideaboxPath);
  assert.equal(readFileSync(ideaboxPath, 'utf8'), text);
  return ideaboxContext(root, { provider, ideaboxPath });
}

test('import, export and restore retain the distinction between labels and decisions', async t => {
  const ctx = await create(t, source);
  const render = ctx => renderIdeaboxFrom(ctx.provider, { outPath: ctx.ideaboxPath });
  const text = await render(ctx);
  const parsed = parseIdeabox(text);
  assert.deepEqual(parsed.clusters, [{ name: 'Unclustered', theme: 'An actual group', order: 0 }]);
  assert.deepEqual(parsed.ideas.map(i => [i.id, i.priority, i.cluster]), [
    ['IDEA-2', 'P2 (tentative)', 'Unclustered'], ['IDEA-1', 'P3', null],
  ]);
  const [old, historical] = parsed.killed;
  assert.equal(old.cluster, 'Unclustered');
  assert.equal(old.statusLabel, 'KILLED (scope changed)');
  assert.equal(old.killedDate, '');
  assert.equal(old.priority, 'P1');
  assert.equal(old.mapsTo, 'ARCH-1');
  assert.deepEqual(old._extraLines, ['**Note:** keep me']);
  assert.equal(historical.priority, 'HIGH');
  assert.equal(historical.killedDate, '2026-03-04');
  assert.equal(historical.killedReason, 'resolved');
  assert.equal(serializeIdeabox(parsed), text);
  const restored = await create(t, text);
  assert.equal(await render(restored), text);
  const view = await ideaboxView(restored.provider);
  assert.deepEqual(Object.fromEntries(view.ideas.map(i => [i.id, [i.priority, i.priorityLabel]])), {
    'IDEA-1': ['—', 'P3'], 'IDEA-2': ['—', 'P2 (tentative)'],
  });
  assert.equal(view.killed.find(i => i.id === 'IDEA-3').killedDate, '');
  assert.equal((await ensureIdeaboxMigrated(restored.provider, restored.ideaboxPath)).imported.length, 0);
});

test('editing prose leaves labels alone and explicit triage, kill and restore replace only their own labels', async t => {
  const ctx = await create(t, source);
  const edited = await updateIdea(ctx, 'IDEA-1', { title: 'Edited' });
  assert.equal(edited.record.priority, null);
  assert.equal(edited.record.priority_label, 'P3');
  assert.equal(edited.record.status_label, 'NEW (needs input)');
  const killed = await killIdea(ctx, 'IDEA-1', 'deferred');
  assert.equal(killed.record.status_label, null);
  assert.equal(killed.record.priority_label, 'P3');
  const restored = await resurrectIdea(ctx, 'IDEA-1');
  assert.equal(restored.record.priority_label, 'P3');
  const ranked = await setPriority(ctx, 'IDEA-1', 'P1');
  assert.equal(ranked.record.priority, 'P1');
  assert.ok(!ranked.record.priority_label);
  const cleared = await setPriority(ctx, 'IDEA-2', null);
  assert.equal(cleared.record.priority, null);
  assert.ok(!cleared.record.priority_label);
  assert.doesNotMatch(cleared.markdown, /tentative|P3|needs input/);
  assert.equal(serializeIdeabox(parseIdeabox(cleared.markdown)), cleared.markdown);
});

test('a legacy reason without a date stays undated and native events still require a timestamp', async t => {
  const ctx = await create(t, [
    '# Ideas', '## Ideas', '## Killed Ideas', '#### IDEA-5 — Past',
    '**Status:** KILLED', '**Killed:** obsolete', '',
  ].join('\n'));
  const { killed } = await ideaboxView(ctx.provider);
  assert.equal(killed[0].killedDate, '');
  assert.equal(killed[0].killedReason, 'obsolete');
  const text = await renderIdeaboxFrom(ctx.provider, { outPath: ctx.ideaboxPath });
  assert.match(text, /^\*\*Killed:\*\* obsolete$/m);
  assert.equal(serializeIdeabox(parseIdeabox(text)), text);
  const native = await ctx.provider.createRecord({ kind: 'idea', title: 'Native' });
  await assert.rejects(ctx.provider.updateRecord(native.handle, {
    status: 'killed', killed: { at: null, reason: 'unknown' },
  }), /killed\/at/);
});

test('the disposable check reports field loss without printing author text', t => {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_idea_rehearsal_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/product'), { recursive: true });
  const path = join(root, 'docs/product/ideabox.md');
  const run = text => {
    writeFileSync(path, text);
    const call = spawnSync(process.execPath, ['scripts/check-idea-source.mjs', root, '--roundtrip', '--review'], { encoding: 'utf8' });
    assert.equal(readFileSync(path, 'utf8'), text);
    assert.doesNotMatch(call.stdout, /private prose|tentative|Historical/);
    return [call.status, JSON.parse(call.stdout).roundtrip];
  };
  const [status, verified] = run(source);
  assert.equal(status, 0);
  assert.equal(verified.ok, true);
  assert.equal(verified.restored, true);
  const [blocked, skipped] = run([
    '# Ideas', '## Ideas', '#### IDEA-6 — private prose', '**Status:** PROMOTED',
    '**Promoted to:** ACTIVE-1', '**Promoted to:** ACTIVE-2', '',
  ].join('\n'));
  assert.equal(blocked, 2);
  assert.deepEqual(skipped, { skipped: 'blocked' });
  const [code, review] = run([
    '# Ideas', '## Ideas', '#### IDEA-6 — private prose', '**Status:** PROMOTED',
    '**Promoted to:** ACTIVE-1', '**Note:** private prose', '',
  ].join('\n'));
  assert.equal(code, 3);
  assert.equal(review.ok, false);
  assert.deepEqual(review.differences, [{ id: 'IDEA-6', fields: ['_extraLines'] }]);
});

test('examples inside fences never become links or suppress the recorded destination', async t => {
  const ctx = await create(t, [
    '# Ideas', '## Ideas', '#### IDEA-7 — Claimed', '**Status:** PROMOTED',
    '```md', '**Promoted to:** SAMPLE-1', '```', '**Promoted to:** REAL-1', '',
  ].join('\n'));
  const { ideas } = await ideaboxView(ctx.provider);
  assert.equal(ideas[0].promotedTo, 'REAL-1');
  const text = await renderIdeaboxFrom(ctx.provider, { outPath: ctx.ideaboxPath });
  assert.ok(text.includes('```md\n**Promoted to:** SAMPLE-1\n```\n**Promoted to:** REAL-1'));
  assert.equal(serializeIdeabox(parseIdeabox(text)), text);
});
