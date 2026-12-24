/**
 * research-question.js: a question somebody looks into before there is an idea or a feature (COMP-ROOM-IDEAS, 2.0 row R02).
 *
 * It holds the question, evidence with what it does not show, a finding, what is still open, a next test and links to
 * ideas. People write all of it. Nothing here starts a search, and no idea or feature is changed.
 *
 * 1. What a person sends: parseQuestion
 * 2. Saving: saveQuestion
 * 3. Reading: readQuestions, questionEvidence
 */
import { z } from 'zod';
import { DiscussionError } from './discussion.js';
import { appendRow, CHANGED, entriesOf, latest, openRow, parseWith, rowOf, rowsOf, shape } from './research-record.js';

export const QUESTION = 'question';

// ---- 1. What a person sends ----------------------------------------------------------------------------------------------
const { text, maybe, mark } = shape;
const base = { mark, by: maybe(60) };
const on = { ...base, id: text(200) };
/** `of` is the entry on the person's screen. It has to be the current one. */
const edit = { ...on, of: mark.nullable(), text: text(4000) };
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ask'), ...base, text: text(2000) }).strict(),
  z.object({ action: z.literal('reword'), ...edit, text: text(2000) }).strict(),
  z.object({ action: z.literal('finding'), ...edit }).strict(),
  z.object({ action: z.literal('next'), ...edit, text: text(2000) }).strict(),
  z.object({ action: z.literal('unresolved'), ...on, text: text(2000) }).strict(),
  z.object({ action: z.literal('answer'), ...on, of: mark, text: text(2000) }).strict(),
  z.object({ action: z.literal('evidence'), ...on, of: mark.nullish().transform((v) => v ?? null), source: z.enum(['observation', 'document', 'note']),
    name: maybe(500), shows: text(2000), limits: maybe(1000) }).strict(),
  z.object({ action: z.literal('drop'), ...on, of: mark }).strict(),
  z.object({ action: z.literal('link'), ...on, idea: text(200) }).strict(),
  z.object({ action: z.literal('unlink'), ...on, idea: text(200) }).strict(),
  z.object({ action: z.literal('close'), ...on, reason: text(1000) }).strict(),
  z.object({ action: z.literal('reopen'), ...on, reason: text(1000) }).strict(),
]);
const NAMES = { text: 'the text', shows: 'what it shows', limits: 'what it does not show', reason: 'the reason', name: 'the source', by: 'your name' };

export function parseQuestion(body) {
  const sent = parseWith(change, NAMES, body);
  if (sent.action === 'evidence' && sent.source !== 'note' && !sent.name && !sent.of) throw new DiscussionError(400, 'Choose the source.');
  return sent;
}

// ---- 2. Saving -----------------------------------------------------------------------------------------------------------
const refuse = (words) => { throw new DiscussionError(409, words); };

/** Evidence as it stands: a corrected entry takes the place of the one it names, a dropped one is gone. */
function evidenceOf(record) {
  const rows = [];
  for (const entry of entriesOf(record)) {
    const place = rows.findIndex((row) => row.mark === entry.of);
    if (entry.type === 'evidence' && entry.of) rows.splice(place, 1, entry);
    else if (entry.type === 'evidence') rows.push(entry);
    else if (entry.type === 'drop') rows.splice(place, 1);
  }
  return rows;
}

const ideasOf = (record) => entriesOf(record).reduce((ideas, entry) => (entry.type === 'link' ? [...ideas, entry.idea]
  : entry.type === 'unlink' ? ideas.filter((idea) => idea !== entry.idea) : ideas), []);

/** The words an edit replaces. The first wording of a question is the entry it was opened with. */
const currentOf = (record, type) => latest(record, type) ?? (type === 'reword' ? entriesOf(record)[0] : null);
const isCurrent = (record, sent) => (currentOf(record, sent.type)?.mark ?? null) === sent.of || refuse(CHANGED);
const has = (record, of) => evidenceOf(record).some((row) => row.mark === of) || refuse(CHANGED);

const CHECKS = {
  reword: isCurrent, finding: isCurrent, next: isCurrent, unresolved() {},
  answer(record, sent) {
    if (!entriesOf(record).some((entry) => entry.type === 'unresolved' && entry.mark === sent.of)) refuse(CHANGED);
    if (entriesOf(record).some((entry) => entry.type === 'answer' && entry.of === sent.of)) refuse('This is already answered.');
  },
  evidence: (record, sent) => sent.of && has(record, sent.of),
  drop: (record, sent) => has(record, sent.of),
  link: (record, sent) => ideasOf(record).includes(sent.idea) && refuse('This idea is already linked.'),
  unlink: (record, sent) => ideasOf(record).includes(sent.idea) || refuse(CHANGED),
  close() {}, reopen() {},
};

/** Saves what parseQuestion returned. The route has checked the source or the idea it names. */
export function saveQuestion(root, { action, id, by: _by, ...fields }, by) {
  const entry = { type: action, ...fields };
  if (action === 'ask') return openRow(root, QUESTION, { subject: entry.mark, title: `Question: ${entry.text}`, entry, by });
  const move = { close: 'done', reopen: 'open' }[action];
  return appendRow(root, QUESTION, id, entry, { by, to: move, why: entry.reason, check(record) {
    if (action === 'reopen' ? record.state === 'open' : record.state !== 'open') refuse(action === 'reopen' ? 'This question is already open.' : 'This question is closed. Open it again first.');
    CHECKS[action](record, entry);
  } });
}

// ---- 3. Reading ----------------------------------------------------------------------------------------------------------
const words = (entry) => (entry ? { mark: entry.mark, text: entry.text ?? null, at: entry.at ?? null, by: entry.by ?? null } : null);

function view(record) {
  const entries = entriesOf(record);
  const answers = new Map(entries.filter((entry) => entry.type === 'answer').map((entry) => [entry.of, words(entry)]));
  const question = currentOf(record, 'reword');
  const findings = entries.filter((entry) => entry.type === 'finding').reverse();
  const closed = record.state === 'open' ? null : latest(record, 'close');
  return {
    id: record.id, state: record.state === 'open' ? 'open' : 'closed', ...words(question), text: question?.text ?? record.title,
    mark: question?.mark ?? null, askedAt: record.created_at, finding: words(findings[0]), earlier: findings.slice(1).map(words),
    unresolved: entries.filter((entry) => entry.type === 'unresolved').map((entry) => ({ ...words(entry), answer: answers.get(entry.mark) ?? null })),
    evidence: evidenceOf(record), next: words(latest(record, 'next')), ideas: ideasOf(record),
    closed: closed && { reason: closed.reason ?? null, at: closed.at ?? null, by: closed.by ?? null },
  };
}

/** Every question, the open ones first, then the newest. */
export const readQuestions = (root) => rowsOf(root, QUESTION).map(view).sort((a, b) => (b.state === 'open') - (a.state === 'open'));

/** One piece of evidence a question named at any time. A reader names the entry, never a path. */
export const questionEvidence = (root, id, of) => entriesOf(rowOf(root, QUESTION, id)).find((entry) => entry.type === 'evidence' && entry.mark === of) ?? null;
