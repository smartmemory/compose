/**
 * absent-sources.test.js — A01-N9: a project on a computer without the optional operations files is complete. Its readings name
 * no source it never had. A source somebody set, and one that was read before and went away, are still named.
 * HOME and the project are temporary folders, set before the first import: the default paths are read from both.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

const root = mkdtempSync(join(tmpdir(), 'absent-sources-'));
const home = join(root, 'home');
const project = join(root, 'project');
mkdirSync(home);
mkdirSync(join(project, '.compose', 'data'), { recursive: true });
writeFileSync(join(project, '.compose', 'compose.json'), '{"version":2}');
for (const key of Object.keys(process.env)) if (/^(COMPOSE|CADENCE|WAVE|SM)_/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: home, COMPOSE_TARGET: project });

const quiet = { warn: () => {}, info: () => {} };
const from = new Date(Date.now() - 3_600_000).toISOString();
const to = new Date(Date.now() + 60_000).toISOString();
let routes;

before(async () => {
  const [efforts, units, ribbon, decisions, cadence, fleet, usage] = await Promise.all(['efforts', 'unit-index', 'ribbon', 'decisions', 'cadence-ui', 'fleet', 'usage']
    .map((name) => import(`../server/${name}-routes.js`)));
  routes = async (app, env) => {
    await cadence.attachCadenceUiRoutes(app, { env, home, uiDir: null });
    fleet.attachFleetRoutes(app, { env, ...quiet });
    usage.attachUsageRoutes(app, { env, getTargetRoot: () => project, getDataDir: () => join(project, '.compose', 'data') });
    efforts.attachEffortsRoutes(app, { env, deps: { warn: quiet.warn } });
    units.attachUnitIndexRoutes(app, { env, ...quiet, ttlMs: 0 });
    ribbon.attachRibbonRoutes(app, { env, deps: { ...quiet, projectRoot: () => project, dataDir: () => join(project, '.compose', 'data') } });
    decisions.attachDecisionsRoutes(app, { env, deps: { ...quiet, hostRoot: project, dataDir: () => join(project, '.compose', 'data') } });
  };
});
after(() => rmSync(root, { recursive: true, force: true }));

/** Every source a reading names as missing, per route, from one server with `extra` in its settings. */
async function serve(extra, use) {
  const app = express();
  await routes(app, { ...process.env, ...extra });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).json();
  try {
    return await use({
      get,
      efforts: async () => Object.entries((await get('/api/efforts')).sources).filter(([, s]) => !s.ok).map(([name]) => name),
      units: async () => { const b = await get('/api/units/index'); return [b.error, ...b.warnings].filter(Boolean); },
      ribbon: async () => (await get(`/api/ribbon?from=${from}&to=${to}`)).sourceErrors,
      decisions: async () => (await get('/api/decisions')).sourceErrors,
      /** The readings behind Day's cost meter and first line that name a missing source, not one that never was. */
      day: async () => {
        const [fleet, seats, credit, hourly] = await Promise.all([get('/api/fleet'), ...['seats', 'credit', 'hourly'].map((n) => get(`/api/usage/${n}`))]);
        const all = { fleet: fleet.sources.sm_status, seats: seats.seats, credit: credit.credit, hourly: hourly.hourly };
        return Object.keys(all).filter((name) => all[name].error && !all[name].absent);
      },
    });
  } finally { server.close(); }
}

