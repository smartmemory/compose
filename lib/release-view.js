/**
 * release-view.js: the release record as a person reads it (COMP-ROOM-REVIEW, row B-RV; A11 G1).
 * Contract: docs/features/COMP-ROOM-REVIEW/release-record-contract.json. Read only.
 *
 * Joins the stored steps (release-record.js) with what the work journal, the recorded test runs and Git say about the same
 * commit. A step nobody recorded is "not_recorded". Nothing is taken from another version.
 *
 * Installed to rolled back happen at a destination (the environment of an entry). Each destination is read on its own, and the
 * state of a step over all of them is never better than its worst: failed, claimed, not read back where deployed, then success.
 * `destinations: true` adds the breakdown. A caller that does not ask gets the answer without it.
 *
 * 1. Entries: stored, from the journal, from Git
 * 2. Steps of one version
 * 3. The version one can go back to
 * 4. The answer: readReleaseRecord
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitOnBranch, gitOnDefaultBranch } from './evidence.js';
import { AT_DESTINATION, judgeStep, stateOf, unread } from './release-destinations.js';
import { HERE, readReleases, releaseId, STEPS } from './release-record.js';
import { approvalsNow, approves, evidenceForCommit } from './review-view.js';

const SHOWN = 20;
const BASE = { result: 'passed', basis: 'evidence', at: null, by: null, environment: null, local: false, note: null, to: null, receipt: null, about: 'commit' };
const newestFirst = (a, b) => (b.recordedAt ?? b.at ?? '').localeCompare(a.recordedAt ?? a.at ?? '');

// ---- 1. Entries ----------------------------------------------------------------------------------------------------------
/** `compose release check` asks a server which version it is, and nothing more. Its receipts from before the kind was kept say so too. */
const kindOf = ({ step, check, receipt }) => check ?? (step === 'read_back' && receipt?.address && !receipt.kind ? 'health' : null);

function storedEntries(record, byId) {
  return (record?.data.entries ?? []).map((stored) => {
    const { step, result, basis, at, by, environment, local, note, to, receipt, recordedAt } = stored, check = kindOf(stored), target = byId.get(to)?.data;
    return { ...BASE, step, result, basis, at, by, environment, local, note, receipt, recordedAt, about: record.data.fingerprint ? 'package' : 'commit',
      to: target ? { version: target.version, commit: target.commit, fingerprint: target.fingerprint } : null, ...(check ? { check } : {}),
      ...(step === 'rolled_back' && result === 'passed' ? { recheck: recheckOf(stored, target) } : {}) };
  });
}

/** Was the restored build checked where it was put back, after that? Only its workflow shows that the service is restored. */
function recheckOf({ environment, at, recordedAt }, target) {
  const since = Date.parse(at ?? recordedAt);
  const after = (target?.entries ?? []).filter((e) => e.step === 'read_back' && e.basis === 'evidence' && e.environment === environment && Date.parse(e.at) > since)
    .sort(newestFirst);
  const newest = [...Map.groupBy(after, (e) => kindOf(e)).values()].map(([first]) => first);
  const failed = newest.find((e) => e.result === 'failed'), worked = newest.find((e) => kindOf(e) === 'workflow');
  return failed ? { state: 'failed', at: failed.at } : worked ? { state: 'passed', at: worked.at } : { state: 'missing', at: null };
}

const timeOf = ({ at, recordedAt }) => Date.parse(at ?? recordedAt);

/** When this version was last put in place, by destination: deployed there, or restored there by going back to it. */
function lastPlaced(id, lists, all) {
  const placed = new Map();
  const put = (e, time, list = null, index = -1) => {
    const known = placed.get(e.environment);
    if (e.result === 'passed' && !(known && known.time > time)) placed.set(e.environment, { time, list, index });
  };
  for (const list of lists) list.forEach((e, i) => { if (e.step === 'deployed' && !e.local) put(e, timeOf(e), list, i); });
  for (const r of all) for (const e of r.data.entries ?? []) if (e.step === 'rolled_back' && e.to === id) put(e, timeOf(e));
  return placed;
}

