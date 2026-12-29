// Keep source clocks independent. Queue and notification records are reread even
// during a slow status refresh, so an answered question must not reappear.
import { newestSources } from './sourceState.js';

export function mergeFleetReading(previous, incoming) {
  if (!previous?.sources || !incoming?.sources) return incoming;
  const sources = { ...newestSources(previous, incoming).sources };
  const refreshing = [];
  for (const [key, source] of Object.entries(incoming.sources)) {
    const old = previous.sources[key];
    if (source?.pending && old && !old.pending && !old.error && old.value != null) {
      sources[key] = old;
      refreshing.push(key);
    }
  }
  const queue = incoming.sources.sm_status?.value?.queue;
  const status = sources.sm_status;
  if (queue && status?.value && status !== incoming.sources.sm_status) {
    sources.sm_status = { ...status, value: { ...status.value, queue } };
  }
  return { ...incoming, sources, ...(refreshing.length ? { refreshing } : {}) };
}

// Each progress frame includes a separate queue and notification reading.
// If the connection breaks, retain those updates alongside the last complete
// Fleet snapshot. A partial first load still cannot supply a complete reading.
export function retainAnswers(previous, progress) {
  if (!previous?.data?.sources || !progress?.pending) return previous;
  const { sources } = previous.data;
  const status = sources.sm_status;
  const queue = progress.sources?.sm_status?.value?.queue;
  const data = { ...previous.data };
  if (status?.value && Array.isArray(queue?.value) && !queue.error) {
    data.sources = { ...sources, sm_status: { ...status, value: { ...status.value, queue } } };
  }
  if (progress.notify?.entries && !progress.notify.error) {
    // Compare later POSTs against the notification read, not the older status.
    data.notify = { ...progress.notify, generated: progress.generated };
  }
  return { ...previous, data };
}

// Loading means no usable reading yet. A refresh leaves the existing reading visible.
export const firstFleetRead = data => !data || Object.values(data.sources ?? {}).some(source => source?.pending);
export const firstStatusRead = data => !data || Boolean(data.sources?.sm_status?.pending);
