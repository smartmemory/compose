/** A slow Fleet read can deliver the ready panels on the same HTTP response.
 * Ordinary GETs and visit reads still receive one complete JSON document.
 */
import { projectReadiness } from './cadence-readiness.js';
import { oldReadingAt } from '../lib/reading-age.js';

const PENDING = Object.freeze({ pending: true, value: null, error: null, ts: null, stale: false });
const STREAM = 'application/x-ndjson';

// Start each reader once. Publish a panel only after applying the project's checks and job facts.
export async function sendFleetReading(req, res, { caches, visit, now, jobFacts, readQueue, notifyStore }) {
  const sources = { stratum: PENDING, sm_status: PENDING, cadence: PENDING };
  const stratum = caches.stratum.get(visit).then(source => (sources.stratum = source));
  const status = caches.sm_status.get(visit).then(async source => {
    const jobs = source.value?.jobs;
    if (jobs) {
      const value = await jobFacts(jobs.value, (await stratum).value);
      source.value = { ...source.value, jobs: { ...jobs, value } };
    }
    sources.sm_status = source;
  });
  const cadence = caches.cadence.get(visit).then(async source => {
    sources.cadence = { ...source, value: await projectReadiness(req, source.value, 'ready') };
  });
  const complete = Promise.all([stratum, status, cadence]);
  const snapshot = () => currentReading(sources, now, readQueue, notifyStore);

  res.set('cache-control', 'no-store');
  if (!visit.waitForRefresh && req.get('accept') === STREAM) {
    // No second poll or repeated launch checks while one reader is still working.
    let wait = 1000;
    while (!await readyWithin(complete, wait)) {
      if (res.destroyed) return;
      if (!res.headersSent) res.set({ 'content-type': STREAM, 'x-accel-buffering': 'no' });
      if (!res.writableNeedDrain) res.write(JSON.stringify({ ...snapshot(), pending: true }) + '\n');
      wait = 4000;
    }
  } else await complete;
  if (res.destroyed) return;
  if (res.headersSent) res.end(JSON.stringify(snapshot()) + '\n');
  else res.json(snapshot());
}

// A progress frame never freezes the queue or notification state at the start of a slow read.
function currentReading(sources, now, readQueue, notifyStore) {
  const sm = { ...sources.sm_status };
  if (readQueue && (sm.value || sm.pending)) sm.value = { ...sm.value, queue: readQueue() };
  if (oldReadingAt(sm, now()) !== null) sm.stale = true;
  const body = { generated: new Date(now()).toISOString(), sources: { ...sources, sm_status: sm } };
  if (notifyStore) {
    try { body.notify = notifyStore.get(); } catch (error) { body.notify = { error: String(error?.message ?? error).slice(0, 200) }; }
  }
  return body;
}

// Stop the timer when the last panel arrives, even on failure.
async function readyWithin(complete, delay) {
  let timer;
  try {
    return await Promise.race([complete, new Promise(resolve => { timer = setTimeout(() => resolve(null), delay); })]);
  } finally {
    clearTimeout(timer);
  }
}
