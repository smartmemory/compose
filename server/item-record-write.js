/**
 * item-record-write.js: what a person changes on an item goes into the feature's own record as well (F-01).
 *
 * The record is written first, through its existing writers: the feature folder of a plain project, the shared plan of an
 * enrolled one. When it cannot be written the edit is refused in plain words and neither side has changed.
 *
 * A record with a level (every shared plan, and a plain project with levels) holds one text, the name of the item, in
 * `description`. Its contract forbids `title`. A new title goes there; a new description stays on the item (C6-D-1, C6-D-2).
 *
 * 1. Words: refuse, checkStep, checkFits
 * 2. Which fields differ from the record: changesOf, oneText
 * 3. A plain project: writePlain
 * 4. A shared plan: writeShared
 * 5. An item without a record: refuseUnreached
 * 6. The calls for the routes: writeItemRecord, writeKill
 */
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { deriveId } from '../lib/discover-workspaces.js';
import { _internals, isLocalProvider, roundtripGuard, withFeatureEdit } from '../lib/feature-writer.js';
import { typedRow } from '../lib/typed-row.js';
import { recordWriteWords, textFaultWords } from '../lib/feature-fault-words.js';
import { itemPlaces } from '../lib/item-place.js';
import { itemCode, itemTitle, notHereWords, recordOf, separateDescription } from '../lib/item-record.js';
import { resolveFeaturesPath, resolveRoadmapPath } from '../lib/project-paths.js';
import { keepItemWrites, undoItemRecord } from './item-rollback.js';
import { recordFaults } from '../lib/roadmap-model.js';
import { assertRecordsReadable } from '../lib/roadmap-gen.js';
import { readPortfolio } from '../lib/roadmap-reader/snapshot.js';
import { killRecord, roadmapService } from '../lib/roadmap-service.js';
import { withStatusLock } from '../lib/status-lock.js';
import { VISION_STATUS_MAP } from '../lib/status-projection.js';
import { narrativeStatusMap } from '../lib/status-source.js';
import { itemMode } from './completion-projection.js';
import { itemClash } from './item-clash.js';
import { storedRecord } from './item-now.js';
import { designMetadata, recordFieldsOf } from './item-sources.js';

const FIELDS = ['title', 'description', 'priority', 'status', 'group'];

// ---- 1. Words ----------------------------------------------------------------------------------------------------------------
/** A refusal for a person. `raw` is what the system said: for the console, never for the page. */
function refuse(words, raw) {
  if (raw) console.warn(`[vision] An item's record was not written: ${raw}`);
  return Object.assign(new Error(`This was not saved: ${words}`), { code: 'RecordNotWritten' });
}

const NAMES = {
  PLANNED: 'planned', IN_PROGRESS: 'in progress', PARTIAL: 'partly done', COMPLETE: 'complete', BLOCKED: 'blocked', KILLED: 'killed', PARKED: 'parked',
  SUPERSEDED: 'superseded',
};
const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

/** An item with a record is complete only through its recorded completion. */
export const COMPLETE_WITH_PROOF = 'This was not saved: An item becomes complete when its finished work is recorded. Finish its build or use compose record-completion in the project folder. Enrolled projects also have Record completed work in Roadmap.';

/** The steps the record allows are the ones every other writer keeps to. Completion has its own way in, with proof. */
function checkStep(from, to, shared) {
  if (to === 'COMPLETE') throw refuse(COMPLETE_WITH_PROOF.replace('This was not saved: ', ''));
  const steps = (_internals.TRANSITIONS[from] ?? []).filter((step) => step !== 'COMPLETE' && !(shared && step === 'KILLED'));
  if (steps.includes(to)) return;
  if (!steps.length) throw refuse(`The item is ${NAMES[from]}, and that is final. Make a new item for more work.`);
  throw refuse(`An item that is ${NAMES[from]} can go to ${listed(steps.map((step) => NAMES[step]))}, not to ${NAMES[to]}.`);
}

const FAULTS = { priority: 'The roadmap does not know this priority. Choose P0, P1, P2 or P3.' };

