/**
 * COMP-SUBAPP-STRAT-AUTHOR-1: `/api/stratum-ui/specs`, the flow builder's Save / Open. Real engine
 * (`resolveStratumEngineDist`), a throwaway workspace root (`COMPOSE_TEST_SCRATCH`, else the OS temp dir),
 * never the real `pipelines/`. Loopback port `COMPOSE_TEST_PORT` (a `port_check.py --reserve-test` port), else ephemeral.
 */
import { after, before, describe, it } from 'node:test';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import express from 'express';
import Ajv from 'ajv';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { attachStratumSpecRoutes, MARKER, resolveStratumEngineDist } from '../server/stratum-spec-routes.js';

const started = Date.now();
after(() => console.log(`# stratum-spec-routes wall ${Date.now() - started} ms`));

// COMPOSE_TEST_ENGINE_DIST: another built engine than the installed one, e.g. of a branch beside this one.
const engineDist = process.env.COMPOSE_TEST_ENGINE_DIST || resolveStratumEngineDist();
const hasVersions = !!engineDist && existsSync(join(engineDist, 'engine', 'revision.js'));
const scratch = process.env.COMPOSE_TEST_SCRATCH || tmpdir();

/** A spec the engine accepts: one `set` step whose output feeds the flow output. */
const validSpec = () => ({
  version: 1,
  contracts: { Result: { summary: 'string' } },
  flows: {
    entry: 'main',
    main: {
      input: {},
      output: { from: '${set_1.output}', contract: 'Result' },
      steps: [{ id: 'set_1', set: { summary: '"yes"' }, out: 'Result' }], // an expression: text needs its own quotes
    },
  },
});

// One server for the file, the app behind it swapped per test: with a fixed port, a fresh server per test
// would meet fetch's pooled keep-alive socket to the previous (closed) one.
let current = (_req, res) => res.status(503).end();
let server;
before(async () => {
  server = await new Promise((r) => { const s = createServer((req, res) => current(req, res)).listen(Number(process.env.COMPOSE_TEST_PORT) || 0, '127.0.0.1', () => r(s)); });
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });

async function withApp(root, fn, opts = {}) {
  const app = express();
  app.use(express.json());
  assert.equal(attachStratumSpecRoutes(app, { engineDist, rootFor: () => root, ...opts }), true);
  current = app;
  await fn(`http://127.0.0.1:${server.address().port}/api/stratum-ui/specs`);
}

const post = (url, body, type = 'application/json') => fetch(url, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) });

