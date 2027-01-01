/**
 * initiative-paths.js (COMP-INITIATIVE-PATHS, plan shape 3): which work is clear, what overlaps, the longest remaining
 * chains to a target and what blocks it. Pure: everything it needs comes from readInitiativeSources().
 *
 * The rules are the ops initiative print's, and `parity` is the same normalized block both sides print. Compose adds,
 * outside that block: people and approvals that hold a start, pair independence, and the steps on every longest chain.
 * A chain length is a count of steps. Nothing here says "now": capacity is judged in the page from current readings.
 */
import { localPrerequisite } from './roadmap-prerequisite.js';
import { overlaps } from './file-scope.js';
import { doubtsOf, unprovenLinks } from './initiative-paths-doubts.js';
import { jobKey, readInitiativeSources } from './initiative-paths-sources.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
export const DONE = new Set(['COMPLETE', 'SUPERSEDED', 'KILLED']);
const UNDER_WAY = new Set(['IN_PROGRESS', 'PARTIAL']);
const PLAN_STATUS = { DONE: 'COMPLETE', RUNNING: 'IN_PROGRESS', FAILED: 'PLANNED' };
const OUT_OF_LANE = ['done', 'parked', 'umbrella', 'no record'];
const OWNER_DECISION = 'owner decision needed'; // the one people role that is an approval; any other role never holds a start
const FIRST_SLICE = 'slice 1';

// ---- 2. Small helpers -----------------------------------------------------------------------------------------------
const list = (v) => (Array.isArray(v) ? v : []);
const uniq = (xs) => [...new Set(xs)];
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (xs) => [...xs].sort(byText);
const shown = (v) => (v == null ? 'None' : String(v)); // the reference print writes a missing status this way
const isPseudo = (name) => name.startsWith('gate: ') || name.startsWith('unrecorded: ');
const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };
const treeKey = (t) => t.id ?? t.roots[0];

/** The effective status: the build plan's when a plan holds the entry, else the record's. A copy its own project did not confirm has none. */
const statusOf = (rec) => (rec ? (rec._unconfirmed && 'UNCONFIRMED') || (rec._eff ?? String(rec.status ?? '').toUpperCase()) : '');
const isDone = (rec) => DONE.has(statusOf(rec));

/** Prerequisites a record names: `depends_on`, then `links` of kind depends_on, once each. */
export function depsOf(rec) {
  const code = (x) => typeof x === 'string' && x.length > 0; // a malformed item is named by the reader (`_malformed`), never drawn
  const links = list(rec?.links).filter((l) => localPrerequisite(l) && code(l.to_code)).map((l) => l.to_code);
  return uniq([...list(rec?.depends_on).filter(code), ...links]);
}

/** The job record of an entry's active work, by entry and job name together. */
const jobOf = (jobs, a) => (a ? jobs.get(jobKey(a.entry, a.job)) : null);

// ---- 3. Blockers: prerequisites with no entry, and plan gates ---------------------------------------------------------
export function blockerName(b) {
  const part = b.before ? ' [gates ' + b.before + ' only' + (b.inside_unit ? ', first step inside the unit' : '') + ']' : '';
  return (b.gate ? 'gate: ' : 'unrecorded: ') + b.what + part;
}

/** A blocker holds the start unless it is the unit's own first step or gates a later slice only. */
export const holdsStart = (b) => !b.inside_unit && (b.before == null || b.before === FIRST_SLICE);

/** When a blocker bites: 'start', 'first_step' (the unit's own first step inside a slice) or 'later_slice'. */
export const timingOf = (b) => (b.inside_unit ? 'first_step' : holdsStart(b) ? 'start' : 'later_slice');

function blockersOf(cfg, plans) {
  const out = new Map();
  for (const b of list(cfg.unrecorded_prerequisites)) push(out, b.dependent, b);
  for (const [code, p] of plans) {
    for (const g of p.gates) push(out, code, { dependent: code, what: 'plan gate ' + p.wave + '/' + g + ' not passed', evidence: p.file + ' step ' + g, gate: true });
  }
  return out;
}

// ---- 4. Plan state over record status -------------------------------------------------------------------------------
const classOf = (status) => (DONE.has(status) ? 'done' : UNDER_WAY.has(status) ? 'under way' : 'open');

/** The plan step's state for a reader. `_plan.state` keeps the plan's own words, which the order and the ops comparison share. */
const planWords = (p) => (p.checked === false ? p.state.replace(/^RUNNING/, 'recorded as running') + ', not checked' : p.state);

function applyPlans(records, plans) {
  const recs = new Map();
  for (const [code, r] of records) {
    const plan = plans.get(code);
    if (!plan) { recs.set(code, r); continue; }
    const eff = PLAN_STATUS[plan.state.split(' ')[0]] ?? 'PLANNED';
    recs.set(code, { ...r, _plan: plan, _eff: eff, _stale: classOf(eff) !== classOf(String(r.status ?? '').toUpperCase()) });
  }
  return recs;
}

// ---- 5. A tree: members and edges -----------------------------------------------------------------------------------
function childrenByParent(recs) {
  const out = new Map();
  for (const [code, r] of recs) if (r.parent) push(out, r.parent, code);
  for (const [code, r] of recs) { const p = r._local?.fields.parent; if (p && p !== r.parent) push(out, p, code); }
  return out;
}

