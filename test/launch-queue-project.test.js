/** B-LQ (COMP-ROOM-PROJECT): a waiting start names its project; the queue route filters by it; a refused start is listed too. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { launchProjects, queueOfProject, retryQueue } from '../lib/launch-events.js';
import { attachRibbonRoutes, LAUNCH_QUEUE_ROUTE, RIBBON_ROUTE } from '../server/ribbon-routes.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const at = (min) => new Date(NOW - min * 60_000).toISOString();
const ev = (tool, label, min, over = {}) => ({ tool, label, mark: `${label}:1`, session: 'maya-main', unit: null, lane: null, ts: at(min), at: at(min), attempt: 0, gate_line: 'SEAT CEILING GATE: seat4 5h used 97%.', ...over });
const queued = (label, over = {}) => ev('launch.queued', label, 5, { meter: 'overall', seat: 'seat4', frees_at: at(-60), frees_at_source: 'x', retry: 'reroute', retry_max: 3, ...over });
const MODEL = { projects: [{ name: 'northwind', label: 'Northwind' }, { name: 'beacon', label: 'Beacon' }], laneIndex: { web: { project: 'beacon', label: 'Beacon' } } };
const EVENTS = [
  ev('launch.requested', 'own', 9, { scope: { workspace: 'w', project: 'northwind' } }), queued('own'),
  queued('lane', { unit: 'WEB-1' }),
  queued('nobody', { unit: 'NO-1' }),
  ev('launch.refused', 'said-no', 3, { unit: 'WEB-1' }),
  ev('launch.refused', 'old-no', 60 * 7),
  ev('launch.refused', 'went-on', 8), ev('launch.requested', 'went-on', 2, { mark: 'went-on:2' }),
];
const projectOf = launchProjects({ model: MODEL, laneOfUnit: new Map([['WEB-1', 'web'], ['NO-1', 'sm20']]) });
const pairs = (rows) => rows.map((r) => [r.label, r.project, r.project_source]).sort();

function mount(over = {}) {
  const h = {};
  const warned = [];
  attachRibbonRoutes({ get: (p, fn) => { h[p] = fn; }, locals: {} }, { deps: {
    now: () => NOW, warn: (m) => warned.push(m), info: () => {}, dataDir: () => '/nonexistent', loadLaunchEvents: async () => EVENTS,
    loadUnits: async () => ({ units: [{ id: 'WEB-1', lane: 'web' }, { id: 'NO-1', lane: 'sm20' }], coverage: {}, asOf: at(0) }), projects: () => MODEL, ...over } });
  const get = (query) => new Promise((resolve, reject) => {
    let status = 200;
    h[LAUNCH_QUEUE_ROUTE]({ query }, { set() {}, status(c) { status = c; return this; }, json: (body) => resolve({ status, body }) }).catch(reject);
  });
  return { get, warned, paths: Object.keys(h) };
}

describe('the project of a waiting start', () => {
  it('comes from the start, else from the lane of its work, else stays unknown', () => {
    assert.deepEqual(pairs(retryQueue(EVENTS, NOW, { projectOf }).entries), [['lane', 'Beacon', 'lane'], ['nobody', null, null], ['own', 'Northwind', 'start']]);
  });
  it('is never read from the name of the session, and old callers get null', () => {
    assert.ok(retryQueue([queued('x', { session: 'beacon-web' })], NOW).entries.every((r) => r.project === null && r.project_source === null));
  });
  it('a refused start is listed apart from the queue, not once something followed or after 6 h', () => {
    const q = retryQueue(EVENTS, NOW, { projectOf });
    assert.deepEqual(pairs(q.refused), [['said-no', 'Beacon', 'lane']]);
    assert.equal(q.count, 3, 'a refusal does not count as queued');
    assert.deepEqual(q.projects, ['Beacon', 'Northwind']);
  });
  it('the filter keeps one project and still says how many there are in all', () => {
    const q = queueOfProject(retryQueue(EVENTS, NOW, { projectOf }), 'beacon');
    assert.deepEqual([q.labels, q.refused.length, q.count, q.total], [['lane'], 1, 1, 4]);
  });
});

describe('GET /api/launch-queue?project=', () => {
  it('answers one project, the unknown ones, all, and fits the contract', async () => {
    const { get, paths } = mount();
    assert.deepEqual(paths, [LAUNCH_QUEUE_ROUTE, RIBBON_ROUTE]);
    const check = new Ajv({ allowUnionTypes: true, strict: false }).compile(JSON.parse(readFileSync(new URL('../contracts/launch-queue.schema.json', import.meta.url), 'utf8')));
    for (const [query, labels] of [[{}, ['lane', 'nobody', 'own']], [{ project: 'Northwind' }, ['own']], [{ project: '' }, ['nobody']], [{ project: 'nope' }, []]]) {
      const { status, body } = await get(query);
      assert.equal(status, 200);
      assert.deepEqual([...body.labels].sort(), labels);
      assert.ok(check(body), JSON.stringify(check.errors));
    }
    assert.equal((await get({ project: ['a', 'b'] })).status, 400);
  });
  it('an unreadable unit index or project model says so and leaves the project unknown', async () => {
    const { get, warned } = mount({ loadUnits: async () => { throw new Error('gone'); }, projects: () => { throw new Error('bad file'); } });
    const { body } = await get({});
    assert.deepEqual(pairs(body.entries), [['lane', null, null], ['nobody', null, null], ['own', 'northwind', 'start']]);
    assert.ok(warned.some((m) => /unit index unavailable/.test(m)) && warned.some((m) => /project model: bad file/.test(m)), warned.join('\n'));
  });
});
