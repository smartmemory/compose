/**
 * fleetPoller.js — one shared poll of GET /api/fleet for every Fleet consumer on the page (COMP-COCKPIT-12).
 *
 * The Ops strip pills, the Sessions tab Fleet view and the mobile Status tab subscribe to the same loop, so
 * a page makes one request per interval however many consumers are mounted. The loop runs only while a
 * subscriber exists and pauses while the document is hidden; it fetches at once when the tab is shown
 * again. The server caches each reader on its own window, so polling faster than that buys nothing.
 */
import { useEffect, useState } from 'react';
import { wsFetch } from './wsFetch.js';
import { getPageProject, PAGE_PROJECT_CHANGED, PAGE_PROJECT_READY } from './pageProject.js';
import { INITIAL_SOURCE, newestSources, sourceFromBody, sourceFail } from './sourceState.js';

export const FLEET_POLL_MS = 15_000;
/** A fleet request still pending after this long is abandoned as a failure (COMP-COCKPIT-UNKNOWN-FU-1), well under the poll interval. */
export const FLEET_TIMEOUT_MS = 10_000;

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
  const ctrl = new AbortController();
  inflight = ctrl;
  let timer_;
  const deadline = new Promise((_, reject) => {
    timer_ = setTimeout(() => { ctrl.abort(); reject(new Error(`fleet request timed out after ${FLEET_TIMEOUT_MS / 1000}s`)); }, FLEET_TIMEOUT_MS);
  });
  try {
    // The race also covers a transport that ignores the abort signal: the loop must not hang on one request.
    const body = await Promise.race([
      (async () => {
        // We start the replacement read on the project event. Pin this one so
        // wsFetch does not retry the discarded request in the new workspace.
        const headers = project ? { 'X-Compose-Workspace-Id': project } : {};
        const res = await wsFetch('/api/fleet', { signal: ctrl.signal, headers });
        if (!res.ok) throw new Error(`fleet route ${res.status}`);
        return res.json();
      })(),
      deadline,
    ]);
    if (ctrl === inflight && project === getPageProject()) emit(sourceFromBody(newestSources(state.data, body)));
  } catch (error) {
    if (ctrl === inflight && project === getPageProject()) emit(sourceFail(state, error));
  } finally {
    clearTimeout(timer_);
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