/** {unit: every unit its plan puts before it, directly or through other steps}. */
function planAncestors(recs) {
  const direct = new Map([...recs].filter(([, r]) => r._plan).map(([c, r]) => [c, r._plan.after.map(([, u]) => u)]));
  const out = new Map();
  for (const c of direct.keys()) {
    const seen = new Set(); const todo = [...direct.get(c)];
    while (todo.length) { const u = todo.pop(); if (!seen.has(u)) { seen.add(u); todo.push(...(direct.get(u) ?? [])); } }
    out.set(c, seen);
  }
  return out;
}

function membersOf(tree, recs, pending, children) {
  const members = new Set();
  function walk(todo) {
    for (let i = 0; i < todo.length; i += 1) {
      const [c, own] = todo[i];
      if (members.has(c)) continue;
      members.add(c);
      if (own) for (const k of sorted(new Set(children.get(c) ?? []))) todo.push([k, true]); // a prerequisite brings no children
      const r = recs.get(c);
      for (const d of depsOf(r)) todo.push([d, false]);
      for (const [, u] of r?._plan?.after ?? []) todo.push([u, false]);
      for (const l of pending) if (l.dependent === c) todo.push([l.prerequisite, false]);
    }
  }
  walk(tree.roots.map((c) => [c, true]));
  const rooted = new Set(members);
  // A named target may live outside the root hierarchy. Trace its own
  // prerequisites, without pulling in siblings or making it eligible to start.
  const ends = [...printedTargets(tree).map((t) => t.end), tree.initiative_end];
  walk(ends.filter((end) => recs.has(end)).map((end) => [end, false]));
  return { members: [...members], rooted };
}

function rawEdges(c, recs, pending) {
  const r = recs.get(c); const p = r?._plan;
  return [
    ...(p?.after ?? []).map(([sid, u]) => ({ from: u, to: c, origin: 'plan ' + p.file + ' step ' + p.step + ' after ' + sid, plan: true })),
    ...depsOf(r).map((d) => ({ from: d, to: c, origin: 'record ' + r._source + ':' + r._path + ' depends_on' })),
    ...pending.filter((l) => l.dependent === c).map((l) => ({ from: l.prerequisite, to: c, origin: 'pending link, not in a record: ' + l.evidence })),
  ];
}

/** Members in walk order and the drawn edges. A link the units' shared plan does not order goes to `disputed` instead, unless part of that order is unknown. */
function buildTree(tree, recs, pending, shared) {
  const { members, rooted } = membersOf(tree, recs, pending, shared.children);
  const edges = []; const seen = new Set();
  for (const e of members.flatMap((c) => rawEdges(c, recs, pending))) {
    const key = e.to + '\u0000' + e.from;
    if (seen.has(key)) continue;
    const [a, b] = [recs.get(e.to)?._plan, recs.get(e.from)?._plan];
    const row = { from: e.from, to: e.to, origin: e.origin };
    const before = shared.ancestors.get(e.to) ?? new Set();
    if (!e.plan && a && b && a.wave === b.wave && !before.has(e.from) && ![e.to, ...before].some((c) => recs.get(c)?._plan?.unclear)) {
      if (!shared.disputed.some((d) => d.from === row.from && d.to === row.to && d.origin === row.origin)) shared.disputed.push(row);
      continue;
    }
    seen.add(key);
    edges.push(row);
  }
  return { members, rooted, edges };
}

/** Records, edges and blockers with the walks over them. */
function graphOf(recs, edges, blockers) {
  const into = new Map();
  for (const e of edges) push(into, e.to, e.from);
  const open = (c) => (into.get(c) ?? []).filter((d) => !isDone(recs.get(d)));
  const g = {
    recs, edges, blockers,
    openPrereqs: (c) => [...open(c), ...(blockers.get(c) ?? []).map(blockerName)],
    startWaits: (c) => [...open(c), ...(blockers.get(c) ?? []).filter(holdsStart).map(blockerName)],
    later: (c) => (blockers.get(c) ?? []).filter((b) => !holdsStart(b)).map(blockerName),
    upstream(end) {
      const seen = new Set(); const todo = g.openPrereqs(end);
      while (todo.length) {
        const p = todo.pop();
        if (seen.has(p) || p === end) continue;
        seen.add(p);
        if (!isPseudo(p)) todo.push(...g.openPrereqs(p));
      }
      return seen;
    },
  };
  return g;
}

// ---- 6. State words ---------------------------------------------------------------------------------------------------
function baseState(code, g) {
  const r = g.recs.get(code);
  if (!r) return 'no record';
  const st = statusOf(r);
  if (DONE.has(st)) return 'done';
  if (UNDER_WAY.has(st)) return 'under way';
  if (st === 'PARKED') return 'parked';
  if (r.roadmap?.kind === 'initiative') return 'umbrella (initiative)';
  return g.startWaits(code).length ? 'waiting' : 'dependency clear';
}

const STILL = '; still under way: ';

/** What keeps a conflicted entry's files taken: its running job, else its running plan step. A status word alone does not. */
function stillRunning(r, a, job) {
  if (job?.state === 'running') return a.what + ' (job ' + a.job + ' running since ' + shown(job.started) + '; read ' + job.readText + ')';
  return r._plan?.state.startsWith('RUNNING') ? 'plan ' + r._plan.wave + ' step ' + r._plan.step : null;
}