describe('stratum spec routes', { skip: !engineDist && 'no built Stratum engine' }, () => {
  const root = mkdtempSync(join(scratch, 'stratum-spec-routes-'));
  const pipelines = join(root, 'pipelines');
  const listPipelines = () => { try { return readdirSync(pipelines); } catch { return []; } };
  after(() => rmSync(root, { recursive: true, force: true }));

  it('the engine accepts the fixture spec (precondition)', async () => {
    const { validateSpec } = await import(new URL(`file://${join(engineDist, 'ir', 'validate.js')}`).href);
    assert.deepEqual(validateSpec(validSpec()).errors ?? [], []);
  });

  it('saves a new name, lists it, and reopens the same spec', async () => {
    await withApp(root, async (base) => {
      assert.deepEqual(await (await fetch(base)).json(), []);
      const res = await post(`${base}/smoke-one`, { spec: validSpec() });
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { ok: true, name: 'smoke-one', created: true });
      const text = readFileSync(join(pipelines, 'smoke-one.stratum.yaml'), 'utf8');
      assert.equal(text.split('\n')[0], MARKER);
      assert.deepEqual(await (await fetch(`${base}/smoke-one`)).json(), validSpec());
      const list = await (await fetch(base)).json();
      assert.deepEqual(list.map((r) => r.name), ['smoke-one']);
      // A second save of a builder file overwrites it.
      const again = validSpec();
      again.flows.main.steps[0].set.summary = '"no"';
      chmodSync(join(pipelines, 'smoke-one.stratum.yaml'), 0o640);
      const res2 = await post(`${base}/smoke-one`, { spec: again });
      assert.equal(res2.status, 200);
      assert.equal((await res2.json()).created, false);
      assert.deepEqual(await (await fetch(`${base}/smoke-one`)).json(), again);
      assert.equal(statSync(join(pipelines, 'smoke-one.stratum.yaml')).mode & 0o777, 0o640, 'the mode stays');
      assert.deepEqual(readdirSync(pipelines).filter((f) => f.includes('.tmp')), [], 'no temp file left');
    });
  });

  it('the list says version, project and who may start or change each workflow (contracts/stratum-specs.schema.json)', async () => {
    const own = mkdtempSync(join(scratch, 'paper-lane-'));
    const dir = join(own, 'pipelines');
    const everyone = { who: 'everyone', why: null };
    const nobody = (why) => ({ who: 'nobody', why });
    try {
      await withApp(own, async (base) => {
        const saved = await post(`${base}/good`, { spec: validSpec() });
        const version = saved.headers.get('x-compose-workflow-version');
        writeFileSync(join(dir, 'refused.stratum.yaml'), `${MARKER}\nversion: 1\n`);
        writeFileSync(join(dir, 'torn.stratum.yaml'), `${MARKER}\nversion: [1\n`);
        const answer = await (await fetch(base)).json();
        const validate = new Ajv({ strict: false }).compile(JSON.parse(readFileSync(new URL('../contracts/stratum-specs.schema.json', import.meta.url), 'utf8')));
        assert.ok(validate(answer), JSON.stringify(validate.errors));
        const row = (name) => answer.find((r) => r.name === name);
        for (const r of answer) assert.deepEqual(r.project, { name: basename(own) });
        assert.deepEqual(row('good').access, { start: everyone, change: everyone });
        assert.deepEqual(row('refused').access, { start: nobody('refused'), change: everyone });
        assert.deepEqual(row('torn').access, { start: nobody('unreadable'), change: everyone });
        assert.equal(row('refused').workflowVersion, null);
        assert.ok(!JSON.stringify(answer).includes(own), 'no path');
        if (!hasVersions) { assert.equal(row('good').workflowVersion, null); assert.equal(version, null); return; }
        // The number a run of it stores, not the mark of the file.
        const { StratumEngine } = await import(`file://${join(engineDist, 'engine', 'engine.js')}`);
        const { createEvaluator } = await import(`file://${join(engineDist, 'eval', 'expr.js')}`);
        const run = await new StratumEngine({ stateRoot: join(own, 'state'), evaluator: createEvaluator() }).plan(validSpec(), {});
        assert.equal(row('good').workflowVersion, run.revisionDigest);
        assert.equal(version, run.revisionDigest);
        const read = await fetch(`${base}/good`);
        assert.equal(read.headers.get('x-compose-workflow-version'), run.revisionDigest);
        assert.notEqual(read.headers.get('x-compose-spec-version'), run.revisionDigest);
        chmodSync(dir, 0o555);
        assert.deepEqual((await (await fetch(base)).json()).find((r) => r.name === 'good').access, { start: everyone, change: nobody('read-only') });
        chmodSync(dir, 0o755);
      });
      await withApp(own, async (base) => {
        const good = (await (await fetch(base)).json()).find((r) => r.name === 'good');
        assert.deepEqual([good.workflowVersion, good.access], [null, { start: nobody('no-engine'), change: nobody('no-engine') }]);
      }, { engineDist: null });
    } finally { chmodSync(dir, 0o755); rmSync(own, { recursive: true, force: true }); }
  });

  it('a workflow with Devin cannot be started while Stratum refuses Devin, and Stratum is asked once', async () => {
    const own = mkdtempSync(join(scratch, 'paper-lane-'));
    let asked = 0;
    let refusal = 'Devin is off';
    const opts = { loadDevin: async () => { asked += 1; return { refusal: () => refusal }; } };
    const withAgent = (agent) => { const spec = validSpec(); spec.flows.main.steps = [{ id: 'set_1', do: 'Write it.', agent, out: 'Result' }]; return spec; };
    const starts = async (base) => Object.fromEntries((await (await fetch(base)).json()).map((row) => [row.name, row.access.start.why]));
    try {
      await withApp(own, async (base) => {
        assert.equal((await post(`${base}/claude`, { spec: withAgent('claude') })).status, 201);
        assert.deepEqual(await starts(base), { claude: null });
        assert.equal(asked, 0);
        for (const name of ['one', 'two']) assert.equal((await post(`${base}/${name}`, { spec: withAgent('devin') })).status, 201);
        assert.deepEqual(await starts(base), { claude: null, one: 'devin-refused', two: 'devin-refused' });
        assert.equal(asked, 1);
        refusal = null;
        assert.deepEqual(await starts(base), { claude: null, one: null, two: null });
      }, opts);
    } finally { rmSync(own, { recursive: true, force: true }); }
  });

  it('refuses a bad name with 400', async () => {
    await withApp(root, async (base) => {
      for (const bad of ['Upper', '-lead', 'a_b', 'a'.repeat(65), 'a.b']) {
        const res = await post(`${base}/${encodeURIComponent(bad)}`, { spec: validSpec() });
        assert.equal(res.status, 400, bad);
        assert.equal((await res.json()).code, 'BAD_NAME');
      }
      assert.equal((await fetch(`${base}/Upper`)).status, 400);
    });
  });

  it('never overwrites a file the builder did not write: 409, bytes unchanged, not listed or read', async () => {
    mkdirSync(pipelines, { recursive: true });
    const handFile = join(pipelines, 'build.stratum.yaml');
    const original = 'version: 1\n# hand-written\nflows: {entry: main}\n';
    writeFileSync(handFile, original);
    await withApp(root, async (base) => {
      const res = await post(`${base}/build`, { spec: validSpec() });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.code, 'NOT_BUILDER_FILE');
      assert.match(body.message, /not written by the pipeline builder/);
      assert.equal(readFileSync(handFile, 'utf8'), original);
      assert.equal((await fetch(`${base}/build`)).status, 409);
      assert.ok(!(await (await fetch(base)).json()).some((r) => r.name === 'build'));
    });
  });

  it('refuses a NEW name a shipped pipeline owns (bundled, preset, init-provisioned) with 409 RESERVED_NAME, writing nothing', async () => {
    const fresh = mkdtempSync(join(scratch, 'stratum-spec-reserved-'));
    try {
      await withApp(fresh, async (base) => {
        for (const [name, kind] of [['research', 'bundled'], ['team-feature', 'preset'], ['build', 'init-provisioned']]) {
          const res = await post(`${base}/${name}`, { spec: validSpec() });
          assert.equal(res.status, 409, name);
          const body = await res.json();
          assert.equal(body.code, 'RESERVED_NAME', name);
          const at = { bundled: `bundled/${name}.stratum.yaml`, preset: `presets/${name}.stratum.yaml`, 'init-provisioned': `pipelines/${name}.stratum.yaml` }[kind];
          assert.equal(body.message, `${name} is the ${kind} pipeline at ${at}; pick another name`, name);
          assert.ok(!JSON.stringify(body).includes(homedir()), `${name}: no home path in the body`);
          assert.ok(!/at \//.test(body.message), `${name}: no absolute path`);
          assert.equal(body.error, body.message);
        }
        assert.throws(() => readdirSync(join(fresh, 'pipelines')), /ENOENT/); // nothing created, not even the folder
        assert.equal((await post(`${base}/my-own-flow`, { spec: validSpec() })).status, 201); // an unowned name still saves
      });
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  });

  it('a marker file already under pipelines/ with a reserved name keeps saving', async () => {
    const fresh = mkdtempSync(join(scratch, 'stratum-spec-reserved-'));
    try {
      mkdirSync(join(fresh, 'pipelines'));
      writeFileSync(join(fresh, 'pipelines', 'research.stratum.yaml'), `${MARKER}\nversion: 1\n`);
      await withApp(fresh, async (base) => {
        const res = await post(`${base}/research`, { spec: validSpec() });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { ok: true, name: 'research', created: false });
      });
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  });

  it('refuses an invalid spec with 422 and the engine errors, writing nothing', async () => {
    await withApp(root, async (base) => {
      const bad = validSpec();
      bad.flows.main.steps[0] = { id: 'do_1', do: '', agent: 'claude', after: ['nope'] };
      const res = await post(`${base}/smoke-bad`, { spec: bad });
      assert.equal(res.status, 422);
      const body = await res.json();
      assert.equal(body.code, 'INVALID');
      assert.ok(body.errors.length > 0 && body.errors.every((e) => e.path && e.message));
      assert.ok(!listPipelines().some((f) => f.includes('smoke-bad')));
    });
  });

  it('refuses a non-JSON post (415) and a missing spec (400)', async () => {
    await withApp(root, async (base) => {
      assert.equal((await post(`${base}/smoke-x`, { spec: validSpec() }, 'text/plain')).status, 415);
      assert.equal((await post(`${base}/smoke-x`, {})).status, 400);
    });
  });

  it('without an engine, save is refused (501) and nothing is written', async () => {
    await withApp(root, async (base) => {
      const res = await post(`${base}/smoke-noengine`, { spec: validSpec() });
      assert.equal(res.status, 501);
      assert.equal((await res.json()).code, 'NO_ENGINE');
      assert.ok(!listPipelines().some((f) => f.includes('smoke-noengine')));
    }, { engineDist: null });
  });

  it('mounts nothing in remote mode', async () => {
    const app = express();
    assert.equal(attachStratumSpecRoutes(app, { remote: true, engineDist }), false);
  });
});