/** An edit never makes a record the roadmap cannot read. A fault that was there before and is not touched does not hold the edit. */
function checkFits(before, next) {
  const known = recordFaults(before);
  const bad = recordFaults(next).find((key) => !known.includes(key) || next[key] !== before[key]);
  if (bad !== undefined) throw refuse(FAULTS[bad] ?? 'The roadmap could not read the item after this change. Open the item in Roadmap and look at it as it is now.', `"${bad}" would not fit the record contract`);
}

// ---- 2. Which fields differ ----------------------------------------------------------------------------------------------------
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** Only what the edit names and the record says differently. */
function changesOf(spec, code, updates) {
  const to = {};
  if (updates.title !== undefined && ![code, recordOf(spec).title].includes(text(updates.title))) to.title = text(updates.title);
  for (const key of ['description', 'priority', 'group']) {
    if (updates[key] !== undefined && text(updates[key]) !== text(spec[key])) to[key] = text(updates[key]) || null;
  }
  const status = VISION_STATUS_MAP[updates.status];
  // "Partly done" is shown as in progress, so in progress says nothing new about it.
  if (status && status !== spec.status && !(status === 'IN_PROGRESS' && spec.status === 'PARTIAL')) to.status = status;
  return to;
}

/**
 * The changes for a record that holds one text. `words` is the description the item gets when the record gives up more than
 * its name: nothing a person typed is dropped. An earlier edit left a `title` in such a record: it is the name.
 */
function oneText(spec, item, { title, description, ...to }, updates) {
  if (title === undefined && spec.title === undefined) return { to };
  const old = text(spec.description), shown = recordOf(spec).title;
  const name = (title ?? (text(spec.title) || shown)).replace(/\s+/g, ' ');
  if (recordOf({ description: name }).title !== name) throw refuse('The title is too long for the roadmap. Use at most 120 characters.');
  to.description = name;
  const own = text(item.description), more = old.replace(/\s+/g, ' ') !== shown && updates.description === undefined && !own.includes(old);
  // A one-text record needs the card to hold its longer explanation. A legacy
  // object cannot be combined with prose without changing the original notes.
  if (more && item.description != null && typeof item.description !== 'string') {
    throw refuse(title === undefined
      ? 'This change would overwrite older notes on the item. Review and save the notes as text first, then make the change again.'
      : 'Renaming would overwrite older notes. Review and save the notes as text first, then rename the feature.');
  }
  return { to, ...(more && { words: [own, old].filter(Boolean).join('\n\n') }) };
}

/** Compare what was on screen when editing began, even if the tracker title is the feature code. */
function checkSeenRecord(item, source, updates, fields) {
  const record = recordOf(source);
  // A refresh can load a second text without the person ever seeing it.
  // Only a deliberate choice for that exact text may replace it with card notes.
  if (updates.description !== undefined && separateDescription(item, fields) &&
    updates.description !== fields.description && updates.was?.reviewedDescription !== fields.description) {
    const error = 'The feature description is different from your notes. Compare both texts before replacing it.';
    const clash = { code: 'ItemChanged', changed: ['description'], error, item: { ...item, record, recordFields: fields } };
    throw Object.assign(new Error(error), { code: clash.code, clash });
  }
  if (!updates.was) return;
  const was = { ...updates.was.record };
  const current = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (updates[key] === undefined || !Object.hasOwn(updates.was, key)) continue;
    const named = Object.hasOwn(updates.was.recordFields ?? {}, key);
    if (!named && value === null && key !== 'description') continue;
    was[key] = named ? updates.was.recordFields[key] : updates.was[key];
    current[key] = value;
  }
  const conflict = itemClash({ ...record, ...current }, { ...updates, was });
  if (!conflict) return;
  const clash = { ...conflict, item: { ...item, ...current, record, ...(fields && { recordFields: fields }) } };
  throw Object.assign(new Error(clash.error), { code: clash.code, clash });
}

// ---- 3. A plain project ----------------------------------------------------------------------------------------------------------
function withChanges(feature, { status, ...fields }) {
  const next = { ...feature };
  // The heading came from the description so far: a new description must not rename the item.
  const heading = recordOf(feature).title;
  if (fields.description !== undefined && !text(feature.title) && heading) next.title = heading;
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) delete next[key]; else next[key] = value;
  }
  return next;
}