/** Work under way holds its files, whatever the record says; a conflict stays a conflict beside that. */
const isOccupied = (state) => state.startsWith('under way') || (state.startsWith('conflict') && state.includes(STILL));

const localStatusConflict = (r) => { const s = r._local?.fields.status; return s && String(s).toUpperCase() !== String(r.status ?? '').toUpperCase() ? s : null; };

function stateOf(code, g, active, jobs) {
  const r = g.recs.get(code); const base = baseState(code, g);
  if (!r) return base;
  const local = localStatusConflict(r); const a = active.get(code); const job = jobOf(jobs, a); const still = stillRunning(r, a, job);
  if (r._unconfirmed) return 'conflict: a copy that ' + r._unconfirmed + ' has not confirmed' + (still ? STILL + still : '');
  if (local) return 'conflict: committed ' + shown(r.status) + ', local edit ' + local + ', pending reconciliation' + (still ? STILL + still : '');
  if (job?.state === 'running') return 'under way: ' + still;
  return base + (r._stale ? ', record stale' : '') + (a ? ' (job ' + a.job + ' ' + (job?.state || 'not found') + ')' : '');
}

const kindOf = (state) => (OUT_OF_LANE.some((s) => state.startsWith(s)) ? 'out' : state.startsWith('conflict') ? 'conflict' : state.startsWith('under way') ? 'running' : 'open');

// ---- 7. Longest remaining chains --------------------------------------------------------------------------------------
/** Every chain of unfinished steps ending at `end` with the greatest step count. A loop is reported, never followed. */
export function longestPaths(end, g) {
  const memo = new Map(); const cycles = [];
  const best = (c, stack) => {
    if (memo.has(c)) return memo.get(c);
    if (isPseudo(c)) return { n: 1, paths: [[c]] };
    let n = 0; let paths = [];
    for (const p of sorted(new Set(g.openPrereqs(c)))) {
      if (p === c || stack.includes(p)) {
        const walk = [...stack, c];
        cycles.push([...walk.slice(walk.indexOf(p)), p].join(' waits on '));
        continue;
      }
      const sub = best(p, [...stack, c]);
      if (sub.n > n) { n = sub.n; paths = [...sub.paths]; } else if (sub.n === n) paths.push(...sub.paths);
    }
    const out = { n: n + 1, paths: paths.length ? paths.map((x) => [...x, c]) : [[c]] };
    memo.set(c, out);
    return out;
  };
  const { n, paths } = best(end, []);
  return { steps: n, chains: paths, cycles: sorted(new Set(cycles)) };
}

/** Columns of the tied chains when every combination of the columns is itself one of the chains, else null. */
export function shapeOf(chains) {
  if (chains.length < 2 || new Set(chains.map((c) => c.length)).size !== 1) return null;
  const cols = chains[0].map((_, i) => sorted(new Set(chains.map((c) => c[i]))));
  return cols.reduce((n, c) => n * c.length, 1) === new Set(chains.map((c) => c.join('\u0000'))).size ? cols : null;
}

/** Steps on every one of two or more tied chains, the target itself left out. */
export function commonSteps(chains, end) {
  return chains.length < 2 ? [] : chains[0].filter((s) => s !== end && chains.every((c) => c.includes(s)));
}

/** What the given open entries wait behind most: every step whose count reaches the second-ranked count. */
function blocksMost(members, g, up = new Set()) {
  const count = new Map();
  for (const c of members) for (const p of g.upstream(c)) count.set(p, (count.get(p) ?? 0) + 1);
  const ranked = [...count].map(([step, n]) => ({ step, count: n }))
    .sort((a, b) => b.count - a.count || (up.has(a.step) ? 0 : 1) - (up.has(b.step) ? 0 : 1) || byText(a.step, b.step));
  return ranked.filter((x) => ranked.length < 2 || x.count >= ranked[1].count);
}

// ---- 8. Lanes: file scope and what can start together -------------------------------------------------------------------
function lanesOf(tds, g, scopeOf, doubt) {
  const states = new Map(tds.flatMap((td) => [...td.states]));
  const kinds = new Map([...states].map(([c, s]) => [c, kindOf(s)]));
  const live = [...states.keys()].filter((c) => kinds.get(c) !== 'out');
  const scopes = new Map(live.map((c) => [c, scopeOf(c, g.recs.get(c)?._plan ?? null)]));
  const running = live.filter((c) => isOccupied(states.get(c)));
  const rows = new Map();
  for (const c of uniq(tds.flatMap((td) => td.members)).filter((x) => kinds.get(x) === 'open')) {
    const { files } = scopes.get(c);
    const hits = files ? running.map((r) => [r, overlaps(files, scopes.get(r).files ?? [])[0]?.[0]]).filter(([, p]) => p) : [];
    rows.set(c, { waits: g.startWaits(c), later: g.later(c), overlaps: hits });
  }
  const rooted = new Set(tds.flatMap((td) => [...td.rooted]));
  const eligible = new Map([...rows].filter(([code]) => rooted.has(code)));
  return { states, kinds, scopes, running, rows, rooted, together: togetherOf(eligible, running, scopes, doubt) };
}

