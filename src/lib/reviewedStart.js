/**
 * reviewedStart.js: the page's half of a checked start (COMP-V21-1).
 * The one write here asks the original executor about a start that was already sent. It carries the workspace and the
 * original request ID and nothing else, and it runs only when a person presses the button. Nothing here starts work.
 */
import { getWorkspaceId, wsFetch } from './wsFetch.js';
import { validLaunchOrigin } from '../../lib/launch-origin.js';
import { validMark } from '../../lib/launch-mark.js';

const LINK = 'compose.launch.link.v1.';
const linkKey = (workspace, request) => LINK + JSON.stringify([workspace, request]);
const linkMemory = new Set(); // for a tab whose storage is not available

/** A tab can still read an older status response with no link field. Prefer an explicit server answer. */
export function noteLink(workspace, request, pending) {
  const key = linkKey(workspace, request);
  if (pending) linkMemory.add(key); else linkMemory.delete(key);
  try {
    if (pending) sessionStorage.setItem(key, '1'); else sessionStorage.removeItem(key);
  } catch (error) { console.warn('[launch] the plan link note is kept only until this page closes: ' + (error?.message ?? error)); }
}

export function linkPending(workspace, request) {
  const key = linkKey(workspace, request);
  try { if (sessionStorage.getItem(key)) return true; } catch { /* the in-memory note still counts */ }
  return linkMemory.has(key);
}

const text = (value) => typeof value === 'string' && value !== '';

export function hasJobResult(receipt) {
  const result = receipt.jobResult;
  return receipt.state === 'accepted' && receipt.reviewedStart === true && receipt.executionVerified === true &&
    validMark(receipt.job,receipt.mark) && !receipt.planLinkPending && !receipt.jobResultUnavailable &&
    result && ['succeeded','failed','cancelled'].includes(result.outcome) &&
    text(result.at) && Number.isFinite(Date.parse(result.at)) && typeof result.recorded === 'boolean' &&
    typeof result.retired === 'boolean' && (!result.retired || result.recorded && result.outcome === 'cancelled');
}

/** The answer must be about this start in this project, and must agree with itself. */
function matches(answer, workspace, receipt) {
  const { state, executionVerified, planLinkPending, job, mark } = answer;
  if (answer.workspace !== workspace || answer.request !== receipt.request || answer.feature !== receipt.feature ||
      answer.unit !== receipt.unit || answer.reviewedStart !== true) return false;
  if (!['accepted', 'pending', 'refused'].includes(state) || executionVerified !== (state === 'accepted')) return false;
  if (![undefined, false, true].includes(planLinkPending) || (planLinkPending && state !== 'accepted')) return false;
  if (answer.jobResult !== undefined && !hasJobResult(answer)) return false;
  if (receipt.jobResult && (!hasJobResult(answer) || receipt.jobResult.outcome !== answer.jobResult.outcome ||
      receipt.jobResult.at !== answer.jobResult.at || receipt.jobResult.recorded && !answer.jobResult.recorded)) return false;
  if (receipt.state === 'accepted' && (state !== 'accepted' || receipt.job !== job || receipt.mark !== mark)) return false;
  if (state === 'accepted') return text(job) && validMark(job, mark) && (!receipt.mark || receipt.mark === mark);
  return !mark && (state !== 'refused' || text(answer.reason));
}

/** Capacity described a preview. Only the response to this approval can verify the worker. */
export function approvedResult(answer, approval) {
  return Boolean(answer && approval && text(approval.digest) && answer.digest === approval.digest &&
    ['accepted', 'refused'].includes(answer.state) && matches(answer, approval.workspace, approval));
}

export function pickerResult(answer, plan) {
  if (answer?.ok !== true && !(answer?.ok === false && answer.refusal)) return false;
  if (answer.ok && answer.refusal) return false;
  return approvedResult({ ...answer, state: answer.ok ? 'accepted' : 'refused', job: answer.job?.label,
    mark: answer.job?.mark, reason: answer.refusal?.reason }, {
    workspace: plan.workspace, request: plan.request, unit: plan.entry.id, feature: plan.feature, digest: plan.planHash
  });
}

const KEPT = ['state', 'answeredAt', 'job', 'session', 'reason', 'code', 'mark', 'executionVerified', 'jobResult', 'jobResultUnavailable'];

/** Ask the original executor. Resolves to the fields of a verified answer, or throws: the start then stays unresolved. */
export async function checkOriginalExecutor(workspace, receipt) {
  const response = await wsFetch('/api/roadmap/execution/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': workspace },
    body: JSON.stringify({ workspace, request: receipt.request }),
    signal: AbortSignal.timeout(60000),
  });
  const answer = await response.json();
  if (!response.ok || !answer || !matches(answer, workspace, receipt)) throw Error('Original executor not confirmed');
  noteLink(workspace, receipt.request, answer.planLinkPending === true);
  const result = Object.fromEntries(KEPT.filter((name) => answer[name] !== undefined).map((name) => [name, answer[name]]));
  if (answer.state === 'accepted') result.planLinkPending = answer.planLinkPending === true;
  return result;
}

/** After its preview ran out the server refuses a start before anything begins; the minute more is for one that was just being taken. */
const EXPIRY_MARGIN_MS = 60_000;

export async function lookupLaunch({ request, workspace, feature, unit, expires, reviewedStart, job, mark }) {
  const response = await wsFetch('/api/roadmap/execution/status?request=' + encodeURIComponent(request), {
    headers: { 'X-Compose-Workspace-Id': workspace }, signal: AbortSignal.timeout(15000),
  });
  const { workspace: source, request: id, state, receipt } = await response.json();
  if (!response.ok || source !== workspace || id !== request) throw Error();
  if (state === 'unknown' && receipt === null) {
    // A checked start may still have a worker even after its preview expires.
    if (reviewedStart) return { state };
    const now = Date.parse(response.headers.get('date')) || Date.now(); // the clock that judges the preview
    const left = expires + EXPIRY_MARGIN_MS - now;
    return left > 0 || !Number.isFinite(left) ? { state, left } : { state: 'lost' };
  }
  if (!['accepted','pending','refused'].includes(state) || receipt?.request !== request ||
      receipt.state !== state || typeof receipt.unit !== 'string' || !receipt.unit ||
      typeof receipt.feature !== 'string' || !receipt.feature ||
      (unit && receipt.unit !== unit) || (feature && receipt.feature !== feature) ||
      (reviewedStart && receipt.reviewedStart !== true) ||
      (mark && (receipt.mark !== mark || receipt.job !== job))) throw Error();
  if (receipt.jobResult !== undefined && !hasJobResult(receipt)) throw Error();
  if (receipt.planLinkPending !== undefined) {
    if (state !== 'accepted' || !receipt.reviewedStart || !receipt.executionVerified ||
        !validMark(receipt.job,receipt.mark) || typeof receipt.planLinkPending !== 'boolean') throw Error();
    noteLink(workspace,request,receipt.planLinkPending);
  }
  return receipt;
}

/** A new attempt of the same unit, even on the same lane, is a different receipt. */
export async function readLaunchOrigin(workspace, receipt) {
  if (!workspace || getWorkspaceId() !== workspace) throw Error('Workspace changed');
  const found = await lookupLaunch({ ...receipt, workspace });
  if (getWorkspaceId() !== workspace || found.state !== 'accepted' || found.reviewedStart !== true ||
      found.executionVerified !== true || !validMark(found.job, found.mark) ||
      found.job !== receipt.job || found.mark !== receipt.mark || !validLaunchOrigin(found.origin)) {
    throw Error('Start details unavailable');
  }
  return found.origin;
}
