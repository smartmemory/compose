// A disposable lane for the Day page: one unit waiting on a review for five hours, three waiting to start,
// one landed and deployed two hours ago. Only stamp files and an empty owner queue; no real project data.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { save } from './v21-monitor-paths-ops.js';

const ago = hours => new Date(Date.now() - hours * 3600_000).toISOString();

export function laneOps(sb) {
  const ops = join(sb.ws, 'ops');
  for (const dir of [join(ops, 'queues'), join(ops, 'coordination'), join(ops, 'units')]) mkdirSync(dir, { recursive: true });
  const unit = (title, stamps, state) => ({ title, ...(state ? { state } : {}), ...stamps });
  save(join(ops, 'queues/alpha-units.json'), { units: {
    'MP-WAIT-1': unit('Send the invoice export', { ready_at: ago(9), dispatched_at: ago(8), author_done_at: ago(5) }),
    'MP-NEXT-2': unit('Index the archive', { ready_at: ago(4) }),
    'MP-NEXT-3': unit('Dark theme for reports', { ready_at: ago(3) }),
    'MP-NEXT-4': unit('Write the release notes', { ready_at: ago(2) }),
    'MP-DONE-5': unit('Fix the sign-in notice', { ready_at: ago(7), dispatched_at: ago(6), author_done_at: ago(4), landed_at: ago(2), deploys: [{ at: ago(1), host: 'fixture-host' }] }),
  } });
  save(join(ops, 'coordination/owner-queue.jsonl'), '');
  const queue = join(ops, 'coordination/owner-queue.jsonl');
  return { ops, env: {
    COMPOSE_PROCESS_QUEUES_DIR: join(ops, 'queues'), COMPOSE_OWNER_QUEUE_FILE: queue, SM_OWNER_QUEUE: queue,
    COMPOSE_RIBBON_OWNER_QUEUE: join(ops, 'coordination/no-owner-queue.py'),
    COMPOSE_RIBBON_SNAPSHOTS: join(sb.work, 'snapshots'), COMPOSE_LAUNCH_EVENTS_ROOT: join(sb.work, 'launch'),
    COMPOSE_RIBBON_GATE_LOG: join(sb.work, 'gate.jsonl'), COMPOSE_HOP_GOVERNOR_LOG: join(sb.work, 'hop.log'),
    COMPOSE_ESTIMATE_PY: join(sb.work, 'no-estimate.py'),
  } };
}
