/**
 * release-view.js: the release record as a person reads it (COMP-ROOM-REVIEW, row B-RV; A11 G1).
 * Contract: docs/features/COMP-ROOM-REVIEW/release-record-contract.json. Read only.
 *
 * Joins the stored steps (release-record.js) with what the work journal, the recorded test runs and Git say about the same
 * commit. A step nobody recorded is "not_recorded". Nothing is taken from another version.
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
import { HERE, readReleases, releaseId, STEPS } from './release-record.js';
import { evidenceForCommit } from './review-view.js';

const SHOWN = 20;
const BASE = { result: 'passed', basis: 'evidence', at: null, by: null, environment: null, local: false, note: null, to: null, receipt: null, about: 'commit' };
const newestFirst = (a, b) => (b.recordedAt ?? b.at ?? '').localeCompare(a.recordedAt ?? a.at ?? '');

// ---- 1. Entries ----------------------------------------------------------------------------------------------------------
function storedEntries(record, names) {
  return (record?.data.entries ?? []).map(({ step, result, basis, at, by, environment, local, note, to, receipt, recordedAt }) => ({ ...BASE, step, result, basis, at, by,
    environment, local, note, to: to ? names.get(to) ?? null : null, receipt, recordedAt, about: record.data.fingerprint ? 'package' : 'commit' }));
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
        const good = r.verdict === 'pass' || (r.verdict === 'findings' && !open);
        return { ...BASE, step: 'reviewed', result: good ? 'passed' : 'failed', at: r.at, by: r.by, receipt,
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
/** The newest evidence decides. A claim never outweighs it, and a run on this computer is no deployment. */
function stateOf(step, entries) {
  if (!entries.length) return 'not_recorded';
  const proof = entries.find((e) => e.basis === 'evidence');
  if (!proof) return 'claimed';
  if (proof.result === 'failed') return 'failed';
  return step === 'deployed' && proof.local ? 'only_here' : 'recorded';
}

function stepsOf(entries) {
  return STEPS.map((step) => {
    const mine = entries.filter((e) => e.step === step).sort(newestFirst);
    return { step, state: stateOf(step, mine), entries: mine.map(({ step: _step, recordedAt: _recordedAt, ...entry }) => entry) };
  });
}

function versionOf(root, record, all, names, workspace) {
  const { package: name, version, commit, uncommitted, fingerprint } = record.data;
  // A package made with changes the commit does not have, or of which that is unknown, is not what was reviewed, checked or merged.
  const ofCommit = commit && uncommitted === false;
  const sibling = ofCommit && fingerprint ? all.find((r) => !r.data.fingerprint && r.data.commit === commit) : null;
  const journal = ofCommit ? journalEntries(root, commit, workspace) : { recorded: true, entries: [] };
  const merged = ofCommit && !journal.entries.some((e) => e.step === 'merged') ? gitEntry(root, commit) : [];
  const entries = [...storedEntries(record, names), ...storedEntries(sibling, names), ...journal.entries, ...merged];
  return { id: record.id, package: name, version, commit, uncommitted, fingerprint, entries, record };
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
  const last = (steps) => versions.flatMap((v) => { const e = usedIn(v.entries).find(({ step }) => steps.includes(step)); return e ? [{ v, at: e.recordedAt }] : []; })
    .sort((a, b) => b.at.localeCompare(a.at))[0]?.v;
  return last(PLACED) ?? last(USED);
}

/** The newest version is the next candidate, unless its commit is older than the one in use: then somebody only looked at it again. */
function isCandidate(root, newest, inUse) {
  if (!newest?.commit || !inUse?.commit || newest.commit === inUse.commit) return Boolean(newest);
  return spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', newest.commit, inUse.commit]).status !== 0;
}

/** The latest earlier version that worked where the current one runs, with nothing bad recorded there since. */
function goBackTo(versions, current) {
  const [now] = current ? usedIn(current.entries) : [];
  if (!now) return null;
  const began = usedIn(current.entries, now.environment).at(-1).recordedAt;
  const fit = versions.filter((v) => v !== current).flatMap((v) => {
    const used = usedIn(v.entries, now.environment);
    if (!used.length || used.at(-1).recordedAt >= began) return [];
    const bad = v.entries.some((e) => e.environment === now.environment && (e.result === 'failed' || e.step === 'rolled_back') && (e.recordedAt ?? '') > used[0].recordedAt);
    return bad ? [] : [{ v, last: used[0] }];
  }).sort((a, b) => b.last.recordedAt.localeCompare(a.last.recordedAt))[0];
  return fit ? { id: fit.v.id, version: fit.v.version, commit: fit.v.commit, environment: now.environment, lastSeen: fit.last.at, packageFile: packageFile(fit.v.record) } : null;
}

// ---- 4. The answer -------------------------------------------------------------------------------------------------------
const shape = ({ id, version, commit, uncommitted, fingerprint, entries }, running) => ({ id, version, commit, uncommitted, fingerprint, running: id === running, steps: stepsOf(entries) });

function packageOf(root, name, records, { running, workspace, names }) {
  const packed = records.filter((r) => r.data.fingerprint);
  // The same package was packed or asked for again where its commit was known: that line says more, so this one goes.
  const namedLater = (r) => !r.data.commit && r.data.entries.every((e) => e.step === 'packed') && packed.some((p) => p.data.commit && p.data.fingerprint === r.data.fingerprint);
  const shown = records.filter((r) => r.data.fingerprint ? !namedLater(r) : !packed.some((p) => p.data.commit === r.data.commit && p.data.uncommitted === false))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const versions = shown.slice(0, SHOWN).map((r) => versionOf(root, r, records, names, workspace));
  const runs = versions.find((v) => v.id === running);
  const inUse = runs ?? versionInUse(versions);
  return { name, versions: versions.map((v) => shape(v, running)), more: Math.max(0, shown.length - SHOWN), goBackTo: goBackTo(versions, inUse),
    inUse: inUse?.id ?? null, candidate: isCandidate(root, versions[0], inUse) ? versions[0].id : null };
}

function ownPackage(root) {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name ?? null; } catch { return null; }
}

/** `running` is what this server is (release-identity.js, runningIdentity). The project's own package comes first, then Compose. */
export function readReleaseRecord(root, { running = null, workspace } = {}) {
  const records = readReleases(root).filter((r) => r.state !== 'void'), own = ownPackage(root);
  const nameOf = (r) => r.data.package ?? records.find((p) => p.data.package && p.data.commit === r.data.commit)?.data.package ?? own;
  const names = new Map(records.map((r) => [r.id, { version: r.data.version, commit: r.data.commit }]));
  const groups = Map.groupBy(records, nameOf);
  const order = [...groups.keys()].sort((a, b) => (b === own) - (a === own));
  const here = running?.fingerprint ? releaseId(running) : null;
  const packages = order.map((name) => packageOf(root, name, groups.get(name), { running: here, workspace, names }));
  return { running: running && { package: running.package, version: running.version, commit: running.commit, uncommitted: running.uncommitted, fingerprint: running.fingerprint, source: running.source }, here: HERE, packages };
}
