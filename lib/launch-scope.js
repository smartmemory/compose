/**
 * launch-scope.js — the pure half of the Launch button for filed units and wave steps (COMP-LAUNCH-SCOPE-1).
 *
 * Compose adds NO launch path of its own: the server runs the ops launcher (`detach_job.py run`, or `wave_plan.py launch` for a
 * wave step) as a subprocess with an argument list this file builds. Every value in that list comes from the server's own reads
 * (the stamp row, the unit's brief header, the wave file and the Stratum run), never from the browser: the browser names a target
 * (`{kind:'unit', id}` or `{kind:'wave', wave, step}`) and a plan hash, nothing else. No gate is decided here; the launcher's
 * gates decide, and their refusal is passed through verbatim. No IO in this file: `server/launch-scope-routes.js` reads and runs.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { checkUnitId, waveOf, waveStepOf } from './unit-record.js';

// 1. Constants ---------------------------------------------------------------------------------------------------------

/** The only two scripts Compose may run, and the subcommand of each. */
export const LAUNCHERS = Object.freeze({
  unit: Object.freeze({ script: 'detach_job.py', sub: 'run' }),
  wave: Object.freeze({ script: 'wave_plan.py', sub: 'launch' }),
});

/**
 * Flags that pass or widen a gate, pick spend or a host, or are set by wave_plan itself. They are never in an argument list built
 * here; `assertSafeArgv` refuses a list holding one, so a later edit that adds one fails loudly instead of launching.
 */
export const FORBIDDEN_FLAGS = Object.freeze([
  '--owner-said-now', '--owner-word', '--owner-gap', '--wave-proof', '--billing', '--est-usd', '--job-cap-usd', '--credit-pot',
  '--host', '--for', '--keep-report', '--report-mismatch-ok', '--mcp', '--compact-window', '--priority', '--plan-step',
]);

/** detach_job.py's --work-kind choices (its argparse list, 2026-12-03). */
export const WORK_KINDS = Object.freeze(['author', 'fix-round', 'review', 'diagnose', 'land', 'doc', 'spike', 'other']);
export const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
export const ENGINES = Object.freeze(['claude', 'codex']);
const MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,39}$/i;
const LANE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const STEP_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const LABEL_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const ARG_BAD_RE = /[\0\n\r]/;

// 2. Brief header ------------------------------------------------------------------------------------------------------

/**
 * The brief's own launch lines, read from its header (the lines before the first `## ` heading): `model:`, `work-kind:`,
 * `engine:`, `effort:`, `wave:` and the `# ` title. A value outside its allowed set is reported, never used.
 * @returns {{title, model, workKind, engine, effort, wave, problems: string[]}}
 */
export function briefHeader(text) {
  const lines = String(text ?? '').split('\n');
  const end = lines.findIndex((l) => l.startsWith('## '));
  const head = (end < 0 ? lines : lines.slice(0, end)).slice(0, 80);
  const val = (key) => {
    const l = head.find((x) => x.startsWith(`${key}:`));
    return l === undefined ? null : l.slice(key.length + 1).trim();
  };
  const problems = [];
  const pick = (key, ok, label) => {
    const v = val(key);
    if (v === null || v === '') return null;
    if (ok(v)) return v;
    problems.push(`the brief's ${label} line (${v.slice(0, 40)}) is not one the launcher takes`);
    return null;
  };
  const titleLine = head.find((l) => l.startsWith('# '));
  return {
    title: titleLine ? titleLine.slice(2).trim().slice(0, 200) : null,
    model: pick('model', (v) => MODEL_RE.test(v), '`model:`'),
    workKind: pick('work-kind', (v) => WORK_KINDS.includes(v), '`work-kind:`'),
    engine: pick('engine', (v) => ENGINES.includes(v), '`engine:`'),
    effort: pick('effort', (v) => EFFORTS.includes(v), '`effort:`'),
    wave: waveOf(head.join('\n')),
    problems,
  };
}

/** The engine: the brief's `engine:` line, else codex for a `gpt-*` model, else claude. */
export const engineFor = (h) => h.engine ?? (/^gpt-/i.test(h.model ?? '') ? 'codex' : 'claude');

/** Job label in the lane leads' shape: `comp-launch-scope-1` + `opus` -> `comp-launch-scope-opus`. */
export function labelFor(id, model) {
  const base = id.toLowerCase().replace(/-\d+$/, '').replace(/[^a-z0-9._-]/g, '-').slice(0, 60);
  const m = String(model).toLowerCase().split(/[.]/)[0].replace(/[^a-z0-9-]/g, '').slice(0, 18);
  return `${base}-${m}`;
}