function togetherOf(rows, running, scopes, doubt) {
  const files = (c) => scopes.get(c).files;
  const clear = [...rows].filter(([, r]) => !r.waits.length);
  const candidates = clear.filter(([c, r]) => files(c) && !r.overlaps.length).map(([c]) => c);
  const runningUnknown = running.filter((r) => !files(r));
  const out = { reason: null, sets: [], clashes: [], unconfirmed: [], waitingOnRunning: [], unknownScope: clear.filter(([c]) => !files(c)).map(([c]) => c), runningUnknown, candidates };
  if (runningUnknown.length) return { ...out, reason: 'running_scope_unknown', waitingOnRunning: candidates };
  if (candidates.length < 2) return { ...out, reason: 'too_few_candidates' };
  candidates.forEach((a, i) => candidates.slice(i + 1).forEach((b) => {
    const hit = overlaps(files(a), files(b))[0];
    if (hit) out.clashes.push({ a, b, path: hit[0] });
    const why = doubt(a, b);
    if (why) out.unconfirmed.push({ a, b, why });
  }));
  const sets = [];
  for (const c of candidates) {
    const fit = sets.find((s) => s.every((x) => !overlaps(files(c), files(x)).length && !doubt(x, c)));
    if (fit) fit.push(c); else sets.push([c]);
  }
  out.sets = sets.filter((s) => s.length > 1);
  const pairs = candidates.length * (candidates.length - 1) / 2;
  return { ...out, reason: out.sets.length ? null : out.clashes.length === pairs ? 'every_pair_shares_a_file' : 'no_pair_confirmed' };
}

// ---- 9. People, approvals and the start answer (Compose additions) --------------------------------------------------------
function constraintsOf(code, cfg, at) {
  const later = (row) => (row.before != null && row.before !== FIRST_SLICE ? String(row.before) : null);
  const blocks = (row) => row.resolved !== true && row.blocks_start !== false && later(row) === null;
  const common = (row) => ({ evidence: String(row.evidence ?? ''), later: later(row), person: typeof row.person === 'string' ? row.person : null, unavailable: row.unavailable === true, observedAt: at });
  const people = list(cfg.people).filter((p) => p && typeof p === 'object' && (!list(p.entries).length || p.entries.includes(code))).map((p) => {
    const role = String(p.role ?? ''); const decision = role === OWNER_DECISION;
    return { kind: decision ? 'decision' : ['reviewer', 'designer'].includes(role) ? role : 'other', role, text: String(p.what ?? ''), ...common(p), blocks: decision && blocks(p) };
  });
  const holds = list(cfg.holds).filter((h) => h.entry === code).map((h) => ({ kind: 'hold', role: h.what, text: h.quote, ...common(h), blocks: blocks(h) }));
  return [...holds, ...people];
}

/** Evidence about the entry itself that keeps a clear entry from being a start candidate: [answer, text]. */
function evidenceGaps(r, active, job) {
  const out = []; const p = r._plan;
  const st = String(r.status ?? '').toUpperCase();
  if (p && p.state === 'FAILED') out.push(['blocked', 'Its plan step ' + p.wave + ' ' + p.step + ' failed.']);
  else if (p?.state.startsWith('TAKEN, ')) out.push(['blocked', 'Its plan step ' + p.wave + ' ' + p.step + ' cannot be started: ' + p.state.slice('TAKEN, '.length) + '.']);
  else if (p && !/^(READY|PENDING|WAITING)\b/.test(p.state)) out.push(['not_confirmed', 'Its plan step ' + p.wave + ' ' + p.step + ' reads ' + planWords(p) + '.']);
  if (r._unclearPlan && !p) out.push(['not_confirmed', 'Plan ' + r._unclearPlan + ' names this entry and is not proven to be this project\'s, so its plan state is unknown.']);
  if (p?.unclear) out.push(['not_confirmed', p.unclear]);
  if (r._stale) out.push(['not_confirmed', 'The record says ' + shown(r.status) + ' and the plan says ' + planWords(p) + '.']);
  if (r._malformed) out.push(['not_confirmed', 'Its record has a malformed ' + r._malformed.join(' and ') + ', so what it waits on is not confirmed.']);
  if (!p && st === 'BLOCKED') out.push(['blocked', 'The record says BLOCKED.']);
  else if (!p && st !== 'PLANNED') out.push(['not_confirmed', 'The record status is ' + shown(r.status) + '.']);
  if (active && !job) out.push(['not_confirmed', 'The record of its job ' + active.job + ' could not be read.']);
  else if (active && job.state !== 'running') out.push(['not_confirmed', 'Its job ' + active.job + ' reads ' + (job.state ?? 'no state') + ' while the entry is open.']);
  return out;
}