/** The record as it will be, before its status moves, and the `words` the item takes over. */
function plainNext(feature, item, code, updates) {
  const { status, ...changes } = changesOf(feature, code, updates);
  const { to, words } = feature.level ? oneText(feature, item, changes, updates) : { to: changes };
  const next = withChanges(feature, to);
  if (feature.level) delete next.title;
  checkFits(feature, next);
  return { next, status, words, changed: !isDeepStrictEqual(next, feature) };
}

async function writePlain(root, item, code, updates, reason = 'Changed on the item') {
  return withFeatureEdit(root, code, async (provider, changeStatus) => {
    const roadmap = resolveRoadmapPath(root);
    const kept = keepItemWrites(join(resolveFeaturesPath(root), code, 'feature.json'), roadmap, () => assertRecordsReadable(root));
    const feature = await provider.getFeature(code);
    if (!feature) throw refuse('Its record in the project could not be read. Check the roadmap in Validate, then save again.');
    checkSeenRecord(item, feature, updates, recordFieldsOf(feature));
    const { next, changed, status, words } = plainNext(feature, item, code, updates);
    if (!changed && !status) return null;
    if (status) {
      if (narrativeStatusMap(root).has(code)) throw refuse('This project keeps the status in its roadmap text. Change it there, and the item follows.');
      checkStep(feature.status, status);
    }

    let transition;
    try {
      await kept.write(async () => {
        if (changed) await provider.putFeature(code, next);
        if (status) transition = await changeStatus(status, reason);
        else if (next.description !== feature.description && existsSync(roadmap)) await renderText(root, provider);
      });
    } catch (error) {
      await undoItemRecord({ undo: kept.back });
      if (kept.conflict()) throw refuse('The record or roadmap changed during the save. Check the latest text and try again.');
      if (error.code === 'RecordNotWritten' || recordWriteWords(error)) throw error;
      const detail = textFaultWords(error);
      throw refuse(detail ? `Nothing was changed. ${detail}, then save again.` :
        'The record of this item in the project could not be changed. Check the roadmap in Validate, then save again.', error.message);
    }
    return { undo: () => withStatusLock(root, kept.back), confirm: transition?.confirm, words, mirroredDescription: !feature.level };
  });
}

/** A failed roadmap update must reach the record rollback and the caller. */
async function renderText(root, provider) {
  if (isLocalProvider(provider)) await roundtripGuard(root, provider, (features) => features, { label: 'item edit' });
  await provider.renderRoadmap();
}

// ---- 4. A shared plan --------------------------------------------------------------------------------------------------------------
const SHARED_WORDS = {
  'Roadmap access denied': 'The item is kept in a shared plan that cannot be changed from this computer. Change it where the plan is kept.',
  'Select the item in the active plan before starting work': 'Choose the item for the active plan in Roadmap first, then set it to in progress.',
};

const sharedRefusal = (error) => refuse(SHARED_WORDS[error.message] ?? 'The shared plan did not take the change. Open the item in Roadmap and look at it as it is now, then try again.', error.message);

/** The group is not kept in the shared plan. */
function sharedValues(spec, item, code, updates) {
  const { group, ...changes } = changesOf(spec, code, updates);
  const { to: values, words } = oneText(spec, item, changes, updates);
  if (values.priority === null) throw refuse('In a shared plan a priority can be changed but not taken away. Choose another one.');
  if (values.status) checkStep(spec.status, values.status, true);
  checkFits(spec, { ...spec, ...values });
  return { values, words };
}

function writeShared(root, item, code, updates, killReason) {
  root = realpathSync(root);
  const plan = readPortfolio(root).plans.find(({ items }) => items.some((row) => row.code === code || row.aliases?.includes(code)));
  const spec = plan.items.find((row) => row.code === code) ?? plan.items.find((row) => row.aliases?.includes(code));
  const at = { workspace: deriveId({ root }).id, project: plan.project, code: spec.code, reason: 'Changed on the item' };
  if (killReason) {
    if (spec.status === 'KILLED') return null;
    checkStep(spec.status, 'KILLED');
    try { return killRecord(root, { ...at, reason: killReason, request: `kill-${randomUUID()}` }); } catch (error) { throw sharedRefusal(error); }
  }
  checkSeenRecord(item, spec, updates);
  const { values, words } = sharedValues(spec, item, code, updates);
  if (!Object.keys(values).length) return null;
  const send = (command) => roadmapService(root, 'apply', { ...command, digest: roadmapService(root, 'preview', command).digest });
  const request = `item-${randomUUID()}`;
  try {
    send({ ...at, operation: 'edit', request, values });
  } catch (error) {
    throw sharedRefusal(error);
  }
  return { undo: () => send({ ...at, operation: 'undo', request: `${request}-undo`, undo: request }), words };
}

