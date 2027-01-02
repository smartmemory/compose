/**
 * store.js: the mockups of a feature, their revisions, and the notes and choices about them (COMP-DESIGN-STUDIO-LITE).
 *
 * Mockups, notes and choices are records of kind `discussion` with subjects of their own, like a research question. The
 * page itself is kept beside them, in a folder git ignores, under the hash of its bytes. Nothing here starts, approves,
 * merges or releases anything.
 *
 * 1. Kept pages: keepPage, readPage
 * 2. Reading: readOverview, readLibrary, readPlace
 * 3. Saving: saveReview
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DiscussionError } from '../discussion.js';
import { validateCode } from '../feature-code.js';
import { isKnownFeature } from '../known-feature.js';
import { recordsDataDir, withRecordsReadLock } from '../records.js';
import { replaceFile } from '../replace-file.js';
import { appendRow, entriesOf, openRow, rowsOf } from '../research-record.js';
import { notKept } from './shapes.js';

export const PAGE_MAX = 1_000_000;
const MOCKUP = 'design-mockup';
const NOTE = 'design-note';
const CHOICE = 'design-choice';
const ELSEWHERE = 'This is not in this project.';
const CHANGED = 'This library has changed since you opened it. Read it again before you go on.';
const NEVER_NAMED = 'This scene was never named like this. Read the library again before you go on.';
const OTHER_PAGE = 'Another page was already saved with this form, so this one was not saved. Cancel, look at the saved one, and add this page as a new revision.';

// ---- 1. Kept pages -------------------------------------------------------------------------------------------------------
const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const folderOf = (root) => join(recordsDataDir({ root }), 'design-review');
const fileOf = (root, hash) => join(folderOf(root), `${hash}.html`);

/** Whether the bytes are still the ones that were reviewed: kept, missing or changed. */
function pageState(root, hash) {
  if (!existsSync(fileOf(root, hash))) return 'missing';
  return hashOf(readFileSync(fileOf(root, hash))) === hash ? 'kept' : 'changed';
}