/** A new try gets its own job label, never one that already has a record. */
function retryLabel(label, attempt, priorJobs) {
  if (!attempt) return label;
  let n = attempt.tries + 1;
  while (priorJobs.includes(`${label}-try${n}`)) n += 1;
  return `${label}-try${n}`;
}

// 3. Wave step state ---------------------------------------------------------------------------------------------------

/** A word as a terminal reads it: quoted only when it has to be. */
const shellWord = (word) => (/^[\w@%+=:,./-]+$/.test(word) ? String(word) : `'${String(word).replaceAll("'", `'\\''`)}'`);
/** The launcher's wave command with its real path: it is no program of its own, so its bare name is not found in a terminal. */
export const wavePlanCommand = ({ python, scriptsDir }) => `${shellWord(python)} ${shellWord(`${scriptsDir}/wave_plan.py`)}`;

/** What frees a taken step whose job is over: only the launcher's own command does, with its result or with the reason why there is none. */
export function giveBackStep(wave, step, { command = 'wave_plan.py', end } = {}) {
  const done = `${command} done ${shellWord(wave)} --step ${shellWord(step)}`;
  return end === 'ended'
    ? `the step stays taken until its result is taken over, which this does in the terminal: ${done} --sha "<sha>". If it brought no result, use --failed "<reason>" in place of --sha.`
    : `the step stays taken until this runs in the terminal: ${done} --failed "<reason>". Then it can be started again.`;
}

/**
 * One step's state from Stratum's own run file and wave_plan's claims file (read-only; the launcher re-checks at launch).
 * @returns {{state: 'not-started'|'ready'|'claimed'|'running'|'done'|'failed'|'unknown', choosable: boolean, why: string}}
 */
export function waveStepState({ claims, run, step, command }) {
  if (!claims || !claims.run_id) return { state: 'not-started', choosable: false, why: 'wave not started (run `wave_plan.py start` at the CLI)' };
  if (!run) return { state: 'unknown', choosable: false, why: `Stratum run ${String(claims.run_id).slice(0, 40)} not readable` };
  const st = run.steps?.[step] ?? {};
  // A claim is for one hand-out of the step: once Stratum hands it out anew, the old claim holds nothing (wave_plan.py claim_step).
  const taken = claims.claims?.[step];
  const claim = taken?.token && st.status === 'ready' && st.dispatchToken && taken.token !== st.dispatchToken ? null : taken;
  if (claim?.status === 'done') return { state: 'done', choosable: false, why: 'step done' };
  if (claim) return { state: 'claimed', choosable: false, why: `step ${claim.status ?? 'claimed'}${claim.label ? ` as ${claim.label}` : ''}${claims.wave && ['launching', 'launched'].includes(claim.status) ? `. If that job is over: ${giveBackStep(claims.wave, step, { command })}` : ''}` };
  if (run.status !== 'running') return { state: String(run.status ?? 'unknown'), choosable: false, why: `Stratum run is ${run.status ?? 'unknown'}` };
  if (st.status === 'ready' && st.dispatchToken) return { state: 'ready', choosable: true, why: 'issued by Stratum, not yet launched' };
  return { state: String(st.status ?? 'pending'), choosable: false, why: `step is ${st.status ?? 'pending'} in Stratum (not issued)` };
}

// 4. Entries -----------------------------------------------------------------------------------------------------------

/** A ready, not-yet-dispatched stamp row. */
export const isReadyRow = (row) => row?.state === 'ready' && !row?.dispatched_at;

/** A stop entered since Cadence last read the queue is effective immediately.
 * The historical held_at and held_reason fields by themselves are not holds. */
const heldStatus = value => /^(?:owner[-_ ])?(?:held|parked|cancel+ed)\b/i.test(String(value ?? '').replace(/^[\s*`]+/, ''));

