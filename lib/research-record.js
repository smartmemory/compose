/**
 * research-record.js: what a research question and a planning draft share (COMP-ROOM-IDEAS, 2.0 rows R02 and R03).
 *
 * Both are records of kind `discussion` (lib/records.js) about a subject of their own, `question` or `draft`. Their
 * entries are only ever added: an edit is a new entry that names the one it replaces, so the earlier words stay.
 *
 * 1. What a person sends: field shapes, parseWith
 * 2. Reading: rowsOf, entriesOf, latest
 * 3. Saving: openRow, appendRow
 */
import { z } from 'zod';
import { DISCUSSION, DiscussionError } from './discussion.js';
import { applyRecordOps, listRecords, openRecord, recordsDataDir, RecordsError } from './records.js';

export const GONE = 'This is not there any more. Read it again.';
export const CHANGED = 'This has changed since you opened it. Read it again before you go on.';
const RESENT = 'This was already saved with other words. Read it again.';

// ---- 1. What a person sends ----------------------------------------------------------------------------------------------
export const shape = {
  text: (max) => z.string().trim().min(1).max(max),
  maybe: (max) => z.string().trim().max(max).nullish().transform((value) => value || null),
  mark: z.string().uuid(),
};

/** What a person sent, or a refusal that names the field as the screen does. */
export function parseWith(schema, names, body) {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const name = names[issue?.path[0]];
  if (issue?.code === 'too_big' && name)
    throw new DiscussionError(400, issue.type === 'array' ? `Keep ${name} to ${issue.maximum}.` : `Shorten ${name} to ${issue.maximum} characters.`);
  throw new DiscussionError(400, name ? `Fill in ${name}.` : 'This cannot be saved here.');
}

// ---- 2. Reading ----------------------------------------------------------------------------------------------------------
export const entriesOf = (record) => (Array.isArray(record?.data?.entries) ? record.data.entries : []);
export const latest = (record, type) => entriesOf(record).findLast((entry) => entry.type === type) ?? null;

/** The records of one subject kind, the newest first. A withdrawn one is left out: its text was taken back. */
export const rowsOf = (root, kind) => listRecords(recordsDataDir({ root }), { kind: DISCUSSION })
  .filter((record) => record.data?.subject?.kind === kind && record.state !== 'void').reverse();

export function rowOf(root, kind, id) {
  const record = rowsOf(root, kind).find((row) => row.id === id);
  if (!record) throw new DiscussionError(409, GONE);
  return record;
}

// ---- 3. Saving -----------------------------------------------------------------------------------------------------------
/** The hash of a `revision` (lib/design-review/store.js) is the page a person sent, so another one is another entry. */
const same = (saved, entry) => {
  const words = ({ at: _at, by: _by, hash, version: _version, ...rest }) => JSON.stringify(Object.entries(rest.type === 'revision' ? { ...rest, hash } : rest).sort());
  return !!saved && words(saved) === words(entry);
};
const stamped = (sent, by) => ({ ...sent, at: new Date().toISOString(), by });

/** Opens the record with its first entry. The same form sent twice opens one. */
export function openRow(root, kind, { subject, keys, title, entry, by }) {
  const id = `discussion:${entry.mark}`;
  const resent = () => {
    const saved = listRecords(recordsDataDir({ root }), { kind: DISCUSSION }).find((record) => record.id === id);
    if (!saved) return false;
    if (saved.data?.subject?.kind === kind && same(entriesOf(saved)[0], entry)) return true;
    throw new DiscussionError(409, RESENT);
  };
  if (resent()) return id;
  try {
    openRecord(recordsDataDir({ root }), { id, kind: DISCUSSION, by, why: 'written down', title: title.replace(/\s+/g, ' ').slice(0, 200),
      keys: { subject: `${kind}:${subject}`, ...keys }, data: { subject: { kind, id: subject }, entries: [stamped(entry, by)] } });
  } catch (error) {
    if (!(error instanceof RecordsError) || error.code !== 'exists' || !resent()) throw error;
  }
  return id;
}

/** Adds one entry. `check(record)` runs on the stored record under the store's lock. `to` also moves its state. */
export function appendRow(root, kind, id, entry, { by, check, to, why }) {
  // An entry that ends the record is taken by a full one too, or it could never be closed.
  const ops = [{ op: 'append', id, entry: stamped(entry, by), last: to === 'done', check(record) {
    if (record.kind !== DISCUSSION || record.data?.subject?.kind !== kind || record.state === 'void') throw new DiscussionError(409, GONE);
    check(record);
  } }];
  if (to) ops.push({ op: 'transition', id, to, by, why });
  try {
    applyRecordOps(recordsDataDir({ root }), ops);
  } catch (error) {
    if (!(error instanceof RecordsError)) throw error;
    if (error.code === 'not_found') throw new DiscussionError(409, GONE);
    if (error.code === 'invalid') throw new DiscussionError(409, 'This is full. Start a new one.');
    if (error.code !== 'exists') throw error;
    if (!same(entriesOf(rowOf(root, kind, id)).find((row) => row.mark === entry.mark), entry)) throw new DiscussionError(409, RESENT);
  }
  return id;
}
