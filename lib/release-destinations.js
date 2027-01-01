// COMP-V21-3. Browser-safe reading of the breakdown by destination, shared by the projection, the command and the pages.
import { wellFormedApprovals } from './release-items.js';

/** Every step of a version, in order. A reading from before a step existed does not have it, and then it is not recorded. */
export const STEPS = Object.freeze(['reviewed', 'checks', 'merged', 'packed', 'published', 'installed', 'served', 'deployed', 'read_back', 'rolled_back']);
/** What a read back looked at. Without one, nobody said which kind it was. */
export const CHECKS = Object.freeze(['health', 'sign_in', 'workflow']);

/** The newest evidence decides. A claim never outweighs it, and a run on this computer is no deployment. Entries come newest first. */
export function stateOf(step, entries) {
  if (!entries.length) return 'not_recorded';
  const proof = entries.find((e) => e.basis === 'evidence');
  if (!proof) return 'claimed';
  if (proof.result === 'failed') return 'failed';
  return step === 'deployed' && proof.local ? 'only_here' : 'recorded';
}

/**
 * One step at one destination. A retry decides, and the failure stays counted. A package that failed there stays failed until
 * the package itself is seen to work: a later success that names only the commit can be that of another package.
 * `attribution` says what the deciding evidence names: this package, only the commit, or there is none.
 */
function judge(step, mine, packaged) {
  // The time it was looked decides, not the time it was handed in: an old success that arrives late clears no newer failure.
  const proofs = mine.filter((e) => e.basis === 'evidence').sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  const exact = packaged ? proofs.find((e) => e.about === 'package') : null;
  const failedExact = exact?.result === 'failed' ? exact : null;
  return { state: failedExact ? 'failed' : stateOf(step, proofs.length ? proofs : mine), attribution: (failedExact ?? proofs[0])?.about ?? 'missing' };
}

/**
 * A read back verifies the deployment it followed (`earlier` marks one that a later deployment left behind). A failure stays open
 * over a new deployment until its retry. A success does not: then `before` says what it was, and the state is not recorded.
 */
function judgeChecks(entries, packaged) {
  const all = judge('read_back', entries, packaged), now = entries.filter((e) => !e.earlier);
  if (all.state === 'failed' || now.length === entries.length) return all;
  return now.length ? judge('read_back', now, packaged) : { state: 'not_recorded', attribution: 'missing', before: all.state };
}

const byKind = (entries) => Map.groupBy(entries, (e) => e.check ?? null);

/** Only a retry of the same kind of check clears a failure: an answering server says nothing about signing in. */
export function judgeStep(step, mine, packaged) {
  if (step !== 'read_back') return judge(step, mine, packaged);
  const kinds = [...byKind(mine).values()].map((entries) => judgeChecks(entries, packaged));
  const { state, attribution } = kinds.find((k) => k.state === 'failed') ?? judgeChecks(mine, packaged);
  return { state, attribution };
}

const stepOf = (destination, name) => destination.steps.find((s) => s.step === name);

/** Read back once, and put in place again since. Nobody looked at what is there now. */
export const outdated = ({ step, state, entries }) => step === 'read_back' && state === 'not_recorded' && entries.some((e) => e.earlier);

/** Deployed there and nothing read back. A run on this computer is no deployment, so nothing is to be read back for it. */
export function unread(destination) {
  const deployed = stepOf(destination, 'deployed')?.state, read = stepOf(destination, 'read_back');
  return read?.state === 'not_recorded' && (outdated(read) || (Boolean(deployed) && !['not_recorded', 'only_here'].includes(deployed)));
}

/** The steps worth saying about one destination: what is recorded there, and the read back that is missing. */
export const saidSteps = (destination) => destination.steps.filter((s) => s.state !== 'not_recorded' || (s.step === 'read_back' && unread(destination)));

/** Each kind of check at one destination, a missing one included. `before`: how it ended at a deployment before the latest one. Empty where nothing was read back and nothing had to be. */
export function checksOf(destination, packaged) {
  const entries = stepOf(destination, 'read_back')?.entries ?? [];
  if (!entries.length && !unread(destination)) return [];
  const kinds = byKind(entries);
  return [...CHECKS, ...(kinds.has(null) ? [null] : [])]
    .map((check) => {
      const { state, before } = kinds.has(check) ? judgeChecks(kinds.get(check), packaged) : { state: 'not_recorded' };
      return { check, state, ...(before ? { before } : {}) };
    });
}