export function currentHold(row, filed = '') {
  for (const key of ['state', 'stage', 'status']) {
    if (heldStatus(row?.[key])) return key + '=' + row[key];
  }
  for (const key of ['held', 'owner_held', 'parked', 'cancelled', 'canceled']) if (row?.[key]) return key;
  const ask = row?.owner_waits?.find?.(w => w && !w.end);
  if (ask) return 'owner ask ' + (ask.qid || 'pending');
  const park = row?.parked_until;
  if (Array.isArray(park) ? park.length : String(park ?? '').trim()) return 'parked until ' + String(park);
  const lines = (filed || '').trim().split(/\r?\n/);
  const held = /^(?:OWNER[ -])?(?:CANCELL?ED|PARKED|HELD|ON HOLD)(?![\w-])/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^[ \t>*_-]+/, '');
    if (held.test(line) || (!i && held.test(lines[i].replace(/^\W*/, '').toUpperCase()))) return line.slice(0, 600);
    // Match Cadence's PARK_MID only in filing metadata, never in a quotation
    // in the description or in an explicitly unparked entry.
    if (/^(?:Lane(?:\/Model)?|Row|Repos?|Repository|Model|Parent)\b/i.test(line)) {
      const marker = /[.;][ \t]+(PARKED[ \t]+UNTIL[ \t]+.+?[ \t]+LANDED)(?![\w-])/.exec(line);
      if (marker && !/\b(?:UNPARKED|UNHELD)\b/.test(line.slice(0, marker.index))) return marker[1].slice(0, 600);
    }
  }
  return null;
}

export function heldQueueIds(text) {
  const ids = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('|')) continue;
    const [, name, state] = line.split('|', 3);
    if (heldStatus(state)) ids.push(name.trim().split(/\s+/)[0].replaceAll('`', ''));
  }
  return ids;
}

export function outsideWait(filed, rows, disputes) {
  const ids = [];
  for (const [, value] of (filed || '').matchAll(/^[ \t>*_-]*OUTSIDE:\**[ \t]*(.*)$/gm)) {
    const names = value.trim().replace(/[.;]+$/, '');
    if (names && names !== '-' && names !== '—') ids.push(names);
  }
  return waitsFor(unitPrerequisites({ depends_on: ids }, rows, disputes));
}

/** A started unit that can still need work. Every other state (landed, retired, parked, held ...) is somebody's decision and stays. */
export const isStartedRow = (row) => Boolean(row?.dispatched_at) && !isLandedRow(row) && ['ready', 'authoring', 'review', 'fix'].includes(row.state);

/** A finished unit, by the one rule Fleet and Cadence use (cadence/core/readiness.py is_landed). */
export const isLandedRow = (row) => Boolean(row?.landed_at || row?.state === 'landed' || row?.stage === 'landed');

const DEP_RE = /^(?:([A-Za-z0-9][A-Za-z0-9.]*):)?([A-Za-z0-9][A-Za-z0-9._-]*)$/;

/**
 * What a filed unit waits for, from its own queue row: a list of ids or a comma list, each `id` or `lane:id` (readiness.py as_id_list).
 * Each answer is `finished`, `open` (known, not finished) or `unknown` (not found, filed twice with different answers, or a list
 * that cannot be read). Only `finished` lets a start through.
 * @param {Map<string,{row,lane}>} rows  @param {{id,occurrences:{lane,landed}[]}[]} disputes ids filed more than once
 */
export function unitPrerequisites(row, rows, disputes = []) {
  const value = row?.depends_on ?? row?.deps;
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return [];
  const tokens = (Array.isArray(value) ? value : [value]).join(',').split(',').map((t) => DEP_RE.exec(t.trim()));
  if (tokens.includes(null)) return [{ id: null, title: null, state: 'unknown', why: 'its list of prerequisites cannot be read' }];
  return tokens.map(([, lane, id]) => {
    const inLane = (r) => !lane || r.lane === lane;
    const twice = disputes.find((d) => d.id === id)?.occurrences.filter(inLane);
    if (twice?.length) {
      const landed = twice.filter((r) => r.landed).length;
      if (landed === twice.length) return { id, title: null, state: 'finished' };
      return { id, title: null, state: landed || twice.length > 1 ? 'unknown' : 'open',
        why: landed || twice.length > 1 ? 'filed more than once, so nobody can tell whether it is finished' : 'not finished yet' };
    }
    const hit = rows.get(id);
    if (!hit || !inLane(hit)) return { id, title: null, state: 'unknown', why: 'not found in any queue, so nobody can tell whether it is finished' };
    const title = typeof hit.row?.title === 'string' ? hit.row.title.slice(0, 200) : null;
    return isLandedRow(hit.row) ? { id, title, state: 'finished' } : { id, title, state: 'open', why: 'not finished yet' };
  });
}