function startOf(code, kind, ctx) {
  const { g, lanes, active, jobs } = ctx; const r = g.recs.get(code);
  const reason = (k, text, source = null, at = null) => ({ kind: k, text, source, at });
  const recordAt = r?._modifiedAt ?? r?._committedAt ?? null; const recordSource = r ? r._source + ':' + r._path : null;
  const conflictReason = () => (r._unconfirmed
    ? reason('record', 'This step belongs to ' + r._unconfirmed + '. The status here is only a copy, and ' + r._unconfirmed + ' has not confirmed it. Look at the step there, or add that project to the sources of this page.', recordSource, recordAt)
    : reason('record', 'The committed record says ' + shown(r.status) + ' and a local edit says ' + r._local.fields.status + '.', recordSource, r._local.modifiedAt));
  if (kind === 'out') return { answer: 'not_open', reasons: [] };
  if (kind === 'running') return { answer: 'running', reasons: [] };
  if (kind === 'conflict') return { answer: 'not_confirmed', reasons: [...(lanes.running.includes(code) ? [reason('record', 'Its work is still under way, so its files stay taken.')] : []), conflictReason()] };
  const row = lanes.rows.get(code); const scope = lanes.scopes.get(code); const found = [];
  if (!lanes.rooted.has(code)) found.push(['not_confirmed', reason('record', 'This step is outside the initiative roots. It is shown for target context only.')]);
  for (const w of uniq(row.waits)) found.push(['waiting', reason('dependency', 'Waits on ' + w + (isPseudo(w) || g.recs.has(w) ? '' : ' (no record)') + '.')]);
  for (const p of ctx.people(code).filter((x) => x.blocks)) found.push(['blocked', reason('people', p.kind === 'hold' ? p.role + ': "' + p.text + '"' : p.role + ': ' + p.text, p.evidence, p.observedAt)]);
  for (const [a, text] of evidenceGaps(r, active.get(code), jobOf(jobs, active.get(code)))) found.push([a, reason('record', text, recordSource, recordAt)]);
  for (const [c, path] of row.overlaps) found.push(['blocked', reason('file', 'Shares ' + path + ' with ' + c + ', which is in progress.', scope.source)]);
  if (!scope.files) found.push(['not_confirmed', reason('file', 'File scope unknown: ' + scope.why + '.', scope.source)]);
  else for (const c of lanes.together.runningUnknown) found.push(['not_confirmed', reason('file', c + ' is in progress and its file scope is unknown, so an overlap cannot be ruled out.')]);
  const answer = ['waiting', 'blocked', 'not_confirmed'].find((a) => found.some(([x]) => x === a)) ?? 'candidate';
  return { answer, reasons: found.map(([, x]) => x) };
}

/** Which pairs cannot be called unlinked. A step in no tree has no drawn links, so its own record and plan are read. */
function doubtOf(cfg, g, tds, pending, shared) {
  const drawn = new Set(tds.flatMap((td) => td.members)); const isOpen = (c) => !isDone(g.recs.get(c));
  const { links, unread } = unprovenLinks(list(cfg.unproven), g.recs, shared.children);
  const prereqsOf = (c) => (drawn.has(c) ? g.openPrereqs(c) : rawEdges(c, g.recs, pending).map((e) => e.from).filter(isOpen));
  return { unread, doubt: doubtsOf({ recs: g.recs, links, disputed: shared.disputed, prereqsOf, upstream: g.upstream, isOpen }) };
}

/** Is one entry of a pair waiting on the other? Only a full reading of a shared initiative gives "independent". */
function pairOf(a, b, { g, tds, doubt, complete }) {
  const [ua, ub] = [g.upstream(a), g.upstream(b)];
  const say = (verdict, why) => ({ a, b, verdict, why });
  if (ua.has(b)) return say('linked', a + ' waits on ' + b + '.');
  if (ub.has(a)) return say('linked', b + ' waits on ' + a + '.');
  const near = new Set([a, b, ...ua, ...ub]);
  const why = doubt(a, b);
  if (why) return say('not_confirmed', why);
  if ([a, b].some((c) => longestPaths(c, g).cycles.length)) return say('not_confirmed', 'A dependency loop affects the pair.');
  if ([...near].some((c) => !isPseudo(c) && !g.recs.has(c))) return say('not_confirmed', 'A prerequisite has no record.');
  if (!complete) return say('not_confirmed', 'Not every source could be read.');
  if (tds.some((td) => td.rooted.has(a) && td.rooted.has(b))) return say('independent', 'Neither waits on the other in this graph.');
  return say('no_recorded_link', 'They share no initiative, and no link between them is recorded.');
}

// ---- 10. Targets --------------------------------------------------------------------------------------------------------
const printedTargets = (tree) => (list(tree.targets).length ? tree.targets : [{ name: tree.name, end: tree.end || tree.roots[0], why: tree.end_why }]);

/** The print's own reading of one target, before Compose decides how to show a finished, looping or missing one. */
function rawTarget(t, targets, td, cfg, g) {
  const { steps, chains, cycles } = longestPaths(t.end, g);
  const up = g.upstream(t.end); const inScope = (e) => e === t.end || up.has(e);
  const open = [...up, t.end].filter((c) => !isPseudo(c) && !isDone(g.recs.get(c)));
  return {
    name: t.name, end: t.end, why: t.why ?? null, steps, chains, shape: shapeOf(chains), cycles, up, blocksMost: blocksMost(open, g, up),
    holds: list(cfg.holds).filter((h) => inScope(h.entry)), stillOpen: list(cfg.active_work).filter((a) => inScope(a.entry) && a.still_open),
    gates: targets.filter((x) => x !== t && g.upstream(x.end).has(t.end)).map((x) => x.name),
    noRecord: sorted(new Set(chains.flat().filter((c) => !isPseudo(c) && !g.recs.has(c)))),
  };
}

