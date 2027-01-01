// Status pages and lane stamp files for flow 077, as the page builder and the lane tool write them.
import { join } from 'node:path';
import { put } from './v21-fleet-paths.js';

const page = (lane) => `<!doctype html><title>${lane} builder page</title><h1>Builder page of lane ${lane}</h1>`;

export function laneFixture(ws) {
  const out = join(ws, 'ops-out'), now = Date.now(), iso = (min) => new Date(now - min * 60_000).toISOString();
  for (const lane of ['forge', 'main', 'wiki']) put(join(out, lane, 'status.html'), page(lane));
  put(join(out, 'forge', 'data.json'), {
    as_of: iso(1), notices: ['unknown stage on FG-4'],
    units: [
      { id: 'FG-1', goal: 'Import reader', status: 'landed', deps: [] },
      { id: 'FG-2', goal: 'Export writer', status: 'author', deps: ['FG-1'] },
      { id: 'FG-3', goal: 'Never stamped', status: 'planned', deps: ['FG-2'] },
      { id: 'FG-4', goal: 'Builder says landed', status: 'landed', deps: [] },
    ],
  });
  // wiki has a builder reading and no stamp file; main has stamps and no builder reading.
  put(join(out, 'wiki', 'data.json'), { as_of: iso(1), units: [{ id: 'WK-1', goal: 'Wiki page', status: 'planned', deps: [] }] });
  put(join(ws, 'queues', 'forge-units.json'), [
    { id: 'FG-1', title: 'Forge import reader', state: 'landed', dispatched_at: iso(300), landed_at: iso(60) },
    { id: 'FG-2', title: 'Forge export writer', state: 'authoring', dispatched_at: iso(30) },
    { id: 'FG-4', title: 'Forge claimed landing', state: 'review', dispatched_at: iso(200) },
  ]);
  // The same unit code in another lane, landed there: it must not count in forge.
  put(join(ws, 'queues', 'main-units.json'), [{ id: 'FG-2', title: 'Main lane namesake', state: 'landed', dispatched_at: iso(100), landed_at: iso(10) }]);
  return {
    COMPOSE_OPS_STATUS_DIR: out,
    COMPOSE_PROCESS_QUEUES_DIR: join(ws, 'queues'),
    COMPOSE_UNIT_INDEX_UNITS_DIR: join(ws, 'units'),
    COMPOSE_UNIT_INDEX_STATUS_ROOT: join(ws, 'status'),
    COMPOSE_FLEET_JOBS_DIR: join(ws, 'jobs'),
  };
}