describe('A01-N9: sources a project never had', () => {
  it('no reading names one', () => serve({}, async (r) => {
    assert.deepEqual({ efforts: await r.efforts(), units: await r.units(), ribbon: await r.ribbon(), decisions: await r.decisions() },
      { efforts: [], units: [], ribbon: {}, decisions: {} });
    assert.deepEqual((await r.get(`/api/ribbon?from=${from}&to=${to}`)).owner, { open: [] });
  }));

  it('a source that is set and missing is still named', () => serve({
    COMPOSE_PROCESS_QUEUES_DIR: join(root, 'gone', 'queues'), COMPOSE_USAGE_WATCH: join(root, 'gone.py'),
    COMPOSE_DECISIONS_LEDGER: join(root, 'gone.md'), COMPOSE_RIBBON_OWNER_QUEUE: join(root, 'gone.jsonl'),
  }, async (r) => {
    assert.deepEqual((await r.efforts()).sort(), ['asks', 'seats', 'stamps']);
    assert.deepEqual(await r.units(), ['queues dir not found']);
    assert.deepEqual(Object.keys(await r.ribbon()).sort(), ['ledger', 'ownerQueue', 'seats']);
    assert.deepEqual(await r.decisions(), { ledger: 'was not found', ownerQueue: 'was not found' });
  }));

  it('A01-X3: Day\'s fleet, seats and spending: never set up is said as such, set and missing is named', async () => {
    assert.deepEqual(await serve({}, (r) => r.day()), []);
    const gone = join(root, 'gone.py');
    for (const [key, name] of [['COMPOSE_FLEET_SM_STATUS', 'fleet'], ['COMPOSE_OWNER_QUEUE_FILE', 'fleet'], ['COMPOSE_USAGE_WATCH', 'seats'], ['COMPOSE_API_CREDIT', 'credit'], ['COMPOSE_SPEND_ATTR', 'hourly']]) {
      assert.deepEqual(await serve({ [key]: gone }, (r) => r.day()), [name], key);
    }
  });

  it('Cadence\'s queue: never set up is said as such, set and missing is named', async () => {
    const cadence = async (r) => { const { error, absent } = (await r.get('/api/fleet')).sources.cadence; return [Boolean(error), absent === true]; };
    assert.deepEqual(await serve({}, cadence), [true, true]);
    for (const key of ['COMPOSE_FLEET_CADENCE_SNAPSHOT', 'COMPOSE_FLEET_CADENCE_SHADOW', 'CADENCE_UI_OPS_ROOT']) {
      assert.deepEqual(await serve({ [key]: join(root, 'gone.json') }, cadence), [true, false], key);
    }
  });

  it('the alerts name no Cadence that was never here; one that went away stays unknown', async () => {
    const { collect } = await import('../src/components/cockpit/notify/notifyLogic.js');
    const unknownOf = (read) => collect({ outage: read, attention: read, review: read }).unknown.filter((u) => /cadence|review/.test(u));
    const { reason, ...body } = await serve({}, (r) => r.get('/api/cadence-ui/review'));
    assert.deepEqual(body, { configured: false, absent: true });
    assert.deepEqual(unknownOf({ value: null, error: reason, absent: body.absent }), []);
    assert.deepEqual(unknownOf({ value: null, error: reason }), ['cadence outage', 'cadence attention', 'post-land review']);
  });

  it('a source that was read and went away is still named', () => serve({}, async (r) => {
    const dir = join(project, '.compose', 'data', 'ledger-records');
    mkdirSync(dir);
    assert.deepEqual(await r.efforts(), []);
    rmSync(dir, { recursive: true });
    assert.deepEqual(await r.efforts(), ['ledger']);
  }));

  it('A06-N3: the seat reader in the home says nothing about wave claims and a work map that never existed', async () => {
    const reader = join(home, '.claude', 'scripts', 'usage_watch.py');
    const ops = join(root, 'ops');
    mkdirSync(join(home, '.claude', 'scripts'), { recursive: true });
    for (const name of ['queues', 'units', 'status']) mkdirSync(join(ops, name), { recursive: true });
    writeFileSync(reader, 'print("{}")\n');
    try {
      await serve({ COMPOSE_PROCESS_QUEUES_DIR: join(ops, 'queues') }, async (r) => {
        const inOps = async () => (await r.efforts()).filter((name) => !['seats', 'ledger'].includes(name)); // both seen by the tests above
        assert.deepEqual(await inOps(), []);
        const areas = async () => (await r.get('/api/efforts')).sources.blocks;
        assert.deepEqual(await areas(), { ok: true, absent: true });
        const claims = join(home, '.claude', 'session-state', 'wave-claims');
        mkdirSync(claims, { recursive: true });
        assert.deepEqual(await inOps(), []);
        rmSync(claims, { recursive: true });
        assert.deepEqual(await inOps(), ['waves'], 'a claims folder that was read and went away');
      });
      // The reader does speak for its neighbours: another usage script that is missing beside it is a fault.
      assert.ok((await serve({}, (r) => r.day())).includes('credit'));
    } finally { rmSync(join(home, '.claude'), { recursive: true, force: true }); }
  });
});
