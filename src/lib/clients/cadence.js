/**
 * cadence.js — Compose's DataClient for `@cadence/ui` (COMPOSE-CADENCE-TAB-1).
 *
 * Plain async methods over Compose's read-only `/api/cadence-ui/*` mount (server/cadence-ui-routes.js),
 * sent through wsFetch so the workspace id and remote-mode token ride along. The contract is
 * `cadence/ui/src/data-client.ts` (CONTRACT_VERSION 1): one GET per screen, the screens poll.
 */
import { wsFetch } from '../wsFetch.js';
import { sourceWords, sourceWordsAll } from '../sourceWords.js';

const BASE = '/api/cadence-ui';

async function getJson(path, options) {
  const res = await wsFetch(`${BASE}${path}`, { signal: options?.signal, headers: { accept: 'application/json', ...(options?.workspace ? { 'X-Compose-Workspace-Id': options.workspace } : {}) } });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    const said = body?.error?.message;
    if (res.status < 500 && said) throw new Error(said); // a refused question, in the server's own words
    sourceWords(`cadence ${path}: ${said ?? `HTTP ${res.status}`}`); // keeps the raw text in the console
    throw new Error('Cadence could not be read.');
  }
  const body = await res.json();
  if (body?.configured === false) throw Object.assign(new Error(body.reason), { absent: body.absent === true }); // no Cadence here: there is nothing to show, and that is never a 0
  return plain(body);
}

/** Cadence's raw source errors as sentences. `ownerQueueLost` is what `errors` said about the owner's queue by its prefix. */
function plain(body) {
  const lost = Array.isArray(body?.errors) && body.errors.length > 0;
  const rows = Array.isArray(body?.sessions) && body.sessions.some((s) => s?.error);
  if (!lost && !rows) return body;
  return {
    ...body,
    ...(lost ? { errors: sourceWordsAll(body.errors), ownerQueueLost: body.errors.some((e) => /^owner_queue:/.test(String(e))) } : {}),
    ...(rows ? { sessions: body.sessions.map((s) => (s?.error ? { ...s, error: sessionFault(s.error) } : s)) } : {}),
  };
}

function sessionFault(raw) {
  sourceWords(raw, 'session'); // keeps the raw text in the console
  return 'Some facts of this session could not be read.';
}

/**
 * The client for Cadence's own questions card. That card knows a lost queue only by the raw prefix in `errors` and would otherwise say
 * "No open questions.", so a lost queue is a failed read for it: it says so and keeps the last known questions.
 */
export function ownerAsksClient(client) {
  return {
    ...client,
    getAttention: async () => {
      const got = await client.getAttention();
      if (got?.ownerQueueLost) throw new Error(got.errors.find((e) => e.startsWith("The owner's queue")) ?? "The owner's queue could not be read.");
      return got;
    },
  };
}

/**
 * The client for Cadence's "Ready units" card. It prints `generatedAt`, the time of our reading, as the time of the check, so it gets
 * the time Cadence decided (`evaluatedAt`), and a check that is overdue or was never recorded is said (C9-G08-7).
 */
export function readyUnitsClient(client) {
  return {
    ...client,
    getBelt: async (...args) => {
      const belt = await client.getBelt(...args);
      if (belt?.evaluatedAt === undefined) return belt; // an older Cadence that does not say
      const due = Date.parse(belt.nextEvaluationAt ?? '');
      const note = !belt.evaluatedAt ? 'Cadence has no check of the queue recorded. The time below is when this list was read.'
        : due < Date.now() ? `Cadence's next check was due ${new Date(due).toLocaleString()} and has not been recorded yet. This list may be out of date.` : null;
      return { ...belt, ...(belt.evaluatedAt && { generatedAt: belt.evaluatedAt }), ...(note && { errors: [...(belt.errors ?? []), note] }) };
    },
  };
}

/** A query object as `?k=v&...` from every defined key (a later key needs no edit here); an undefined, null or empty value is left out. */
function queryString(query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function createCadenceDataClient() {
  return {
    getBelt: () => getJson('/belt'),
    getSeats: (options) => getJson('/seats', options),
    getChains: () => getJson('/chains'),
    getAttention: () => getJson('/attention'),
    getOutage: () => getJson('/outage'), // COMP-COCKPIT-NOTIFY-CHIP-1: outage_watch's state, for the header chip
    getLive: () => getJson('/live'), // cadence 93222be4 (CADENCE-UI-LIVE-1): the Live pane's lane rows
    getReview: () => getJson('/review'), // cadence be74428 (CADENCE-UI-REVIEW-GATE-1): attention screen's review strip
    // COMP-UI-LINKS-1: the Fleet room is built from Cadence parts; these are the handler's existing read routes (vitals is cadence 6bdfc58)
    getSessions: () => getJson('/sessions'),
    getJobs: () => getJson('/jobs'),
    getGates: () => getJson('/gates'),
    getVitals: () => getJson('/vitals'),
    getHistory: (query = {}) => getJson(`/history${queryString(query)}`), // cadence CADENCE-LANE-HISTORY-1: look back and one unit's history
    getDiary(query = {}) {
      return getJson(`/diary${queryString(query)}`);
    },
  };
}
