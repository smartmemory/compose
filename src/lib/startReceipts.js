/**
 * startReceipts: what this page knows of the starts of builds it sent, and of the first attempt that stood in the way of one.
 *
 * Before a start is sent, its request is kept in the tab (the same place and prefix the starts of units use, LaunchRecovery.jsx).
 * A guided run stays until dismissed because it has no separate build history row.
 * When the answer is lost, the receipt on the server is looked up by that request until the
 * outcome is known (contracts/build-start-receipt.schema.json). Until then no second start is offered. Nothing is ever sent again
 * from here.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { failureWords } from './buildFailure.js';
import { newMark } from './newMark.js';
import { getWorkspaceId, wsFetch } from './wsFetch.js';

/** Reminders of starts in this tab. Identifiers only, never what was asked. */
export const REMINDER = 'compose.launch.check.v1.';
const LOOK_AGAIN_MS = 5000;
/** The outcome is not known, or the run is not over: no second start. */
const OPEN = new Set(['sending', 'checking', 'running', 'unavailable', 'unproven', 'unknown']);
const KNOWN = new Set(['running', 'unproven', 'unknown', 'ended', 'refused', 'interrupted']);

const nameOf = ({ workspace, request }) => REMINDER + JSON.stringify([workspace, request]);

// 1. The rows of this page

let rows = [];
const readers = new Set();
let timer = null;
/** Asked again from time to time. An interrupted run may go on (Resume) and come to its end. */
const mayChange = ({ state }) => state === 'interrupted' || (OPEN.has(state) && state !== 'sending');

function put(next) {
  rows = next;
  readers.forEach((tell) => tell());
  const waiting = readers.size > 0 && rows.some(mayChange);
  if (waiting && !timer) timer = setInterval(lookAgain, LOOK_AGAIN_MS);
  if (!waiting && timer) { clearInterval(timer); timer = null; }
}
const change = (request, more) => put(rows.map((row) => (row.request === request ? { ...row, ...more } : row)));
const lookAgain = () => rows.filter(mayChange).forEach((row) => look(row));

function remember(row) {
  const { workspace, request, code, mode, at } = row;
  try { sessionStorage.setItem(nameOf(row), JSON.stringify({ kind: 'build', workspace, request, code, mode, at })); } catch {
    console.warn('[compose] WARNING: this tab cannot keep the request of a start. After a reload it is not looked up.');
  }
}

/** Take the reminders of an earlier load of this tab. */
function recall() {
  const found = [];
  try {
    for (const name of Object.keys(sessionStorage)) {
      if (!name.startsWith(REMINDER)) continue;
      let row = null;
      try { row = JSON.parse(sessionStorage.getItem(name)); } catch { continue; } // one unreadable reminder hides no other
      if (row?.kind !== 'build' || !row.request || nameOf(row) !== name || row.workspace !== getWorkspaceId()) continue;
      if (!rows.some((known) => known.request === row.request)) found.push({ ...row, state: 'checking' });
    }
  } catch { /* no storage: the rows of this load stay */ }
  if (!found.length) return;
  put([...rows, ...found]);
  found.forEach((row) => look(row));
}

// 2. The life of one start

/** Note a start that is about to be sent. Returns its request. */
export function noteStart({ featureCode, mode = 'feature' }) {
  const row = { workspace: getWorkspaceId(), request: newMark(), code: featureCode ?? null, mode, at: new Date().toISOString(), state: 'sending' };
  remember(row);
  put([...rows, row]);
  return row.request;
}

/** It got a clear answer, or the person has read what became of it. */
export function forgetStart(request) {
  const row = rows.find((known) => known.request === request);
  if (!row) return;
  try { sessionStorage.removeItem(nameOf(row)); } catch { /* never kept */ }
  put(rows.filter((known) => known !== row));
}

/** Store only the request key across reloads. The server keeps the result. */
export function showGuidedResult(request, receipt) {
  change(request, { state: receipt.state, receipt });
}

/** The answer did not come. The start may be running. */
export function answerLost(request) {
  change(request, { state: 'checking', lost: true });
  const row = rows.find((known) => known.request === request);
  if (row) look(row);
}

/** A start was refused because of this earlier one. Keep it in sight until it has ended. */
export function noteFirst(first) {
  if (!first?.request || rows.some((row) => row.request === first.request)) return;
  const { request, code, mode, at, state } = first;
  const row = { workspace: getWorkspaceId(), request, code, mode, at, state: KNOWN.has(state) ? state : 'checking', receipt: first };
  remember(row);
  put([...rows, row]);
}

/** Ask for the receipt. Reads only. A late answer never overwrites a start that was cleared or belongs to another project. */
export async function look({ request, workspace }) {
  if (workspace !== getWorkspaceId()) return;
  let answer;
  try {
    const res = await wsFetch('/api/build/start-status?request=' + encodeURIComponent(request), {
      headers: workspace ? { 'X-Compose-Workspace-Id': workspace } : {}, signal: AbortSignal.timeout(15000),
    });
    if (res.ok) answer = await res.json();
  } catch { /* said on the page: it cannot be asked right now */ }
  // A slower miss must not overwrite a final answer from another lookup.
  const current = rows.find(row => row.request === request && row.workspace === workspace);
  if (!current || ['ended', 'refused'].includes(current.state)) return;
  change(request, matchesStart(current, answer)
    ? { state: answer.state, receipt: answer.receipt }
    : { state: 'unavailable' });
}

