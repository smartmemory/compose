// Words and envelopes for reviewing one project's plan. The server compares and decides; nothing here fills in an approval.
import { completed, identityKey, planSelection } from '../../../../lib/roadmap-reader/plan-projection.js';
import { workName } from './proposalApi.js';

/** Projects that own work in the recorded path to the target. The server checks the selection again. */
export function ownersOf(data, target) {
  const rows = new Map(data.features.map(row => [row.project + ':' + row.code, row]));
  const start = target.project + ':' + target.work;
  if (!rows.has(start)) return [];
  const selected = planSelection([start], id => rows.get(id)?.depends_on, id => rows.has(id) && completed(rows.get(id)));
  return [...new Set([...selected].map(id => rows.get(id)?.project).filter(Boolean))].sort();
}

export function reviewCommand({ workspace, owner, target, proposal, proposalRevision }, reason) {
  return { workspace, project: owner, code: target.work, operation: 'approve-revision', request: crypto.randomUUID(), reason,
    values: { targetProject: target.project, ...(proposal && { proposal, proposalRevision }) } };
}

export function approvalCommand({ command, preview }) {
  return { ...command, scope: preview.scope, digest: preview.digest };
}

export function historyCommand({ workspace, owner, target }, version) {
  return { workspace, project: owner, code: target.work, operation: 'plan-history',
    values: { targetProject: target.project, ...(version && { version }) } };
}

const named = value => typeof value === 'string' && value.trim().length > 0;
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function requested(scope, command) {
  const { owner, target } = scope ?? {};
  return owner?.workspace === command.workspace && owner.project === command.project &&
    target?.workspace === command.workspace && target.project === command.values.targetProject &&
    target.work === command.code && named(scope.planId) && Number.isSafeInteger(scope.baseVersion) && scope.baseVersion >= 0;
}

export function recorded(revision, command) {
  const { scope, receipt, version } = revision ?? {};
  return revision?.kind === 'revision' && requested(scope, command) && Array.isArray(revision.pendingOwners) &&
    version === scope.baseVersion + 1 && (!command.values.version || version === command.values.version) &&
    receipt?.version === version && receipt.outcome === 'applied' && named(receipt.actor) && named(receipt.event) &&
    receipt.subject && identityKey(receipt.subject) === identityKey(scope.target) &&
    named(receipt.request) && receipt.idempotencyKey === receipt.request && validDigest(revision.planDigest);
}

/** Only a receipt for the very request that was sent counts as a yes. */
export function confirms(revision, command) {
  return Boolean(recorded(revision, command) && revision.receipt.request === command.request &&
    revision.receipt.reason === command.reason && revision.previewDigest === command.digest &&
    ['planId','baseVersion','baseDigest','sourceRevision','proposal','proposalRevision'].every(
      key => revision.scope[key] === command.scope[key]));
}

/** A comparison is only shown for the exact owner and target that were asked for. */
export function matches(preview, command) {
  return preview?.kind === 'preview' && validDigest(preview.digest) && Array.isArray(preview.items) &&
    requested(preview.scope, command) && preview.scope.proposal === command.values.proposal &&
    preview.scope.proposalRevision === command.values.proposalRevision;
}

const states = { held: 'On hold', blocked: 'Blocked', running: 'Running', complete: 'Complete', unavailable: 'Unconfirmed', absent: 'Not in plan' };
export const placement = ({ state, wave }) => state === 'placed' ? 'Wave ' + wave : states[state] ?? 'Unconfirmed';

const protections = { 'completed-evidence': 'Completed proof kept', 'live-claim': 'Running claim kept', 'human-stop': 'Human stop stays',
  'release-hold': 'Release hold stays', 'pending-result': 'Start result still unknown' };
export const protectionWords = names => names.map(name => protections[name] ?? name).join(' · ');

const memberships = { added: 'Added', removed: 'Removed', unconfirmed: 'Membership unconfirmed' };
export const decisions = { keep: 'Earlier decision kept', review: 'Needs review', none: '' };
export const membershipWords = row => memberships[row.membership] ?? '';

export const moved = row => row.before.state !== row.after.state || row.before.wave !== row.after.wave;
export const changed = row => row.membership !== 'retained' || row.decision === 'review' || moved(row);

export function counts(items) {
  const count = test => items.filter(test).length;
  return [['retained'], ['added'], ['removed'], ['unconfirmed']]
    .map(([name]) => count(row => row.membership === name) + ' ' + name)
    .concat(count(row => row.membership === 'retained' && moved(row)) + ' moved');
}

export const itemKey = row => identityKey(row.work);
export const names = rows => rows.map(row => workName(row.work)).join(', ');
