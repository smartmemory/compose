/**
 * launch-world.js: a small bound workspace with one roadmap project, an ops folder with queue rows and briefs, and a stand-in
 * launcher. Nothing real is started: the launcher is an injected function, the fleet reader a script that prints `fleet.json`.
 */
import express from 'express';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachLaunchScopeRoutes } from '../../server/launch-scope-routes.js';

const TOKEN = 'launch-world';
const WORKSPACE = 'desk';

export async function launchWorld(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_launch_world_')));
  const write = (path, value) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
    return join(root, path);
  };
  write('.compose/compose.json', { workspaceId: WORKSPACE, paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { narrative: true } });
  write('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'app', root: '.' }] });
  const feature = (code, extra = {}) => write(`docs/features/${code}/feature.json`,
    { code, description: 'Work ' + code, status: 'PLANNED', commitment: 'active', level: 'feature', links: [], ...extra });
  feature('RD-1');
  const units = join(root, 'ops/units');
  const rows = {};
  const queue = (id, row) => { rows[id] = row; write('ops/queues/print-units.json', { units: rows }); };
  const unit = (id, code, extra = {}) => {
    write(`ops/units/${id}/brief.md`, `# ${id}\n\nmodel: sonnet\nwork-kind: fix-round\n\n## Do\nwork\n`);
    queue(id, { state: 'ready', dispatched_at: null, title: 'Unit ' + id, roadmap_id: code, ...extra });
  };
  unit('RD1-A', 'RD-1');
  for (const s of ['detach_job.py', 'wave_plan.py', 'cadence_list.py']) write('scripts/' + s, '');
  const fleetFile = write('fleet.json', { ok: true, data: { count: 0, max: 4, jobs: [] } });
  const stratum = write('stratum.sh', `#!/bin/sh\ncat "${fleetFile}"\n`);
  chmodSync(stratum, 0o755);

  const saved = process.env.COMPOSE_ROADMAP_POLICY;
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ root, workspace: WORKSPACE, actor: 'planner', projects: { app: { records: 'docs/features' } } });
  const calls = [];
  const world = {
    programs: [], root, units, write, feature, unit, queue, rows, calls,
    fleet: (jobs) => write('fleet.json', { ok: true, data: { count: jobs.length, max: 4, jobs } }),
    /** What the launcher answers; the default accepts, as the real one does with its --json line. */
    answer: (args) => {
      const at = (flag) => args[args.indexOf(flag) + 1];
      return { code: 0, stderr: '', stdout: JSON.stringify({ label: at('--label'), session: at('--session'), account: 'seat1',
        mark: at('--label') + ':' + calls.length, brief_sha256: createHash('sha256').update(readFileSync(at('--brief'))).digest('hex') }) };
    },
  };
  const app = express();
  world.app = app;
  app.use(express.json(), (req, res, next) => { req.workspace = { id: WORKSPACE, root }; next(); });
  const cfg = {
    sources: { queuesDir: join(root, 'ops/queues') }, python: 'py-stub', scriptsDir: join(root, 'scripts'), unitsDir: units,
    queuesDir: join(root, 'ops/queues'), cwd: root, claimsDir: join(root, 'claims'), stratumRoot: join(root, 'flows'),
  };
  world.cfg = cfg;
  attachLaunchScopeRoutes(app, {
    cfg, env: { HOME: root, PATH: process.env.PATH, COMPOSE_FLEET_STRATUM_BIN: stratum }, log: () => {},
    // What runs on this computer: nothing but this test, unless a case says otherwise.
    programs: () => world.programs,
    guard: (req, res, next) => (req.get('x-compose-token') === TOKEN ? next() : res.status(401).json({ error: 'Unauthorized' })),
    run: async (file, args) => {
      if (args[0].endsWith('cadence_list.py')) return { code: 0, stdout: JSON.stringify(world.authorCheck ?? { decision: 'pass' }), stderr: '' };
      calls.push(args);
      return world.answer(args);
    },
  });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  t.after(() => {
    server.close();
    if (saved === undefined) delete process.env.COMPOSE_ROADMAP_POLICY; else process.env.COMPOSE_ROADMAP_POLICY = saved;
    if (existsSync(root)) rmSync(root, { recursive: true, force: true });
  });
  const headers = { 'content-type': 'application/json', 'x-compose-token': TOKEN, 'X-Compose-Workspace-Id': WORKSPACE };
  const call = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`,
      { headers, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  world.get = (path) => call(path);
  world.post = (path, body) => call(path, body);
  /** What a started job leaves in its unit folder: its record, and its last word when `exit` is given. */
  world.job = (id, label, { pid = 4242, exit, started = Date.now() / 1000, ...extra } = {}) => {
    write(`ops/units/${id}/${label}.job.json`, { label, pid, pgid: pid, sid: pid, mark: label + ':abc', started_ts: started, ...extra });
    if (exit !== undefined) write(`ops/units/${id}/${label}.exit`, `${exit} ${Math.floor(started) + 60}`);
  };
  /** A filed unit that is step s1 of wave W-1: `claim` writes the launcher's record of it, `issued` Stratum's. */
  world.wave = (id, code) => {
    unit(id, code);
    write(`ops/units/${id}/brief.md`, `# ${id}\n\nmodel: sonnet\nwork-kind: author\nwave: W-1\n\n## Files\n- x\n`);
    write('ops/units/W-1/wave.stratum.yaml', `version: 1\nflows:\n  wave:\n    steps:\n      - id: s1\n        do: "BUILD unit=${id} brief=units/${id}/brief.md"\n`);
    const claim = (s1) => write('claims/W-1.json', { wave: 'W-1', run_id: 'run-1', claims: s1 ? { s1 } : {} });
    const issued = (dispatchToken) => write('flows/run-1.json', { status: 'running', steps: { s1: { status: 'ready', dispatchToken } } });
    claim(); issued('one');
    return { claim, issued, preview: () => call('/api/launch/plan?kind=wave&wave=W-1&step=s1'),
      launch: (plan) => call('/api/launch', { kind: 'wave', wave: 'W-1', step: 's1', planHash: plan.body.planHash }) };
  };
  /** Preview as the filed-work picker does. */
  world.preview = (id = 'RD1-A') => call('/api/launch/plan?kind=unit&id=' + id);
  world.launch = (plan, id = 'RD1-A') => call('/api/launch', { kind: 'unit', id, planHash: plan.body.planHash });
  return world;
}
