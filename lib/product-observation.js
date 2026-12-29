/**
 * product-observation.js: what a user saw of the product, tied to the release they used (COMP-ROOM-LEARNING, row B-FB).
 *
 * An observation is a record of kind `observation` in the project's records store (lib/records.js), beside its decisions.
 * It never carries an evidence receipt, so nothing can count it as a technical check. A correction opens a new record and
 * closes the earlier one, whose text stays. With the SmartMemory consent decisions use, records.js queues it the same way.
 *
 * 1. What a person sends: parseObservation
 * 2. Saving: saveObservation
 * 3. The release: confirmReleases
 * 4. Reading: readObservations, observationSource
 */
import { gitFile } from './git-process.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { applyRecordOps, listRecords, openRecord, recordsDataDir, RecordsError } from './records.js';
import { readReleases } from './release-record.js';

export const OBSERVATION = 'observation';

/** A refusal with the HTTP status the route answers and a sentence a person can act on. */
export class ObservationError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ObservationError';
    this.status = status;
  }
}

// ---- 1. What a person sends ----------------------------------------------------------------------------------------------
const text = (max) => z.string().trim().min(1).max(max);
const maybe = (max) => z.string().trim().max(max).optional().transform((value) => value || null);
const twoDigits = (n) => String(n).padStart(2, '0');
const today = (now) => `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
const isDay = (value) => /^\d{4}-\d\d-\d\d$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;

const fields = {
  mark: z.string().uuid(), feature: text(160), seenBy: text(120), seenOn: z.string().refine(isDay),
  happened: text(4000), expected: maybe(2000), release: maybe(120), source: maybe(500),
};
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), ...fields }).strict(),
  z.object({ action: z.literal('correct'), id: text(200), reason: maybe(500), ...fields }).strict(),
]);
const MISSING = { feature: 'the feature', seenBy: 'who saw it', seenOn: 'the date it was seen', happened: 'what happened' };
const NAMES = { ...MISSING, expected: 'what was expected', release: 'the release', source: 'the source file', reason: 'why it is corrected' };

export function parseObservation(body, now = new Date()) {
  const parsed = change.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    if (issue?.code === 'too_big' && NAMES[field]) throw new ObservationError(400, `Shorten ${NAMES[field]} to ${issue.maximum} characters.`);
    throw new ObservationError(400, MISSING[field] ? `Fill in ${MISSING[field]}.` : 'This cannot be saved as an observation.');
  }
  if (parsed.data.seenOn > today(now)) throw new ObservationError(400, 'The date it was seen is not yet here.');
  return parsed.data;
}

// ---- 2. Saving -----------------------------------------------------------------------------------------------------------
const CHANGED = 'This observation has changed since you opened it. Read it again, then correct it.';
const DATA = ['feature', 'seenBy', 'seenOn', 'expected', 'happened', 'release', 'source', 'sourceHash'];

/** The same facts as plain lines, for every reader that knows only a record's title and text (SmartMemory among them). */
const plainText = (o) => [
  `What happened: ${o.happened}`, `Expected: ${o.expected ?? 'not recorded'}`, `Seen by: ${o.seenBy}`, `Seen on: ${o.seenOn}`,
  `Release: ${o.release ?? 'not recorded'}`, `Feature: ${o.feature}`, ...(o.source ? [`Source: ${o.source}`] : []),
].join('\n');

/**
 * Saves what parseObservation returned, with `sourceHash` set when it names a file.
 * `mark` is made once per form, so sending again after a lost answer finds the first save.
 */
export function saveObservation(root, observation) {
  const dataDir = recordsDataDir({ root });
  const { action, id: earlier, mark, reason } = observation;
  const data = Object.fromEntries(DATA.map((key) => [key, observation[key] ?? null]));
  const id = `observation:${mark}`;
  const record = { id, kind: OBSERVATION, title: `User observation of ${data.feature}, ${data.seenOn}`, text: plainText(data), data,
    keys: { feature: data.feature, ...(data.release && { release: data.release }) }, by: 'human', why: 'written down' };
  try {
    if (action === 'add') return openRecord(dataDir, record).record.id;
    if (!listRecords(dataDir, { kind: OBSERVATION }).some((row) => row.id === earlier)) throw new ObservationError(409, CHANGED);
    applyRecordOps(dataDir, [{ op: 'insert', record },
      { op: 'transition', id: earlier, to: 'void', by: 'human', why: reason ?? 'corrected', successor: id }]);
    return id;
  } catch (error) {
    if (!(error instanceof RecordsError)) throw error;
    if (error.code === 'void_final') throw new ObservationError(409, CHANGED);
    if (error.code !== 'exists') throw error;
    const rows = listRecords(dataDir, { kind: OBSERVATION });
    const saved = rows.find((row) => row.id === id);
    const replaced = action === 'add' || rows.some((row) => row.id === earlier && successorOf(row) === id);
    // The source file may have changed between the two sends; everything the person wrote has to be the same.
    if (saved && replaced && DATA.every((key) => key === 'sourceHash' || saved.data?.[key] === data[key])) return id;
    throw new ObservationError(409, 'This was already saved with other words. Read the observations again.');
  }
}

// ---- 3. The release ------------------------------------------------------------------------------------------------------
/** Answers '' when git cannot be asked: then nothing is confirmed, and the screen says so. */
function git(root, args, input = '') {
  return new Promise((resolve) => {
    const child = gitFile(['-C', root, ...args], { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } }, (error, stdout) => resolve(error ? '' : stdout));
    if (!child?.stdin) return; // the callback carries a settings or start failure
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const bare = (name) => name.replace(/^v(?=\d)/i, '');

function packageVersion(root) {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? null; } catch { return null; }
}

/**
 * What this project can say about each release a person named. It knows commits, version tags, the version
 * its package.json has now and the packages in its release record (release-record.js). `key` is the same for two names of one release.
 * @returns {Promise<Map<string, { name: string, state: 'commit'|'version'|'unconfirmed', key: string }>>}
 */
export async function confirmReleases(root, names) {
  const wanted = [...new Set(names.filter(Boolean))];
  if (!wanted.length) return new Map();
  const hashes = wanted.filter((name) => /^[0-9a-f]{7,40}$/i.test(name));
  const [tags, objects] = await Promise.all([git(root, ['tag', '--list']),
    hashes.length ? git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], hashes.map((name) => `${name}^{commit}\n`).join('')) : '']);
  const lines = objects.split('\n');
  const commits = new Map(hashes.map((name, i) => [name, /^([0-9a-f]{40,64}) commit$/.exec(lines[i] ?? '')?.[1]]));
  const versions = new Set(tags.split('\n').filter(Boolean).map(bare));
  const current = packageVersion(root);
  if (current) versions.add(bare(String(current)));
  for (const { data } of readReleases(root)) if (data.fingerprint && data.version) versions.add(bare(data.version));
  return new Map(wanted.map((name) => {
    if (commits.get(name)) return [name, { name, state: 'commit', key: commits.get(name) }];
    return [name, { name, state: versions.has(bare(name)) ? 'version' : 'unconfirmed', key: bare(name) }];
  }));
}

// ---- 4. Reading ----------------------------------------------------------------------------------------------------------
const successorOf = (record) => (record.state === 'void' ? record.transitions.at(-1)?.successor ?? null : null);
const NOT_RECORDED = { name: null, state: 'unknown', key: null };

function view(record, releases) {
  const { feature, seenBy, seenOn, expected, happened, release, source } = record.data ?? {};
  return {
    id: record.id, feature: feature ?? null, seenBy: seenBy ?? null, seenOn: seenOn ?? null, expected: expected ?? null,
    happened: happened ?? (record.text || record.title), release: releases.get(release) ?? NOT_RECORDED,
    source: source ?? null, sourceName: source ? source.split('/').at(-1) : null, writtenAt: record.created_at,
  };
}

/** Every observation as it stands, the latest seen first, each with its `earlier` texts, the newest of them first. */
export async function readObservations(root) {
  const records = listRecords(recordsDataDir({ root }), { kind: OBSERVATION });
  const releases = await confirmReleases(root, records.map((record) => record.data?.release));
  const ids = new Set(records.map((record) => record.id));
  const replaced = new Map(records.filter((record) => ids.has(successorOf(record))).map((record) => [successorOf(record), record]));
  const earlierOf = (record) => {
    const before = replaced.get(record.id);
    if (!before) return [];
    const { at, why } = before.transitions.at(-1);
    return [{ ...view(before, releases), correctedAt: at, reason: why === 'corrected' ? null : why }, ...earlierOf(before)];
  };
  return records.filter((record) => !ids.has(successorOf(record)))
    .map((record) => ({ ...view(record, releases), withdrawn: record.state === 'void', earlier: earlierOf(record) }))
    .sort((a, b) => (b.seenOn ?? '').localeCompare(a.seenOn ?? '') || b.writtenAt.localeCompare(a.writtenAt));
}

/** The file an observation names and how it read then, or null. A reader names the observation, never a path. */
export function observationSource(root, id) {
  const record = listRecords(recordsDataDir({ root }), { kind: OBSERVATION }).find((row) => row.id === id);
  return record?.data?.source ? { source: record.data.source, sourceHash: record.data.sourceHash ?? null } : null;
}

/** The feature and source an observation already has, so that a correction may keep them after they went away. */
export function observationData(root, id) {
  return listRecords(recordsDataDir({ root }), { kind: OBSERVATION }).find((row) => row.id === id)?.data ?? {};
}
