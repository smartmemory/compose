import { deriveId } from '../lib/discover-workspaces.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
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
import { killedWrite } from './helpers/killed-write.js';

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

test('a kill while the files of an enrollment are written does not lock it', async (t) => {
  const { root, review, receipt } = source(t);
  await killedWrite(join(root, '.compose/roadmaps', receipt.digest, 'catalog.json'),
    `(await load('lib/roadmap-enrollment.js')).enroll(args.root, args.review, args.digest);`, { args: { root, review, digest: receipt.digest }, cwd: root });
  assert.equal(enroll(root, review, receipt.digest).digest, receipt.digest);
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
  const { ideaboxContext, addIdea, promoteIdea, previewPromotion, updateIdea } = await import('../lib/fluid/ideabox-ops.js');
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
  const original = await previewPromotion(ctx, record.handle, 'APP-1');
  assert.equal(original.project, 'sample');
  assert.equal(original.action, 'create');
  assert.equal(capture(root).history.events.length, 0);
  await updateIdea(ctx, record.handle, { priority: 'P1' });
  await assert.rejects(promoteIdea(ctx, record.handle, 'APP-1', original.digest), /changed/);
  const reviewAgain = await previewPromotion(ctx, record.handle, 'APP-1');
  await assert.rejects(promoteIdea(ctx, record.handle, 'APP-2', reviewAgain.digest), /changed/);
  assert.equal(capture(root).history.events.length, 0);
  const membership = join(root, '.compose', 'roadmap.json');
  writeFileSync(membership, JSON.stringify({ workspaces: [{ id: 'child', links: ['sample:APP-1'] }], integrationItems: [] }));
  await assert.rejects(previewPromotion(ctx, record.handle, 'APP-1'), /owned by child/);
  writeFileSync(membership, JSON.stringify({ workspaces: [{ id: 'child' }], integrationItems: ['sample:APP-1'] }));
  await assert.rejects(promoteIdea(ctx, record.handle, 'APP-1', reviewAgain.digest), /changed/);
  assert.equal(capture(root).history.events.length, 0);
  rmSync(membership);
  const unlinked = await ctx.provider.getRecord(record.handle);
  const first = await promoteIdea(ctx, record.handle, 'APP-1', reviewAgain.digest);
  assert.equal((await previewPromotion(ctx, record.handle, 'APP-1')).action, 'resume');
  // A01-N5: the answer was lost and the same approval comes again, also when the link to the feature was never written
  assert.deepEqual(await promoteIdea(ctx, record.handle, 'APP-1', reviewAgain.digest), { ...first, createdFeature: false });
  ctx.provider.store.write(unlinked);
  assert.deepEqual((await promoteIdea(ctx, record.handle, 'APP-1', reviewAgain.digest)).planning, first.planning);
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

test('an enrolled local view shows only declared lanes and respects explicit host choices', async (t) => {
  const { readProjects } = await import('../server/project-model.js');
  const { root, review, receipt } = source(t);
  enroll(root, review, receipt.digest);
  const file = join(root, '.compose/compose.json');
  const config = JSON.parse(readFileSync(file));
  config.project = { name: 'sample', lanes: [{ id: 'core' }] };
  writeFileSync(file, JSON.stringify(config));
  const options = { enrolledView: true };
  const lanes = ['core', 'shared'];
  assert.equal(readProjects(root, lanes).configured, false);
  const scoped = readProjects(root, lanes, options);
  assert.equal(scoped.laneIndex.core.project, 'sample');
  assert.deepEqual(scoped.unassigned, ['shared']);
  writeFileSync(file, JSON.stringify({ ...config, projects: { roots: [] } }));
  assert.deepEqual(readProjects(root, lanes, options).projects, []);
});

test('refresh preserves the old version, resolves slug IDs and restores a checkout without private evidence', async (t) => {
  const { root, review, receipt } = source(t);
  const { refreshEnrollment } = await import('../lib/roadmap-enrollment.js');
  const { captureSource } = await import('../lib/roadmap-reader/snapshot.js');
  const { appendFileSync } = await import('node:fs');
  enroll(root, review, receipt.digest);
  appendFileSync(
    join(root, 'docs/ROADMAP.md'),
    [
      '### BOX-1-entry-door — Entry door',
      '**Status:** PLANNED · **Priority:** HIGH',
      '### BOX-2-next — Continue',
      '**Status:** PLANNED · **Depends On:** BOX-1-entry-door',
      '- **APP-5** `PLANNED` — **HIGH.** Real title',
      '2. **APP-6** `PLANNED` · P2 · 2.0 (new, issued yesterday) · bug · Correct the order.',
      '- **APP-7** `COMPLETE` (2026-12-15 — details) — **MEDIUM.** Title — with punctuation.',
      '- ~~**APP-8**~~ — COMPLETE',
    ].join('\n'),
  );
  for (const [code, text] of [
    ['EXTRA-1', '{'],
    ['EXTRA-2', JSON.stringify({ code: 'EXTRA-2', status: 'PLANNED', depends_on: ['FIX-1'] })],
  ]) {
    mkdirSync(join(root, 'docs/features', code));
    writeFileSync(join(root, 'docs/features', code, 'feature.json'), text);
  }
  const next = { decisions: { sourceRevision: captureSource(root).data.revision }, work: [] };
  const preview = refreshEnrollment(root, next, receipt.digest);
  assert.throws(() => refreshEnrollment(root, next, receipt.digest, 'wrong'), /preview changed/);
  assert.equal(capture(root).data.features.length, 2);
  refreshEnrollment(root, next, receipt.digest, preview.digest);
  const { data } = capture(root);
  const item = (code) => data.features.find((f) => f.code === code);
  assert.equal(item('BOX-1-ENTRY-DOOR').legacyId, 'BOX-1-entry-door');
  assert.deepEqual(item('BOX-2-NEXT').depends_on, ['sample:BOX-1-ENTRY-DOOR']);
  assert.deepEqual(item('EXTRA-2').depends_on, ['sample:FIX-1']);
  assert.deepEqual([item('APP-5').title, item('APP-5').priority], ['Real title', 'HIGH']);
  assert.deepEqual([item('APP-6').title, item('APP-6').priority], ['Correct the order.', 'P2']);
  assert.equal(item('APP-7').title, 'Title — with punctuation.');
  assert.ok(data.skipped.some((f) => f.id === 'APP-8'));
  assert.ok(data.skipped.some((f) => f.id === 'EXTRA-1'));
  rmSync(join(root, '.compose/roadmaps', preview.digest, 'evidence.json'));
  const portable = capture(root).data;
  assert.ok(portable.importSummary.localEvidenceUnavailable);
  const { readToolMap } = await import('../server/roadmap-map-tools.js');
  const summary = readToolMap(root);
  assert.equal(summary.scope.localEvidenceUnavailable, true);
  assert.equal(summary.scope.tasks, null);
  assert.equal(summary.records_file, null);
  assert.equal(summary.scope.source, portable.importSummary.source);
  assert.match(summary.print, /tasks unavailable/);
  assert(summary.children.every((b) => b.open_tasks === null && b.drift === null));
  const feature = readToolMap(root, { feature: 'FIX-1' });
  assert.equal(feature.node.children, null);
  assert.equal(feature.node.open_tasks, null);
  assert.deepEqual(feature.node.flags, {});
  assert.equal(feature.total, null);
  assert.equal(readToolMap(root, { flag: 'open-with-no-task' }).children.length, 0);
  assert.deepEqual(
    portable.features.map((f) => f.id),
    data.features.map((f) => f.id),
  );
});

test('standing CLI writes only canonical records and reads settle interrupted writes without a client', async (t) => {
  const { root, review, receipt, config } = source(t);
  const { spawnSync } = await import('node:child_process');
  const { renameSync, existsSync } = await import('node:fs');
  const { refreshEnrollment } = await import('../lib/roadmap-enrollment.js');
  enroll(root, review, receipt.digest);
  const records = config.products[0].projects[0].records;
  const policy = JSON.stringify({ root, workspace: 'sample', actor: 'test', projects: { sample: { records } } });
  const cli = (...args) => {
    const result = spawnSync(
      process.execPath,
      [
        'bin/compose.js',
        'roadmap',
        ...args,
        '--roadmap',
        join(root, 'docs/ROADMAP.md'),
        '--features',
        join(root, 'docs/features'),
      ],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, COMPOSE_ROADMAP_POLICY: policy } },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const request = [
    'file',
    'APP-3',
    '--title',
    'New item',
    '--kind',
    'bug',
    '--came-from',
    'UNIT-1',
    '--priority',
    'P1',
  ];
  const file = join(root, records, 'APP-3/feature.json');
  assert.equal(cli(...request, '--dry-run').after.description, 'New item');
  assert.equal(existsSync(file), false);
  assert.equal(cli(...request).receipt.sequence, 1);
  assert.equal(JSON.parse(readFileSync(file)).filing['came-from'], 'UNIT-1');
  assert.equal(existsSync(join(root, 'docs/features/APP-3')), false);
  const changes = join(root, '.compose/roadmap-changes'),
    pending = join(changes, 'pending.json');
  renameSync(join(changes, '0000000001.json'), pending);
  const original = readFileSync(pending);
  assert.throws(() => capture(root), /Pending roadmap/);
  assert.throws(() => getRoadmap(root), /Pending roadmap/);
  assert.equal(composedRoadmaps([{ id: deriveId({ root }).id, root, member: null }]).workspaces[0].unavailable, true);
  assert.deepEqual(readFileSync(pending), original);
  assert.equal(capture(root, { readOnly: false }).history.events[0].sequence, 1);
  assert.equal(existsSync(pending), false);
  const before = readFileSync(file);
  assert.equal(cli('set-status', 'APP-3', 'PARKED', '--note', 'Defer').receipt.sequence, 2);
  renameSync(join(changes, '0000000002.json'), pending);
  writeFileSync(file, Buffer.concat([before, Buffer.from('\n')]));
  assert.throws(() => capture(root), /Pending roadmap/);
  assert.throws(() => capture(root, { readOnly: false }), /conflict/);
  assert.ok(existsSync(pending));
  writeFileSync(file, before);
  assert.equal(cli('set-status', 'APP-3', 'PARKED', '--note', 'New session').receipt.sequence, 2);
  assert.equal(JSON.parse(readFileSync(file)).status, 'PARKED');
  assert.equal(existsSync(pending), false);
  assert.throws(() => refreshEnrollment(root, review, receipt.digest), /edited/);
});

test('an explicit mapping preserves work identity and uses the enrolled record for intake', async (t) => {
  const { root, review, receipt } = source(t);
  const { userInfo } = await import('node:os');
  const { workService } = await import('../lib/work-service.js');
  const { openLocalWork } = await import('../lib/work-control-host.js');
  enroll(root, review, receipt.digest);
  const policy = {
    workspace: 'sample',
    project: 'desk',
    roadmapProject: 'sample',
    controller: 'compose',
    policyRevision: '1',
    maxMinutes: 15,
    catalogs: { desk: {} },
    accounts: { [userInfo().username]: 'operator' },
    participants: { operator: { roles: ['file', 'link'], routeRevision: '1' } },
  };
  const dir = join(root, '.compose/data/work-control');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(root, '.compose/compose.json'),
    JSON.stringify({ project: { name: 'desk', lanes: [], modules: [] }, paths: { roadmap: 'docs/ROADMAP.md' } }),
  );
  const bind = () => writeFileSync(join(dir, 'policy.json'), JSON.stringify(policy));
  bind();
  const { command, previewDigest } = workService(root, 'prepare', {
    mode: 'intake',
    project: 'desk',
    work: 'W1',
    features: [{ code: 'FIX-2' }],
    description: 'Scope',
    deliverable: 'Update',
    criteria: ['Verify'],
  });
  assert.equal(command.context.subject.project, 'desk');
  assert.equal(
    command.change.features[0].sha256,
    capture(root).data.features.find((f) => f.code === 'FIX-2').files['feature.json'],
  );
  workService(root, 'submit', { command, previewDigest });
  const handoffs = openLocalWork(root, { system: true });
  assert.equal(handoffs.roadmapProject, 'sample');
  assert.deepEqual(handoffs.monitoring().records[0].features, ['FIX-2']);
  assert.ok(handoffs.editorOptions().features.includes('FIX-2'));
  policy.roadmapProject = 'Sample';
  bind();
  assert.throws(() => openLocalWork(root), /does not match/);
});

test('the original map and find routes show the enrolled snapshot, even after legacy edits', async (t) => {
  const { default: express } = await import('express');
  const { once } = await import('node:events');
  const { attachRoadmapMapRoutes } = await import('../server/roadmap-map-routes.js');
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
  const app = express();
  const { attachReader } = await import('../server/roadmap-reader.js');
  app.use((req, res, next) => {
    req.workspace = { root, id: 'sample' };
    next();
  });
  attachRoadmapMapRoutes(app, { getRoot: () => root, warn: () => {} });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await once(server, 'listening');
  const get = async (path, workspace = 'sample', status = 200) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/map' + path, {
      headers: { 'X-Compose-Workspace-Id': workspace },
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const records = await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader', {
    headers: { 'X-Compose-Workspace-Id': 'sample' },
  });
  assert.equal(records.status, 200);
  const { cut, revision } = await records.json();
  const one = await get('');
  assert.equal(one.scope.cut, cut);
  assert.equal(one.scope.revision, revision);
  assert.equal((await get('/find?q=FIX-1&cut=' + encodeURIComponent(cut))).scope.cut, cut);
  assert.equal(one.scope.workspace, 'sample');
  assert.equal(one.scope.features, 2);
  assert.equal(
    one.children.reduce((n, b) => n + b.children, 0),
    2,
  );
  await get('/find?q=FIX-1', 'other', 409);
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 — Wrong title\n**Status:** BLOCKED\n');
  const create = {
    workspace: 'sample',
    project: 'sample',
    code: 'POST-1',
    operation: 'create',
    request: 'add',
    reason: 'Track after transfer',
    values: { description: 'Additional item' },
  };
  const { digest } = roadmapService(root, 'preview', create);
  roadmapService(root, 'apply', { ...create, digest });
  const found = await get('/find?q=POST-1');
  assert.equal(found.total, 1);
  assert.equal(found.matches[0].canonicalId, 'sample:POST-1');
  assert.deepEqual(found.counts, { block: 0, feature: 1, task: 0 });
  assert.equal(found.evidence.archived.total, 0);
  assert.equal((await get('/find?q=sample%3APOST-1')).matches[0].rank, 'exact');
  assert.equal((await get('/entry?id=FIX-1&part=plan')).scope.cut, found.scope.cut);
  writeFileSync(join(root, 'docs/features/FIX-1/plan.md'), 'New plan');
  await get('/entry?id=FIX-1&part=plan&cut=' + found.scope.cut, 'sample', 409);
  assert.equal(found.scope.features, 3);
  assert.equal(found.scope.sourceChanged, true);
  assert.notEqual(found.scope.revision, one.scope.revision);
  const group = await get('?block=' + encodeURIComponent(found.matches[0].path[0].id));
  assert.ok(group.children.some((row) => row.id === 'POST-1'));
  const entry = await get('/entry?id=FIX-1');
  assert.equal(entry.status, 'PLANNED');
  assert.match(entry.entry.text, /Keep source/);
  assert.doesNotMatch(entry.entry.text, /Wrong title/);
  const units = await get('/units');
  assert.equal(units.scope.revision, found.scope.revision);
  assert.ok(units.records['POST-1']);
  const current = await get('?cut=' + encodeURIComponent(found.scope.cut));
  assert.equal(current.scope.cut, found.scope.cut);
  await get('?cut=' + encodeURIComponent(one.scope.cut), 'sample', 409);

  // A checkout can replace just one record without a Compose receipt.
  const file = join(root, config.products[0].projects[0].records, 'FIX-1', 'feature.json');
  const record = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...record, description: 'Recovered title' }));
  await get('?cut=' + found.scope.cut, 'sample', 409);
  const recovered = await get('/find?q=Recovered');
  assert.equal(recovered.matches[0].id, 'FIX-1');
  assert.notEqual(recovered.scope.revision, found.scope.revision);
  await get('?cut=' + found.scope.cut, 'sample', 409);
});

