// Disposable stand-ins for the outside tools Capacity and Queue read: the seat reader (usage_watch), sm_status,
// `stratum session fleet` and Cadence's read-only screens server. Compose's server and page are the real ones;
// each stand-in only prints what the real tool documents. Every answer comes from a file a test can change.
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { save } from './v21-monitor-paths-ops.js';

const now = () => Math.floor(Date.now() / 1000);
// source_age_s is what dates a reading: a window without it has no reading time, and Compose answers Unknown for it.
const window = (used, hours) => ({ used_pct: used, resets_at: now() + hours * 3600, source_age_s: 20 });

export function fleetTools(sb) {
  const dir = join(sb.work, 'tools');
  mkdirSync(join(dir, 'cadence-ui/server'), { recursive: true });
  mkdirSync(join(dir, 'cadence-ui/src'), { recursive: true });
  mkdirSync(join(dir, 'detached'), { recursive: true });
  const files = { seats: join(dir, 'seats.json'), belt: join(dir, 'belt.json'), snapshot: join(dir, 'snapshot.json'), fleet: join(dir, 'fleet.json') };

  save(files.seats, { generated_at: now(), accounts: [
    { id: 'seat1', label: 'Claude Max', vendor: 'claude', status: 'ok', windows: { '5h': window(100, 2), '7d': window(60, 40) } },
    { id: 'seat2', label: 'Claude Max', vendor: 'claude', status: 'ok', windows: { '5h': window(25, 3) } },
    { id: 'codex1', label: 'Codex Pro', vendor: 'codex', status: 'ok', windows: { '5h': window(10, 4), '7d': window(20, 100) } },
    { id: 'seat9', label: 'Claude Max', vendor: 'claude', status: 'ok', retired: true, windows: { '5h': window(0, 1), '7d': window(0, 1) } },
  ] });
  save(join(dir, 'usage_watch.py'), 'import pathlib\nprint(pathlib.Path(__file__).with_name("seats.json").read_text())\n');

  save(join(dir, 'sm_status.py'), [
    'import json, time',
    'src = lambda v: {"value": v, "error": None, "ts": time.time()}',
    'print(json.dumps({"generated": time.time(), "sources": {"sessions": src([{"name": "lane-a", "busy": True, "ctx": 1000, "error": None}]),',
    '  "jobs": src([]), "queue": src([]), "df": src({"free_gb": 200, "pct": "50%"}), "spend": src(None), "ceiling": src({"line": "none"}), "ledger": src([])}}))',
    '',
  ].join('\n'));

  save(files.fleet, { count: 2, max: 2, jobs: [{ session: 'lane-a', label: 'claude:opus', pid: 4242 }, { session: 'lane-b', label: 'claude:sonnet', pid: 4243 }] });
  const stratum = join(dir, 'stratum');
  save(stratum, '#!/usr/bin/env python3\nimport json, pathlib\nd = json.loads(pathlib.Path(__file__).with_name("fleet.json").read_text())\nprint(json.dumps({"ok": True, "op": "fleet", "backend": "scripts", "data": d}))\n');
  chmodSync(stratum, 0o755);

  const unit = (id, lane, title, decision, blockers = []) => ({ id, lane, column: 'ready', title, decision, blocker: blockers[0] ?? null, blockers, since: new Date(Date.now() - 7200_000).toISOString() });
  save(files.belt, { generatedAt: new Date().toISOString(), nextEvaluationAt: new Date(Date.now() + 900_000).toISOString(),
    readiness: { launchable: 1, ready: 4 }, errors: [], units: [
      unit('MQ-INVOICE-1', 'money', 'Send the invoice export', 'launchable'),
      unit('MQ-SEARCH-2', 'search', 'Index the archive', 'blocked', ['No free slot', 'Waits on MQ-INVOICE-1']),
      unit('MQ-THEME-3', 'web', 'Dark theme for reports', 'blocked', ['Owner has not answered']),
      unit('MQ-NOTES-4', 'web', 'Release notes', null),
    ] });
  save(files.snapshot, { ts: now() - 60 });
  save(join(dir, 'cadence-ui/src/index.ts'), '');
  save(join(dir, 'cadence-ui/server/handler.mjs'), `import { readFileSync } from 'node:fs';
export const runCommand = async () => '[]';
export const createHandler = () => (req, res) => {
  const ok = req.url.startsWith('/api/belt');
  res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
  res.end(ok ? readFileSync(${JSON.stringify(files.belt)}, 'utf8') : '{}');
};
`);
  const env = {
    COMPOSE_USAGE_WATCH: join(dir, 'usage_watch.py'),
    COMPOSE_FLEET_SM_STATUS: join(dir, 'sm_status.py'), COMPOSE_FLEET_STRATUM_BIN: stratum,
    COMPOSE_CADENCE_UI_DIR: join(dir, 'cadence-ui'), CADENCE_UI_OPS_ROOT: join(sb.ws, 'ops'),
    COMPOSE_FLEET_CADENCE_SNAPSHOT: files.snapshot, COMPOSE_FLEET_CADENCE_SHADOW: join(dir, 'shadow.jsonl'),
    COMPOSE_FLEET_OWNER_QUEUE: join(dir, 'no-owner-queue.py'), COMPOSE_FLEET_DETACHED_DIR: join(dir, 'detached'),
    COMPOSE_FLEET_WORKTREES_DIR: join(dir, 'worktrees'),
  };
  save(join(dir, 'shadow.jsonl'), '');
  return { dir, files, env };
}