function measure(html) {
  const bytes = Buffer.from(html, 'utf-8');
  if (bytes.length > PAGE_MAX) throw new DiscussionError(400, `This page has ${bytes.length.toLocaleString('en')} bytes. A mockup can have up to ${PAGE_MAX.toLocaleString('en')}.`);
  if (html.includes('\0') || !/<(!doctype html|html|body|head|main|div|section|script|style)[\s>]/i.test(html)) throw new DiscussionError(400, 'This is not an HTML page.');
  return { hash: hashOf(bytes), bytes: bytes.length, outside: (html.match(/\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\/|url\(\s*["']?https?:|@import\s+["']https?:/gi) ?? []).length };
}

function keepPage(root, hash, html) {
  const state = pageState(root, hash);
  if (state === 'changed') throw new DiscussionError(410, 'The kept copy of this page was changed on disk. It is left as it is, so this page cannot be saved.');
  if (state === 'missing') {
    mkdirSync(folderOf(root), { recursive: true });
    writeFileSync(join(folderOf(root), '.gitignore'), '*\n'); // private pages are never part of a change
    try { replaceFile(fileOf(root, hash), html, { flush: true, create: true, mode: 0o600 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

export function readPage(root, mockupId, hash) {
  revisionOf(mockupOf(root, mockupId), hash);
  const state = pageState(root, hash);
  if (state !== 'kept') throw new DiscussionError(410, state === 'missing' ? 'The kept page of this revision is gone. Its notes are still here, but the page cannot be shown.'
    : 'The kept page of this revision was changed on disk, so it is not shown as the one that was reviewed.');
  return readFileSync(fileOf(root, hash), 'utf-8');
}

// ---- 2. Reading ----------------------------------------------------------------------------------------------------------
/** One of this project, or "not in this project": the id of another project gets the same answer as one that never was. */
function find(root, kind, id) {
  const record = rowsOf(root, kind).find((row) => row.id === id);
  if (!record) throw new DiscussionError(404, ELSEWHERE);
  return record;
}

function mockupView(record) {
  const entries = entriesOf(record);
  return { id: record.id, feature: record.data.subject.id, title: record.title, revisions: entries.filter((entry) => entry.type === 'revision').map((entry) => {
    const { hash, successorOf, file, bytes, outside, by, at } = entry;
    const named = entries.findLast((row) => row.type === 'scenes' && row.revision === hash);
    return { hash, successorOf, file, bytes, outside, by, at, scenes: named?.scenes ?? [], scenesLeft: named?.left ?? 0 };
  }) };
}
const mockupOf = (root, id) => mockupView(find(root, MOCKUP, id));

function revisionOf(mockup, hash) {
  const revision = mockup.revisions.find((row) => row.hash === hash);
  if (!revision) throw new DiscussionError(404, ELSEWHERE);
  return revision;
}

function rowView(record) {
  const { type: _type, mark: _mark, ...row } = entriesOf(record)[0];
  return { id: record.id, mockup: record.data.subject.id, ...row, cut: row.cut ?? [], notKept: notKept(row.state, row.cut), ...(record.data.subject.kind === CHOICE && { grants: [] }) };
}

const known = (root, feature) => isKnownFeature(root, feature);

export function readOverview(root) {
  const notes = rowsOf(root, NOTE);
  const features = new Map();
  for (const mockup of rowsOf(root, MOCKUP).map(mockupView)) {
    const row = features.get(mockup.feature) ?? { feature: mockup.feature, mockups: 0, notes: 0 };
    features.set(mockup.feature, { ...row, mockups: row.mockups + 1, notes: row.notes + notes.filter((note) => note.data.subject.id === mockup.id).length });
  }
  return { features: [...features.values()] };
}

export function readLibrary(root, feature) {
  const mockups = rowsOf(root, MOCKUP).map(mockupView).filter((row) => row.feature === feature);
  if (!mockups.length && !known(root, feature)) throw new DiscussionError(404, ELSEWHERE);
  const about = (kind) => rowsOf(root, kind).map(rowView).filter((row) => mockups.some((mockup) => mockup.id === row.mockup));
  return { feature, known: known(root, feature), mockups, notes: about(NOTE), choices: about(CHOICE) };
}

/** Where a note or a choice leads back to. Read anew each time, and it says whether the page is still the one reviewed. */
export function readPlace(root, id) {
  const record = [NOTE, CHOICE].flatMap((kind) => rowsOf(root, kind)).find((row) => row.id === id);
  if (!record) throw new DiscussionError(404, ELSEWHERE);
  const row = rowView(record);
  const mockup = mockupOf(root, row.mockup);
  return { kind: record.data.subject.kind === NOTE ? 'note' : 'choice', feature: mockup.feature, known: known(root, mockup.feature), mockup, row, page: pageState(root, row.revision) };
}

// ---- 3. Saving -----------------------------------------------------------------------------------------------------------
function importPage(root, { feature, mockup, after, title, file, html, mark }, by) {
  try { validateCode(feature); } catch { throw new DiscussionError(400, 'This is not the code of a feature.'); }
  if (!mockup && !title) throw new DiscussionError(400, 'Fill in the name of the mockup.');
  const old = mockup && mockupOf(root, mockup);
  if (old ? old.feature !== feature : !known(root, feature)) throw new DiscussionError(404, ELSEWHERE);
  const entry = { type: 'revision', mark, successorOf: after, file, ...measure(html) };
  const check = (record) => {
    const { revisions } = mockupView(record);
    const same = revisions.findIndex((row) => row.hash === entry.hash);
    if (same >= 0) throw new DiscussionError(409, `This page is already revision ${same + 1} of this mockup.`);
    if (revisions.at(-1).hash !== after) throw new DiscussionError(409, CHANGED);
  };
  // Asked before the page is kept, so a refused one leaves nothing behind. Asked again under the lock of the records.
  const record = old ? find(root, MOCKUP, mockup) : rowsOf(root, MOCKUP).find((row) => row.id === `discussion:${mark}`);
  const sentBefore = record && entriesOf(record).find((row) => row.mark === mark);
  if (sentBefore && sentBefore.hash !== entry.hash) throw new DiscussionError(409, OTHER_PAGE);
  if (record && !sentBefore) check(record);
  keepPage(root, entry.hash, html);
  if (!old) return openRow(root, MOCKUP, { subject: feature, keys: { feature }, title, entry: { ...entry, successorOf: null }, by });
  return appendRow(root, MOCKUP, mockup, entry, { by, check });
}

/**
 * A note keeps the scene as it was when the person opened the form, so a list of scenes saved meanwhile or later never changes
 * what it is about. It has to be one this revision had at some time. Lists are only added, so what is true under the lock here
 * is still true when the note is written.
 */
function placeOf(root, { mockup, revision, scene, element, state, cut }) {
  withRecordsReadLock(recordsDataDir({ root }), () => {
    const record = find(root, MOCKUP, mockup);
    revisionOf(mockupView(record), revision);
    const named = () => entriesOf(record).some((row) => row.type === 'scenes' && row.revision === revision && row.scenes.some((one) => isDeepStrictEqual(one, scene)));
    // A scene without a control is one the page declares itself, so the library has no list of it.
    if (scene?.control && !named()) throw new DiscussionError(409, NEVER_NAMED);
  });
  return { revision, scene, element, state, cut };
}

export function saveReview(root, sent, by) {
  if (sent.action === 'import') return importPage(root, sent, by);
  const { mark, mockup, revision } = sent;
  const { title, feature } = mockupOf(root, mockup);
  if (sent.action === 'scenes') {
    revisionOf(mockupOf(root, mockup), revision);
    if (new Set(sent.scenes.map((row) => row.id)).size !== sent.scenes.length) throw new DiscussionError(400, 'Two scenes have the same id.');
    return appendRow(root, MOCKUP, mockup, { type: 'scenes', mark, revision, scenes: sent.scenes, left: sent.left }, { by, check() {} });
  }
  const place = placeOf(root, sent);
  if (sent.action === 'note') return openRow(root, NOTE, { subject: mockup, keys: { feature }, title: `${title}: ${sent.text}`, entry: { type: 'note', mark, ...place, text: sent.text }, by });
  const notes = rowsOf(root, NOTE).map(rowView).filter((note) => note.mockup === mockup && note.revision === revision);
  if (!sent.openNotes.every((one) => notes.some((note) => note.id === one))) throw new DiscussionError(409, CHANGED);
  const { reason, openNotes, unresolved } = sent;
  return openRow(root, CHOICE, { subject: mockup, keys: { feature }, title: `${title}: ${reason}`, entry: { type: 'choice', mark, ...place, reason, openNotes, unresolved }, by });
}
