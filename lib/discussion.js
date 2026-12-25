/**
 * discussion.js: a discussion about one record and one version of it (COMP-ROOM-IDEAS, row B-DI).
 *
 * A discussion is a record of kind `discussion` in the project's records store (lib/records.js). It opens with a question,
 * collects messages, proposals with their alternatives and what is known about delivery, and ends with an outcome and a
 * reason. It writes nothing else: no idea, item, status or gate. An accepted proposal is applied the way that record is
 * always changed, and `applied` notes the version after that.
 *
 * 1. What a person sends: parseChange
 * 2. The version a discussion is about: versionMark, ideaVersion, itemVersion
 * 3. Saving: startDiscussion, changeDiscussion
 * 4. Reading: readDiscussions, discussionSubject
 */
import { z } from 'zod';
import { applyRecordOps, listRecords, openRecord, recordsDataDir, RecordsError } from './records.js';
import { hash } from './roadmap-journal.js';
import { itemPriority } from './item-record.js';

export const DISCUSSION = 'discussion';

/** A refusal with the HTTP status the route answers and a sentence a person can act on. */
export class DiscussionError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DiscussionError';
    this.status = status;
  }
}

// ---- 1. What a person sends ----------------------------------------------------------------------------------------------
const text = (max) => z.string().trim().min(1).max(max);
const maybe = (max) => z.string().trim().max(max).nullish().transform((value) => value || null);
const mark = z.string().uuid();
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open'), mark, subject: z.object({ kind: z.enum(['idea', 'item']), id: text(200) }).strict(),
    version: text(200), text: text(4000), to: maybe(60), by: maybe(60) }).strict(),
  z.object({ action: z.literal('message'), mark, id: text(200), text: text(4000), to: maybe(60), by: maybe(60) }).strict(),
  z.object({ action: z.literal('propose'), mark, id: text(200), version: text(200), text: text(4000), alternatives: z.array(text(2000)).max(8).default([]), by: maybe(60) }).strict(),
  z.object({ action: z.literal('arrived'), mark, id: text(200), of: mark, by: maybe(60) }).strict(),
  z.object({ action: z.literal('accept'), mark, id: text(200), version: text(200), of: mark, alternative: z.number().int().min(0).max(7).nullish().transform((n) => n ?? null),
    reason: text(1000), by: maybe(60) }).strict(),
  z.object({ action: z.literal('close'), mark, id: text(200), outcome: z.enum(['set-aside', 'answered']), reason: text(1000), by: maybe(60) }).strict(),
  z.object({ action: z.literal('applied'), mark, id: text(200), by: maybe(60) }).strict(),
]);
const NAMES = { text: 'the text', reason: 'the reason', alternatives: 'the alternative', to: 'the name of who it is for', by: 'your name' };

export function parseChange(body) {
  const parsed = change.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const name = NAMES[issue?.path[0]];
  if (issue?.code === 'too_big' && issue.path.length === 1 && issue.path[0] === 'alternatives') throw new DiscussionError(400, 'A proposal holds at most 8 alternatives.');
  if (issue?.code === 'too_big' && name) throw new DiscussionError(400, `Shorten ${name} to ${issue.maximum} characters.`);
  throw new DiscussionError(400, name ? `Fill in ${name}.` : 'This cannot be saved in a discussion.');
}

// ---- 2. The version a discussion is about --------------------------------------------------------------------------------
/** Same mark = same content of the record. The commit is left out: a commit elsewhere in the project changes no record. */
export const versionMark = ({ record, plan, words }) => hash({ record: record ?? null, plan: plan ?? null, words: words ?? null });

/** An idea without its comments and its save time: a comment changes nothing about the idea. */
export function ideaVersion(record, work) {
  const { discussion: _comments, updated_at: _saved, ...content } = record;
  return { ...work, record: hash(content) };
}

/** `now` is what the item's own detail shows (its feature record and the commit); `words` is what a person can edit on it. */
export function itemVersion(item, now) {
  const { title, description, status, phase, group } = item;
  return { ...now, words: hash({ title: title ?? null, description: description ?? null, status: status ?? null, phase: phase ?? null, group: group ?? null, priority: itemPriority(item) }) };
}

/** Work on an item can be a commit and leave its record alone. An idea changes only in its record. */
const sameVersion = (kind, a, b) => !!a && !!b && versionMark(a) === versionMark(b)
  && (kind === 'idea' || ((a.commit ?? null) === (b.commit ?? null) && (a.uncommitted ?? null) === (b.uncommitted ?? null)));

