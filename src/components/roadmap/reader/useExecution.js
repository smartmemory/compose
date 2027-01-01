// Keep fleet quota, slot occupancy and the local launch queue separate.
import { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { useFleet, refreshFleet } from '../../../lib/fleetPoller.js';
import { useWorkspaceFleet } from '../../../overview/fleetReading.js';
import { useEfforts } from '../../first/useEfforts.js';
import { waveWidth } from './waves.js';
import { model } from '../../../overview/model.js';
import { slotFacts } from '../../../overview/initiativeAvailability.js';

const CHECK_AGE = 120000;

// Retain the time for explaining a stale reading, never its capacity or offers.
export function launchEvidence(current, now = Date.now()) {
  const age = now - Date.parse(current?.at);
  const reading = !current?.stale && age >= 0 && age < CHECK_AGE ? current : null;
  return { reading, checks: { at: current?.at, stale: Number.isFinite(age) && !reading } };
}

export function useExecution(workspace, requested = 1) {
  const [state, set] = useState({});
  const [attempt, reload] = useState(0);
  const fleet = useWorkspaceFleet(useFleet(), workspace);
  const efforts = useEfforts();
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function read() {
      let refused = false;
      try {
        const res = await wsFetch('/api/roadmap/execution', {
          headers: { 'X-Compose-Workspace-Id': workspace },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        });
        refused = res.status === 401 || res.status === 403;
        const data = await res.json();
        if (data?.workspace && data.workspace !== workspace) refused = true;
        if (!res.ok || data.workspace !== workspace || !Array.isArray(data.entries)) throw Error();
        if (!controller.signal.aborted) set(data);
      } catch {
        if (!controller.signal.aborted) set({ workspace, error: true, refused });
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 60000);
    }
    read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [workspace, attempt]);
  const data = model(workspace, efforts.data ?? {}, fleet.data, fleet);
  const slots = fleet.data?.sources?.stratum?.value?.slots;
  const now = Date.now();
  const seats = efforts.error ? null : data.seats;
  const current = state.workspace === workspace ? state : null;
  const { reading, checks } = launchEvidence(current, now);
  // Expire a reading even when the next refresh is still waiting for a response.
  useEffect(() => {
    if (!reading) return;
    const expires = Date.parse(reading.at) + CHECK_AGE;
    const timer = setTimeout(() => set(last => last === reading ? { ...last, stale: true } : last), expires - Date.now());
    return () => clearTimeout(timer);
  }, [reading]);
  const facts = slotFacts({ ...data, slots, seats }, now);
  return {
    reading,
    refused: current?.refused === true,
    times: data.times,
    checks,
    loading: !current,
    free: facts.free,
    slots: facts,
    planned: waveWidth({ width: requested }, reading),
    seats,
    busy: facts.free !== null ? data.agents : [],
    refresh: () => {
      reload((n) => n + 1);
      efforts.refresh();
      refreshFleet();
    },
  };
}
