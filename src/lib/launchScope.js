/**
 * launchScope.js — client side of the Launch button for filed units and wave steps (COMP-LAUNCH-SCOPE-1).
 * The browser only names a target and echoes the plan hash it was shown; the server builds and runs the launcher command.
 * There is deliberately no way here to send a model, seat, owner quote or flag.
 */
import { wsFetch } from './wsFetch.js';

async function json(res) {
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

/** GET /api/launch/list -> `{entries, sources, readOnly}` or `{error}`. */
export async function fetchLaunchables(fetcher = wsFetch) {
  try {
    const { status, body } = await json(await fetcher('/api/launch/list'));
    if (status !== 200) return { error: body?.error ? String(body.error) : `list route answered ${status}` };
    return body;
  } catch (e) { return { error: `launch list unreachable: ${e?.message ?? e}` }; }
}

/** The target an entry names: the only thing the launch POST carries besides the plan hash. */
export const targetOf = (e) => (e.kind === 'wave' ? { kind: 'wave', wave: e.wave.wave, step: e.wave.step } : { kind: 'unit', id: e.id });

/** GET /api/launch/plan for an entry: `{words, argv, planHash}` or `{error}`. Starts nothing. */
export async function fetchPlan(entry, fetcher = wsFetch) {
  const t = targetOf(entry);
  const q = new URLSearchParams(t).toString();
  try {
    const { status, body } = await json(await fetcher(`/api/launch/plan?${q}`));
    if (status !== 200) return { error: body?.error ? String(body.error) : `plan route answered ${status}` };
    if (!body?.workspace || !body.feature || !body.request || !body.planHash || body.entry?.id !== entry.id)
      return { error: 'The launch preview is incomplete. Choose the unit again.' };
    return body;
  } catch (e) { return { error: `plan unreachable: ${e?.message ?? e}` }; }
}

/** POST /api/launch once: `{ok:true, job}` | `{ok:false, refusal:{reason}}` | `{ok:false, error}`. Never retried. */
export async function launchPlanned(entry, planHash, fetcher = wsFetch) {
  try {
    const { status, body } = await json(await fetcher('/api/launch', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...targetOf(entry), planHash }),
    }));
    if (body?.ok === true || body?.refusal) return body;
    return { ok: false, notSubmitted: body?.notSubmitted === true, error: body?.error ? String(body.error) : `launch route answered ${status}` };
  } catch (e) { return { ok: false, error: `launch route unreachable: ${e?.message ?? e}` }; }
}

/** Entries split for the list: launchable first, the rest counted and collapsed. */
export function groupEntries(entries = []) {
  const launchable = entries.filter((e) => e.launchable);
  const other = entries.filter((e) => !e.launchable);
  return { launchable, other };
}

/** One line naming the entry: `W / step: UNIT` for a wave step, else the unit id. */
export const entryName = (e) => (e.kind === 'wave' && e.wave?.step ? `${e.wave.wave} / ${e.wave.step}: ${e.id}` : e.id);

/** GET /api/launch/jobs -> the started jobs of this workspace `[{request, unit, at, state, end}]`, or null when they cannot be read. */
export async function fetchStartedJobs(fetcher = wsFetch) {
  try {
    const { status, body } = await json(await fetcher('/api/launch/jobs'));
    if (status === 200 && Array.isArray(body?.jobs)) return body.jobs;
    if (status !== 404) console.warn(`[launch] started jobs not read: ${status} ${body?.error ?? ''}`); // 404: a remote Compose starts no jobs
  } catch (e) { console.warn(`[launch] started jobs not read: ${e?.message ?? e}`); }
  return null;
}

/** POST /api/launch/give-up: a person looked, and this start does not run: `{state: 'gone', message}` or `{error}`. It starts nothing. */
export async function sayNotRunning(request, fetcher = wsFetch) {
  try {
    const { status, body } = await json(await fetcher('/api/launch/give-up', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }),
    }));
    if (status === 200 && body?.state) return body;
    console.warn(`[launch] give-up refused: ${status} ${body?.error ?? ''}`);
    return { error: body?.error ? String(body.error) : 'That was not accepted. Look at the job again, then try once more.' };
  } catch (e) {
    console.warn(`[launch] give-up not answered: ${e?.message ?? e}`);
    return { error: 'No answer came. Try again: saying it twice does no harm.' };
  }
}

/** POST /api/launch/stop for one start: `{state: 'stopped'|'ended', message}` or `{error}`. Asking twice is safe: the server answers the same. */
export async function stopStarted(request, fetcher = wsFetch) {
  try {
    const { status, body } = await json(await fetcher('/api/launch/stop', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }),
    }));
    if (status === 200 && body?.state) return body;
    console.warn(`[launch] stop refused: ${status} ${body?.error ?? ''}`);
    return { error: body?.error ? String(body.error) : 'The stop was not accepted. Look at the job again, then try once more.' };
  } catch (e) {
    console.warn(`[launch] stop not answered: ${e?.message ?? e}`);
    return { error: 'No answer came, so it is not known whether the job was stopped. Press Stop again: asking twice does no harm.' };
  }
}