// ---- 5. An item without a record --------------------------------------------------------------------------------------------------
/**
 * A change that would stay on the item while the plan says something else is refused, never answered as saved (C9-G12-4, C9-G12-6).
 * An item the plan does not have (made on the page, an idea, a folder with documents only) keeps its fields itself: null.
 */
function refuseUnreached(root, item, code, updates) {
  const place = itemPlaces(root)(item, code);
  if (!place) return null;
  const isNow = { ...item, title: [text(item.title), itemTitle(item)] };
  const changed = FIELDS.filter((key) => updates[key] !== undefined && ![isNow[key]].flat().some((now) => (now ?? '') === (typeof updates[key] === 'string' ? updates[key].trim() : updates[key] ?? '')));
  if (!changed.length) return null;
  if (place.at === 'gone') throw refuse(`${notHereWords(code)} It can be changed again when they are back.`);
  // The roadmap has no place for a priority or a longer description of this item: these stay on the item, as they are shown.
  const row = place.row ?? {}, typed = place.at === 'line' ? typedRow(root, code) : null;
  const said = { status: row.status, title: typed?.description, group: typed?.phase };
  const against = changed.filter((key) => key in said && said[key] !== (key === 'status' ? VISION_STATUS_MAP[updates.status] : text(updates[key])));
  if (!against.length) return null;
  if (place.at === 'member') throw refuse('The item is kept in another project of this workspace. Change it there.');
  throw refuse(`${code} is a line in ROADMAP.md without a record of its own, so the change would not reach the roadmap. Change the line there, or run "compose roadmap migrate" in the terminal once and save again.`);
}

// ---- 6. The calls for the routes ----------------------------------------------------------------------------------------------------
/**
 * Writes the changed fields into the record of the item's feature. Null when there is no record or it says the same already.
 * @returns {Promise<{ undo: () => any, words?: string }|null>} `undo` puts the record back when the item itself could not be
 *   saved. `words` is the description the item takes over from the record.
 */
export async function writeItemRecord(root, item, updates) {
  return write(root, item, updates);
}

/** A person's Kill, with the reason. It holds only when the record says it: every scan and every other project reads that. */
export async function writeKill(root, item, reason) {
  return write(root, item, { status: 'killed' }, (typeof reason === 'string' && reason.trim().slice(0, 800)) || 'Killed on the item');
}

async function write(root, item, updates, killReason) {
  const code = itemCode(item);
  // A fix or a plan has no recorded completion: its last step completes the item, the feature's record stays as it is.
  if (updates.status === 'complete' && itemMode(item) !== 'build') updates = { ...updates, status: undefined };
  if (!root || !code || !FIELDS.some((key) => updates[key] !== undefined)) return null;
  if (updates.group !== undefined && text(updates.group) !== text(item.group)) {
    const { track } = designMetadata(join(resolveFeaturesPath(root), code));
    if (track && text(updates.group) !== track) throw refuse('The track in design.md sets this group. Change the track there.');
  }
  const { record, why } = storedRecord(root, code);
  if (why) throw refuse('The record of this item could not be read, or more than one project has an item with this name. Check the roadmap in Validate, then save again.', why);
  if (!record) return refuseUnreached(root, item, code, updates);
  try {
    return existsSync(join(resolveFeaturesPath(root), code, 'feature.json')) && !inPlan(root)
      ? await writePlain(root, item, code, updates, killReason)
      : writeShared(root, item, code, updates, killReason);
  } catch (error) {
    const advice = recordWriteWords(error);
    if (advice) throw refuse(advice, error.message);
    throw error;
  }
}

const inPlan = (root) => existsSync(join(root, '.compose', 'roadmap-portfolio.json')) && Boolean(readPortfolio(realpathSync(root))?.enrollment);
