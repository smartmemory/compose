// Disposable ops tree for the v21 Monitor browser checks: queues, one wave with parallel steps and a
// two-step cycle, its claims and run, and dated ledger records. Nothing here reads real project data.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const save = (path, value) => writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));

export function effortsOps(sb) {
  const ops = join(sb.ws, 'ops'), claims = join(sb.work, 'claims'), flows = join(sb.work, 'flows');
  const ids = ['MP-EXTRACT-1', 'MP-CLEAN-2', 'MP-PARSE-3', 'MP-PUBLISH-4', 'MP-LOOPA-5', 'MP-LOOPB-6', 'MP-SOLO-7'];
  for (const dir of [claims, flows, join(ops, 'queues'), join(ops, 'coordination'), join(ops, 'units/MP-WAVE'),
    ...ids.map(id => join(ops, 'units', id)), join(sb.ws, '.compose/data/ledger-records')]) mkdirSync(dir, { recursive: true });
  for (const id of ids) save(join(ops, 'units', id, 'brief.md'), '# ' + id + '\n');
  const step = (id, unit, after = []) => ({ id, do: 'BUILD unit=' + unit, after });
  save(join(ops, 'units/MP-WAVE/wave.stratum.yaml'), { flows: { wave: { steps: [
    step('extract', ids[0]), step('clean', ids[1], ['extract']), step('parse', ids[2], ['extract']),
    step('publish', ids[3], ['clean', 'parse']), step('loopa', ids[4], ['loopb']), step('loopb', ids[5], ['loopa']),
    step('solo', ids[6]),
  ] } } });
  save(join(claims, 'MP-WAVE.json'), { wave: 'MP-WAVE', run_id: 'mp-run', claims: {} });
  const at = new Date(Date.now() - 3600_000).toISOString();
  save(join(flows, 'mp-run.json'), { id: 'mp-run', steps: {
    extract: { status: 'succeeded', attempts: [{ attempt: 1, at }] },
    clean: { status: 'ready', attempts: [] }, parse: { status: 'ready', attempts: [] },
    publish: { status: 'pending' }, loopa: { status: 'pending' }, loopb: { status: 'pending' },
    solo: { status: 'ready', attempts: [] },
  } });
  // A second wave, for "drafts are kept per scope", and one unit outside any wave, for the one-unit effort.
  mkdirSync(join(ops, 'units/MP-OTHER'), { recursive: true });
  save(join(ops, 'units/MP-OTHER/wave.stratum.yaml'), { flows: { wave: { steps: [step('export', 'MP-EXPORT-9')] } } });
  mkdirSync(join(ops, 'units/MP-ALONE-8'), { recursive: true });
  save(join(ops, 'units/MP-ALONE-8/brief.md'), '# MP-ALONE-8\n');
  save(join(ops, 'units/MP-ALONE-8/report.md'), '# Report\n\nVERDICT: NOT-DONE waiting for a fixture\n');
  save(join(claims, 'MP-OTHER.json'), { wave: 'MP-OTHER', run_id: 'mp-other-run', claims: {} });
  save(join(flows, 'mp-other-run.json'), { id: 'mp-other-run', steps: { export: { status: 'ready', attempts: [] } } });
  // The lane stamp file Day draws from: the one-unit effort was dispatched and then held today.
  save(join(ops, 'queues/mp-units.json'), { units: { 'MP-ALONE-8': {
    title: 'Fixture unit held for a check', held_reason: 'fixture missing', state: 'held',
    dispatched_at: new Date(Date.now() - 4 * 3600_000).toISOString(), held_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
  } } });
  save(join(ops, 'coordination/owner-queue.jsonl'), '');
  save(join(ops, 'ledger.md'), '');
  const env = {
    COMPOSE_EFFORTS_OPS_ROOT: ops, COMPOSE_PROCESS_QUEUES_DIR: join(ops, 'queues'),
    WAVE_CLAIMS_DIR: claims, STRATUM_STATE_ROOT: flows,
    COMPOSE_OWNER_QUEUE_FILE: join(ops, 'coordination/owner-queue.jsonl'), SM_OWNER_QUEUE: join(ops, 'coordination/owner-queue.jsonl'),
    COMPOSE_DECISIONS_LEDGER: join(ops, 'ledger.md'),
  };
  return { ops, claims, flows, ids, env };
}

/** Dated ledger rows under the workspace, newest last. Returns the file names written. */
export function ledger(ws, rows) {
  const dir = join(ws, '.compose/data/ledger-records');
  mkdirSync(dir, { recursive: true });
  const byDay = new Map();
  rows.forEach(({ hoursAgo, text }, i) => {
    const at = new Date(Date.now() - hoursAgo * 3600_000);
    const day = new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), { id: 'mp-' + i, day, at: at.toISOString(), by: 'test', text }]);
  });
  for (const [day, list] of byDay) save(join(dir, day + '.jsonl'), list.map(r => JSON.stringify(r)).join('\n') + '\n');
  return [...byDay.keys()];
}
