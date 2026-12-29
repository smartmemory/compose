/**
 * planning-draft.js: what an idea would become in the plan, written down before anything is planned (COMP-ROOM-IDEAS, row R03).
 *
 * A draft is a record of kind `discussion` about a subject of kind `draft`, one open draft for each idea. Every save adds
 * the whole draft again, so the earlier texts stay. Saving changes no idea and no roadmap. lib/planning-placement.js puts
 * a draft in the plan.
 *
 * 1. What a person sends: parseDraft
 * 2. Saving: draftVersion, saveDraft
 * 3. Reading: readDrafts, placementOf
 */
import { z } from 'zod';
import { DiscussionError } from './discussion.js';
import { questionEvidence, readQuestions } from './research-question.js';
import { appendRow, CHANGED, entriesOf, latest, openRow, parseWith, rowOf, rowsOf, shape } from './research-record.js';
import { hash } from './roadmap-journal.js';

export const DRAFT = 'draft';

// ---- 1. What a person sends ----------------------------------------------------------------------------------------------
const { text, maybe, mark } = shape;
const base = { mark, by: maybe(60) };
const on = { ...base, id: text(200) };
const content = {
  title: text(200), outcome: maybe(2000), rationale: maybe(4000), alternatives: z.array(text(2000)).max(8).default([]), uncertainty: maybe(4000),
  evidence: z.array(z.object({ title: maybe(300), shows: text(2000), limits: maybe(1000), from: mark.nullable() }).strict()).max(30).default([]),
  check: maybe(2000),
};
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), ...base, idea: text(200), question: text(200).nullable(), ...content }).strict(),
  z.object({ action: z.literal('save'), ...on, of: mark, ...content }).strict(),
  z.object({ action: z.literal('set-aside'), ...on, reason: text(1000) }).strict(),
  z.object({ action: z.literal('reopen'), ...on, reason: text(1000) }).strict(),
  z.object({ action: z.literal('place'), ...on, of: mark, version: text(200), target: text(200).nullable(), prerequisites: z.array(text(200)).max(50) }).strict(),
]);
const NAMES = { title: 'the title', outcome: 'the expected outcome', rationale: 'the rationale', alternatives: 'the alternatives', uncertainty: 'what is uncertain',
  evidence: 'what the evidence shows', check: 'the outcome check', reason: 'the reason', prerequisites: 'the prerequisites', by: 'your name' };

export const parseDraft = (body) => parseWith(change, NAMES, body);

// ---- 2. Saving -----------------------------------------------------------------------------------------------------------
export const PLACED = 'This is already in the plan. Open the item in the roadmap.';
export const MADE = 'The item was already made with the earlier choice. Add it to the plan again with that choice to finish.';
const refuse = (words, status = 409) => { throw new DiscussionError(status, words); };

/** What a draft is made from. A score, a comment or a priority changes nothing about it. */
export const draftVersion = (idea) => hash({ title: idea.title ?? null, body: idea.body ?? null });

/** What was confirmed, until it is all in the plan. */
export const placementOf = (record) => (latest(record, 'placed') ? null : latest(record, 'placing'));

const openFor = (root, idea, but) => rowsOf(root, DRAFT).some((row) => row.id !== but && row.state === 'open' && row.data.subject.id === idea);

function checkSources(root, question, idea, evidence) {
  if (question && !readQuestions(root).some((row) => row.id === question && row.ideas.includes(idea))) refuse('This idea is not linked to this question.', 400);
  for (const { from } of evidence) if (from && !(question && questionEvidence(root, question, from))) refuse('This evidence is not in the question. Read it again.', 400);
}