// ---- 3. Saving -----------------------------------------------------------------------------------------------------------
const GONE = 'This discussion is not there any more. Read it again.';
const ENDED = 'This discussion has ended. Start a new one.';
const CHANGED = 'This has changed since you opened it. Read it again before you go on.';
const OLD = 'This has changed since the discussion was started, and a proposal is about one version. Start a new discussion about it as it is now.';
const RESENT = 'This was already saved with other words. Read the discussion again.';

const keyOf = (subject) => `${subject.kind}:${subject.id}`;
const entriesOf = (record) => (Array.isArray(record.data?.entries) ? record.data.entries : []);
const all = (root) => listRecords(recordsDataDir({ root }), { kind: DISCUSSION });
const same = (saved, sent, names) => names.every((name) => JSON.stringify(saved?.[name] ?? null) === JSON.stringify(sent[name] ?? null));

/** `now` is { version, feature } read by the server for this request; what the page saw has to be that version. */
export function startDiscussion(root, sent, now, by) {
  const dataDir = recordsDataDir({ root });
  const id = `discussion:${sent.mark}`;
  const saved = all(root).find((record) => record.id === id);
  if (saved) {
    const first = entriesOf(saved)[0];
    if (saved.data?.subject && keyOf(saved.data.subject) === keyOf(sent.subject) && same(first, sent, ['text', 'to'])) return id;
    throw new DiscussionError(409, RESENT);
  }
  if (sent.version !== versionMark(now.version)) throw new DiscussionError(409, CHANGED);
  const at = new Date().toISOString();
  try {
    openRecord(dataDir, { id, kind: DISCUSSION, by, why: 'asked', text: sent.text,
      title: `Discussion of ${now.feature ?? sent.subject.id}: ${sent.text.replace(/\s+/g, ' ')}`.slice(0, 200),
      keys: { subject: keyOf(sent.subject), ...(now.feature && { feature: now.feature }) },
      data: { subject: sent.subject, version: now.version, entries: [{ type: 'message', mark: sent.mark, at, by, text: sent.text, to: sent.to }] } });
  } catch (error) {
    if (error instanceof RecordsError && error.code === 'exists') return startDiscussion(root, sent, now, by);
    throw error;
  }
  return id;
}

/** What each action adds, and what has to be true for it. The checks run on the stored record, under the store's lock. */
const ACTIONS = {
  message: { keep: ['text', 'to'], check: open },
  propose: { keep: ['text', 'alternatives'], check: (record, sent, now) => { open(record); current(record, sent, now); } },
  arrived: { keep: ['of'], check(record, sent) {
    const message = entriesOf(record).find((entry) => entry.mark === sent.of && entry.type === 'message');
    if (!message) throw new DiscussionError(409, GONE);
    if (!message.to) throw new DiscussionError(409, 'This message names nobody it was for.');
    if (entriesOf(record).some((entry) => entry.type === 'arrived' && entry.of === sent.of)) throw new DiscussionError(409, 'It is already noted that this message arrived.');
  } },
  accept: { keep: ['of', 'alternative', 'reason'], check(record, sent, now) {
    open(record);
    current(record, sent, now);
    const proposal = entriesOf(record).find((entry) => entry.mark === sent.of && entry.type === 'proposal');
    if (!proposal || (sent.alternative !== null && !proposal.alternatives[sent.alternative])) throw new DiscussionError(409, GONE);
  } },
  close: { keep: ['outcome', 'reason'], check: open },
  applied: { keep: [], check(record, _sent, now) {
    const ending = entriesOf(record).find((entry) => entry.type === 'ended');
    if (record.state !== 'done' || ending?.outcome !== 'accepted') throw new DiscussionError(409, 'Only an accepted proposal can be applied.');
    if (entriesOf(record).some((entry) => entry.type === 'applied')) throw new DiscussionError(409, 'It is already noted that this was applied.');
    if (sameVersion(record.data?.subject?.kind, ending.version, now.version)) throw new DiscussionError(409, 'Nothing has changed here since the proposal was accepted. Make the change first.');
  } },
};
const TYPES = { message: 'message', propose: 'proposal', arrived: 'arrived', accept: 'ended', close: 'ended', applied: 'applied' };

