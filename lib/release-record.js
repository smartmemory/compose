/**
 * release-record.js: what happened to one exact version (COMP-ROOM-REVIEW, row B-RV; A11 G1 and G2).
 *
 * A version is a commit plus the fingerprint of the package made from it (release-identity.js). It is a record of kind
 * `release` in the project's records store (records.js). Its steps are appended, so a failure stays beside a later success.
 * A step is evidence when Compose saw it itself or when a receipt names this commit. Anything else is kept as a claim.
 * What a receipt says about a commit is kept with the commit, never with one of the packages made from it.
 * Review, checks and merge are read from the work journal and Git and are not stored again (release-view.js).
 *
 * 1. Words and records
 * 2. What Compose sees itself: recordPackage, recordHere, checkServer
 * 3. What others hand in: handIn
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readEvidence } from './evidence.js';
import { maskAll } from './mask-secrets.js';
import { appendRecordEntry, checkEvidenceRef, listRecords, recordsDataDir, RecordsError } from './records.js';
import { CHECKS, STEPS } from './release-destinations.js';
import { packageFileIdentity } from './release-identity.js';
import { inspectReleaseItems, packedFolder } from './release-item-proof.js';
import { RELEASE_ITEMS } from './release-items.js';
import { fingerprint } from './work-contracts.js';

export const RELEASE = 'release';
export { STEPS };
export const HERE = 'This computer';

const refuse = (message) => { throw new RecordsError(message, 'denied'); };
const short = (value, length = 7) => String(value).slice(0, length);

// ---- 1. Words and records ------------------------------------------------------------------------------------------------
/** The id of an exact version. Two packages of one commit are two versions, and a commit nobody packed is one of its own. */
export function releaseId({ package: name, commit, fingerprint }) {
  const plain = String(name ?? 'project').replace(/^@/, '').replace(/[^A-Za-z0-9._/-]/g, '-');
  return `release:${plain}:${commit ?? 'unknown'}:${fingerprint ? fingerprint.slice(0, 16) : 'commit'}`;
}

function recordOf(identity, by) {
  const { package: name = null, version = null, commit = null, uncommitted = null, fingerprint = null } = identity;
  const keys = Object.fromEntries(Object.entries({ package: name, version, commit, fingerprint }).filter(([, value]) => value));
  return { id: releaseId(identity), kind: RELEASE, title: `Release ${name ?? 'of this project'} ${version ?? ''}`.trim(), keys, by,
    why: 'first step recorded', data: { package: name, version, commit, uncommitted, fingerprint, entries: [] } };
}

const ENTRY = { result: 'passed', basis: 'evidence', at: null, environment: null, local: false, ev: null, receipt: null, note: null, to: null };

function append(root, identity, entry, now) {
  const by = entry.by ?? 'Compose', made = { ...ENTRY, mark: randomUUID(), recordedAt: now.toISOString(), ...entry, by };
  return appendRecordEntry(recordsDataDir({ root }), { record: recordOf(identity, by), entry: maskAll(made) }, { now });
}

const packMark = ({ checksum, itemization }) => `packed:${checksum}` + (itemization ? ':' + fingerprint(itemization) : '');

/** Suppress an altered list without losing the original pack or changing the store. */
export function readReleases(root) {
  const records = listRecords(recordsDataDir({ root }), { kind: RELEASE });
  for (const record of records) {
    for (const entry of record.data?.entries ?? []) {
      if (entry?.receipt?.itemization && (entry.step !== 'packed' || entry.mark !== packMark(entry.receipt))) {
        console.warn('[releases] WARNING: the recorded item list no longer matches this archive receipt.');
        delete entry.receipt.itemization;
      }
    }
  }
  return records;
}

const IN_PLACE = ['installed', 'served'];
/** The times Compose itself found this version in place here. What somebody handed in does not count. */
const seen = (record, steps = IN_PLACE) => record.data.entries.filter((e) => steps.includes(e.step) && e.environment === HERE && e.result === 'passed' && e.basis === 'evidence' && !e.ev)
  .map((e) => e.recordedAt).sort();
const lastSeen = (record, steps) => seen(record, steps).at(-1) ?? '';

// ---- 2. What Compose sees itself -----------------------------------------------------------------------------------------
const receiptOf = ({ version, commit, fingerprint }, more = {}) => ({ version, commit, fingerprint, ...more });