/**
 * A read back says nothing about a deployment that came after it. It is kept, and marked. Written at the same moment, the order
 * of one record decides. Between two records nobody can tell, so it does not count for the deployment.
 */
function markEarlier(id, lists, all) {
  const placed = lastPlaced(id, lists, all);
  const before = (e, i, list) => {
    const last = placed.get(e.environment), time = timeOf(e);
    return Boolean(last) && (time < last.time || (time === last.time && !(list === last.list && i > last.index)));
  };
  return lists.flatMap((list) => list.map((e, i) => (e.step === 'read_back' && before(e, i, list) ? { ...e, earlier: true } : e)));
}

const otherCommit = ({ madeFor }, commit) => (madeFor && madeFor !== commit ? `Made for commit ${madeFor.slice(0, 7)}, which landed as this one.` : null);

function journalEntries(root, commit, workspace) {
  const { recorded, works } = evidenceForCommit(root, commit, workspace);
  const entries = works.flatMap((work) => {
    const from = otherCommit(work, commit), words = (...parts) => [...parts, from].filter(Boolean).join(' ') || null;
    const receipt = work.title ? { work: work.title } : null;
    const checks = (tests, basis) => tests.map((t) => ({ ...BASE, step: 'checks', basis, result: t.passed ? 'passed' : 'failed', at: t.at, by: t.name, note: words(), receipt }));
    return [
      ...work.reviews.map((r) => {
        const open = r.findings.filter((f) => f.state === 'open').length;
        return { ...BASE, step: 'reviewed', result: approves(r) ? 'passed' : 'failed', at: r.at, by: r.by, receipt,
          note: words(open ? `${open} open ${open === 1 ? 'finding' : 'findings'}.` : null, r.verdict === 'changes_requested' ? 'The reviewer asked for changes.' : null, r.replaced ? 'A later review replaced this one.' : null) };
      }),
      ...checks(work.ran, 'evidence'), ...checks(work.reported, 'claim'),
      ...work.landed.map((l) => ({ ...BASE, step: 'merged', at: l.at, by: l.by, environment: l.branch, receipt })),
    ];
  });
  return { recorded, entries };
}

/** Git knows that a commit is on the main branch, not when it came there. */
const hasRemote = (root) => execFileSync('git', ['-C', root, 'remote'], { encoding: 'utf8' }).trim() !== '';

/** Merged is what the remote's branch has. A commit on the own main that nobody pushed is not, unless the project has no remote. */
function gitEntry(root, commit) {
  const { ok: onMain, branch } = gitOnDefaultBranch(commit, root);
  const ok = onMain && (!hasRemote(root) || gitOnBranch(commit, root, branch).ok);
  return ok ? [{ ...BASE, step: 'merged', by: 'Git', environment: String(branch).replace(/^(refs\/heads\/|origin\/)/, ''), note: 'Git does not say when.' }] : [];
}

// ---- 2. Steps of one version ---------------------------------------------------------------------------------------------
const shown = (entries) => entries.map(({ step: _step, recordedAt: _recordedAt, ...entry }) => entry);
const entriesOf = (entries, step) => entries.filter((e) => e.step === step).sort(newestFirst);

function atDestination(step, mine, packaged) {
  return { step, ...judgeStep(step, mine, packaged), failures: mine.filter((e) => e.result === 'failed').length, entries: shown(mine) };
}

function destinationsOf(entries, packaged) {
  const places = Map.groupBy(entries.filter((e) => AT_DESTINATION.includes(e.step)).sort(newestFirst), (e) => e.environment);
  return [...places].map(([environment, there]) => ({ environment, steps: AT_DESTINATION.map((step) => atDestination(step, entriesOf(there, step), packaged)) }));
}

