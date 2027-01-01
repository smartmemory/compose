/**
 * unit-record.js — the pure join behind `GET /api/units/<id>/record` (COMP-UNIT-RECORD-PANEL-1): one unit's record from
 * its stamp row, its land outcomes, its unit folder (brief / report / review / verdict files, job metas and exit files),
 * its wave step and the ledger lines naming it. Every field names its source and says "not recorded" rather than guess.
 * No IO here: `server/unit-record-routes.js` reads the sources and passes their text in.
 */

// 1. Checks ------------------------------------------------------------------------------------------------------------

import { JOB_END_WORDS } from './job-end-words.js';

export const UNIT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

/**
 * Ids never served whatever the folder holds. Private folders first: what one person asked for (whoever it is), and
 * anything with the word `cofounder` in its id, wherever it stands. Then an id that IS one of the names secrets are kept
 * under (`secrets`, `sealed`, `sm-deliver`, `keys`, `.env` / `x.env`). A unit that only mentions the word
 * (`EXAMPLE-SECRETS-VIEW-1`) is an ordinary unit and is served.
 */
export const DENIED_IDS = [/^gtm-[a-z0-9]+-asks/i, /cofounder/i, /^(secrets?|sealed|sm-deliver|\.?keys)$/i, /(^|\.)env$/i, /\.keys$/i];

/** `{ok: true}` or `{ok: false, status, why}`; a refused id is never used to build a path. */
export function checkUnitId(id) {
  if (typeof id !== 'string' || !UNIT_ID_RE.test(id)) return { ok: false, status: 400, why: 'unit id must match [A-Za-z0-9][A-Za-z0-9._-]*' };
  if (id.includes('..')) return { ok: false, status: 400, why: 'unit id must not contain ..' };
  if (DENIED_IDS.some((re) => re.test(id))) return { ok: false, status: 403, why: 'This unit is private or sealed, so its papers are not shown here.' };
  return { ok: true };
}

/** The unit-folder files the record shows and the viewer opens: markdown records only, never logs, metas or env files. */
export const FILE_RE = /^(brief|report|review|verdict|real-use-notes)([-._][A-Za-z0-9._-]*)?\.md$/;
export const TEXT_CAP_BYTES = 256 * 1024;

export function fileKind(name) {
  const m = typeof name === 'string' && FILE_RE.exec(name);
  if (!m || name.includes('..') || DENIED_IDS.some((re) => re.test(name.slice(0, -3)))) return null;
  return m[1] === 'real-use-notes' ? 'notes' : m[1];
}

// 2. Source parsers ----------------------------------------------------------------------------------------------------

/** The last line starting `VERDICT:` (trimmed to 300 chars), or null. */
export function verdictLine(text) {
  const lines = String(text ?? '').split('\n').filter((l) => /^VERDICT:/.test(l.trim()));
  return lines.length ? lines[lines.length - 1].trim().slice(0, 300) : null;
}

/** `land-time.tsv` text -> `[{when, unit, repo, outcome}]` by its header; a row missing a column is skipped. */
export function parseLandTsv(text) {
  const [head, ...lines] = String(text ?? '').split('\n');
  const cols = (head ?? '').split('\t');
  const at = (name) => cols.indexOf(name);
  const [w, u, r, o] = ['when', 'unit', 'repo', 'outcome'].map(at);
  if ([w, u, r, o].some((i) => i < 0)) return [];
  return lines.map((l) => l.split('\t')).filter((c) => c[w] && c[u] && c[r] && c[o])
    .map((c) => ({ when: c[w], unit: c[u], repo: c[r], outcome: c[o].trim() }));
}

/** `brief.md` text -> the `wave: <ID>` it declares (a checked id), or null. */
export function waveOf(briefText) {
  const m = /^wave:\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*$/m.exec(String(briefText ?? ''));
  return m && checkUnitId(m[1]).ok ? m[1] : null;
}

/** A parsed wave flow -> `{step, after}` for the step that builds `id`, or null. */
export function waveStepOf(doc, id) {
  const flows = doc?.flows && typeof doc.flows === 'object' ? Object.values(doc.flows) : [];
  for (const f of flows) {
    for (const s of Array.isArray(f?.steps) ? f.steps : []) {
      if (typeof s?.do === 'string' && new RegExp(`\\bunit=${escapeRe(id)}(\\s|$)`).test(s.do)) {
        return { step: String(s.id), after: Array.isArray(s.after) ? s.after.map(String) : [] };
      }
    }
  }
  return null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ms = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };
/** land-time.tsv `when` is local wall time with no offset (written by the land tool on this Mac). */
const landMs = (when) => ms(when);