function open(record) {
  if (record.state !== 'open') throw new DiscussionError(409, ENDED);
}
function current(record, sent, now) {
  const mark = versionMark(now.version);
  if (!record.data?.version || versionMark(record.data.version) !== mark) throw new DiscussionError(409, OLD);
  if (sent.version !== mark) throw new DiscussionError(409, CHANGED);
}

export function changeDiscussion(root, sent, now, by) {
  const { check, keep } = ACTIONS[sent.action];
  const outcome = sent.action === 'accept' ? 'accepted' : sent.outcome;
  const versioned = ['propose', 'accept', 'close', 'applied'].includes(sent.action);
  const entry = { type: TYPES[sent.action], mark: sent.mark, at: new Date().toISOString(), by,
    ...Object.fromEntries(keep.map((name) => [name, sent[name] ?? null])), ...(outcome && { outcome }), ...(versioned && { version: now.version }) };
  // The checks let each of these in once, so a full discussion can still be ended and noted as applied.
  const last = entry.type === 'ended' || entry.type === 'applied';
  const ops = [{ op: 'append', id: sent.id, entry, last, check: (record) => {
    if (record.kind !== DISCUSSION) throw new DiscussionError(409, GONE);
    check(record, sent, now);
  } }];
  if (entry.type === 'ended') ops.push({ op: 'transition', id: sent.id, to: 'done', by, why: sent.reason });
  try {
    applyRecordOps(recordsDataDir({ root }), ops);
  } catch (error) {
    if (!(error instanceof RecordsError)) throw error;
    if (error.code === 'not_found') throw new DiscussionError(409, GONE);
    if (error.code === 'invalid') throw new DiscussionError(409, 'This discussion is full. Close it and start a new one.');
    if (error.code !== 'exists') throw error;
    const saved = entriesOf(all(root).find((record) => record.id === sent.id) ?? {}).find((row) => row.mark === sent.mark);
    if (saved?.type !== entry.type || !same(saved, { ...sent, outcome }, [...keep, 'outcome'])) throw new DiscussionError(409, RESENT);
  }
  return sent.id;
}

// ---- 4. Reading ----------------------------------------------------------------------------------------------------------
/** The record a stored discussion belongs to, or null. A request names the discussion, the store names the record. */
export const discussionSubject = (root, id) => all(root).find((record) => record.id === id)?.data?.subject ?? null;

const words = (entry) => ({ mark: entry.mark ?? null, at: entry.at ?? null, by: entry.by ?? null, text: entry.text ?? null });

function view(record, now) {
  const entries = entriesOf(record);
  const arrived = new Map(entries.filter((entry) => entry.type === 'arrived').map((entry) => [entry.of, entry]));
  const said = entries.filter((entry) => entry.type === 'message' || entry.type === 'proposal').map((entry) => (entry.type === 'proposal'
    ? { type: 'proposal', ...words(entry), alternatives: entry.alternatives ?? [] }
    : { type: 'message', ...words(entry), to: entry.to ?? null,
      arrived: arrived.has(entry.mark) ? { at: arrived.get(entry.mark).at ?? null, by: arrived.get(entry.mark).by ?? null } : null }));
  // Written without entries (by hand, from the command line): its own text is the question, and nothing else is known.
  const question = { type: 'message', mark: null, at: record.created_at, by: record.created_by, text: record.text || record.title, to: null, arrived: null };
  const ending = entries.find((entry) => entry.type === 'ended');
  const last = record.transitions.at(-1);
  const applied = entries.find((entry) => entry.type === 'applied');
  const version = record.data?.version ?? null;
  return {
    id: record.id, state: record.state === 'open' ? 'open' : record.state === 'void' ? 'withdrawn' : 'ended', version,
    // null: the version it was started about is not recorded, so nobody can say.
    current: version ? versionMark(version) === versionMark(now) : null,
    entries: said.length ? said : [question],
    ended: record.state === 'open' ? null : { outcome: ending?.outcome ?? null, reason: ending?.reason ?? (last.why || null), at: ending?.at ?? last.at, by: ending?.by ?? last.by,
      of: ending?.of ?? null, alternative: ending?.alternative ?? null },
    applied: applied ? { at: applied.at ?? null, by: applied.by ?? null, version: applied.version ?? null } : null,
  };
}

/** Every discussion of one record, the open ones first, then the newest. `now` is the record's version for this answer. */
export function readDiscussions(root, subject, now) {
  return all(root).filter((record) => record.keys?.subject === keyOf(subject)).reverse().map((record) => view(record, now))
    .sort((a, b) => (b.state === 'open') - (a.state === 'open'));
}
