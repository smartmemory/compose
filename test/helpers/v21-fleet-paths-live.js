// Queue and job-record fixtures for flow 076, written the way the lane tool and job launcher write them.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { put } from './v21-fleet-paths.js';

export const HOUR = 3_600_000;

/** One running program of our own and one that has already gone. Both are ours; stop() ends the first by pid. */
export async function programs() {
  const alive = spawn('/bin/sleep', ['900'], { detached: true, stdio: 'ignore' });
  const gone = spawn('/bin/sleep', ['900'], { detached: true, stdio: 'ignore' });
  const started = Math.floor(Date.now() / 1000);
  const ended = new Promise((done) => gone.once('exit', done));
  gone.kill('SIGKILL');
  await ended;
  return { alive: alive.pid, gone: gone.pid, started, stop: () => alive.kill('SIGKILL') };
}

export function liveFixture(ws, jobs) {
  const now = Date.now(), iso = (ms) => new Date(ms).toISOString(), sec = (ms) => Math.floor(ms / 1000);
  const start = now - HOUR, end = now - 10 * 60_000;
  const row = (id, title) => ({ id, title, state: 'authoring', ready_at: iso(start - 60_000), dispatched_at: iso(start) });
  put(join(ws, 'queues', 'forge-units.json'), [
    row('RUN-1', 'Job still running'), row('END-1', 'Job ended cleanly'), row('STOP-1', 'Job stopped by a person'),
    row('LOST-1', 'Job program gone'), row('NOREC-1', 'No job record'), row('TWIN-1', 'Twin in forge'),
  ]);
  put(join(ws, 'queues', 'main-units.json'), [row('TWIN-1', 'Twin in main')]);
  const job = (unit, extra, exit) => {
    put(join(ws, 'units', unit, 'j1.job.json'), { label: 'j1', unit, ...extra });
    if (exit) put(join(ws, 'units', unit, 'j1.exit'), exit);
  };
  job('RUN-1', { pid: jobs.alive, started_ts: jobs.started, mark: 'v21-fp-run' });
  job('END-1', { started_ts: sec(start) }, `0 ${sec(end)}`);
  job('STOP-1', { started_ts: sec(start) }, `stopped ${sec(end)}`);
  job('LOST-1', { pid: jobs.gone, started_ts: sec(start), mark: 'v21-fp-lost' });
  put(join(ws, 'units', 'NOREC-1', 'brief.md'), '# NOREC-1\nNo job was ever recorded for this unit.\n');
  return {
    COMPOSE_PROCESS_QUEUES_DIR: join(ws, 'queues'),
    COMPOSE_UNIT_INDEX_UNITS_DIR: join(ws, 'units'),
    COMPOSE_UNIT_INDEX_STATUS_ROOT: join(ws, 'status'),
    COMPOSE_FLEET_JOBS_DIR: join(ws, 'jobs'),
  };
}
