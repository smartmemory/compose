// Both readers bind to the same bounded set of workspace snapshots. Only the
// legacy map may reuse a recent read without a cut. Records refreshes on demand.
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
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

export function version(file) {
  const st = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return st ? [st.dev, st.ino, st.ctimeNs, st.mtimeNs, st.size].join(':') : null;
}
export function signature(root, pointer = join(root, '.compose/roadmap-portfolio.json')) {
  if (!version(pointer)) return null;
  const live = liveRecordsConfig(root);
  if (!live) return null;
  return [pointer, join(root, '.compose/compose.json'), join(root, '.compose/roadmap-changes'), live.source]
    .map(version)
    .join('|');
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
      return entry && same(entry) ? entry : null;
    }
    for (const entry of [...cuts.values()].reverse()) {
      if (same(entry) && Date.now() - entry.at < 30000) return entry;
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
