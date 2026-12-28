// One feature, two places: its entry in the roadmap text and its own record. This is the one comparison of the two
// statuses. Records and the map both use it, so they cannot name a different status for the same feature.
// Small on purpose: the map must not load the portfolio and journal code for a plain text roadmap.
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { guardedFile } from '../roadmap-entry-read.js';
import { resolveFeaturesPath } from '../project-paths.js';
import { statusSource } from '../roadmap-config.js';
import { fileVersion } from './file-version.js';
import { scopedSource } from './scope.js';

export const allowed = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/;
const MAX_BYTES = 1024 * 1024;

/** `record`: the parsed feature record, undefined when there is none, null when it is unreadable or another item's. */
export function recordStatus(row, record, preferRecord) {
  const { status } = row;
  if (record === undefined && row.source?.table)
    return {
      status,
      invalidRecord: true,
      statusNote: 'Table only · no readable feature record. Verify the status before planning.',
    };
  const named = typeof record?.status === 'string' && record.status.trim();
  if (record === null || (record && !named && row.source?.table))
    return {
      status,
      invalidRecord: true,
      statusNote: 'Feature record unreadable or mismatched. Showing the roadmap status.',
    };
  if (!named)
    return {
      status,
      ...(preferRecord && !row.archived && row.source?.line && { statusNote: 'Roadmap status only. No matching status record.' }),
    };
  return {
    status: preferRecord && row.source?.line ? record.status : status,
    ...(status !== record.status && { statusNote: 'Roadmap: ' + status + ' · Record: ' + record.status, recordStatus: record.status }),
  };
}

/** The statuses of a text roadmap as Records shows them. `stamp` changes when any record or the rule does. */
export function pageStatuses(root, tableRecordIds = [], headings = {}) {
  const tableRecords = new Set(tableRecordIds);
  const dir = scopedSource(root, resolveFeaturesPath(root));
  const preferRecord = statusSource(root) === 'record';
  const path = (id) => join(dir, id, 'feature.json');
  const read = (id) => {
    if (!allowed.test(id) || !fileVersion(path(id))) return undefined;
    let text;
    try {
      const file = guardedFile(path(id), dir);
      if (statSync(file).size > MAX_BYTES) return undefined;
      text = readFileSync(file, 'utf8');
    } catch {
      return undefined; // Records also treats a file it may not open as no record.
    }
    try {
      const record = JSON.parse(text);
      return record.code === id ? record : null;
    } catch {
      return null;
    }
  };
  return {
    stamp: (rows) =>
      createHash('sha256')
        .update([preferRecord, ...rows.map(({ id }) => (allowed.test(id) ? fileVersion(path(id)) : ''))].join('|'))
        .digest('hex'),
    apply: (row) => {
      // Always compare against the text that produced the snapshot. A file
      // removed while this Map is cached must reveal its heading again.
      const text = Object.hasOwn(headings, row.id) ? { ...row, status: headings[row.id] } : row;
      const { status, statusNote } = recordStatus(text, read(row.id), preferRecord || tableRecords.has(row.id));
      return { ...row, status, ...(statusNote && { statusNote }) };
    },
  };
}
