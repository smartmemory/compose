/**
 * planning-placement.js: puts a planning draft in the plan, once (COMP-ROOM-IDEAS, 2.0 row R03).
 *
 * The confirmed choice is written down first, then the item is made the way every idea is promoted, then the target gets
 * its new prerequisite, then the draft is noted as placed. Each step finds what an interrupted attempt already did, so
 * confirming again finishes the first attempt and never makes a second item.
 *
 * 1. Open work a draft can be connected to: openWork, itemOf
 * 2. Checking a choice: checkChoice
 * 3. The steps: makeItem, requireOnTarget
 * 4. Placing: placeDraft
 */
import { DiscussionError } from './discussion.js';
import { promoteIdea } from './fluid/ideabox-ops.js';
import { linkFeatures } from './feature-writer.js';
import { DRAFT, draftVersion, MADE, PLACED, placementOf } from './planning-draft.js';
import { appendRow, CHANGED, latest, rowOf } from './research-record.js';
import { hash } from './roadmap-journal.js';
import { circleRefusal, waitingPath } from './roadmap-reader/waiting-circle.js';
import { openForPlanning } from './roadmap-reader/commitment.js';
import { roadmapService } from './roadmap-service.js';

const refuse = (words) => { throw new DiscussionError(409, words); };

// ---- 1. Open work a draft can be connected to ------------------------------------------------------------------------------
/** Finished, dropped and archived work is left out. Without a record of its own an item cannot get a prerequisite. */
export const openWork = (features) => features.filter((row) => openForPlanning(row) && !row.archived && !row.invalidRecord)
  .map((row) => ({ id: row.id, title: row.title ?? null, status: row.status, needs: row.depends_on ?? [], canRequire: !!row.files?.['feature.json'] }));

export const itemOf = (features, idea) => features.find((row) => row.promotedFrom === idea) ?? null;

// ---- 2. Checking a choice --------------------------------------------------------------------------------------------------
function checkChoice(features, { target, prerequisites }) {
  const open = new Map(openWork(features).map((row) => [row.id, row]));
  if ([target, ...prerequisites].some((id) => id && !open.has(id))) refuse('Something you chose is not open work any more. Choose again.');
  if (target && !open.get(target).canRequire) refuse('The target has no record of its own, so it cannot get a prerequisite. Choose another one.');
  const needs = new Map(features.map((row) => [row.id, row.depends_on]));
  for (const id of target ? prerequisites : []) {
    const path = id === target ? [id] : waitingPath(id, target, (one) => needs.get(one));
    if (path) refuse(circleRefusal([target, 'the new item', ...path]));
  }
}

const sameChoice = (a, b) => (a.target ?? null) === (b.target ?? null) && JSON.stringify([...a.prerequisites].sort()) === JSON.stringify([...b.prerequisites].sort());

/** What stands in the way of this confirmation. True when an earlier one made the item and this one finishes it. */
function checkPlacing(record, sent, idea, item) {
  if (latest(record, 'placed')) refuse(PLACED);
  if (record.state !== 'open') refuse('This draft was set aside. Open it again first.');
  const begun = placementOf(record);
  if (item && !begun) refuse('This idea is already in the plan. Open the item in the roadmap.');
  if (item) return sameChoice(begun, sent) || refuse(MADE);
  const draft = latest(record, 'draft');
  if (draft?.mark !== sent.of) refuse(CHANGED);
  if (sent.version !== draftVersion(idea) || draft.version !== sent.version) refuse('The idea has changed since this draft was saved. Read the draft again and save it.');
  return false;
}

// ---- 3. The steps ----------------------------------------------------------------------------------------------------------
async function makeItem(context, idea, draft, features, prerequisites) {
  const rows = prerequisites.map((id) => features.find((row) => row.id === id));
  try {
    return await promoteIdea(context, idea.handle, '', undefined, { title: draft.title,
      dependencies: rows.map((row) => ({ to_code: row.code ?? row.id, ...(row.project && { to_project: row.project }) })) });
  } catch (error) {
    // The words of a refusal are the ones the promotion dialog shows. Anything else is not known to a person.
    if (error.name?.startsWith('Ideabox')) throw new DiscussionError(409, error.message);
    throw error;
  }
}

/** The target waits for the new item. An ordinary project keeps that on the feature, an enrolled one in its plan. */
async function requireOnTarget(root, id, target, made) {
  if (!made.planning) return linkFeatures(root, { from_code: target.id, to_code: made.featureCode, kind: 'depends_on' });
  const { workspace, project } = made.planning;
  const command = { workspace, project: target.project, code: target.code, operation: 'edit', request: 'draft-' + hash(id),
    reason: 'Planned as a prerequisite from a draft', values: { dependencyEdit: { action: 'add', project, code: made.featureCode } } };
  const preview = roadmapService(root, 'preview', command);
  if (!preview.committed) roadmapService(root, 'apply', { ...command, digest: preview.digest });
}

// ---- 4. Placing ------------------------------------------------------------------------------------------------------------
const turns = new Map();
/** One confirmation at a time for each project, so that a second one finds what the first one did. */
export function placeDraft(root, sent, by, deps) {
  const turn = (turns.get(root) ?? Promise.resolve()).catch(() => {}).then(() => place(root, sent, by, deps));
  turns.set(root, turn);
  const done = () => { if (turns.get(root) === turn) turns.delete(root); };
  turn.then(done, done);
  return turn;
}

/** `features` is the roadmap read for this request, or a function that reads it. `afterItem` lets a test interrupt here. */
async function place(root, sent, by, { context, features: read, afterItem }) {
  const record = rowOf(root, DRAFT, sent.id);
  const done = latest(record, 'placed');
  if (done && sameChoice(done, sent)) return sent.id;
  const features = typeof read === 'function' ? await read() : read;
  const idea = await context.provider.getRecord(record.data.subject.id);
  if (idea?.kind !== 'idea') refuse('The idea of this draft is not in this project any more.');
  const resume = checkPlacing(record, sent, idea, itemOf(features, idea.handle));
  if (!resume) checkChoice(features, sent);
  const { target, prerequisites } = resume ? placementOf(record) : sent;
  if (!resume) appendRow(root, DRAFT, sent.id, { type: 'placing', mark: sent.mark, of: sent.of, target, prerequisites }, { by, check: (row) => checkPlacing(row, sent, idea, null) });
  const made = await makeItem(context, idea, latest(rowOf(root, DRAFT, sent.id), 'draft'), features, prerequisites);
  await afterItem?.();
  if (target) await requireOnTarget(root, sent.id, features.find((row) => row.id === target), made);
  return appendRow(root, DRAFT, sent.id, { type: 'placed', mark: `placed:${sent.mark}`, code: made.featureCode, project: made.planning?.project ?? null, target, prerequisites },
    { by, to: 'done', why: 'put in the plan', check: (row) => latest(row, 'placed') && refuse(PLACED) });
}
