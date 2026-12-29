/**
 * fleetPoller.js — one shared poll of GET /api/fleet for every Fleet consumer on the page (COMP-COCKPIT-12).
 *
 * The Ops strip pills, the Sessions tab Fleet view and the mobile Status tab subscribe to the same loop, so
 * a page makes one request per interval however many consumers are mounted. The loop runs only while a
 * subscriber exists and pauses while the document is hidden; it fetches at once when the tab is shown
 * again. A slow first read sends progress while its readers work. Bound both silence and total duration.
 */
import { useEffect, useState } from 'react';
import { wsFetch } from './wsFetch.js';
import { boundedFleetResponse } from './fleetStream.js';
import { getPageProject, PAGE_PROJECT_CHANGED, PAGE_PROJECT_READY } from './pageProject.js';
import { mergeFleetReading, retainAnswers } from './fleetReading.js';
import { INITIAL_SOURCE, sourceFromBody, sourceFail } from './sourceState.js';

export const FLEET_POLL_MS = 15_000;
/** A fleet request silent for this long is abandoned as a failure (COMP-COCKPIT-UNKNOWN-FU-1), well under the poll interval. */
export const FLEET_TIMEOUT_MS = 10_000;

// The status reader has a 150 s limit. Allow its final error to reach the page,
// but do not let an endless stream of progress keep the shared poll locked.
export const FLEET_MAX_READ_MS = 160_000;

const subscribers = new Set();
let state = INITIAL_SOURCE;
let timer = null;
let inflight = null;
let project = null;

function emit(next) {
  state = next;
  for (const fn of subscribers) fn(state);
}

// Readiness includes the current project's start decisions. A previous
// project's delayed response must never replace a more recent switch.
function followProject() {
  if (project === getPageProject()) return;
  project = getPageProject();
  inflight?.abort();
  inflight = null;
  emit(INITIAL_SOURCE);
}

async function poll() {
  followProject();
  if (inflight) return;
  const previous = state; // Retain completed counts and the independently updated answers.
  const ctrl = new AbortController();
  inflight = ctrl;
  const current = () => ctrl === inflight && project === getPageProject() && !ctrl.signal.aborted;
  const progress = body => {
    if (!current()) return;
    if (!subscribers.size) {
      ctrl.abort();
      inflight = null;
      state = retainAnswers(previous, state.data);
      return;
    }
    const snapshot = mergeFleetReading(state.data, body);
    emit({ ...sourceFromBody(snapshot), loading: true });
  };
  try {
    // Pin this request so wsFetch cannot retry it in a workspace the page just opened.
    const headers = { Accept: 'application/x-ndjson' };
    if (project) headers['X-Compose-Workspace-Id'] = project;
    const request = wsFetch('/api/fleet', { signal: ctrl.signal, headers });
    const body = await boundedFleetResponse(request, ctrl, progress, FLEET_TIMEOUT_MS, FLEET_MAX_READ_MS);
    if (current()) emit(sourceFromBody(mergeFleetReading(state.data, body)));
  } catch (error) {
    ctrl.abort();
    if (ctrl === inflight && project === getPageProject()) emit(sourceFail(retainAnswers(previous, state.data), error));
  } finally {
    if (ctrl === inflight) inflight = null;
  }
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function schedule() {
  clearInterval(timer);
  timer = null;
  if (subscribers.size === 0 || hidden()) return;
  timer = setInterval(poll, FLEET_POLL_MS);
}

function onVisibility() {
  if (subscribers.size === 0) return;
  followProject();
  if (!hidden()) poll();
  schedule();
}

export function subscribeFleet(fn) {
  followProject();
  subscribers.add(fn);
  fn(state);
  if (subscribers.size === 1) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') {
      window.addEventListener(PAGE_PROJECT_CHANGED, onVisibility);
      window.addEventListener(PAGE_PROJECT_READY, onVisibility);
    }
    if (!hidden()) poll();
    schedule();
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) {
      clearInterval(timer);
      timer = null;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') {
        window.removeEventListener(PAGE_PROJECT_CHANGED, onVisibility);
        window.removeEventListener(PAGE_PROJECT_READY, onVisibility);
      }
    }
  };
}

/** COMP-OVERVIEW-1: read now (the Overview's Refresh and Retry). Resolves once the read settles; a read already in flight is not doubled. */
export function refreshFleet() {
  return poll();
}

/** Test seam: forget the last result (and any request still pending) so a fresh mount starts loading again. */
export function resetFleetPoller() {
  state = INITIAL_SOURCE;
  inflight?.abort();
  inflight = null;
  project = null;
}

/** React hook: the shared loop's source state, `{data, error, stale, fetchedAt, errorSince, loading}` (sourceState.js). */
export function useFleet() {
  const [snap, setSnap] = useState(() => project === getPageProject() ? state : INITIAL_SOURCE);
  useEffect(() => subscribeFleet(setSnap), []);
  return snap;
}