/** `made` says that a confirmation already made the item, so the draft it was made from has to stay. */
export function saveDraft(root, { action, id, by: _by, ...fields }, idea, by, made = false) {
  const version = draftVersion(idea);
  if (action === 'start') {
    const resent = rowsOf(root, DRAFT).some((row) => row.id === `discussion:${fields.mark}`);
    if (!resent && idea.status === 'killed') refuse('This idea was killed. Bring it back first.');
    if (!resent && openFor(root, idea.handle)) refuse('There is already a draft of this idea. Open that one.');
    if (!resent) checkSources(root, fields.question, idea.handle, fields.evidence);
    const { idea: _idea, question, ...content } = fields;
    return openRow(root, DRAFT, { subject: idea.handle, keys: { idea: idea.handle, ...(question && { question }) }, title: `Planning draft: ${fields.title}`,
      entry: { type: 'draft', question, ...content, version }, by });
  }
  const record = rowOf(root, DRAFT, id);
  if (action === 'save') checkSources(root, questionOf(record), idea.handle, fields.evidence);
  const entry = { type: action === 'save' ? 'draft' : action, ...fields, ...(action === 'save' && { version }) };
  const move = { 'set-aside': 'done', reopen: 'open' }[action];
  return appendRow(root, DRAFT, id, entry, { by, to: move, why: fields.reason, check(row) {
    if (latest(row, 'placed')) refuse(PLACED);
    if (made) refuse(MADE);
    if (action === 'reopen') {
      if (row.state === 'open') refuse('This draft is already open.');
      if (openFor(root, idea.handle, id)) refuse('There is already a draft of this idea. Open that one.');
    } else if (row.state !== 'open') refuse('This draft was set aside. Open it again first.');
    if (action === 'save' && latest(row, 'draft')?.mark !== fields.of) refuse(CHANGED);
  } });
}

// ---- 3. Reading ----------------------------------------------------------------------------------------------------------
const questionOf = (record) => entriesOf(record)[0]?.question ?? null;
export const draftIdea = (root, id) => rowOf(root, DRAFT, id).data.subject.id;

function view(record, ideas) {
  const entries = entriesOf(record);
  const draft = latest(record, 'draft') ?? {};
  const placed = latest(record, 'placed');
  const placing = placementOf(record);
  const aside = record.state === 'open' || placed ? null : latest(record, 'set-aside');
  const idea = ideas.get(record.data.subject.id);
  const version = idea ? draftVersion(idea) : null;
  const choice = (entry) => entry && { target: entry.target ?? null, prerequisites: entry.prerequisites ?? [], at: entry.at ?? null, by: entry.by ?? null };
  return {
    id: record.id, idea: record.data.subject.id, question: questionOf(record), state: placed ? 'placed' : aside ? 'set-aside' : placing ? 'placing' : 'draft',
    mark: draft.mark ?? null, version, current: version ? draft.version === version : null, startedAt: record.created_at, savedAt: draft.at ?? null, savedBy: draft.by ?? null,
    saves: entries.filter((entry) => entry.type === 'draft').length, title: draft.title ?? record.title, outcome: draft.outcome ?? null, rationale: draft.rationale ?? null,
    alternatives: draft.alternatives ?? [], uncertainty: draft.uncertainty ?? null, evidence: draft.evidence ?? [], check: draft.check ?? null,
    placing: placed ? null : choice(placing), placed: placed && { code: placed.code, project: placed.project ?? null, ...choice(placed) },
    closed: aside && { reason: aside.reason ?? null, at: aside.at ?? null, by: aside.by ?? null },
  };
}

/** Every draft, the newest first. `ideas` are the idea records of the project as they are now. */
export function readDrafts(root, ideas) {
  const byHandle = new Map(ideas.map((idea) => [idea.handle, idea]));
  return rowsOf(root, DRAFT).map((record) => view(record, byHandle));
}

/** A local proposal can start from a saved draft without invoking placement or an idea provider. */
export function proposalSeed(root, id) {
  const record = rowOf(root, DRAFT, id);
  const draft = latest(record, 'draft');
  if (!draft || record.state !== 'open' || placementOf(record) || latest(record, 'placed')) refuse('Choose an open research draft.');
  return { id, mark: draft.mark, name: draft.title, brief: draft.outcome || draft.rationale || '',
    alternatives: draft.alternatives ?? [], check: draft.check ?? '' };
}