test('CLI and MCP use the enrolled hierarchy even if the old narrative changes', async (t) => {
  const { root, review, receipt } = source(t);
  enroll(root, review, receipt.digest);
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FOREIGN-1 — Retired source\n**Status:** BLOCKED\n');
  const { toolRoadmapMap } = await import('../server/compose-mcp-tools.js');
  const { withProjectContext, prepareProject } = await import('../server/project-root.js');
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { TEST_RECORDS_FILE } = await import('../lib/roadmap-map.js');
  const cli = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [fileURLToPath(new URL('../bin/compose.js', import.meta.url)), 'roadmap', 'map', '--json', ...args],
        {
          cwd: root,
          env: { ...process.env, COMPOSE_TARGET: root, COMPOSE_NO_UPDATE_CHECK: '1', COMPOSE_NO_PLUGIN_INSTALL: '1' },
          encoding: 'utf8',
        },
      ),
    );
  const mcp = (opts) => withProjectContext(prepareProject(root, { create: false }), () => toolRoadmapMap(opts));
  const snap = capture(root).data;
  const group = snap.features[0].parent;
  for (const item of [cli('--block', group), await mcp({ block: group })]) {
    assert.equal(item.scope?.revision, snap.revision);
    assert.equal(item.scope.workspace, 'sample');
    assert.equal(item.scope.sourceChanged, true);
    assert.equal(item.total, 2);
    assert.deepEqual(
      item.children.map((c) => c.canonicalId),
      snap.features.map((f) => f.id),
    );
    assert.equal(item.children[0].status, 'PLANNED');
  }
  const first = await mcp({ block: group, limit: 1 });
  assert.equal(first.next_offset, 1);
  const next = cli('--block', group, '--offset', String(first.next_offset), '--revision', first.scope.revision);
  assert.equal(next.next_offset, null);
  assert.deepEqual(
    [...first.children, ...next.children].map((row) => row.id),
    ['FIX-1', 'FIX-2'],
  );
  await assert.rejects(mcp({ block: group, offset: 1, revision: 'outdated' }), /revision changed/);
  await assert.rejects(mcp({ offset: -1 }), /offset/);
  assert.equal((await mcp({ feature: 'FIX-1' })).node.canonicalId, 'sample:FIX-1');
  assert.equal(cli('--feature', 'FIX-1').node.canonicalId, 'sample:FIX-1');
  assert.equal((await mcp({ records: TEST_RECORDS_FILE })).test_roadmap, true);
  assert.equal(cli('--records', TEST_RECORDS_FILE).level, 'block');
});

test('a reviewed migration note preserves the canonical plan in a combined view', t => {
  const { root, review } = source(t);
  const reason = 'Confirmed original status and scope';
  review.statuses = { 'FIX-1': { before:'PLANNED', after:'PLANNED', reason } };
  const { receipt } = prepareEnrollment(root, review);
  enroll(root, review, receipt.digest);
  const { workspaces } = composedRoadmaps([{ id: deriveId({ root }).id, root, member: null }]);
  const row = workspaces[0].rows.find(r => r.id === 'sample:FIX-1');
  assert.ok(row.note.includes(reason));
  assert.equal(row.uncertain, false);
});