/** The newest time this version was left for an earlier one here, when that succeeded. */
export const wentBackAt = (destination) => stepOf(destination, 'rolled_back')?.entries.find((e) => e.result === 'passed') ?? null;

/** What the deciding evidence names, where that is less than the package. Without a package there is nothing to tell apart. */
export const commitOnlyAt = (step, packaged) => Boolean(packaged) && step.attribution === 'commit';

/** Over all destinations, a step that rests anywhere on evidence of the commit alone is not proof about this package. */
export const commitOnlyOver = (destinations, name, packaged) => destinations.some((d) => {
  const step = stepOf(d, name);
  return Boolean(step) && step.state !== 'not_recorded' && commitOnlyAt(step, packaged);
});

export const destinationName = ({ environment }) => environment ?? 'Destination not named';

// The headline and the expanded receipt must agree on what was observed.
// Source reviews, tests and merges may cover several builds of one commit.
export function commitOnlyForStep(version, step) {
  if (!version.fingerprint || step.state === 'not_recorded') return false;
  if (AT_DESTINATION.includes(step.step) && version.destinations?.length)
    return commitOnlyOver(version.destinations, step.step, true);
  return step.entries.find(entry => entry.basis === 'evidence')?.about === 'commit';
}

// Transport checks for both screens. An absent breakdown is an older reading. A partial one
// must not turn a failed deployment into an empty destination or attribute it to another site.
export const AT_DESTINATION = Object.freeze(['installed', 'served', 'deployed', 'read_back', 'rolled_back']);
const text = value => value === null || typeof value === 'string';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const receipt = value => value === null || (object(value) &&
  Object.entries(value).every(([key, v]) => key === 'itemization' || text(v)));

const rechecked = value => value === undefined ||
  (object(value) && ['passed', 'failed', 'missing'].includes(value.state) && text(value.at));

function attempt(entry, environment) {
  return entry?.environment === environment && typeof entry.local === 'boolean' &&
    ['passed', 'failed'].includes(entry.result) && ['evidence', 'claim'].includes(entry.basis) &&
    ['package', 'commit'].includes(entry.about) && [entry.at, entry.by, entry.note].every(text) &&
    (entry.to === null || (object(entry.to) && text(entry.to.version) && text(entry.to.commit) &&
      (entry.to.fingerprint === undefined || text(entry.to.fingerprint)))) &&
    (entry.check === undefined || CHECKS.includes(entry.check)) && [undefined, true].includes(entry.earlier) && rechecked(entry.recheck) &&
    receipt(entry.receipt);
}

function destination(row) {
  const names = new Set(AT_DESTINATION);
  return text(row?.environment) && Array.isArray(row.steps) && row.steps.length === names.size &&
    row.steps.every(s => names.delete(s?.step) &&
      ['recorded', 'failed', 'claimed', 'only_here', 'not_recorded'].includes(s.state) &&
      ['package', 'commit', 'missing'].includes(s.attribution) &&
      Array.isArray(s.entries) && s.entries.every(entry => attempt(entry, row.environment)) &&
      s.failures === s.entries.filter(entry => entry.result === 'failed').length);
}

export const wellFormedDestinations = value => value === undefined ||
  (Array.isArray(value) && value.every(destination) && new Set(value.map(d => d.environment)).size === value.length);

export function readPackages(data, workspaceId) {
  if (!workspaceId || data?.workspaceId !== workspaceId || !Array.isArray(data?.packages)) return null;
  const optional = value => value == null || typeof value === 'string';
  const step = s => typeof s?.step === 'string' && typeof s.state === 'string' &&
    Array.isArray(s.entries) && s.entries.every(e => e && typeof e === 'object');
  const version = v => typeof v?.id === 'string' && !!v.id && optional(v.version) &&
    optional(v.commit) && optional(v.fingerprint) && Array.isArray(v.steps) && v.steps.every(step) && wellFormedApprovals(v.approvals);
  const valid = data.packages.every(pkg => Array.isArray(pkg?.versions) && optional(pkg.name) &&
    Number.isSafeInteger(pkg.more) && pkg.more >= 0 && pkg.versions.every(v => version(v) && wellFormedDestinations(v.destinations)));
  return valid ? data.packages : null;
}