/** Only direct archive inspection can add item evidence. Existing identity-only callers still record the pack. */
export function recordPackage(root, archive, { now = new Date() } = {}) {
  let included = null, from = null;
  const locate = (directory) => {
    try { from = packedFolder(root, directory); }
    catch (error) { console.warn('[releases] WARNING: the commit of this archive could not be looked up:', error.message); }
    return from && { commit: from.commit, uncommitted: false };
  };
  const inspect = (identity, files, directory) => {
    try { included = inspectReleaseItems(root, identity, files, directory, from); }
    catch (error) { console.warn('[releases] WARNING: item inclusion could not be established:', error.message); }
  };
  const { file, ...identity } = typeof archive === 'string' ? packageFileIdentity(archive, { project: root, inspect, locate }) : archive;
  const receipt = receiptOf(identity, { file: file.name, checksum: file.sha256 });
  // Masked as it will be stored, or a file name that is masked would make the list look altered.
  if (included) receipt.itemization = maskAll({ schema: RELEASE_ITEMS, ...included, ...receiptOf(identity), checksum: file.sha256 });
  // A later proof can extend an older unitemized receipt. The exact same proof is idempotent.
  const mark = packMark(receipt);
  return append(root, identity, { mark, step: 'packed', at: file.at, path: file.path, environment: HERE, receipt, by: 'npm pack' }, now);
}

/**
 * Compose found itself installed or answering here as `identity`. Nothing is added while the same version stays in place.
 * Going to a version that was known before the one in place is written down there as going back. A source folder is no
 * package and leaves no record.
 */
export function recordHere(root, step, identity, { by = 'Compose', now = new Date() } = {}) {
  if (!identity?.fingerprint) return { added: false };
  const id = releaseId(identity), all = readReleases(root).filter((r) => r.state !== 'void' && r.data.package === identity.package && r.data.fingerprint);
  const latest = (steps) => all.filter((r) => lastSeen(r, steps)).sort((a, b) => lastSeen(b, steps).localeCompare(lastSeen(a, steps)))[0];
  const mine = all.find((r) => r.id === id), before = latest(IN_PLACE);
  if (step === 'served' && !(mine && lastSeen(mine, ['installed'])))
    append(root, identity, { step: 'installed', at: null, environment: HERE, receipt: receiptOf(identity), by, note: 'found in place at a start, so the time of the installation is unknown' }, now);
  if (before && before.id !== id && mine && seen(mine).length && seen(mine)[0] < seen(before)[0]) wentBack(root, before, identity, by, now);
  // Another version was in place since: the return is written here too, or every start would find it gone back again.
  if (latest([step])?.id === id && before.id === id) return { added: false };
  return append(root, identity, { step, at: now.toISOString(), environment: HERE, receipt: receiptOf(identity), by }, now);
}

function wentBack(root, record, identity, by, now) {
  append(root, record.data, { step: 'rolled_back', at: now.toISOString(), environment: HERE, receipt: receiptOf(identity), by, to: releaseId(identity) }, now);
}

const LOCAL = /(^|[^\w.])(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?![\w.])/i;
const describe = ({ version, commit, fingerprint }) => `version ${version ?? 'unknown'}, commit ${commit ? short(commit) : 'unknown'}, package ${fingerprint ? short(fingerprint, 12) : 'none'}`;

async function askServer(url) {
  try {
    const answer = await fetch(new URL('/api/health', url), { signal: AbortSignal.timeout(10000), redirect: 'error' });
    const { running } = await answer.json();
    return running ? { running } : { problem: 'It answered, but it does not say which version it is.' };
  } catch (error) { return { problem: `It did not answer: ${error.cause?.code ?? error.message}` }; }
}

/** Reads a running Compose back and compares it with the version that should be there. The answer is written either way. */
export async function checkServer(root, { url, commit, fingerprint, environment, by = 'compose release check', now = new Date() }) {
  const { host, protocol, hostname } = new URL(url), local = LOCAL.test(hostname);
  if (!/^https?:$/.test(protocol)) refuse('Name an http or https address.');
  const wanted = findVersion(root, { commit, fingerprint }).data, { running = null, problem } = await askServer(url);
  const same = running !== null && (wanted.fingerprint ? running.fingerprint === wanted.fingerprint : running.commit === wanted.commit && running.uncommitted === false);
  const note = problem ?? (same ? null : `It runs ${describe(running)}.`);
  const saved = append(root, wanted, { step: 'read_back', check: 'health', result: same ? 'passed' : 'failed', at: now.toISOString(), local,
    environment: environment ?? (local ? HERE : host), by, note, receipt: running ? receiptOf(running, { address: host }) : { address: host } }, now);
  return { ...saved, passed: same, answered: running !== null, note };
}

// ---- 3. What others hand in ----------------------------------------------------------------------------------------------
function resolveCommit(root, commit) {
  try {
    if (!/^[0-9a-f]{7,64}$/i.test(commit)) throw Error();
    return execFileSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return refuse(`This project's Git has no commit ${commit}.`); }
}

/** The one version a commit or a package names. A package that was never recorded is refused, a commit starts its record. */
function findVersion(root, { commit, fingerprint, version, package: name }) {
  if (!commit && !fingerprint) refuse('Name the version: its commit, or the fingerprint of its package.');
  if (!fingerprint) return { data: { package: name ?? null, version: version ?? null, commit: resolveCommit(root, commit), uncommitted: false, fingerprint: null } };
  if (!/^[0-9a-f]{12,64}$/.test(fingerprint)) refuse('Give 12 or more characters of the fingerprint.');
  const found = readReleases(root).filter((r) => r.data.fingerprint?.startsWith(fingerprint) && (!commit || r.data.commit?.startsWith(commit.toLowerCase())));
  if (found.length !== 1) refuse(`No package ${fingerprint} is recorded here${commit ? ` for commit ${short(commit)}` : ''}. Record its file first: compose release packed <file>`);
  return found[0];
}

