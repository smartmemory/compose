/**
 * initiative-paths-holds.js (COMP-INITIATIVE-PATHS): what holds an entry, and where that is written down. Reads only.
 *
 * Three places can hold it: this workspace's work lists (`<ops>/queues/*-units.json`), the graph config and the record's
 * own status. A work list row counts only when it names the code and one source records that code. Anything that cannot
 * be told is returned as `holdGap`, never as a hold.
 */
import { join } from 'node:path';
import { currentHold, isLandedRow } from './launch-scope.js';
import { laneRows } from './process-metrics.js';
import { declaredLink } from './unit-index.js';

const HELD_STATUS = new Set(['BLOCKED', 'PARKED']);

/** The calculation's own rule for a config row that holds a start now; a later slice is listed under people, not here. */
const blocksStart = (h) => h.resolved !== true && h.blocks_start !== false && (h.before == null || String(h.before) === 'slice 1');

/** Every row of every work list, and the lists that could not be read. No queue folder = no lists, and nothing is claimed. */
function readLists(cache, dir, warn) {
  const rows = []; const unread = [];
  if (!dir || !cache.stat(dir)) return { rows, unread };
  for (const name of cache.list(dir).filter((n) => n.endsWith('-units.json')).sort()) {
    try {
      const read = laneRows(JSON.parse(cache.text(join(dir, name))));
      if (read.error || read.skipped) unread.push(name);
      rows.push(...read.rows.map((row) => ({ row, list: 'queues/' + name })));
    } catch { unread.push(name); }
  }
  for (const name of unread) warn.note('work lists', name + ' could not be read in full', 'Holds written there are unavailable.');
  return { rows, unread };
}

/** Rows that name this entry: the roadmap id a row declares, else its own id. */
const rowsFor = (rows, code) => rows.filter(({ row }) => (declaredLink(row).roadmapId ?? String(row.id)) === code && !isLandedRow(row));

function queueHolds({ rows, unread }, code, sources) {
  const named = rowsFor(rows, code);
  const held = named.map(({ row, list }) => ({ why: currentHold(row), list })).filter((h) => h.why);
  const gap = (holdGap) => ({ holds: [], holdGap });
  if (held.length && sources > 1) return gap('More than one source records ' + code + ', and the work list does not say which it means.');
  if (held.length && held.length < named.length) return gap('Work lists disagree about whether ' + code + ' is held.');
  const holds = held.map((h) => ({ from: 'queue', text: code + ' in ' + h.list + ': ' + h.why }));
  return { holds, holdGap: unread.length ? 'A work list could not be read: ' + unread.join(', ') + '.' : null };
}

/** code, record -> {holds: [{from, text}], holdGap}. Finished work carries none. */
export function holdsReader({ cache, opsRoot, cfg, copies, warn }) {
  let lists;
  return (code, record, done) => {
    if (done) return { holds: [], holdGap: null };
    lists ??= readLists(cache, opsRoot ? join(opsRoot, 'queues') : null, warn);
    const queue = queueHolds(lists, code, copies.get(code)?.length ?? 0);
    const config = (Array.isArray(cfg.holds) ? cfg.holds : []).filter((h) => h.entry === code && blocksStart(h))
      .map((h) => ({ from: 'config', text: h.what + ': "' + h.quote + '"' }));
    const status = String(record?.status ?? '').toUpperCase();
    const own = HELD_STATUS.has(status) ? [{ from: 'record', text: 'Record status ' + status }] : [];
    return { holds: [...queue.holds, ...config, ...own], holdGap: queue.holdGap };
  };
}
