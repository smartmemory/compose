// Serve the exact reading used for the chart. Large per-observation lists stay
// off the poll response and retire with their cache entry.
import { createHash } from 'node:crypto';
import { laneTimeSplit, RULES, toLocal } from '../lib/process-metrics.js';

const observations = new WeakMap();
const filters = new Set(['all', 'known', 'unknown', 'outside', ...RULES]);
const size = 10;

export function splitReading(lane, rows, origins, warnings) {
  const details = [];
  const timeSplit = laneTimeSplit(rows, (row, result) => {
    details.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id : null,
      source: origins[details.length],
      ready: toLocal(row.ready_at), landed: toLocal(row.landed_at), ...result,
    });
  });
  const revision = createHash('sha256').update(JSON.stringify([lane, warnings, details])).digest('hex');
  const reading = { value: { rows: rows.length }, error: null, warnings, timeSplit, revision };
  observations.set(reading, details);
  return reading;
}

export function evidenceRoute(cache) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { lane, revision, filter = 'all', q = '', page = '1' } = req.query;
    const invalid = () => res.status(400).json({ error: 'Select a lane and a valid evidence page.' });
    if (!lane || typeof lane !== 'string' || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
        !filters.has(filter) || typeof q !== 'string' || q.length > 160 ||
        typeof page !== 'string' || !/^[1-9]\d{0,7}$/.test(page) ||
        Object.keys(req.query).some(k => !['lane', 'revision', 'filter', 'q', 'page'].includes(k))) return invalid();
    const current = await cache.get();
    if (!current.value) return res.status(503).json({ error: 'Time readings unavailable.' });
    if (!Object.hasOwn(current.value.lanes, lane)) return invalid();
    const reading = current.value.lanes[lane];
    if (reading.revision !== revision) return res.status(409).json({ error: 'Time readings changed.' });
    const query = q.trim().toLowerCase();
    const rows = observations.get(reading).filter(r =>
      (filter === 'all' || r.status === filter || r.rule === filter) &&
      (!query || r.id?.toLowerCase().includes(query)));
    const start = (Number(page) - 1) * size;
    if (start && start >= rows.length) return invalid();
    res.json({ lane, revision, ts: current.ts, stale: current.stale, page:Number(page), size,
      total: rows.length, rows: rows.slice(start, start + size) });
  };
}