function reasonsFor(step, scope, g) {
  const edges = g.edges.filter((e) => e.from === step && scope.has(e.to)).map((e) => e.to + ': ' + e.origin);
  const blockers = [...g.blockers].flatMap(([code, rows]) => (scope.has(code) ? rows.filter((b) => blockerName(b) === step).map((b) => code + ': ' + b.evidence) : []));
  return uniq([...edges, ...blockers]);
}

function shownTarget(raw, g) {
  const rec = g.recs.get(raw.end);
  const state = !rec ? 'missing' : isDone(rec) ? 'complete' : raw.cycles.length ? 'cycle' : 'open';
  const counted = state === 'open' || state === 'cycle'; const scope = new Set([raw.end, ...raw.up]);
  return {
    key: raw.end, name: raw.name, end: raw.end, why: raw.why, state, steps: counted ? raw.steps : 0, chains: counted ? raw.chains : [], shape: counted ? raw.shape : null,
    cycles: raw.cycles, common: state === 'open' ? commonSteps(raw.chains, raw.end) : [],
    blocksMost: counted ? raw.blocksMost.map((x) => ({ ...x, why: reasonsFor(x.step, scope, g) })) : [], scope: counted ? [raw.end, ...sorted(raw.up)] : [],
    holds: raw.holds.map((h) => ({ entry: h.entry, text: h.what + ': "' + h.quote + '"', evidence: h.evidence })),
    stillOpen: raw.stillOpen.map((a) => ({ entry: a.entry, text: a.still_open })), gates: raw.gates, noRecord: raw.noRecord,
  };
}

// ---- 11. The response ---------------------------------------------------------------------------------------------------
function treeOf(td, ctx) {
  const { tree, g, members, states } = td; const { recs } = ctx.g;
  const raws = [...td.raw];
  if (tree.initiative_end && !raws.some((t) => t.end === tree.initiative_end)) raws.push(rawTarget({ name: tree.name, end: tree.initiative_end, why: tree.initiative_end_note }, [], td, ctx.cfg, g));
  const targets = raws.filter((t, i) => raws.findIndex((x) => x.end === t.end) === i).map((t) => shownTarget(t, g));
  const inScope = new Set(members);
  return {
    key: treeKey(tree), name: tree.name, note: tree.note ?? null, members, edges: td.edges,
    clear: members.filter((c) => states.get(c) === 'dependency clear'), conflicts: members.filter((c) => states.get(c).startsWith('conflict')),
    longest: Math.max(0, ...members.filter((c) => recs.has(c)).map((c) => longestPaths(c, g).steps)), targets,
    defaultTarget: tree.initiative_end || targets[0]?.key || null, end: tree.initiative_end ?? null, endNote: tree.initiative_end_note ?? null,
    blocksMost: td.wide.map((x) => ({ ...x, why: reasonsFor(x.step, inScope, g) })),
  };
}

const TITLE_MAX = 90;
const targetNameOf = (code, tds) => tds.flatMap((td) => list(td.tree.targets)).find((t) => t.end === code)?.name ?? null;

/** A step's name: the record's own title, else the configured name of the target it ends, else the first sentence of its
 * description (cut at a word), else none. */
export function titleOf(record, targetName = null) {
  const named = record?.title ?? record?.name ?? record?.roadmap?.title ?? targetName;
  if (named) return named;
  if (typeof record?.description !== 'string') return null;
  const first = record.description.trim().split('\n')[0].split(/(?<=[.!?])\s/)[0].replace(/\.$/, '');
  if (first.length <= TITLE_MAX) return first || null;
  return first.slice(0, TITLE_MAX).replace(/\s+\S*$/, '') + '…';
}

function entryOf(code, ctx) {
  const { g, tds, lanes, active, jobs } = ctx; const r = g.recs.get(code); const p = r?._plan; const a = active.get(code); const job = jobOf(jobs, a);
  const check = a ? job?.check ?? 'unavailable' : null;
  const words = lanes.states.get(code); const state = check && check !== 'verified' ? words.replace(' running since ', ' recorded as running since ') : words; const kind = lanes.kinds.get(code); const scope = lanes.scopes.get(code);
  return {
    code, title: titleOf(r, targetNameOf(code, tds)), trees: tds.filter((td) => td.members.includes(code)).map((td) => treeKey(td.tree)),
    status: r?.status == null ? null : String(r.status), effective: statusOf(r), state, kind, done: isDone(r), priority: r?.roadmap?.priority || r?.roadmap?.severity || null,
    record: r ? { source: r._source, path: r._path, where: r._where, committedAt: r._committedAt, modifiedAt: r._modifiedAt } : null, local: r?._local ?? null,
    plan: p ? { wave: p.wave, step: p.step, state: planWords(p), file: p.file, running: p.running, modifiedAt: p.modifiedAt } : null, stale: Boolean(r?._stale),
    waits: uniq(g.startWaits(code)), later: uniq(g.later(code)), unlocks: uniq(g.edges.filter((e) => e.from === code).map((e) => e.to)),
    scope: scope ?? { files: null, source: null, why: null, reason: 'no_brief' }, overlaps: (lanes.rows.get(code)?.overlaps ?? []).map(([c, path]) => ({ code: c, path })), people: ctx.people(code),
    job: a ? { job: a.job, what: a.what, check, state: job?.state ?? null, started: job?.started ?? null, modifiedAt: job?.modifiedAt ?? null, stillOpen: a.still_open ?? null } : null,
    ...ctx.holdsOf(code, r, isDone(r)),
    start: startOf(code, kind, ctx),
  };
}