describe('resolveStratumEngineDist', () => {
  const root = mkdtempSync(join(scratch, 'stratum-engine-dist-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const touch = (dir) => { mkdirSync(join(dir, 'ir'), { recursive: true }); writeFileSync(join(dir, 'ir', 'validate.js'), ''); return dir; };
  const installed = join(root, 'installed');
  touch(join(installed, 'dist'));
  const sibling = touch(join(root, 'sibling', 'dist'));
  const missing = join(root, 'missing');
  const notInstalled = () => { const e = new Error('nope'); e.code = 'MODULE_NOT_FOUND'; throw e; };

  it('installed package first (the engine that runs builds)', () => {
    assert.equal(resolveStratumEngineDist({ requireResolve: () => join(installed, 'package.json'), siblingDirs: [sibling] }), join(installed, 'dist'));
  });
  it('else the sibling checkout', () => {
    assert.equal(resolveStratumEngineDist({ requireResolve: notInstalled, siblingDirs: [missing, sibling] }), sibling);
  });
  it('else null (validate/plan stay 501, save refused)', () => {
    assert.equal(resolveStratumEngineDist({ requireResolve: notInstalled, siblingDirs: [missing] }), null);
  });
});

it('preserves a changed pipeline across two editors, including save as and stale reopen', { skip: !engineDist && 'no built Stratum engine' }, async () => {
  const fresh = mkdtempSync(join(scratch, 'test_spec_version_'));
  try {
    await withApp(fresh, async base => {
      const url = base + '/edited';
      const spec = validSpec();
      const first = await post(url,{ spec, expectedVersion:null });
      assert.equal(first.status,201);
      const get = await fetch(url);
      const version = get.headers.get('x-compose-spec-version');
      assert.match(version, /^[0-9a-f]{64}$/);
      assert.equal(first.headers.get('x-compose-spec-version'),version);
      assert.deepEqual(await get.json(),spec);
      const edits = ['one','two'].map(summary => {
        const doc = validSpec();
        doc.flows.main.steps[0].set.summary = JSON.stringify(summary);
        return doc;
      });
      const results = await Promise.all(edits.map(doc => post(url,{spec:doc,expectedVersion:version})));
      assert.deepEqual(results.map(r => r.status).sort(),[200,409]);
      assert.equal((await post(url,{spec,expectedVersion:null})).status,409);
      const winner = results.findIndex(r => r.status===200);
      const latest = await fetch(url);
      assert.equal(latest.headers.get('x-compose-spec-version'),results[winner].headers.get('x-compose-spec-version'));
      assert.deepEqual(await latest.json(),edits[winner]);
      assert.equal((await post(url+'-copy',{spec:edits[1-winner],expectedVersion:null})).status,201);
      assert.deepEqual(await (await fetch(url+'-copy')).json(),edits[1-winner]);
    });
  } finally { rmSync(fresh,{recursive:true,force:true}); }
});
