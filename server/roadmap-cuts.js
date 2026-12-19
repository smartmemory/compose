// Both readers bind to the same bounded set of workspace snapshots. Only the
// legacy map may reuse a recent read without a cut. Records refreshes on demand.
import { Worker } from 'node:worker_threads';
import { resolveFeaturesPath } from '../lib/project-paths.js';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileVersion as version } from '../lib/roadmap-reader/file-version.js';
import { liveRecordsConfig } from '../lib/roadmap-live-records.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';

export function run(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../lib/roadmap-reader/worker.js', import.meta.url), {
      workerData,
      execArgv: [],
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Reader exited')));
  });
}

export function signature(root, pointer = join(root, '.compose/roadmap-portfolio.json')) {
  const config = join(root, '.compose/compose.json');
  const source = liveRecordsConfig(root)?.source ?? resolveFeaturesPath(root);
  return [pointer, config, join(root, '.compose/roadmap-changes'), join(root, '.compose/roadmap.json'), source]
    .map(version)
    .join('|');
}

// Journal and source stamps alone cannot detect checkout or backup restores.
// Yield between batches so a large workspace cannot monopolize the server.
async function unchanged(entry) {
  if (!entry.snapshot.recordVersions) return false;
  let checked = 0;
  for (const [file, stamp] of entry.snapshot.recordVersions) {
    if (version(file) !== stamp) return false;
    if (++checked % 128 === 0) await setImmediate();
  }
  return checked > 0;
}

const apps = new WeakMap();
function cache(app) {
  if (!apps.has(app)) apps.set(app, { cuts: new Map(), loading: new Map() });
  return apps.get(app);
}
export const readerCuts = (app) => cache(app).cuts;

export async function captureCut(app, root, id, { map = false, cut } = {}) {
  const { cuts, loading } = cache(app);
  const stamp = signature(root);
  const same = (entry) => entry.root === root && entry.id === id && entry.stamp === stamp;
  if (map) {
    if (!stamp) return null;
    if (cut !== undefined) {
      const entry = cuts.get(cut);
      return entry && same(entry) && (await unchanged(entry)) ? entry : null;
    }
    for (const entry of [...cuts.values()].reverse()) {
      if (same(entry) && Date.now() - entry.at < 30000) {
        if (await unchanged(entry)) return entry;
        break;
      }
    }
  }
  const key = JSON.stringify([root, id, stamp]);
  if (!loading.has(key)) {
    loading.set(
      key,
      run({ root })
        .then((raw) => {
          const snapshot = { ...raw, data: projectRoadmap(raw.data) };
          const entry = { root, id, stamp, snapshot, at: Date.now() };
          cuts.set(snapshot.data.cut, entry);
          if (cuts.size > 6) cuts.delete(cuts.keys().next().value);
          return entry;
        })
        .finally(() => loading.delete(key)),
    );
  }
  return loading.get(key);
}