function acrossOf(tds, g, lanes) {
  const out = [];
  tds.forEach((ta, i) => tds.slice(i + 1).forEach((tb) => {
    const [ma, mb] = [new Set(ta.members), new Set(tb.members)];
    const links = new Map(g.edges.filter((e) => (ma.has(e.to) && mb.has(e.from)) || (mb.has(e.to) && ma.has(e.from))).map((e) => [e.from + ' -> ' + e.to + '\u0000' + e.origin, { from: e.from, to: e.to, origin: e.origin }]));
    const live = uniq([...ma, ...mb]).filter((c) => lanes.kinds.get(c) === 'open' || lanes.running.includes(c));
    const known = live.filter((c) => lanes.scopes.get(c)?.files);
    out.push({ a: treeKey(ta.tree), b: treeKey(tb.tree), links: sorted(links.keys()).map((k) => links.get(k)), known: known.length, of: live.length, files: sharedFiles(known, ma, mb, lanes) });
  }));
  return out;
}

/** Open or running steps of two initiatives whose known lists overlap: one path per pair, as evidence of a shared file. */
function sharedFiles(known, ma, mb, lanes) {
  const files = (c) => lanes.scopes.get(c).files;
  return known.filter((c) => ma.has(c)).flatMap((a) => known.filter((c) => mb.has(c) && c !== a)
    .map((b) => ({ a, b, path: overlaps(files(a), files(b))[0]?.[0] })).filter((x) => x.path));
}

const fieldsText = (fields) => Object.entries(fields).map(([k, v]) => k + '=' + (typeof v === 'string' ? v : JSON.stringify(v))).join(', ');

/** What the records themselves leave open: entries with no record, a code two sources record, a plan that is not applied. */
const recordProblems = ({ g, cfg, all, unread }) => [
  ...sorted(all.filter((c) => !g.recs.has(c))).map((c) => c + ': named as a prerequisite but has no feature.json record.'),
  ...all.flatMap((c) => g.recs.get(c)?._notes ?? []), ...unread, ...list(cfg.record_problems),
];

function listsOf(ctx) {
  const { g, all } = ctx; const recs = all.map((c) => [c, g.recs.get(c)]).filter(([, r]) => r);
  const at = (x) => (x ? ', ' + x : '');
  return {
    stale: recs.filter(([, r]) => r._stale).map(([c, r]) => c + ': record ' + shown(r.status) + ' (' + r._source + ':' + r._path + at(r._modifiedAt ?? r._committedAt) + '); plan ' + r._plan.wave + ' step ' + r._plan.step + ': ' + planWords(r._plan) + ' (' + r._plan.file + at(r._plan.modifiedAt) + ').'),
    localEdits: recs.filter(([, r]) => r._local).map(([c, r]) => c + ': ' + fieldsText(r._local.fields) + ' (edited ' + (r._local.modifiedAt ?? 'at an unknown time') + ', not committed). The committed value is used.'),
    problems: recordProblems(ctx).map(String),
  };
}

function blockerRows(blockers) {
  return [...blockers].flatMap(([dependent, rows]) => rows.map((b) => ({ name: blockerName(b), what: b.what, dependent, evidence: b.evidence ?? null, holder: b.holder ?? null, gate: Boolean(b.gate), holdsStart: holdsStart(b), timing: timingOf(b), slice: b.before == null ? null : String(b.before) })));
}

const EMPTY = { version: 1, title: null, entries: {}, blockers: [], trees: [], disputed: [], stale: [], localEdits: [], problems: [], unproven: [], notes: [], running: [], together: { reason: 'too_few_candidates', sets: [], clashes: [], unconfirmed: [], waitingOnRunning: [], unknownScope: [], runningUnknown: [], candidates: [] }, pairs: [], across: [], parity: null };

