// Keep fleet quota, slot occupancy and the local launch queue separate.
import { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { useFleet, refreshFleet } from '../../../lib/fleetPoller.js';
import { useWorkspaceFleet } from '../../../overview/fleetReading.js';
import { useEfforts } from '../../first/useEfforts.js';
import { waveWidth, waveCapacity } from './waves.js';
import { model } from '../../../overview/model.js';
import { capacityFor, capacityLine, slotEvidence } from '../../../overview/initiativeAvailability.js';

export function useExecution(workspace, requested = 1) {
  const [state, set] = useState({});
  const [attempt, reload] = useState(0);
  const fleet = useWorkspaceFleet(useFleet(), workspace);
  const efforts = useEfforts();
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function read() {
      try {
        const res = await wsFetch('/api/roadmap/execution', {
          headers: { 'X-Compose-Workspace-Id': workspace },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        });
        const data = await res.json();
        if (!res.ok || data.workspace !== workspace || !Array.isArray(data.entries)) throw Error();
        if (!controller.signal.aborted) set(data);
      } catch {
        if (!controller.signal.aborted) set({ workspace, error: true });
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
  const { free } = slotEvidence({ ...data, slots }, now);
  const seats = efforts.error ? null : data.seats;
  const current = state.workspace === workspace ? state : null;
  const age = now - Date.parse(current?.at);
  const reading = age >= 0 && age < 120000 ? current : null;
  const width = waveWidth({ width: requested }, reading);
  const capacity = capacityFor(width, { ...data, slots, seats }, now);
  return {
    reading,
    loading: !current,
    free,
    limits: waveCapacity({ width: requested }, reading, free, capacity),
    capacity: capacityLine(capacity),
    seats,
    busy: free !== null ? data.agents : [],
    refresh: () => {
      reload((n) => n + 1);
      efforts.refresh();
      refreshFleet();
    },
  };
}