const RECEIPTS = { merged: ['sha', 'command'], published: ['command'], deployed: ['command'], installed: ['command'], served: ['command'], read_back: ['command'], rolled_back: ['command'] };

/** The receipt behind `ev`, checked. `names` says whether it is about this commit. */
function openReceipt(root, step, ev, { commit, fingerprint }, { store, to }) {
  const check = checkEvidenceRef(ev, { store });
  if (!check.ok) refuse(check.why);
  const { evidence, checked_at: checkedAt } = readEvidence(ev, store ? { store } : undefined);
  const { kind, sha, command, output_line: line, at } = evidence;
  if (kind === 'sha' && step !== 'merged') refuse('This receipt says only that a commit was merged. It does not show this step.');
  if (RECEIPTS[step] && !RECEIPTS[step].includes(kind)) refuse('This step needs the receipt of a command that asked for it.');
  const about = sha ? resolveCommit(evidence.repo ?? root, sha) : null;
  if (about && commit && about !== commit) refuse(`This receipt is about commit ${short(about)}, not ${short(commit)}.`);
  const says = (build) => line?.toLowerCase().includes(build.slice(0, 12));
  if (to && !says(to)) refuse('This receipt does not name the package it went back to.');
  if (fingerprint && step !== 'published' && !says(fingerprint))
    refuse('This receipt does not name the package. Leave the package out, and it is kept with the commit.');
  return { names: Boolean(fingerprint || about), at: at ?? null, local: LOCAL.test(`${command ?? ''} ${line ?? ''}`),
    receipt: { kind, command: command ?? null, line: line ?? null, commit: about, checkedAt } };
}

/**
 * The line the release workflow prints after it downloaded the archive (.github/release/registry.mjs, publicationReceipt). The
 * checksum decides: another build of the same version is not what was published.
 */
function publicationOf({ data }, line) {
  let seen = null;
  try { seen = JSON.parse(line.slice(line.indexOf('{'))); } catch { /* refused below */ }
  const archives = (data.entries ?? []).filter((e) => e.step === 'packed').map((e) => e.receipt.checksum);
  if (!seen?.registry || seen.package !== data.package || seen.version !== data.version || !archives.includes(seen.checksum))
    refuse('This receipt is not about this archive. It needs the registry, package, version and checksum that were downloaded.');
  return { environment: seen.registry, checksum: seen.checksum };
}

/** The build a rollback restored. Two builds can have one version and one commit, so only its package names it. */
function restoredBuild(root, left, to) {
  const target = findVersion(root, { fingerprint: to });
  if (target.data.package !== left.package || releaseId(target.data) === releaseId(left)) refuse('Name another build of the same package to go back to.');
  return target;
}

function requireFitting({ step, by, environment, check, to, fingerprint }) {
  if (!STEPS.includes(step)) refuse(`A step is one of ${STEPS.join(', ')}.`);
  if (step === 'packed') refuse('A package is recorded from its file: compose release packed <file>');
  if (!by) refuse('Say who or which tool saw this: --by <name>');
  if (['deployed', 'served', 'installed', 'read_back', 'rolled_back'].includes(step) && !environment) refuse('Say where: --environment <name>');
  if (check && (step !== 'read_back' || !CHECKS.includes(check))) refuse(`The kind of check belongs to read_back and is one of ${CHECKS.join(', ')}.`);
  if (to && step !== 'rolled_back') refuse('Only rolled_back goes back to a package.');
  if (step === 'published' && !fingerprint) refuse('Name the package: what is published is one archive, not a commit.');
}

/** One step somebody else saw. Without a receipt that names the version it is a claim and stays one. */
export function handIn(root, input, { now = new Date(), evidenceStore } = {}) {
  const { step, by, ev = null, failed = false, note = null, mark, check = null, to = null } = input;
  requireFitting(input);
  const found = findVersion(root, input), version = found.data, back = to && restoredBuild(root, version, to);
  const { names = false, at = null, local = false, receipt = null } = ev ? openReceipt(root, step, ev, version, { store: evidenceStore, to: back?.data.fingerprint }) : {};
  const published = step === 'published' && ev ? publicationOf(found, receipt.line) : null;
  const environment = published?.environment ?? input.environment ?? null;
  const once = [step, failed, ev, environment, ...(check ? [check] : []), ...(back ? [back.id] : [])].join(':');
  return append(root, version, { ...(mark ? { mark } : ev ? { mark: once } : {}), step, by, result: failed ? 'failed' : 'passed',
    basis: names ? 'evidence' : 'claim', at, environment, local, ev, note, ...(check ? { check } : {}), ...(back ? { to: back.id } : {}),
    receipt: published ? { ...receipt, checksum: published.checksum } : receipt }, now);
}