/** One sentence naming everything a unit still waits for, or null. */
export function waitsFor(prerequisites = []) {
  const open = prerequisites.filter((p) => p.state !== 'finished');
  if (!open.length) return null;
  if (open[0].id === null) return 'Cannot start: ' + open[0].why + '. Correct the list in the queue first.';
  return 'Waits for ' + open.map((p) => `${p.id}${p.title ? ` "${p.title}"` : ''} (${p.why})`).join(', ');
}

/**
 * One list entry for a ready unit. `brief` = the brief text or null (no brief); `wave` = `{wave, step, state}` when the brief
 * names a wave (state from `waveStepState`); `priorJobs` = labels of `*.job.json` in the unit folder; `attempt` = the
 * last start made here and whether it still runs (`readAttempts`). Launchable only when the brief names a model and a work kind and (for a wave step)
 * Stratum has issued the step: the UI never fills in a spend choice.
 */
export function unitEntry({ id, row, lane, brief, wave = null, hold = null, priorJobs = [], prerequisites = [], attempt = null }) {
  const base = { id, lane, title: row?.title ?? null, hold, prerequisites };
  const waits = currentHold(row) ?? waitsFor(prerequisites);
  if (!checkUnitId(id).ok || !LANE_RE.test(lane ?? '')) return { ...base, kind: 'unit', launchable: false, why: 'id or lane not in the checked form' };
  if (brief === null) return { ...base, kind: 'unit', launchable: false, why: waits ?? 'no brief (units/<ID>/brief.md): launch it at the CLI' };
  const h = briefHeader(brief);
  const entry = {
    ...base, title: base.title ?? h.title, kind: h.wave ? 'wave' : 'unit', model: h.model, engine: h.model ? engineFor(h) : null,
    workKind: h.wave ? 'author' : h.workKind, effort: h.effort, wave: h.wave ? { wave: h.wave, step: wave?.step ?? null, ...(wave?.state ?? {}) } : null,
  };
  const missing = [!h.model && 'model (`model:`)', !h.wave && !h.workKind && 'work kind (`work-kind:`)'].filter(Boolean);
  let why = waits ?? h.problems[0] ?? (missing.length ? `not launchable here: the brief names no ${missing.join(' and no ')}; set it in the brief or launch at the CLI` : null);
  if (!why && h.wave && !wave?.step) why = `the brief says wave ${h.wave} but no step of its wave file builds ${id}`;
  if (!why && h.wave && !wave?.state?.choosable) why = wave?.state?.why ?? 'wave step not issued';
  // A stamp row can still read `ready` after a job ran (seen 2026-12-03: COMP-DATA-SHAPE-COMPLIANCE-AUDIT-1, job ended 0, report DONE).
  // detach_job would move that report aside and spend again, so a unit with any job record is not offered here; a relaunch is a CLI act.
  // One that was started from here and is proven to have ended can be tried again: a new job beside the old one, whose files stay.
  if (!why && attempt && (attempt.state !== 'gone' || attempt.receipt?.bound)) why = attempt.why;
  if (!why && !attempt && priorJobs.length) why = `already launched before (job ${priorJobs.slice(0, 2).join(', ')}); a relaunch stays at the CLI`;
  return { ...entry, launchable: !why, why: why ?? null, label: !why ? retryLabel(labelFor(id, h.model), attempt, priorJobs) : null,
    ...(!why && attempt && { retry: { of: attempt.receipt.request, attempt: attempt.tries + 1, end: attempt.end, at: attempt.at, handedIn: Boolean(row?.author_done_at) } }) };
}

// 5. The argument list -------------------------------------------------------------------------------------------------

/**
 * The launcher argv for a launchable entry: `[python, <scriptsDir>/<script>, <sub>, ...]`, every element a plain string from the
 * server's reads. `paths` = `{python, scriptsDir, unitsDir, queuesDir, cwd}` (server config, never request data).
 */
