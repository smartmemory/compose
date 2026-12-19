// Keep fleet quota, slot occupancy and the local launch queue separate.
import { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { useFleet, refreshFleet } from '../../../lib/fleetPoller.js';
import { useWorkspaceFleet } from '../../../overview/fleetReading.js';
import { useEfforts } from '../../first/useEfforts.js';
import { model } from '../../../overview/model.js';
import { capacityFor, capacityLine, CURRENT_MS } from '../../../overview/initiativeAvailability.js';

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
  const time = data.times.slots;
  const hasSlots =
    !time.error &&
    !time.stale &&
    !fleet.stale &&
    Math.abs(Date.now() - time.at) < CURRENT_MS &&
    data.active === data.agents?.length &&
    Number.isInteger(data.max) &&
    data.max >= data.active;
  const free = hasSlots ? data.max - data.active : null;
  const slots = fleet.data?.sources?.stratum?.value?.slots;
  const seats = efforts.error ? null : data.seats;
  const capacity = capacityFor(requested, { ...data, slots, seats });
  const current = state.workspace === workspace ? state : null;
  const reading = current && Math.abs(Date.now() - Date.parse(current.at)) < 120000 ? current : null;
  return {
    reading,
    loading: !current,
    free,
    capacity: capacityLine(capacity),
    seats,
    busy: hasSlots ? data.agents : [],
    refresh: () => {
      reload((n) => n + 1);
      efforts.refresh();
      refreshFleet();
    },
  };
}
