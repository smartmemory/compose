// A design review opened before its feature has a tracker item must still hold that feature in Planning.
// The gate comes from the real server writer and is read back through the real items projection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { withProjectContext } from '../server/project-root.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { waveProject } from './helpers/wave-project.js';
import { decisionProject, openDecisions } from '../src/components/roadmap/reader/decisionPaths.js';

const row = code => ({ id: code, code, project: 'demo', depends_on: [], status: 'PLANNED' });

test('the projected review with no tracker item holds its own feature', async t => {
  const root = mkdtempSync(join(tmpdir(), 'test_design_link_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.compose/data');
  const artifact = 'docs/features/AX-1/design.md';
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'docs/features/AX-1'), { recursive: true });
  writeFileSync(join(root, artifact), 'Design');
  const workspaceId = deriveId({ root }).id;
  const app = express();
  app.use((req, res, next) => withProjectContext({ targetRoot: root, dataDir: dir, workspaceId }, next));
  const { requestDesignReview } = attachVisionRoutes(app, {
    store: new VisionStore(dir), projectRoot: root, scheduleBroadcast() {}, broadcastMessage() {},
  });
  requestDesignReview({ id: 'design-one', featureCode: 'AX-1', documentFile: artifact, document: 'Design' });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const vision = await (await fetch('http://127.0.0.1:' + server.address().port + '/api/vision/items')).json();

  const [gate] = vision.gates;
  assert.deepEqual([gate.itemId, gate.flowId, gate.stepId], [null, 'design-AX-1', 'design_gate']);
  const found = openDecisions(catalog([row('AX-1'), row('AX-10')]), 'demo', { vision });
  assert.deepEqual(found.list.map(d => [d.key, d.rows.map(r => r.code)]), [['approval:' + gate.id, ['AX-1']]]);
  assert.equal(found.unplaced, 0);
});

for (const enrolled of [false, true]) {
  test('the reader keeps a design review in its own ' + (enrolled ? 'root portfolio project' : 'ordinary workspace'), t => {
    const project = waveProject({ enrolled });
    t.after(project.close);
    const { data } = capture(project.root);
    const gate = { id:'test-design', status:'pending', itemId:null, stepId:'design_gate', flowId:'design-BASE-1' };
    const found = openDecisions(catalog(data.features), decisionProject(data), {vision:{items:[],gates:[gate]}});
    assert.deepEqual(found.list.map(d=>d.rows.map(r=>r.id)), [[enrolled ? 'app:BASE-1' : 'BASE-1']]);
    assert.equal(found.unclear,0);
    assert.equal(found.unplaced,0);
  });
}

test('a contradictory design review cannot highlight the tracker of a different feature',()=>{
  const pending = {id:'d',status:'pending',itemId:'test',stepId:'design_gate',flowId:'design-BASE-1'};
  const items = [{id:'test',featureCode:'SHOW-1'}];
  const found = openDecisions(catalog([row('BASE-1'),row('SHOW-1')]),'demo',{vision:{items,gates:[pending]}});
  assert.deepEqual(found.list,[]);
  assert.equal(found.unclear,1);
});
