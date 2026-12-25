// Serve the exact reading used for the chart. Large per-observation lists stay
// off the poll response and retire with their cache entry.
import { createHash } from 'node:crypto';
import { laneTimeSplit, sumTimeSplits, RULES, toLocal } from '../lib/process-metrics.js';
import { WORK_KINDS } from '../lib/launch-scope.js';
import { countKinds, rowMeasures, sumMeasures } from '../lib/lane-measures.js';

const observations = new WeakMap();
const filters = new Set(['all', 'known', 'unknown', 'outside', ...RULES]);
const size = 10;

export function splitReading(lane, rows, origins, warnings) {
  const details = [];
  const timeSplit = laneTimeSplit(rows, (row, result) => {
    details.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id : null,
      source: origins[details.length],
      ready: toLocal(row.ready_at), landed: toLocal(row.landed_at), ...result, measures: rowMeasures(row),
    });
  });
  const revision = createHash('sha256').update(JSON.stringify([lane, warnings, details])).digest('hex');
  const reading = { value: { rows: rows.length }, error: null, warnings, timeSplit, revision };
  observations.set(reading, details);
  return reading;
}

function utcDay(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date) ? time : NaN;
}

// The lane's work items by name, each once: what a run's own work item is compared with (COMP-V2-ACCEPTANCE-FIXES-1, 064).
function unitNames(details) {
  const ids = details.map(r => r.id);
  return { unitIds:[...new Set(ids.filter(id => id !== null))], unnamed:ids.filter(id => id === null).length };
}

export function evidenceRoute(cache) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { lane, revision, filter = 'all', q = '', page = '1' } = req.query;
    const invalid = () => res.status(400).json({ error: 'Select a lane and a valid evidence page.' });
    if (!lane || typeof lane !== 'string' || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
        !filters.has(filter) || typeof q !== 'string' || q.length > 160 ||
        typeof page !== 'string' || !/^[1-9]\d{0,7}$/.test(page) ||
        Object.keys(req.query).some(k => !['lane', 'revision', 'filter', 'q', 'page', 'from', 'through', 'list', 'kind'].includes(k))) return invalid();
    const named = req.query.list === 'ids';
    if (named ? Object.keys(req.query).length !== 3 : req.query.list !== undefined) return invalid();
    const { from, through } = req.query;
    const dated = from !== undefined || through !== undefined;
    const first = utcDay(from), until = utcDay(through) + 86_400_000;
    if (dated && !(first < until)) return invalid();
    const { kind } = req.query;
    if (kind !== undefined && !(dated && (kind === 'unknown' || WORK_KINDS.includes(kind)))) return invalid();
    const current = await cache.get();
    if (!current.value) return res.status(503).json({ error: 'Time readings unavailable.' });
    if (!Object.hasOwn(current.value.lanes, lane)) return invalid();
    const reading = current.value.lanes[lane];
    if (reading.revision !== revision) return res.status(409).json({ error: 'Time readings changed.' });
    if (named) return res.json({ lane, revision, ts: current.ts, stale: current.stale, ...unitNames(observations.get(reading)) });
    const query = q.trim().toLowerCase();
    const all = observations.get(reading);
    const period = dated ? all.filter(r => r.landed !== null && r.landed >= first && r.landed < until) : all;
    const sample = kind ? period.filter(r => (r.measures.kind ?? 'unknown') === kind) : period;
    const rows = sample.filter(r =>
      (filter === 'all' || r.status === filter || r.rule === filter) &&
      (!query || r.id?.toLowerCase().includes(query)));
    const start = (Number(page) - 1) * size;
    if (start && start >= rows.length) return invalid();
    res.json({ lane, revision, ts: current.ts, stale: current.stale, page:Number(page), size,
      ...(dated && { window: { from, through, kind:kind ?? null, ...countKinds(period), count:sample.length,
        undated:all.filter(r => r.landed === null).length, timeSplit:sumTimeSplits(sample), measures:sumMeasures(sample) } }),
      total: rows.length, rows: rows.slice(start, start + size) });
  };
}
