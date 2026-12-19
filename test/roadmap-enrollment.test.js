import { getRoadmap } from '../lib/get-roadmap.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { capture, documentAt } from '../lib/roadmap-reader/snapshot.js';
import { prepareEnrollment, enroll, rollbackEnrollment } from '../lib/roadmap-enrollment.js';
import { roadmapService } from '../lib/roadmap-service.js';
import { setFeatureStatus } from '../lib/feature-writer.js';

function source(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test-enrollment-')));
  const root = join(parent, 'sample');
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features/FIX-1'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(
    join(root, 'docs/ROADMAP.md'),
    '### FIX-1 — Keep source\n**Status:** PLANNED\n\n### FIX-2 — Second\n**Status:** IN_PROGRESS\n',
  );
  writeFileSync(join(root, 'docs/features/FIX-1/design.md'), 'Original design');
  writeFileSync(
    join(root, 'docs/features/FIX-1/feature.json'),
    JSON.stringify({ code: 'FIX-1', status: 'PLANNED', roadmap: { kind: 'Bug' } }),
  );
  const before = capture(root).data;
  const review = { decisions: { sourceRevision: before.revision }, work: [] };
  const { receipt, config } = prepareEnrollment(root, review);
  return { root, review, before, receipt, config };
}

test('preview pins the source and the exact enrollment, preserving links, original files, and safe rollback', async (t) => {
  const { root, review, before, receipt } = source(t);
  assert.throws(() => enroll(root, review, 'wrong'), /preview changed/);
  assert.equal(capture(root).data.revision, before.revision);
  assert.deepEqual(enroll(root, review, receipt.digest), receipt);
  const snap = capture(root);
  assert.equal(snap.data.features.length, 2);
  assert.equal(snap.data.features[0].bug, true);
  assert.ok(snap.data.features[0].aliases.includes('FIX-1'));
  assert.equal(documentAt(snap, 'sample:FIX-1', 'design.md').text, 'Original design');
  assert.match(documentAt(snap, 'sample:FIX-1', 'entry').text, /Keep source/);
  assert.equal(enroll(root, review, receipt.digest).already, true);
  await assert.rejects(setFeatureStatus(root, { code: 'FIX-1', status: 'IN_PROGRESS' }), /Enrolled/);
  rollbackEnrollment(root, receipt.digest);
  assert.equal(capture(root).data.revision, before.revision);
  writeFileSync(join(root, 'docs/features/FIX-1/design.md'), 'Revised');
  assert.throws(() => enroll(root, review, receipt.digest), /source changed/);
});

test('selection leaves progress alone and an edited destination cannot be silently rolled back', (t) => {
  const { root, review, receipt, config } = source(t);
  enroll(root, review, receipt.digest);
  const prior = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => {
    if (prior == null) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = prior;
  });
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({
    root,
    workspace: 'sample',
    actor: 'planner',
    projects: { sample: { records: config.products[0].projects[0].records } },
  });
  const command = {
    workspace: 'sample',
    project: 'sample',
    code: 'FIX-1',
    operation: 'edit',
    reason: 'Include in delivery',
    request: 'test-select',
    values: { commitment: 'active' },
  };
  assert.throws(
    () => roadmapService(root, 'preview', { ...command, values: { status: 'IN_PROGRESS', commitment: 'active' } }),
    /active plan/,
  );
  assert.throws(
    () =>
      roadmapService(root, 'preview', {
        ...command,
        operation: 'create',
        code: 'NEW-1',
        values: { description: 'Skip backlog', commitment: 'active' },
      }),
    /backlog/,
  );
  const { digest } = roadmapService(root, 'preview', command);
  roadmapService(root, 'apply', { ...command, digest });
  const snap = capture(root);
  const selected = getRoadmap(root, { commitment: 'active' });
  assert.deepEqual(selected.selection, { active: 1, backlog: 1 });
  assert.equal(selected.rows[0].code, 'FIX-1');
  assert.equal(selected.stale, false);
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 changed externally');
  const legacyEdit = getRoadmap(root, { commitment: 'backlog' });
  assert.equal(legacyEdit.stale, true);
  assert.equal(legacyEdit.rows[0].code, 'FIX-2');
  assert.equal(snap.data.features[0].commitment, 'active');
  assert.equal(snap.data.features[0].status, 'PLANNED');
  assert.equal(snap.history.events[0].before.commitment, 'backlog');
  assert.equal(snap.history.events[0].after.commitment, 'active');
  assert.throws(() => rollbackEnrollment(root, receipt.digest), /refused/);
  assert.equal(JSON.parse(readFileSync(join(root, 'docs/features/FIX-1/feature.json'))).commitment, undefined);
});

test('Ideabox promotion preserves the idea and creates exactly one unselected backlog item', async (t) => {
  const { ideaboxContext, addIdea, promoteIdea } = await import('../lib/fluid/ideabox-ops.js');
  const { root, review, receipt, config } = source(t);
  enroll(root, review, receipt.digest);
  const prior = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => {
    if (prior == null) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = prior;
  });
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({
    root,
    workspace: 'sample',
    actor: 'planner',
    projects: { sample: { records: config.products[0].projects[0].records } },
  });
  const ctx = await ideaboxContext(root);
  const { record } = await addIdea(ctx, { title: 'Explore an approach', body: 'Original source material' });
  const first = await promoteIdea(ctx, record.handle, 'APP-1');
  assert.equal(first.createdFeature, true);
  assert.equal(first.record.body, record.body);
  assert.deepEqual(first.planning, { workspace: 'sample', project: 'sample' });
  assert.ok(first.record.links.some((l) => l.type === 'promoted_to' && l.target === 'APP-1'));
  assert.equal((await promoteIdea(ctx, record.handle, 'APP-1')).createdFeature, false);
  await assert.rejects(promoteIdea(ctx, record.handle, 'OTHER-1'), /conflict/);
  const { data, history } = capture(root);
  const planned = data.features.find((f) => f.code === 'APP-1');
  assert.equal(planned.promotedFrom, record.handle);
  assert.equal(planned.commitment, 'backlog');
  assert.equal(history.events.length, 1);
});

test('an enrolled local view shows only declared lanes and respects explicit host choices',async t=>{
  const { readProjects } = await import('../server/project-model.js');
  const {root,review,receipt}=source(t);
  enroll(root,review,receipt.digest);
  const file=join(root,'.compose/compose.json');
  const config=JSON.parse(readFileSync(file));
  config.project={name:'sample',lanes:[{id:'core'}]};
  writeFileSync(file,JSON.stringify(config));
  const options={enrolledView:true};
  const lanes=['core','shared'];
  assert.equal(readProjects(root,lanes).configured,false);
  const scoped=readProjects(root,lanes,options);
  assert.equal(scoped.laneIndex.core.project,'sample');
  assert.deepEqual(scoped.unassigned,['shared']);
  writeFileSync(file,JSON.stringify({...config,projects:{roots:[]}}));
  assert.deepEqual(readProjects(root,lanes,options).projects,[]);
});
