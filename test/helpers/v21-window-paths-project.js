// Disposable multi-project data for the window-paths browser checks. Nothing here is real work.
// The initiative plans are the repository's invented harbour-and-mill world; the queue units are made
// here with known times inside and outside today's range.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../../scripts/flows/flow-env.mjs';
import { buildWorld } from '../fixtures/initiative-paths/build-world.js';

/** A local instant: `offset` days from today at h:m. */
export const at = (offset, h, m = 0) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, h, m).toISOString();
};
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

/** This minute on the local clock without a zone, as the estimator writes its as_of. */
const localNow = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export function seedUnits() {
  const landed = (title, day, h, extra = {}) => ({ title, state: 'landed', dispatched_at: at(day, h - 2), author_done_at: at(day, h - 1),
    reviews: [{ dispatched_at: at(day, h - 1, 10), at: at(day, h - 1, 30) }], gates: [{ started_at: at(day, h - 1, 40), done_at: at(day, h - 1, 50) }], landed_at: at(day, h), ...extra });
  return {
    build: {
      'BLD-101': landed('Export invoices', 0, 10, { product: 'Reports', project: 'reports' }),
      'BLD-102': { title: 'Translate headings', product: 'Reports', project: 'reports', state: 'authoring', dispatched_at: ago(50) },
      'BLD-103': { title: 'Check retention', product: 'Storage', project: 'storage', state: 'review', dispatched_at: ago(180), author_done_at: ago(100) },
      'BLD-OLD': landed('Older monthly summary', -4, 15, { product: 'Reports', project: 'reports' }),
    },
    audit: {
      'AUD-201': landed('Audit storage region', -1, 16, { product: 'Storage', project: 'storage' }),
      'AUD-202': { title: 'Audit annual statement', product: 'Reports', project: 'reports', state: 'review', dispatched_at: ago(150), author_done_at: ago(120),
        reviews: [{ dispatched_at: ago(110), at: ago(80) }] },
    },
  };
}

/** Start this checkout's packaged server on the disposable data. Returns paths and `stop`. */
export async function startProject({ units = seedUnits(), report = false } = {}) {
  const sb = makeSandbox('v21-window-paths');
  let server;
  const stop = () => { stopAll(server?.child); sb.remove(); };
  try {
    buildWorld(sb.home);
    const ws = join(sb.home, 'work', 'alpha');
    // The repository's made-up efforts world: work areas, waves and their steps, so Work has something to open.
    const efforts = new URL('../fixtures/efforts/', import.meta.url).pathname;
    for (const [from, to] of [['ops', join(sb.home, 'ops')], ['flows', join(sb.home, '.stratum', 'ts', 'flows')],
      ['claims', join(sb.home, '.claude', 'session-state', 'wave-claims')], ['target', ws]]) cpSync(join(efforts, from), to, { recursive: true });
    mkdirSync(join(ws, '.compose'), { recursive: true });
    writeFileSync(join(ws, '.compose', 'compose.json'), JSON.stringify({ version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } }));
    // Queues inside the project folder are the project's own lanes, which the Projects page counts.
    const queues = join(ws, 'ops', 'queues');
    mkdirSync(queues, { recursive: true });
    const write = (lane, rows) => writeFileSync(join(queues, lane + '-units.json'), JSON.stringify({ units: rows }, null, 2));
    for (const [lane, rows] of Object.entries(units)) write(lane, rows);
    sb.ws = ws;
    // An invented fleet reading: a local script stands where sm_status.py would, and reads a file the test rewrites.
    const reader = join(sb.home, 'fleet', 'sm_status.py');
    const reading = join(sb.home, 'fleet', 'reading.json');
    mkdirSync(join(sb.home, 'fleet'), { recursive: true });
    writeFileSync(reader, 'import json, os, time\nd = json.load(open(os.path.join(os.path.dirname(__file__), "reading.json")))\nprint(json.dumps({"generated": time.time(), "sources": {k: {"value": v, "error": None, "ts": time.time()} for k, v in d.items()}}))\n');
    const fleet = ({ busy = [], jobs = [] }) => writeFileSync(reading, JSON.stringify({
      sessions: busy.map(name => ({ name, busy: true, ctx: 40000, error: null })),
      jobs: jobs.map(id => ({ id, session: id, kind: 'bash', priority: 'P2', age: 60, pid: null, alive: true, error: null })),
      queue: [],
    }));
    fleet({ busy: ['lane-build'], jobs: ['job-export'] });
    // An invented landing estimate in estimate.py's own output form, for the lanes that have an estimate profile.
    const estimator = join(sb.home, 'fleet', 'estimate.py');
    writeFileSync(estimator, 'import sys\nprint("ESTIMATE " + sys.argv[-1] + " P50 5h P80 30h as_of ' + localNow() + '")\n');
    // Seven invented days of the status builder's daily figures, so the longer trend has something to draw.
    const history = join(sb.home, 'work', 'forge', 'status', 'kpi-history.jsonl');
    mkdirSync(join(history, '..'), { recursive: true });
    const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
    writeFileSync(history, ['build', 'audit'].flatMap((lane, l) => [-6, -5, -4, -3, -2, -1, 0].map(o => JSON.stringify({
      date: day(o), lane, waiting_share: 40 + o * 3 + l * 10, first_pass_clean: 60 + o * 2, review_rounds: 2, gate_minutes: 12 + l, standard: 90,
    }))).join('\n') + '\n');
    // On request, the repository's made-up status report, with its two pages named for the two lanes here.
    const pages = join(sb.home, 'report', 'out');
    if (report) {
      const source = new URL('../fixtures/process/out/', import.meta.url).pathname;
      for (const [from, to] of [['hub/summary.json', 'build/summary.json'], ['main/summary.json', 'audit/summary.json'], ['master/process.json', 'master/process.json']]) {
        mkdirSync(join(pages, to, '..'), { recursive: true });
        writeFileSync(join(pages, to), readFileSync(source + from, 'utf8').replaceAll('"hub"', '"build"').replaceAll('"main"', '"audit"'));
      }
    }
    // Set only while the server starts: it reads them then.
    const settings = { COMPOSE_EFFORTS_OPS_ROOT: join(sb.home, 'ops'), COMPOSE_PROCESS_QUEUES_DIR: queues, COMPOSE_FLEET_SM_STATUS: reader, COMPOSE_ESTIMATE_PY: estimator, COMPOSE_PROCESS_KPI_HISTORY: history, ...(report ? { COMPOSE_OPS_STATUS_DIR: pages } : {}) };
    const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
    Object.assign(process.env, settings);
    try { server = await startServer(sb, new Set()); }
    finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    return { sb, ws, queues, write, fleet, base: server.base, stop };
  } catch (error) {
    stop();
    throw error;
  }
}