// Real Compose spec routes and the pinned Stratum handler over a disposable engine run.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachStratumUiRoutes } from '../server/stratum-ui-routes.js';
import { attachStratumSpecRoutes } from '../server/stratum-spec-routes.js';
import { historyWorkflow, privateText, workflowName } from './helpers/history-workflow.js';

describe('workflow history and saved source', () => {
  let root, run, server, api;
  const get = path => fetch(api + path);
  const file = '/specs/' + workflowName;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'compose-history-flow-'));
    run = await historyWorkflow({ ws: root, home: root });
    const app = express();
    assert.equal(await attachStratumUiRoutes(app, { env: { STRATUM_STATE_ROOT: run.dir } }), true);
    app.use(express.json());
    assert.equal(attachStratumSpecRoutes(app, { rootFor: () => root }), true);
    server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    api = 'http://127.0.0.1:' + server.address().port + '/api/stratum-ui';
  });
  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('applies the run detail filter to a workflow reading and a matched file for history only', async () => {
    const raw = await get(file);
    assert.deepEqual(await raw.json(), run.spec);
    const id = '/runs/' + run.runId;
    const detail = await (await get(id)).json();
    assert.ok(detail.workflowVersion);
    assert.equal(detail.workflowVersion, raw.headers.get('x-compose-workflow-version'));
    assert.equal(detail.steps[0].do, 'Review the export. password=[hidden]');
    for (const path of [id + '/spec', id + '/spec?download=1', file + '?history=1']) {
      const response = await get(path);
      assert.equal(response.status, 200);
      const doc = await response.json();
      assert.equal(doc.flows.check.steps[0].do, detail.steps[0].do);
      assert.ok(!JSON.stringify(doc).includes(privateText));
    }
    assert.equal((await get('/runs/missing/spec')).status, 404);
    assert.deepEqual(run.read(), run.original);
  });

  it('refuses to replace the executable workflow with its masked export, even with a current version', async () => {
    const expectedVersion = (await get(file)).headers.get('x-compose-spec-version');
    const spec = structuredClone(run.spec);
    spec.flows.check.steps[0].do = 'Review the export. password=[hidden]';
    const write = () => fetch(api + file, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ spec, expectedVersion }) });
    const refused = await write();
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).code, 'MASKED_HISTORY');
    assert.deepEqual(run.read(), run.original);
    spec.flows.check.steps[0].do = 'A revised instruction';
    const saved = await write();
    assert.equal(saved.status, 200);
    assert.deepEqual(await (await get(file)).json(), spec);
    assert.equal(run.read()[1], run.original[1]);
  });
});