/** The whole response from one reading of the sources. */
export function computeInitiativePaths(src, onScope) {
  const head = { observedAt: src.observedAt, config: src.config, sources: src.sources, warnings: src.warnings, complete: src.complete };
  if (!src.cfg) return { ...EMPTY, ...head, state: src.state };
  const { cfg, jobs } = src; const recs = applyPlans(src.records, src.plans); const blockers = blockersOf(cfg, src.plans); const pending = list(cfg.pending_links);
  const active = new Map(list(cfg.active_work).map((a) => [a.entry, a]));
  const shared = { children: childrenByParent(recs), ancestors: planAncestors(recs), disputed: [] };
  const tds = cfg.trees.map((tree) => {
    const { members, rooted, edges } = buildTree(tree, recs, pending, shared); const g = graphOf(recs, edges, blockers);
    const states = new Map(members.map((c) => [c, stateOf(c, g, active, jobs)]));
    const wide = members.filter((c) => !isDone(recs.get(c)) && !OUT_OF_LANE.some((s) => states.get(c).startsWith(s)));
    const targets = printedTargets(tree); const td = { tree, members, rooted, edges, g, states, wide: blocksMost(wide, g) };
    td.raw = targets.map((t) => rawTarget(t, targets, td, cfg, g));
    return td;
  });
  const g = graphOf(recs, tds.flatMap((td) => td.edges), blockers); const { doubt, unread } = doubtOf(cfg, g, tds, pending, shared);
  const lanes = lanesOf(tds, g, src.scopeOf, doubt); const people = new Map();
  const ctx = { holdsOf: src.holdsOf, cfg, g, tds, lanes, active, jobs, doubt, unread, disputed: shared.disputed, complete: head.complete, all: uniq(tds.flatMap((td) => td.members)),
    people(code) { if (!people.has(code)) people.set(code, constraintsOf(code, cfg, src.config.modifiedAt)); return people.get(code); } };
  onScope?.(lanes.rooted);
  const paired = [...lanes.rows].filter(([, r]) => !r.waits.length).map(([c]) => c);
  return {
    ...EMPTY, ...head, state: cfg.trees.length ? 'ready' : 'empty', title: cfg.title ?? null,
    entries: Object.fromEntries(ctx.all.map((c) => [c, entryOf(c, ctx)])), blockers: blockerRows(blockers).filter((b) => lanes.states.has(b.dependent)), trees: tds.map((td) => treeOf(td, ctx)), disputed: shared.disputed, ...listsOf(ctx),
    unproven: list(cfg.unproven).map((u) => ({ from: u.prerequisite, to: u.dependent, why: u.why })), notes: list(cfg.people).filter((p) => typeof p === 'string'),
    running: lanes.running, together: lanes.together, pairs: paired.flatMap((a, i) => paired.slice(i + 1).map((b) => pairOf(a, b, ctx))), across: acrossOf(tds, g, lanes), parity: parityOf(ctx),
  };
}

// ---- 12. The comparison block -------------------------------------------------------------------------------------------
const noTimes = (s) => s.replace(/; read \S+ from /, '; read <time> from ').replace(/, record written \S+\)$/, ', record written <time>)');
const scopeRow = (s) => ({ count: s.files ? s.files.length : null, source: s.source, why: s.why });

function parityOf({ cfg, g, tds, lanes, disputed, all, unread }) {
  const nameOf = new Map(tds.map((td) => [treeKey(td.tree), td.tree.name]));
  const edge = (e) => [e.from, e.to, e.origin]; const t = lanes.together; const recs = all.map((c) => [c, g.recs.get(c)]);
  return {
    version: 1,
    trees: tds.map((td) => ({
      name: td.tree.name, edges: td.edges.map(edge), blocks_most: td.wide.map((x) => [x.step, x.count]),
      members: td.members.map((c) => ({ code: c, effective: statusOf(g.recs.get(c)) || null, state: noTimes(td.states.get(c)), waits: td.g.openPrereqs(c), steps: g.recs.has(c) ? longestPaths(c, td.g).steps : null })),
    })),
    disputed: disputed.map(edge),
    lanes: {
      entries: [...lanes.rows].map(([c, r]) => ({ code: c, clear: !r.waits.length, waits: r.waits, later: r.later, scope: scopeRow(lanes.scopes.get(c)), running_overlaps: r.overlaps })),
      running: lanes.running.map((c) => ({ code: c, scope: scopeRow(lanes.scopes.get(c)) })),
      reason: t.reason, sets: t.sets, clashes: t.clashes.map((x) => [x.a, x.b, x.path]), unconfirmed: t.unconfirmed.map((x) => [x.a, x.b, x.why]), waiting: t.waitingOnRunning, unknown: t.unknownScope, running_unknown: t.runningUnknown,
    },
    targets: tds.flatMap((td) => td.raw.map((x) => ({
      initiative: td.tree.name, name: x.name, end: x.end, steps: x.steps, chains: x.chains, shape: x.shape, cycles: x.cycles, blocks_most: x.blocksMost.map((b) => [b.step, b.count]),
      holds: x.holds.map((h) => [h.entry, h.what]), still_open: x.stillOpen.map((a) => [a.entry, a.still_open]), gates: x.gates, no_record: x.noRecord,
    }))),
    across: acrossOf(tds, g, lanes).map((x) => ({ a: nameOf.get(x.a), b: nameOf.get(x.b), links: x.links.map((l) => [l.from, l.to, l.origin]), known: x.known, of: x.of })),
    stale: recs.filter(([, r]) => r?._stale).map(([c, r]) => ({ code: c, record: r.status ?? null, plan: r._plan.wave + ' ' + r._plan.step, state: r._plan.state, reads_as: r._eff })),
    local_edits: recs.filter(([, r]) => r?._local).map(([c, r]) => ({ code: c, fields: r._local.fields })),
    problems: recordProblems({ cfg, g, all, unread }),
  };
}

/** Read and compute: the one entry the route and the command line share. */
export async function loadInitiativePaths(options) {
  const source = await readInitiativeSources(options);
  let rooted;
  const data = computeInitiativePaths(source, value => { rooted = value; });
  if (source.evidence && options?.onEvidence)
    options.onEvidence(Object.fromEntries(Object.keys(data.entries).map(code => [code, { ...source.evidence(code), rooted: rooted.has(code) }])));
  return data;
}