export function buildArgv(entry, paths, briefSha256, scope) {
  if (briefSha256 !== undefined && !/^[0-9a-f]{64}$/.test(briefSha256)) throw Error('Invalid brief version');
  if (!entry?.launchable) throw new Error(`not launchable: ${entry?.why ?? 'unknown entry'}`);
  const { python, scriptsDir, unitsDir, queuesDir, cwd } = paths;
  const common = [
    '--session', entry.lane, '--label', entry.label, '--engine', entry.engine, '--model', entry.model,
    '--report', join(unitsDir, entry.id, 'report.md'), '--cwd', cwd,
    ...(entry.effort ? ['--effort', entry.effort] : []),
    ...(briefSha256 ? ['--expected-brief-sha256', briefSha256] : []),
    // wave_plan.py reads these from passthrough itself, before it claims the step.
    ...(scope === undefined ? [] : requestFlags(scope, entry, briefSha256)),
    '--queue', join(queuesDir, `${entry.lane}-units.json`), '--queue-unit', entry.id, '--json',
  ];
  const argv = entry.kind === 'wave'
    ? [python, join(scriptsDir, LAUNCHERS.wave.script), LAUNCHERS.wave.sub, entry.wave.wave, '--step', entry.wave.step, '--', ...common]
    : [python, join(scriptsDir, LAUNCHERS.unit.script), LAUNCHERS.unit.sub, '--brief', join(unitsDir, entry.id, 'brief.md'),
      '--work-kind', entry.workKind, ...common];
  assertSafeArgv(argv, paths);
  return argv;
}

/** A bound launch uses a typed, canonical request and cannot fall back to the legacy parser. */
function requestFlags({ request, workspace }, entry, brief) {
  if (!brief) throw Error('A bound launch needs the expected brief version');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(request))
    throw Error('Invalid bound request');
  if (typeof workspace !== 'string' || !workspace.trim() || workspace.startsWith('-') ||
      Array.from(workspace).length > 200 || /[\x00-\x1f\x7f]/.test(workspace)) throw Error('Invalid request workspace');
  if (!checkUnitId(entry.id).ok || !LANE_RE.test(entry.lane) || !LABEL_RE.test(entry.label) ||
      !MODEL_RE.test(entry.model) || !ENGINES.includes(entry.engine) || !WORK_KINDS.includes(entry.workKind) ||
      (entry.effort != null && !EFFORTS.includes(entry.effort)) ||
      (entry.kind === 'wave' ? !checkUnitId(entry.wave?.wave).ok || !STEP_RE.test(entry.wave?.step ?? '') ||
        entry.workKind !== 'author' : entry.kind !== 'unit' || entry.wave != null)) throw Error('Invalid bound launch target');
  return ['--request-id', request, '--request-workspace', workspace];
}

/** The launcher's own stop for one job: it signals nothing when the job of that label no longer has this mark. */
export function buildStopArgv({ label, mark }, { python, scriptsDir }) {
  if (!LABEL_RE.test(label ?? '')) throw Error('label not in the checked form');
  if (typeof mark !== 'string' || !mark.startsWith(label + ':') || !/^[\w.:-]{1,200}$/.test(mark)) throw Error('mark not in the checked form');
  return [python, join(scriptsDir, LAUNCHERS.unit.script), 'stop', label, `--expect-mark=${mark}`];
}

/** Throws unless argv is a list of plain strings, runs an allowlisted script, and holds no forbidden flag. */
export function assertSafeArgv(argv, { python, scriptsDir }) {
  if (!Array.isArray(argv) || argv.some((a) => typeof a !== 'string' || a === '' || ARG_BAD_RE.test(a))) throw new Error('argv must be non-empty plain strings');
  if (argv[0] !== python) throw new Error('argv[0] is not the configured python');
  const ok = Object.values(LAUNCHERS).some((l) => argv[1] === join(scriptsDir, l.script) && argv[2] === l.sub);
  if (!ok) throw new Error('argv does not run an allowlisted launcher subcommand');
  const bad = argv.filter((a) => FORBIDDEN_FLAGS.includes(a.split('=')[0]));
  if (bad.length) throw new Error(`argv holds a forbidden flag: ${bad.join(', ')}`);
  if (!LABEL_RE.test(argv[argv.indexOf('--label') + 1] ?? '')) throw new Error('label not in the checked form');
  return true;
}

/** sha256 of the argv: the confirm view's hash, re-derived at launch so what was shown is what runs. */
export const planHash = (argv) => createHash('sha256').update(JSON.stringify(argv)).digest('hex');

/** The confirm view's plain words for an argv (the command and each flag's value). */
export function planWords(entry, argv) {
  const at = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv[i + 1]; };
  return {
    command: entry.kind === 'wave' ? `wave_plan.py launch ${entry.wave.wave} --step ${entry.wave.step}` : 'detach_job.py run',
    unit: entry.id, wave: entry.wave ? `${entry.wave.wave} / ${entry.wave.step}` : null, model: entry.model, engine: entry.engine,
    workKind: entry.workKind, effort: entry.effort ?? 'launcher default', label: entry.label, session: entry.lane,
    briefSha256: at('--expected-brief-sha256'),
    cwd: at('--cwd'), report: at('--report'), seat: 'picked by the launcher at start',
  };
}

