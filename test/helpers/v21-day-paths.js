// Disposable Day fixture for the v21 day-paths browser checks: real lane stamp files
// across seven days and two lanes, a real packaged server, a throwaway workspace.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../../scripts/flows/flow-env.mjs';

const DAY = 86_400_000;
export const LONG = 'Reconcile the quarterly ledger export with the accounting workspace before the customer review on Friday afternoon';

/** Local ISO time `ago` days back at `hour`; today's stamps are minutes back from now and stay on today. */
function clock(now) {
  const at = (ago, hour = 12) => { const d = new Date(now - ago * DAY); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
  const today = (min) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return new Date(Math.max(d.getTime() + 60_000, now - min * 60_000)).toISOString(); };
  return { at, today };
}

export function seedLanes(now = Date.now()) {
  const { at, today } = clock(now);
  const review = (id, title, ago) => ({ id, title, state: 'review', dispatched_at: at(ago, 9), author_done_at: at(ago, 11) });
  const landed = (id, title, ago) => ({ id, title, state: 'landed', dispatched_at: at(ago, 9), landed_at: ago ? at(ago, 14) : today(30) });
  return {
    alpha: [
      { id: 'U-SHARED', title: 'Alpha shared export', state: 'review', dispatched_at: at(2, 9), author_done_at: at(1, 10),
        owner_waits: [{ start: at(1, 11) }], owner_wait_since: at(1, 11) },
      review('A-REV1', 'Review queue first', 1),
      review('A-REV2', 'Review queue second', 2),
      review('A-REV3', 'Review queue third', 3),
      { id: 'A-HELD', title: 'Held land of invoices', state: 'held', dispatched_at: at(4, 9), gate_done_at: at(3, 10) },
      { id: 'A-LONG', title: LONG, state: 'author', dispatched_at: today(45) },
      landed('A-DONE0', 'Landed today', 0),
      landed('A-DONE1', 'Landed yesterday', 1),
      landed('A-DONE3', 'Landed three days ago', 3),
    ],
    beta: [
      { id: 'U-SHARED', title: 'Beta shared import', state: 'author', dispatched_at: today(20) },
      { id: 'B-RUN', title: 'Beta running check', state: 'author', dispatched_at: today(60) },
      { id: 'B-QUIET1', title: 'Quiet queued report', state: 'queued', ready_at: at(20) },
      { id: 'B-QUIET2', title: 'Quiet blocked audit', state: 'blocked', ready_at: at(30) },
      landed('B-DONE5', 'Landed five days ago', 5),
      landed('B-DONE6', 'Landed six days ago', 6),
    ],
  };
}

/** Starts the packaged server on a throwaway workspace. `extra` writes more queue files (a broken lane). */
export async function startDay({ extra, lanes = seedLanes() } = {}) {
  const sb = makeSandbox('v21-day');
  let server;
  const stop = () => { stopAll(server?.child); sb.remove(); };
  try {
    const queues = join(sb.ws, 'queues');
    mkdirSync(queues, { recursive: true });
    for (const [lane, units] of Object.entries(lanes)) writeFileSync(join(queues, lane + '-units.json'), JSON.stringify({ units }));
    extra?.(queues);
    const file = join(sb.ws, '.compose/compose.json');
    const config = JSON.parse(readFileSync(file));
    const roots = [['books', 'alpha'], ['intake', 'beta']].map(([name, lane]) => {
      const root = join(sb.work, name);
      mkdirSync(join(root, '.compose'), { recursive: true });
      writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2, project: { name, label: name, lanes: [{ id: lane }], modules: [] } }));
      return root;
    });
    writeFileSync(file, JSON.stringify({ ...config, projects: { roots } }));
    const previous = process.env.COMPOSE_PROCESS_QUEUES_DIR;
    process.env.COMPOSE_PROCESS_QUEUES_DIR = queues;
    try { server = await startServer(sb, new Set()); }
    finally {
      if (previous === undefined) delete process.env.COMPOSE_PROCESS_QUEUES_DIR;
      else process.env.COMPOSE_PROCESS_QUEUES_DIR = previous;
    }
    return { sb, base: server.base, queues, stop };
  } catch (error) { stop(); throw error; }
}