/** A success at one destination covers neither a failure, a claim nor a missing read back at another. */
function overDestinations(step, destinations) {
  const states = destinations.map((d) => d.steps.find((s) => s.step === step).state);
  if (states.includes('failed')) return 'failed';
  if (states.includes('claimed')) return 'claimed';
  if (step === 'read_back' && destinations.some(unread)) return 'not_recorded';
  return ['recorded', 'only_here'].find((state) => states.includes(state)) ?? 'not_recorded';
}

function stepsOf(entries, destinations) {
  return STEPS.map((step) => {
    const mine = entriesOf(entries, step);
    return { step, state: AT_DESTINATION.includes(step) ? overDestinations(step, destinations) : stateOf(step, mine), entries: shown(mine) };
  });
}

function versionOf(root, record, all, byId, workspace) {
  const { package: name, version, commit, uncommitted, fingerprint } = record.data;
  // A package made with changes the commit does not have, or of which that is unknown, is not what was reviewed, checked or merged.
  const ofCommit = commit && uncommitted === false;
  const sibling = ofCommit && fingerprint ? all.find((r) => !r.data.fingerprint && r.data.commit === commit) : null;
  const journal = ofCommit ? journalEntries(root, commit, workspace) : { recorded: true, entries: [] };
  const merged = ofCommit && !journal.entries.some((e) => e.step === 'merged') ? gitEntry(root, commit) : [];
  const stored = markEarlier(record.id, [storedEntries(record, byId), storedEntries(sibling, byId)], all);
  const entries = [...stored, ...journal.entries, ...merged];
  const listed = (record.data.entries ?? []).flatMap((e) => (e.step === 'packed' ? e.receipt?.itemization?.items ?? [] : []));
  const approvals = listed.length ? approvalsNow(root, listed, workspace) : null;
  return { id: record.id, package: name, version, commit, uncommitted, fingerprint, entries, record, approvals };
}

// ---- 3. The version one can go back to -----------------------------------------------------------------------------------
const USED = ['served', 'read_back', 'deployed'];
const usedIn = (entries, environment) => entries.filter((e) => USED.includes(e.step) && e.basis === 'evidence' && e.result === 'passed' && e.recordedAt && (!environment || e.environment === environment)).sort(newestFirst);

function packageFile(record) {
  const packed = record.data.entries.findLast((e) => e.step === 'packed');
  if (!packed?.path) return 'unknown';
  if (!existsSync(packed.path)) return 'gone';
  try { return createHash('sha256').update(readFileSync(packed.path)).digest('hex') === packed.receipt.checksum ? 'there' : 'changed'; } catch { return 'gone'; }
}

/** The version last put in place. Asking an old version how it does (a read back) puts nothing in place, so it counts only alone. */
const PLACED = ['served', 'deployed'];
function versionInUse(versions) {
  // Going back puts the named build in place again, also where nobody records another deployment of it.
  const back = versions.flatMap((v) => v.entries.filter((e) => e.step === 'rolled_back' && e.basis === 'evidence' && e.result === 'passed' && e.recordedAt && e.to?.fingerprint))
    .flatMap((e) => versions.filter((v) => v.fingerprint === e.to.fingerprint).map((v) => ({ v, at: e.recordedAt })));
  const last = (steps) => versions.flatMap((v) => { const e = usedIn(v.entries).find(({ step }) => steps.includes(step)); return e ? [{ v, at: e.recordedAt }] : []; }).concat(back)
    .sort((a, b) => b.at.localeCompare(a.at))[0]?.v;
  return last(PLACED) ?? last(USED);
}

/** The newest version is the next candidate, unless its commit is older than the one in use: then somebody only looked at it again. */
function isCandidate(root, newest, inUse) {
  if (!newest?.commit || !inUse?.commit || newest.commit === inUse.commit) return Boolean(newest);
  return spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', newest.commit, inUse.commit]).status !== 0;
}

/** It was put in place, and nobody looked at it there after that. */
const nobodyLooked = ({ step, earlier }) => step === 'deployed' || Boolean(earlier);

