// Shared disposable world for the six Cadence board flows (071-075, 047) in the packaged page.
// Every record is a throwaway file under a sandbox folder. The four `~/.claude/scripts` readers are
// STAND-INS that print fixed JSON: the live providers behind them are not exercised here.
import { expect } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { makeSandbox, startServer, stopAll, REPO } from '../../scripts/flows/flow-env.mjs';

export const EVIDENCE = join(REPO, '..', 'evidence');
const HOUR = 3600_000;
export const ago = (h) => new Date(Date.now() - h * HOUR).toISOString();

export const LANES = {
  alpha: {
    'ALPHA-PAY-1': { state: 'ready', title: 'Take card payments', priority: 'P1', ready_at: ago(5), depends_on: ['ALPHA-DB-1'] },
    'ALPHA-DB-1': { state: 'dispatched', title: 'Add the invoices table', priority: 'P0', dispatched_at: ago(3), author_model: 'claude-sonnet' },
    'ALPHA-FREE-1': { state: 'ready', title: 'Polish the help page', priority: 'P3', ready_at: ago(1) },
    'ALPHA-REV-1': { state: 'review', title: 'Email receipts', priority: 'P2', review_dispatched_at: ago(2) },
    'ALPHA-HELD-1': { state: 'held', title: 'Refund button', priority: 'P2', held_at: ago(8), held_reason: 'waits for the bank sandbox account' },
    'ALPHA-NEW-1': { state: 'landed', title: 'Invoice numbering', landed_at: ago(1), landed_sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' },
    'ALPHA-OLD-1': { state: 'landed', title: 'Last week footer fix', landed_at: ago(72) },
  },
  beta: {
    'BETA-SEARCH-1': { state: 'ready', title: 'Search the order list', priority: 'P2', ready_at: ago(2) },
    'BETA-HELD-1': { state: 'held', title: 'Export to spreadsheet', priority: 'P3', held_at: ago(30), held_reason: 'parked until the audit ends' },
    'BETA-FIX-1': { state: 'fix', title: 'Sort dates correctly', priority: 'P1', author_done_at: ago(4) },
  },
};

const put = (file, text, mode) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), mode ? { mode } : undefined);
  return file;
};

function standIn(home, name, doc) {
  const data = put(join(home, 'stand-ins', name + '.json'), doc);
  put(join(home, '.claude', 'scripts', name + '.py'), `import sys\nsys.stdout.write(open(${JSON.stringify(data)}).read())\n`);
}

function window(used) { return { used_pct: used, resets_at: Date.now() / 1000 + 4 * 3600, status: 'ok' }; }

function seedReaders(home) {
  standIn(home, 'usage_watch', {
    generated_at: Date.now() / 1000, target_pct: 100,
    accounts: [
      { id: 'seat3', vendor: 'claude', label: 'Claude Team seat 3', status: 'ok', windows: { '5h': window(41), '7d': window(22) } },
      { id: 'seat4', vendor: 'claude', label: 'Claude Team seat 4', status: 'ok', windows: { '5h': window(12), '7d': window(9) } },
    ],
    recommendation: null,
  });
  const names = [['alpha-builder', 'seat3', 'aaaaaaaa'], ['alpha-helper', 'seat3', 'cccccccc'], ['beta-reviewer', 'seat4', 'bbbbbbbb']];
  const now = Date.now() / 1000;
  const source = (value) => ({ value, error: null, ts: now, warnings: [], paths: {} });
  standIn(home, 'sm_status', {
    generated: now,
    sources: {
      sessions: source(names.map(([name, , id]) => ({ name, busy: name === 'alpha-builder', ctx: 100000, error: null, session_id: id + '-1111-2222-3333-444444444444' }))),
      awake: source({ rows: names.map(([name, seat, id]) => ({ name, session_id: id, seat, model: 'claude-sonnet', idle_s: 40, busy: name === 'alpha-builder', armed: false, open_jobs: 0, red: false, error: null })) }),
    },
  });
  standIn(home, 'jobs', { rows: [], bad_count: 0, diagnostics: [] });
  standIn(home, 'owner_queue', []);
  mkdirSync(join(home, '.claude', 'session-state', 'jobs'), { recursive: true }); // a real machine has it, even with no job
}

const event = (hoursAgo, kind, lane, unit, extra = {}) => ({ ts: ago(hoursAgo), kind, by: 's2-coord', source: 'live', lane, unit, data: {}, ...extra });

