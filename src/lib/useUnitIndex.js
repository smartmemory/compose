/**
 * useUnitIndex.js — the shared hook over GET /api/units/index (COMP-COCKPIT-UNIT-INDEX-1).
 *
 * Same shape as processPoller.js: one request per interval however many components call the hook (a module-level
 * subscriber set), the loop runs only while a subscriber exists and pauses while the document is hidden. The server
 * caches 20 s, so a start or an end shows within a minute (A08-Nb). `loading` stays true until the first response (or failure):
 * consumers must not draw a zero while it is true (RULE-FRESH).
 */
import { useEffect, useState } from 'react';
import { wsFetch } from './wsFetch.js';
import { INITIAL_SOURCE, olderReading, sourceFromBody, sourceFail } from './sourceState.js';

export const UNIT_INDEX_POLL_MS = 30_000;

const subscribers = new Set();
let state = { ...INITIAL_SOURCE, asOf: null };
let timer = null;
let inflight = null;
let project; // the project the last reading was asked for by a view about one project (undefined: never named)

function emit(next) {
  state = next;
  for (const fn of subscribers) fn(state);
}

function poll(after = null) {
  if (inflight) return inflight;
  const request = read(after).finally(() => {
    if (inflight === request) inflight = null;
  });
  inflight = request;
  return request;
}

async function read(after) {
  const askedFor = project;
  try {
    const res = await wsFetch('/api/units/index', after === null ? {} : {
      headers: { 'X-Compose-Visit-After': String(after) },
    });
    if (!res.ok) throw new Error(`unit index route ${res.status}`);
    const data = await res.json();
    if (askedFor !== project) return; // the project changed while this was read: its lanes are the other project's
    if (state.project === askedFor && olderReading(state.data?.reading, data.reading)) return; // a newer index is on the screen
    emit({ ...sourceFromBody(data), asOf: data.asOf ?? null, project: askedFor }); // ENVELOPE-1: a producer-reported fault is `partial`
  } catch (error) {
    if (askedFor !== project) return;
    emit({ ...sourceFail(state, error), asOf: state.asOf, project: state.project }); // the last good index stays, marked stale
  }
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function schedule() {
  clearInterval(timer);
  timer = null;
  if (subscribers.size === 0 || hidden()) return;
  timer = setInterval(poll, UNIT_INDEX_POLL_MS);
}

function onVisibility() {
  if (subscribers.size === 0) return;
  if (!hidden()) poll();
  schedule();
}

/**
 * `forProject` (the chosen project's id) is given by a view that shows one project's units: at another project the index
 * is read again, and `project` in the state says for which project `data` (its `projectLanes`) was read.
 */
export function subscribeUnitIndex(fn, forProject) {
  const changed = forProject !== undefined && forProject !== project;
  if (changed) {
    project = forProject;
    inflight = null;
  }
  subscribers.add(fn);
  fn(state);
  if (changed && subscribers.size > 1 && !hidden()) poll();
  if (subscribers.size === 1) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    if (!hidden()) poll();
    schedule();
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) {
      clearInterval(timer);
      timer = null;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    }
  };
}

/** Read again now (a Retry button); the shared loop and its in-flight guard are unchanged. COMP-PLAN-LOOK-1. */
export async function refreshUnitIndex(after = null) {
  if (!Number.isFinite(after)) return poll();
  // Join an initial subscriber read. Request a newer reading only if the
  // shared response still predates the visit. Never loop on a bad clock.
  if (inflight) await inflight;
  if (!(Date.parse(state.asOf) > after)) return poll(after);
}

/** Test seam: forget the last result so a fresh mount starts loading again. */
export function resetUnitIndex() {
  inflight = null;
  project = undefined;
  state = { ...INITIAL_SOURCE, asOf: null };
}

/** React hook: the shared loop's source state (sourceState.js) plus `asOf`, the index's own build time. */
export function useUnitIndex(forProject) {
  const [snap, setSnap] = useState(state);
  useEffect(() => subscribeUnitIndex(setSnap, forProject), [forProject]);
  return snap;
}