/** The lookup can arrive before the POST. A miss cannot clear a known receipt or prove a refusal. */
function matchesStart(row, answer) {
  if (!row.workspace || answer?.workspace !== row.workspace || answer.request !== row.request || !KNOWN.has(answer.state)) return false;
  const { state, receipt } = answer;
  if (state === 'unknown') return receipt === null && !row.receipt;
  // The server stores the first 200 characters of the trimmed code (lib/build-start-receipts.js).
  const code = typeof row.code === 'string' ? row.code.trim().slice(0, 200) || null : null;
  return receipt?.kind === 'build' && receipt.request === row.request && receipt.state === state &&
    receipt.mode === row.mode && receipt.code === code && typeof receipt.at === 'string' && Number.isFinite(Date.parse(receipt.at));
}

/** Only an unanswered request offers a way to abandon the lookup. A running build keeps its hold. */
export const canStopChecking = row => !row.receipt &&
  (row.state === 'unknown' || (row.mode !== 'all' && row.state === 'unavailable'));

/** The start that keeps this one from being offered, or undefined. */
export function blocking(list, { featureCode, mode }) {
  return list.find((row) => OPEN.has(row.state)
    && (mode === 'all' || mode === 'new' ? row.mode === mode : Boolean(featureCode) && row.code === featureCode));
}

const subscribe = (tell) => { readers.add(tell); put(rows); return () => { readers.delete(tell); put(rows); }; };
const snapshot = () => rows;

/** The starts of the current project that are not settled or not yet read, and what they keep from being started. */
export function useStartReceipts() {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  const workspace = getWorkspaceId();
  useEffect(() => { recall(); }, [workspace]);
  const own = all.filter((row) => row.workspace === workspace);
  return { rows: own, held: (args) => Boolean(blocking(own, args)) };
}

// 3. In words

const WHAT = { bug: 'The bug fix of', gsd: 'The GSD run of', plan: 'The plan run of' };
export const whatStarted = ({ mode, code }) => (mode === 'all' ? '“Build all”' : mode === 'new' ? 'The new project'
  : `${WHAT[mode] ?? 'The build of'} ${code}`);

const count = (list, word) => (list?.length ? `${list.length} ${word}` : null);
const STOPPED = new Set(['aborted', 'cancelled']);
function endWords({ outcome, reason, built, failed, skipped }) {
  const parts = [count(built, 'built'), count(failed, 'failed'), count(skipped, 'skipped')].filter(Boolean);
  const how = { complete: 'It has ended and is complete.', failed: 'It has ended and failed.', partial: 'It has ended.',
    review: 'The run ended. The item still needs review.',
    budget: 'The run paused at its budget limit. Check the budget before resuming.',
    stuck: 'The run paused because it stopped making progress. Review the last task before resuming.',
    aborted: 'It was stopped.', cancelled: 'It was stopped.', killed: 'It has ended. The work was turned down.' }[outcome]
    ?? 'It has ended. How it ended is not recorded.';
  // A batch summary names work, even when an ID looks like an error code (EVENT-1).
  const why = STOPPED.has(outcome) ? null : skipped?.length && typeof reason === 'string' && reason.startsWith('Skipped ')
    ? reason : failureWords(reason)?.text;
  return [how, parts.length ? parts.join(', ') + '.' : null, why].filter(Boolean).join(' ');
}

/** What the page says about one start. */
export function startWords(row, { withDetails = false } = {}) {
  const { state, lost, receipt, mode } = row;
  const missed = lost ? 'The answer to this start was lost. ' : '';
  const stop = ' To end the lookup, open “Check request details” and choose “Stop checking this request”. This leaves the build alone.';
  switch (state) {
    case 'sending': return 'Sent. The answer comes when the run has ended.';
    case 'checking': return missed + 'Looking up what became of it…';
    case 'running': return missed + 'It is running. A second start is not possible until it has ended.';
    case 'unproven': return missed + 'It cannot be told yet whether it is still running. A second start is not possible until that is known.';
    case 'unknown': return missed + (mode === 'all' ? 'No batch receipt yet.' : 'No receipt yet.') +
      ' The original request may still arrive. Compose will check again without starting a second ' + (mode === 'all' ? 'batch.' : 'build.') + stop;
    case 'interrupted': return missed + 'Compose was closed before this start came to its end. Nothing was started again by itself. You can start again.';
    case 'refused': return missed + 'It was not started. ' + (failureWords(receipt?.reason)?.text ?? 'No reason is recorded.');
    case 'ended': return missed + endWords(withDetails && receipt?.skippedReasons
      ? { ...receipt, reason: null } : receipt ?? {});
    default: return missed + 'Compose does not answer right now. A second start is not possible ' +
      (canStopChecking(row) ? 'while Compose keeps checking.' + stop : 'until it is known what became of this one.');
  }
}
export const settled = (row) => !OPEN.has(row.state);