export const EVENTS = [
  event(3.0, 'unit.dispatched', 'alpha', 'ALPHA-DB-1'),
  event(2.5, 'unit.review_done', 'alpha', 'ALPHA-NEW-1'),
  event(1.5, 'unit.gate_started', 'alpha', 'ALPHA-NEW-1', { data: { sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' } }),
  event(1.2, 'unit.pushed', 'alpha', 'ALPHA-NEW-1', { data: { sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' } }),
  event(1.0, 'unit.landed', 'alpha', 'ALPHA-NEW-1', { data: { sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' } }),
  event(0.5, 'unit.dispatched', 'beta', 'BETA-FIX-1'),
];

function seedOps(ops, home, extra = []) {
  for (const [lane, units] of Object.entries(LANES)) put(join(ops, 'queues', lane + '-units.json'), { units });
  const byDay = new Map();
  for (const e of [...EVENTS, ...extra].sort((a, b) => a.ts.localeCompare(b.ts))) byDay.set(e.ts.slice(0, 10), [...(byDay.get(e.ts.slice(0, 10)) ?? []), JSON.stringify(e)]);
  for (const [day, lines] of byDay) put(join(ops, 'events', 'live', day + '.jsonl'), lines.join('\n') + '\n');
  put(join(ops, 'units', 'ALPHA-DB-1', 'brief.md'), [
    '# ALPHA-DB-1: Add the invoices table', '', 'model: sonnet', '', '## DAG', '',
    '| step | depends_on | state |', '|---|---|---|',
    '| design-table | - | DONE |', '| write-migration | design-table | RUNNING |', '| backfill-rows | write-migration | WAITING |',
    '| write-docs | design-table | READY |', '| release-check | backfill-rows, write-docs | WAITING |', '',
  ].join('\n'));
  put(join(home, '.cadence', 'snapshot.json'), {
    ts: Date.now() / 1000 - 60, next_tick_at: Date.now() / 1000 + 840,
    accounts: { seat3: { open: true, why: 'ok' }, seat4: { open: true, why: 'ok' } },
    readiness: {
      summary: { ready: 3, launchable: 2, by_rule: { dependency: 1 } },
      units: {
        'alpha/ALPHA-PAY-1': { blocker: 'waits for ALPHA-DB-1 to land', blockers: ['waits for ALPHA-DB-1 to land', 'no brief'], decision: 'blocked' },
        'alpha/ALPHA-FREE-1': { blocker: null, blockers: [], decision: 'launchable' },
        'beta/BETA-SEARCH-1': { blocker: null, blockers: [], decision: 'launchable' },
      },
    },
  });
}

/** One open job on ALPHA-DB-1, owned by a real process this test starts (and stops by its own pid). */
function seedJob(ops, home, session = 'aaaaaaaa') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const lstart = execFileSync('ps', ['-o', 'lstart=', '-p', String(child.pid)], { env: { ...process.env, LC_ALL: 'C' }, encoding: 'utf8' }).trim();
  const log = put(join(home, 'joblogs', 'alpha-db.log'), 'STEP 1 design-table done\nSTEP 2 write-migration: 40 of 90 rows checked\n');
  const report = put(join(ops, 'units', 'ALPHA-DB-1', 'report-alpha-db-job.md'), '# ALPHA-DB-1 job report\n\n## Done so far / Left\nTable designed. Migration in progress.\n');
  const old = new Date(Date.now() - 120_000);
  utimesSync(report, old, old);
  const add = { op: 'add', id: 'alpha-db-job', mark: 'launch-alpha-db-1', ts: Math.floor(Date.parse(lstart) / 1000), pid: child.pid, pid_start: Math.floor(Date.parse(lstart) / 1000), log, report, label: 'ALPHA-DB-1 build', account: 'seat3', model: 'claude-sonnet', kind: 'build' };
  put(join(home, '.claude', 'session-state', 'jobs', session + '.jsonl'), JSON.stringify(add) + '\n');
  // what `jobs.py list --json --diagnostics` would say of the same job (the seat strip reads this one)
  standIn(home, 'jobs', { rows: [{ ...add, session, status: 'running' }], bad_count: 0, diagnostics: [] });
  return { child, log, report, add };
}

/** Every file of the seeded records with its hash: unchanged afterwards proves the flow only read. */
export function records(root) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(root, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(root);
  return out;
}

/** The page the server answers with must be this checkout's built dist, byte for byte. */
async function proveBuild(base) {
  const dist = join(REPO, 'dist');
  const index = await (await fetch(base + '/')).text();
  expect(index).toBe(readFileSync(join(dist, 'index.html'), 'utf8'));
  const assets = readdirSync(join(dist, 'assets')).filter((n) => /\.(js|css)$/.test(n));
  for (const name of assets) {
    const served = Buffer.from(await (await fetch(base + '/assets/' + name)).arrayBuffer());
    expect(served.equals(readFileSync(join(dist, 'assets', name))), name).toBe(true);
  }
  const head = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  const changed = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: REPO, encoding: 'utf8' }).trim();
  expect(changed).toBe('');
  console.log(`PROOF head=${head} clean index+${assets.length} js/css assets served = dist`);
}

/**
 * Seed the world, start this checkout's packaged server, prove the build, run `body`, then clean up.
 * `body` gets { base, sb, ops, job, shot, errors, outbound }.
 */
export async function withBoard(page, caseId, body, { job = false, events = [] } = {}) {
  expect(process.env.COMPOSE_PACKAGED_UI, 'run through ../packaged').toBe('1');
  const sb = makeSandbox('v21-cadence-' + caseId);
  const ops = join(sb.ws, 'ops');
  const previous = { ops: process.env.CADENCE_UI_OPS_ROOT, queues: process.env.COMPOSE_PROCESS_QUEUES_DIR, config: process.env.CADENCE_CONFIG };
  let server = null;
  let running = null;
  try {
    const configPath = join(sb.ws, '.compose', 'compose.json');
    put(configPath, { ...JSON.parse(readFileSync(configPath, 'utf8')), ops_root: 'ops' });
    seedOps(ops, sb.home, events);
    seedReaders(sb.home);
    if (job) running = seedJob(ops, sb.home, typeof job === 'string' ? job : undefined);
    process.env.CADENCE_UI_OPS_ROOT = ops;
    process.env.COMPOSE_PROCESS_QUEUES_DIR = join(ops, 'queues');
    // A Cadence checkout beside Compose names a lane file of its own machine. This world has only the seeded lanes.
    process.env.CADENCE_CONFIG = put(join(sb.home, 'cadence-config.json'), { ui: { extra_lanes: { forge: null } } });
    server = await startServer(sb, new Set());
    await proveBuild(server.base);
    for (const route of ['seats', 'belt']) {
      const read = await (await fetch(server.base + '/api/cadence-ui/' + route)).json();
      expect(read.errors, route + ' reads every seeded source').toEqual([]);
    }
    const errors = [];
    const outbound = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol.startsWith('http') && u.hostname !== '127.0.0.1') outbound.push(u.origin); });
    let n = 0;
    const shot = async (name) => page.screenshot({ path: join(EVIDENCE, `${caseId}-${++n}-${name}.png`) });
    const before = records(ops);
    await page.setViewportSize({ width: 1600, height: 1000 });
    // A body that records something itself returns the names of the files it wrote; every other file must be as seeded.
    const wrote = (await body({ base: server.base, sb, ops, job: running, shot, errors, outbound })) ?? [];
    const kept = (all) => Object.fromEntries(Object.entries(all).filter(([name]) => !wrote.includes(name)));
    expect(kept(records(ops)), 'the seeded records are unchanged on disk').toEqual(kept(before));
    console.log(`PROOF ${Object.keys(kept(before)).length} seeded record files unchanged on disk; written by the flow itself: ${JSON.stringify(wrote)}`);
    expect(errors).toEqual([]);
    console.log(`PROOF page errors: 0; requests to other hosts: ${JSON.stringify([...new Set(outbound)])}`);
  } finally {
    for (const [key, env] of [['ops', 'CADENCE_UI_OPS_ROOT'], ['queues', 'COMPOSE_PROCESS_QUEUES_DIR'], ['config', 'CADENCE_CONFIG']]) {
      if (previous[key] === undefined) delete process.env[env];
      else process.env[env] = previous[key];
    }
    stopAll(server?.child, running?.child);
    sb.remove();
  }
}

export const cardIds = (page) => page.locator('.cb-card[data-unit]').evaluateAll((els) => els.map((e) => e.getAttribute('data-unit')).sort());

/** Press Tab until the focused element matches, and say how many presses it took. Throws when it cannot be reached. */
export async function tabTo(page, locator, max = 250) {
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((el) => el === document.activeElement)) return i;
  }
  throw new Error(`not reachable with Tab in ${max} presses: ${locator}`);
}