/** The job metas and exit files of a unit folder -> jobs newest first. `exits[label]`, or `exit` on the meta, is the `.exit` text. */
export function jobsOf(metas, exits = {}) {
  return metas.filter((m) => m && typeof m.label === 'string').map((m) => {
    const [code, at] = String(m.exit ?? exits[m.label] ?? '').trim().split(/\s+/);
    const ended = code !== undefined && code !== '';
    return {
      label: m.label, session: m.session ?? null, startedAt: ms(m.started) ?? (m.started_ts ? Number(m.started_ts) * 1000 : null),
      endedAt: ended ? (at ? Number(at) * 1000 : null) : m.lostAt ?? null, status: code === 'stopped' ? JOB_END_WORDS.stopped : ended ? `ended ${code}` : m.lostAt ? JOB_END_WORDS.lost : (m.state ?? 'state not recorded'),
      exitFrom: ended ? 'exit file' : m.lostAt ? 'program list' : 'job meta', workKind: m.work_kind ?? null,
      cadenceListed: m.cadence_list && typeof m.cadence_list === 'object' ? m.cadence_list.listed ?? null : null,
    };
  }).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

// 3. Fields ------------------------------------------------------------------------------------------------------------

const STUCK_STATES = new Set(['held', 'parked', 'blocked', 'retired', 'closed', 'superseded', 'folded', 'cancelled', 'killed']);
const REASON_FIELDS = ['held_reason', 'held', 'parked_reason', 'blocked_on', 'closed_reason', 'retired_reason', 'folded_into', 'decision', 'status_note'];
/** When a lane state began: the stamp that starts it. A state not listed has no start stamp. */
const STATE_START = {
  filed: 'filed_at', planned: 'filed_at', ready: 'ready_at', authoring: 'dispatched_at', review: 'author_done_at',
  fix: 'review_done_at', fixing: 'review_done_at', landed: 'landed_at', parked: 'parked_at', retired: 'retired_at', held: 'held_at',
};

/** States in which nothing the unit was launched behind can hold it any more. */
const OVER_STATES = new Set(['landed', 'retired', 'closed', 'superseded', 'folded', 'cancelled', 'killed']);

const openOwnerWait = (row) => (Array.isArray(row?.owner_waits) ? row.owner_waits.find((w) => w && w.start && !w.end) : undefined);
const stateOf = (row) => (row ? String(row.state ?? row.stage ?? '') || null : null);

/** The unit's newest refusal per repo that no later landing on that repo cleared, newest first. */
export function openRefusals(landRows, landedAtMs = null) {
  const last = new Map();
  for (const r of landRows) last.set(r.repo, r);
  return [...last.values()].filter((r) => r.outcome.startsWith('refused'))
    .filter((r) => landedAtMs == null || (landMs(r.when) ?? 0) > landedAtMs)
    .sort((a, b) => (landMs(b.when) ?? 0) - (landMs(a.when) ?? 0));
}

/** Lane states that still wait to be taken up (the same ones Day counts as not started, without `blocked`). */
const WAITING_STATES = new Set([null, 'queue', 'queued', 'ready', 'filed', 'planned']);
const STARTED_FIELDS = ['dispatched_at', 'author_done_at', 'review_done_at', 'gate_done_at', 'landed_at', 'deployed_at', 'deploys'];

/** A row with no sign that anybody took the work up: no start stamp, no job, no report or review. */
const notStarted = (row, state, worked) => Boolean(row) && !worked && WAITING_STATES.has(state) && !STARTED_FIELDS.some((f) => row[f]);

export function whyOf({ row, landRows = [], worked = false }) {
  const state = stateOf(row);
  const refused = openRefusals(landRows, ms(row?.landed_at));
  if (refused.length) {
    const r = refused[0];
    return { text: `land refused on ${r.repo}: ${r.outcome.replace(/^refused:?/, '') || 'no reason recorded'}`, since: landMs(r.when), source: 'land outcomes', step: state };
  }
  const wait = openOwnerWait(row);
  if (wait) return { text: `waits on the owner${wait.why ? `: ${wait.why}` : ''}`, since: ms(wait.start), source: 'stamp owner_waits', step: state };
  const sinceField = STATE_START[state];
  const since = sinceField ? ms(row?.[sinceField]) : null;
  if (row && (STUCK_STATES.has(state) || row.held)) {
    const f = REASON_FIELDS.find((k) => typeof row[k] === 'string' && row[k].trim());
    if (f) return { text: `${state ?? 'held'}: ${f.replace(/_/g, ' ')} ${row[f].trim().slice(0, 400)}`, since, source: `stamp ${f}`, step: state };
  }
  if (state === 'landed') return { text: 'landed: nothing holds it', since, source: 'stamp', step: state };
  return { text: notStarted(row, state, worked) ? 'not started yet' : 'no reason recorded', since, source: null, step: state };
}

/**
 * The units a row's `depends_on` names that have not landed: a list or a comma string, an entry may carry its lane
 * (`desk:NOTE-1`), as Cadence reads it. `stateOfUnit(id)` answers a state, or null for an id no lane has filed.
 */
function unlandedPrerequisites(row, stateOfUnit) {
  const named = row?.depends_on;
  if (named === undefined || named === null || named === '') return [];
  const source = 'lane list';
  const ids = (Array.isArray(named) ? named : String(named).split(','))
    .map((v) => (typeof v === 'string' ? v.trim().split(':').pop().trim() : v)).filter((v) => v !== '');
  if (ids.some((id) => checkUnitId(id).status === 400)) return [{ what: 'work items whose list cannot be read', since: null, source }];
  return [...new Set(ids)].map((id) => ({ id, state: stateOfUnit(id) ?? 'not filed' }))
    .filter(({ state }) => state !== 'landed')
    .map(({ id, state }) => ({ what: `${checkUnitId(id).ok ? id : 'a private work item'} (${state.replace(/_/g, ' ')})`, since: null, source }));
}

export function waitsOnOf({ row, wave, jobs = [], stateOfUnit = null }) {
  const out = [];
  const wait = openOwnerWait(row);
  if (wait) out.push({ what: 'the owner', since: ms(wait.start), source: 'stamp owner_waits' });
  if (typeof row?.blocked_on === 'string' && row.blocked_on.trim()) out.push({ what: row.blocked_on.trim(), since: null, source: 'stamp blocked_on' });
  if (OVER_STATES.has(stateOf(row))) return out;
  if (stateOfUnit) out.push(...unlandedPrerequisites(row, stateOfUnit));
  const before = (wave?.after ?? []).filter((s) => !wave.done?.includes(s));
  if (wave?.step && before.length) out.push({ what: `wave ${wave.wave} step${before.length > 1 ? 's' : ''} ${before.join(', ')} (before ${wave.step})`, since: null, source: 'wave file' });
  const newest = jobs[0];
  if (newest && newest.cadenceListed === false) out.push({ what: 'the Cadence list refresh (not listed at launch)', since: newest.startedAt, source: `job ${newest.label}` });
  if (newest && newest.exitFrom === 'job meta' && /^(waiting|queued)$/.test(newest.status)) out.push({ what: 'a seat', since: newest.startedAt, source: `job ${newest.label}` });
  return out;
}

/** `files` = `[{name, kind, mtimeMs, verdict}]` -> the newest review and report that carry a VERDICT line. */
export function verdictsOf(files) {
  const newest = (kind) => {
    const all = files.filter((f) => f.kind === kind).sort((a, b) => b.mtimeMs - a.mtimeMs);
    const hit = all.find((f) => f.verdict);
    return { count: all.length, line: hit?.verdict ?? null, file: hit?.name ?? null, withoutVerdict: all.filter((f) => !f.verdict).map((f) => f.name) };
  };
  return { review: newest('review'), report: newest('report'), verdict: newest('verdict') };
}

// 4. Events ------------------------------------------------------------------------------------------------------------

export const EVENTS_N = 8;

function stampEvents(row) {
  if (!row) return [];
  const out = Object.entries(row).filter(([k, v]) => k.endsWith('_at') && ms(v) != null)
    .map(([k, v]) => ({ t: ms(v), what: k.slice(0, -3).replace(/_/g, ' '), source: 'stamp' }));
  for (const w of Array.isArray(row.owner_waits) ? row.owner_waits : []) {
    if (ms(w?.start) != null) out.push({ t: ms(w.start), what: 'owner wait began', source: 'stamp' });
    if (ms(w?.end) != null) out.push({ t: ms(w.end), what: 'owner wait ended', source: 'stamp' });
  }
  return out;
}

const landEvents = (rows) => rows.filter((r) => landMs(r.when) != null).map((r) => ({
  t: landMs(r.when), source: 'land',
  what: r.outcome === 'landed' ? `landed on ${r.repo}` : `land ${r.outcome.startsWith('refused') ? 'refused' : r.outcome} on ${r.repo}${r.outcome.includes(':') ? `: ${r.outcome.split(':').slice(1).join(':')}` : ''}`,
}));

const jobEvents = (jobs) => jobs.flatMap((j) => [
  ...(j.startedAt ? [{ t: j.startedAt, what: `job ${j.label} started${j.workKind ? ` (${j.workKind})` : ''}`, source: 'job' }] : []),
  ...(j.endedAt ? [{ t: j.endedAt, what: `job ${j.label} ${j.status}`, source: 'job' }] : []),
]);

const ledgerEvents = (entries) => entries.filter((e) => Number.isFinite(e.ts))
  .map((e) => ({ t: e.ts, what: `${e.who ? `${e.who}: ` : ''}${String(e.body ?? '').slice(0, 220)}`, source: 'ledger', ref: `ledger.md:${e.line}` }));

/** The ledger entries naming `id` as a whole id (`X-1` does not match `X-10` or `X-1b`). */
export function ledgerEntriesFor(entries, id) {
  const re = new RegExp(`(^|[^A-Za-z0-9_-])${escapeRe(id)}(?![A-Za-z0-9_-])`);
  return entries.filter((e) => typeof e.raw === 'string' && e.raw.includes(id) && re.test(e.raw));
}

export function eventsOf({ row, landRows, jobs, ledger }, n = EVENTS_N) {
  return [...stampEvents(row), ...landEvents(landRows), ...jobEvents(jobs), ...ledgerEvents(ledger)]
    .sort((a, b) => b.t - a.t).slice(0, n);
}

// 5. The record --------------------------------------------------------------------------------------------------------

/**
 * `row` the stamp row or null, `lane` its lane, `landRows` this unit's land-time rows, `files` the folder's record files
 * `[{name, kind, size, mtimeMs, verdict}]`, `jobMetas`/`exits` its job files, `wave` `{wave, step, after, run, done}` (`run` = its Stratum run, null before the start; `done` = its finished steps) or null,
 * `filed` the lane of every entry when the id is filed more than once (then `row` and `lane` are null: no entry is guessed), else null,
 * `chosen` the lane the reader selected and `chosenRow` its entry (only its blocker is shown), `otherLane` see blockerOfLane,
 * `ledger` this unit's ledger entries, `sources` `{name: 'ok' | 'unreadable (...)' | 'not found'}`.
 */
/**
 * An id filed in two lanes has one blocker per lane (019): only the chosen lane's row is read for it. Wave, job and land
 * rows name no lane, so they hold nothing here, and with no lane to tell the record says so.
 */
function blockerOfLane({ filed, chosen, chosenRow, otherLane, wave, jobs, stateOfUnit, worked }) {
  const unknown = (why, waits) => ({ why: { text: why, since: null, source: null, step: null }, waitsOn: [], waitsUnknown: waits });
  if (otherLane) {
    const words = `these stamps file this work in lane ${otherLane}, not in lane ${chosen}`;
    return unknown(`reason not shown, because ${words}`, `not known, ${words}`);
  }
  if (!chosenRow) {
    const lanes = [...new Set(filed)];
    const twice = `this work is filed ${filed.length} times ${lanes.length === 1 ? `in ${lanes[0]}` : `(${lanes.join(', ')})`}`;
    if (lanes.length === 1 && chosen === lanes[0]) return unknown(`reason not shown, because ${twice}`, `not known, ${twice}`);
    const which = chosen ? `lane ${chosen} does not name one of them` : 'which lane was chosen is not known';
    return unknown(`reason not shown, because ${twice} and ${which}`, `not known, ${twice} and ${which}`);
  }
  const shared = waitsOnOf({ row: null, wave, jobs }).length > 0;
  return {
    why: whyOf({ row: chosenRow, worked }),
    waitsOn: waitsOnOf({ row: chosenRow, wave: null, stateOfUnit }),
    waitsLane: chosen,
    ...(shared ? { waitsNote: 'a wait in its job or wave files is not shown, because they name no lane' } : {}),
  };
}

export function buildUnitRecord({ id, row = null, lane = null, filed = null, chosen = null, chosenRow = null, otherLane = null, landRows = [], files = [], jobMetas = [], exits = {}, wave = null, ledger = [], sources = {}, stampLanes = null, stateOfUnit = null, now = Date.now() }) {
  const jobs = jobsOf(jobMetas, exits);
  const worked = jobs.length > 0 || files.some((f) => f.kind !== 'brief');
  return {
    id, asOf: new Date(now).toISOString(),
    lane, title: typeof row?.title === 'string' ? row.title : null, step: stateOf(row), stampRow: row != null,
    ...(filed ? { filed } : {}),
    ...(filed || otherLane
      ? blockerOfLane({ filed, chosen, chosenRow, otherLane, wave, jobs, stateOfUnit, worked })
      : { why: whyOf({ row, landRows, worked }), waitsOn: waitsOnOf({ row, wave, jobs, stateOfUnit }) }),
    verdicts: verdictsOf(files),
    events: eventsOf({ row, landRows, jobs, ledger }),
    job: jobs[0] ?? null, jobCount: jobs.length,
    wave: wave && { wave: wave.wave, step: wave.step, after: wave.after, run: wave.run },
    files: files.map(({ name, kind, size, revision, mtimeMs, attempts, unavailable }) => ({
      name, kind, size,
      ...(revision ? { revision, mtimeMs, attempts } : {}),
      ...(unavailable ? { unavailable } : {}),
    })),
    sources,
    ...(stampLanes?.length ? { stampLanes } : {}),
  };
}
