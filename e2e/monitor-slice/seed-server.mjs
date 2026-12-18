/**
 * seed-server.mjs: COMP-MONITOR-SLICE-EXP-1 E0. A local stand-in for the Compose API that serves the seed fixtures in
 * the shapes the real routes serve (GET /api/efforts, GET /api/fleet), plus the four reading states per scenario.
 * Loopback only, a test-range port, never a live host. POST /__seed/scenario {name} switches the scenario.
 * Unknown /api routes answer 404 and are recorded (GET /__seed/misses) so a spec can see what the cockpit asked for.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const load = (name) => JSON.parse(readFileSync(path.join(HERE, 'fixtures', name), 'utf8'));
export const SCENARIOS = ['ok', 'empty', 'denied', 'stale', 'offline'];
const STALE_AGE_MS = 40 * 60_000;

/** The efforts and fleet bodies for a scenario (pure; also used by data-truth recomputation). */
export function bodies(name) {
  const efforts = load('efforts.json');
  const fleet = load('fleet.json');
  if (name === 'empty') {
    return {
      efforts: { ...efforts, opening: { text: 'Nothing is being worked on.', cites: [] }, waiting: [], efforts: [], edges: [], done: [], seats: { line: 'no seats', bars: [] }, areas: [], links: [] },
      fleet: {
        ...fleet,
        sources: {
          stratum: { ...fleet.sources.stratum, value: { count: 0, max: 8, jobs: [] } },
          sm_status: { ...fleet.sources.sm_status, value: { sessions: { ...fleet.sources.sm_status.value.sessions, value: [] }, jobs: { ...fleet.sources.sm_status.value.jobs, value: [] } } },
          cadence: { ...fleet.sources.cadence, value: { ...fleet.sources.cadence.value, readiness: { launchable: 0 }, ready: [] } },
        },
      },
    };
  }
  if (name === 'stale') {
    const old = fleet.generated - STALE_AGE_MS;
    const sources = Object.fromEntries(Object.entries(fleet.sources).map(([k, s]) => [k, { ...s, stale: true, ts: k === 'sm_status' ? old : old }]));
    return { efforts, fleet: { ...fleet, generated: old, sources } };
  }
  return { efforts, fleet };
}

/** Negative control (MONITOR_SEED_CORRUPT=1): the served numbers differ from the fixtures the specs recompute from. */
function corrupt(feed, body) {
  const b = structuredClone(body);
  if (feed === 'efforts') {
    b.waiting = [];
    b.efforts[0].pieces[2].state = 'moving';
    b.seats.bars[1].fiveH.left = 80;
    b.efforts[1].state = 'held';
    b.seats.bars[2].status = 'active';
    b.edges = b.edges.slice().reverse();
    b.efforts[0].beats = b.efforts[0].beats.slice().reverse();
  } else {
    b.sources.stratum.value.count = 6;
    b.sources.cadence.value.readiness.launchable = 4;
    b.sources.cadence.value.ready[2].decision = 'launchable';
    b.sources.cadence.value.ready[2].blocker = null;
  }
  return b;
}

export async function startSeedServer(port) {
  let scenario = 'ok';
  const misses = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/__seed/scenario' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const name = JSON.parse(raw || '{}').name;
        if (!SCENARIOS.includes(name)) return json(400, { error: 'unknown scenario ' + name });
        scenario = name;
        return json(200, { scenario });
      });
      return;
    }
    if (url.pathname === '/__seed/misses') return json(200, misses);
    const feed = url.pathname === '/api/efforts' ? 'efforts' : url.pathname === '/api/fleet' ? 'fleet' : null;
    if (feed) {
      if (scenario === 'offline') return req.socket.destroy();
      if (scenario === 'denied') return json(403, { error: 'forbidden', why: 'this workspace is not open to you' });
      const body = bodies(scenario)[feed];
      return json(200, process.env.MONITOR_SEED_CORRUPT === '1' && scenario === 'ok' ? corrupt(feed, body) : body);
    }
    if (url.pathname === '/api/project') return json(200, { name: 'Atlas', path: '/seed/atlas' });
    if (!misses.includes(url.pathname)) misses.push(url.pathname);
    return json(404, { error: 'not seeded' });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, base: 'http://127.0.0.1:' + port, close: () => new Promise((r) => server.close(r)), child: { exitCode: null, kill: () => server.close() } };
}