// 6. Request and result ------------------------------------------------------------------------------------------------

/** The launch body: exactly `{kind:'unit', id, planHash}` or `{kind:'wave', wave, step, planHash}`; anything else is refused. */
export function parseTarget(body, { needHash = true } = {}) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  if (!b) return { ok: false, status: 400, why: 'body must be a JSON object' };
  const allowed = b.kind === 'wave' ? ['kind', 'wave', 'step', 'planHash'] : ['kind', 'id', 'planHash'];
  const extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length) return { ok: false, status: 400, why: `unexpected field(s): ${extra.join(', ')}; the launch takes a target only` };
  if (needHash && !/^[0-9a-f]{64}$/.test(b.planHash ?? '')) return { ok: false, status: 400, why: 'planHash missing: choose the target first' };
  if (b.kind === 'unit') {
    const c = checkUnitId(b.id);
    return c.ok ? { ok: true, target: { kind: 'unit', id: b.id }, planHash: b.planHash } : { ok: false, status: c.status, why: c.why };
  }
  if (b.kind === 'wave') {
    const c = checkUnitId(b.wave);
    if (!c.ok) return { ok: false, status: c.status, why: `wave ${c.why}` };
    if (typeof b.step !== 'string' || !STEP_RE.test(b.step)) return { ok: false, status: 400, why: 'step must match [A-Za-z0-9][A-Za-z0-9_-]*' };
    return { ok: true, target: { kind: 'wave', wave: b.wave, step: b.step }, planHash: b.planHash };
  }
  return { ok: false, status: 400, why: "kind must be 'unit' or 'wave'" };
}

/** True when `entry` is the one the target names. */
export const matchesTarget = (entry, t) => (t.kind === 'unit'
  ? entry.kind === 'unit' && entry.id === t.id
  : entry.kind === 'wave' && entry.wave?.wave === t.wave && entry.wave?.step === t.step);

// Allow plain progress text before a job response. Never select a
// winner from multiple answers or ignore a truncated second document.
function launcherDocument(text) {
  try { return JSON.parse(text); } catch {
    const lines = text.split('\n');
    const last = lines.pop();
    if (lines.some(line => /^\s*[\[{]/.test(line))) return null;
    try { return JSON.parse(last); } catch { return null; }
  }
}
const tail = (text, n = 6) => String(text ?? '').trim().split('\n').filter((l) => l.trim()).slice(-n).join('\n');

/**
 * The launcher's answer: `{ok:true, job}` from its `--json` line, or `{ok:false, refusal}` with the launcher's own words
 * (its `reason`, else the tail of its stderr/stdout) and its exit code. Never retried.
 */
export function parseLauncherResult({ code, stdout, stderr, signal = null }) {
  const text = String(stdout ?? '').trim();
  const doc = launcherDocument(text);
  if (code === 0 && !signal && doc?.label && !Object.hasOwn(doc, 'reason') &&
      (!Object.hasOwn(doc, 'refused') || doc.refused === false)) {
    const job = Object.fromEntries(['label', 'session', 'account', 'pid', 'log', 'meta'].filter((k) => doc[k] != null).map((k) => [k, doc[k]]));
    if (Object.hasOwn(doc, 'brief_sha256')) job.briefSha256 = doc.brief_sha256;
    if (typeof doc.mark === 'string' && doc.mark.startsWith(doc.label + ':') && doc.mark.length <= 256)
      job.mark = doc.mark;
    return { ok: true, job };
  }
  const reason = (doc?.refused && typeof doc.reason === 'string' && doc.reason) || tail(stderr) || tail(stdout)
    || (signal ? `launcher stopped by ${signal}` : `launcher exited ${code} with no output`);
  // Only the producer's explicit refusal can release a claim. Keep fallback
  // diagnostics separate from that decision, even when stderr looks plausible.
  const confirmed = Number.isInteger(code) && code > 0 && !signal && text.startsWith('{') &&
    doc?.refused === true && Object.keys(doc).length === 2 && typeof doc.reason === 'string' &&
    !!doc.reason.slice(0, 4000).trim();
  return { ok: false, confirmed, refusal: {
    reason: String(reason).slice(0, 4000), code, stderrTail: doc?.refused ? tail(stderr) : null,
  } };
}
