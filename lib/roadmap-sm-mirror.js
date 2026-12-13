// lib/roadmap-sm-mirror.js — COMP-ROADMAP-SM-MIRROR-1
//
// 1. What this is
//   The pure half of the feature-record mirror: what a roadmap feature record (feature.json) becomes
//   as an outbox entry and as a SmartMemory item. The queue, mark, lock and drain are the records
//   mirror's own (lib/records-sm-mirror.js); this file has no I/O beyond reading feature.json files.
//
// 2. The item
//   A plain item (memory type "semantic"), one per feature code, found again by the metadata key
//   `compose_feature_code`. Content = "<code>: <description>\n\nStatus: <status>". Metadata:
//   compose_kind=feature, compose_feature_code, compose_status, kind, severity, target, came_from, updated.
//   The status travels as `compose_status`, never `status`: SmartMemory refuses a caller `status` outside its
//   lifecycle vocabulary (smart-memory-core smartmemory/visibility.py:105-131 check_caller_status, reached from
//   smart_memory.py:3916 add and :5317/:5542 update), and PLANNED / IN_PROGRESS / PARTIAL / COMPLETE are not in it.
//
// 3. The mark
//   status + updated + a hash of the description. Equal mark = nothing to send. One-way: git stays the authority.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const FEATURE_KIND = 'feature';

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** status + updated + description hash: what makes a feature record worth sending again. */
export function featureMark(f) {
  const h = createHash('sha1').update(String(f.description ?? '')).digest('hex').slice(0, 12);
  return `${f.status ?? ''}|${f.updated ?? f.created ?? ''}|${h}`;
}

/** One outbox entry for a feature.json object. seq is 0: a feature entry's order is its place in the file. */
export function featureEntryFor(f, nowIso) {
  const rm = f.roadmap && typeof f.roadmap === 'object' ? f.roadmap : {};
  return {
    v: 1,
    entry_id: `feature:${f.code}@${featureMark(f)}`,
    record_id: `feature:${f.code}`,
    kind: FEATURE_KIND,
    seq: 0,
    code: f.code,
    description: oneLine(f.description),
    status: f.status ?? '',
    updated: f.updated ?? f.created ?? '',
    roadmap_kind: rm.kind ?? '',
    severity: rm.severity ?? '',
    target: rm.target ?? '',
    came_from: rm.came_from ?? '',
    mark: featureMark(f),
    enqueued_at: nowIso,
  };
}

/** The item content for a feature entry. */
export const renderFeatureContent = (e) => `${e.code}: ${e.description}\n\nStatus: ${e.status}`;

/** The item metadata for a feature entry (sent on create and on every update; no key named status). */
export function featureMetadata(e) {
  const m = { compose_kind: FEATURE_KIND, compose_feature_code: e.code, compose_status: e.status };
  for (const [k, v] of [['kind', e.roadmap_kind], ['severity', e.severity], ['target', e.target], ['came_from', e.came_from], ['updated', e.updated]]) {
    if (v) m[k] = String(v);
  }
  return m;
}

/** Every readable feature.json under featuresDir with a code and a status, sorted by code. */
export function readFeatureRecords(featuresDir) {
  if (!featuresDir || !existsSync(featuresDir)) return [];
  const out = [];
  for (const name of readdirSync(featuresDir).sort()) {
    try {
      const f = JSON.parse(readFileSync(join(featuresDir, name, 'feature.json'), 'utf8'));
      if (f && typeof f.code === 'string' && f.code && typeof f.status === 'string') out.push(f);
    } catch { /* no record in this folder */ }
  }
  return out;
}