/** The latest earlier version that worked where the current one runs, with nothing bad recorded there since. */
function goBackTo(versions, current) {
  const [now] = current ? usedIn(current.entries) : [];
  if (!now) return null;
  const began = usedIn(current.entries, now.environment).at(-1).recordedAt;
  const fit = versions.filter((v) => v !== current).flatMap((v) => {
    const used = usedIn(v.entries, now.environment);
    if (!used.length || used.at(-1).recordedAt >= began) return [];
    // A server that answers after a failed sign-in was not seen working.
    if (judgeStep('read_back', entriesOf(v.entries.filter((e) => e.environment === now.environment), 'read_back'), Boolean(v.fingerprint)).state === 'failed') return [];
    const bad = v.entries.some((e) => e.environment === now.environment && (e.result === 'failed' || e.step === 'rolled_back') && (e.recordedAt ?? '') > used[0].recordedAt);
    return bad ? [] : [{ v, last: used[0] }];
  }).sort((a, b) => b.last.recordedAt.localeCompare(a.last.recordedAt))[0];
  return fit ? { id: fit.v.id, version: fit.v.version, commit: fit.v.commit, environment: now.environment, lastSeen: fit.last.at,
    ...(nobodyLooked(fit.last) ? { unchecked: true } : {}), packageFile: packageFile(fit.v.record) } : null;
}

// ---- 4. The answer -------------------------------------------------------------------------------------------------------
function shape({ id, version, commit, uncommitted, fingerprint, entries, approvals }, running, withDestinations) {
  const destinations = destinationsOf(entries, Boolean(fingerprint));
  return { id, version, commit, uncommitted, fingerprint, running: id === running, steps: stepsOf(entries, destinations), ...(withDestinations ? { destinations } : {}),
    ...(approvals ? { approvals } : {}) };
}

function packageOf(root, name, records, { running, workspace, byId, destinations }) {
  const packed = records.filter((r) => r.data.fingerprint);
  // The same package was packed or asked for again where its commit was known: that line says more, so this one goes.
  const namedLater = (r) => !r.data.commit && r.data.entries.every((e) => e.step === 'packed') && packed.some((p) => p.data.commit && p.data.fingerprint === r.data.fingerprint);
  const listed = records.filter((r) => r.data.fingerprint ? !namedLater(r) : !packed.some((p) => p.data.commit === r.data.commit && p.data.uncommitted === false))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const versions = listed.slice(0, SHOWN).map((r) => versionOf(root, r, records, byId, workspace));
  const runs = versions.find((v) => v.id === running);
  const inUse = runs ?? versionInUse(versions);
  return { name, versions: versions.map((v) => shape(v, running, destinations)), more: Math.max(0, listed.length - SHOWN), goBackTo: goBackTo(versions, inUse),
    inUse: inUse?.id ?? null, candidate: isCandidate(root, versions[0], inUse) ? versions[0].id : null };
}

function ownPackage(root) {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name ?? null; } catch { return null; }
}

/** `running` is what this server is (release-identity.js, runningIdentity). The project's own package comes first, then Compose. */
export function readReleaseRecord(root, { running = null, workspace, destinations = false } = {}) {
  const records = readReleases(root).filter((r) => r.state !== 'void'), own = ownPackage(root);
  const nameOf = (r) => r.data.package ?? records.find((p) => p.data.package && p.data.commit === r.data.commit)?.data.package ?? own;
  const byId = new Map(records.map((r) => [r.id, r]));
  const groups = Map.groupBy(records, nameOf);
  const order = [...groups.keys()].sort((a, b) => (b === own) - (a === own));
  const here = running?.fingerprint ? releaseId(running) : null;
  const packages = order.map((name) => packageOf(root, name, groups.get(name), { running: here, workspace, byId, destinations }));
  return { running: running && { package: running.package, version: running.version, commit: running.commit, uncommitted: running.uncommitted, fingerprint: running.fingerprint, source: running.source }, here: HERE, packages };
}
