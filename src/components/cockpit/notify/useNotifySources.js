/**
 * useNotifySources.js — COMP-COCKPIT-NOTIFY-CHIP-1: the chip and the banner share ONE read. sm_status comes from the shared
 * `useFleet()` loop. Cadence's outage, attention and review screens are polled here every 60 s, paused while the document is
 * hidden (the fleet poller's rule), by one loop however many components are mounted. No other fetch.
 * COMP-SUBAPP-ATTENTION-1: the host attention sink (`attentionSink`, fed by gatePublishers.js) is read too, by subscription:
 * its rows and unavailable labels go into `collect` beside Cadence's, so gates rank with them under the one rule.
 */
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { useFleet } from '../../../lib/fleetPoller.js';
import { createCadenceDataClient } from '../../../lib/clients/cadence.js';
import { collect, chipState } from './notifyLogic.js';
import { firstStatusRead } from '../../../lib/fleetReading.js';
import { smPanel } from '../fleetLogic.js';
import { releaseKeys } from './notifyState.js';
import { useNotifyState, releaseOnce } from './useNotifyState.js';
import { attentionSink } from '../subappHost.js';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { interruptedBuilds } from '../../vision/homeSectionsState.js';
import { trackComposeGates, startStratumGatePoller, markStratumUnknown } from './gatePublishers.js';

export const NOTIFY_POLL_MS = 60_000;

const idle = { outage: null, attention: null, review: null };
const subscribers = new Set();
let state = idle;
let timer = null;
let inflight = false;
let client = null;

const settle = (p) => p.then((value) => ({ value, error: null }), (e) => ({ value: null, error: String(e?.message ?? e), ...(e?.absent ? { absent: true } : {}) }));
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

async function poll() {
  if (inflight) return;
  inflight = true;
  try {
    client ??= createCadenceDataClient();
    const [outage, attention, review] = await Promise.all([settle(client.getOutage()), settle(client.getAttention()), settle(client.getReview())]);
    state = { outage, attention, review };
    for (const fn of subscribers) fn(state);
  } finally {
    inflight = false;
  }
}

function schedule() {
  clearInterval(timer);
  timer = null;
  if (subscribers.size === 0 || hidden()) return;
  timer = setInterval(poll, NOTIFY_POLL_MS);
}

function onVisibility() {
  if (subscribers.size === 0) return;
  if (!hidden()) poll();
  schedule();
}

export function subscribeCadence(fn) {
  subscribers.add(fn);
  fn(state);
  if (subscribers.size === 1) {
    document.addEventListener('visibilitychange', onVisibility);
    if (!hidden()) poll();
    schedule();
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) {
      clearInterval(timer);
      timer = null;
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };
}

/** Test seam: forget the last cadence result so a fresh mount starts loading again. */
export function resetNotifyPoller() {
  state = idle;
  client = null;
}

/**
 * `{loading, collected, cutOff, chip, notify}`; loading until the fleet loop and the cadence loop have each answered once.
 * NOTIFY-ACTIONS-1: `collect` runs over Compose's notify state (`useNotifyState`), so cleared rows sit in
 * `collected.cleared` and the chip counts open rows only; `collected.stateUnavailable` says the state could not be read.
 * Every mount also runs the release check: an ack or dismiss whose source answered without the row is released once.
 */
export function useNotifySources() {
  const { workspace } = useWorkspace();
  const { data: fleet, loading: fleetLoading, error: fleetError } = useFleet();
  const [cad, setCad] = useState(state);
  useEffect(() => subscribeCadence(setCad), []);
  const sink = useSyncExternalStore(attentionSink.subscribe, attentionSink.readState);
  const notify = useNotifyState();
  const cutOff = useVisionStore((s) => interruptedBuilds(s.activeBuild, s.otherBuilds).length);
  const loading = (fleetLoading && firstStatusRead(fleet)) || cad.outage === null;
  const out = useMemo(() => {
    const collected = { ...collect({ fleet, fleetError, outage: cad.outage, attention: cad.attention, review: cad.review, sink }, Date.now(), notify.state), stateUnavailable: notify.unavailable, workspace };
    const refreshing = !!fleet?.refreshing?.includes('sm_status');
    return { loading, refreshing, collected, cutOff, chip: chipState(collected, cutOff), notify };
  }, [fleet, fleetError, cad, sink, loading, notify, workspace, cutOff]);
  useEffect(() => {
    if (out.loading || fleetError || fleet?.pending || !notify.state) return;
    const keys = releaseKeys(out.collected, notify.state, smPanel(fleet, 'queue')?.value);
    if (keys.length) releaseOnce(keys, fleet);
  }, [out, notify.state, fleet, fleetError]);
  return out;
}

/** The server's active workspace id (`GET /api/workspace`, the read WorkspaceContext makes), for the Compose gate scope. */
export async function readActiveWorkspaceId() {
  const r = await fetch('/api/workspace');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json())?.id;
}

/**
 * COMP-SUBAPP-ATTENTION-FU-2: App's wiring of the two gate publishers into the attention sink, extracted so it is tested on
 * the mounted App (test/ui/attention-app-wiring.test.jsx).
 *   - Compose: `trackComposeGates` over the vision store, scoped to the workspace each socket serves.
 *   - Stratum: the poller runs only on `stratumAvail === 'yes'`; a built Stratum whose check is still `unknown` is published
 *     unavailable ("Alerts unknown", never "All clear"); `no` (stub build, or 404) is no source at all.
 */
export function useGatePublishers({ stratumAvail, stratumBuilt, store, createStratumClient, sink = attentionSink, readWorkspaceId = readActiveWorkspaceId, intervalMs = NOTIFY_POLL_MS }) {
  useEffect(() => trackComposeGates({ store, sink, readWorkspaceId }), [store, sink, readWorkspaceId]);
  // A workflow list includes private build attributions for the requesting page.
  // Retire the old reading before paint, including any reply still in flight.
  const { workspace } = useWorkspace();
  useLayoutEffect(() => {
    if (stratumAvail === 'yes') {
      markStratumUnknown(sink);
      return startStratumGatePoller({ client: createStratumClient(), sink, intervalMs });
    }
    if (stratumAvail === 'unknown' && stratumBuilt) return markStratumUnknown(sink);
    return undefined;
  }, [stratumAvail, stratumBuilt, sink, createStratumClient, intervalMs, workspace?.id, workspace?.root]);
}
