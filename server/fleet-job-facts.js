/**
 * fleet-job-facts.js: what an open job is (COMP-ROOM-FLEET, A08-G4): when it started, its unit, its folders and their branches.
 * Read only, from the records that exist already, never from the job's name:
 *   launch record   `<detachedDir>/<job>.json`; without one the job's newest `add` row in `<jobsDir>/<session>.jsonl` and the
 *                   `<job>.job.json` beside its report
 *   folders         `<worktreesDir>/<job>.jsonl`, the worktrees this very start (same `mark`) made and that still stand
 * Every job also has `scope: {unit, project, attempt}`, what it belongs to; there a fact nobody recorded is "not recorded".
 * `attempt` is the mark of this very start. The unit is also known from the unit folder the job's report goes to.
 * A record of another session or another start of the same name is not used. A fact nobody recorded is left out: the page says
 * "unknown". The page gets the last two parts of a folder; the whole path stays here, and `jobFolderPath` finds it again for
 * `POST /api/fleet/open-path {job, session, folder}`.
 */
import { homedir } from 'node:os';
import { open, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { NOT_RECORDED } from '../lib/build-facts.js';

const TAIL_BYTES = 256 << 10; // a session's job list grows for months; its open jobs are at the end
export const MAX_PLACES = 5;
const safeName = (s) => typeof s === 'string' && /^[\w.-]+$/.test(s) && !/^\.+$/.test(s);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

async function readJson(path) {
  try {
    const doc = JSON.parse(await readFile(path, 'utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch { return null; }
}

/** The rows of a JSONL file (only its end when `tail` is set). Torn lines are skipped; no file = no rows. */
async function readRows(path, tail = 0) {
  let body;
  let fh;
  try {
    fh = await open(path, 'r');
    const { size } = await fh.stat();
    const start = tail ? Math.max(0, size - tail) : 0;
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    body = buf.toString('utf8');
    if (start) body = body.slice(body.indexOf('\n') + 1);
  } catch { return []; } finally { await fh?.close().catch(() => {}); }
  return body.split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r && typeof r === 'object' ? [r] : []; } catch { return []; } });
}

/** Epoch seconds or an ISO time -> ISO, or null. */
function isoOf(v) {
  const ms = typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : null;
}

/** The record of this start, or null: same session, and the same mark where both name one. */
async function launchOf(job, readers, listed) {
  const mine = (r, mark) => r && (!r.session || r.session === job.session) && (!mark || !r.mark || r.mark === mark);
  const direct = readers.detachedDir ? await readJson(join(readers.detachedDir, `${job.id}.json`)) : null;
  if (mine(direct)) return { record: direct, startedAt: isoOf(direct.started_ts) ?? isoOf(direct.started) };
  const row = (await listed(job.session)).findLast((r) => r.op === 'add' && r.id === job.id && (!r.session || r.session === job.session));
  if (!row) return null;
  const report = text(row.report);
  const beside = report ? await readJson(join(dirname(report), `${job.id}.job.json`)) : null;
  return { record: { mark: row.mark, report, ...(mine(beside, row.mark) ? beside : {}) }, startedAt: isoOf(row.ts) };
}

export const worktreesDir = (env = process.env) => env.COMPOSE_FLEET_WORKTREES_DIR || join(homedir(), '.claude', 'state', 'job-worktrees');

// A name may be reused, so each caller must check the launch mark too.
export function worktreeRows(label, dir = worktreesDir()) {
  return safeName(label) && dir ? readRows(join(dir, label + '.jsonl'), TAIL_BYTES) : [];
}

/** `[{path, branch}]` of the folders this start works in, those with a branch first. */
async function foldersOf(id, record, dir) {
  const standing = new Map();
  if (record.mark && dir) {
    for (const r of await readRows(join(dir, `${id}.jsonl`))) {
      if (r.mark !== record.mark || !text(r.path)) continue;
      if (r.event === 'created') standing.set(r.path, text(r.branch));
      else if (r.event === 'removed' || r.event === 'gone') standing.delete(r.path);
    }
  }
  if (!standing.size && text(record.worktree)) standing.set(record.worktree, text(record.branch));
  return [...standing].map(([path, branch]) => ({ path, branch })).sort((a, b) => Boolean(b.branch) - Boolean(a.branch));
}

export const shortFolder = (path) => path.split('/').filter(Boolean).slice(-2).join('/');

function listReader(dir) {
  const seen = new Map();
  return (session) => {
    if (!dir || !safeName(session)) return Promise.resolve([]);
    if (!seen.has(session)) seen.set(session, readRows(join(dir, `${session}.jsonl`), TAIL_BYTES));
    return seen.get(session);
  };
}

async function factsOf(job, readers, listed) {
  if (!safeName(job?.id)) return null;
  const launch = await launchOf(job, readers, listed);
  if (!launch) return null;
  const { record, startedAt } = launch;
  const unit = text(record.unit) ?? text(record.roadmap?.unit) ?? /\/units\/([\w.-]+)\//.exec(text(record.report) ?? '')?.[1] ?? null;
  const project = text(record.records_root) ?? text(record.cwd);
  return { startedAt, unit, project: project && basename(project), attempt: text(record.mark), folders: await foldersOf(job.id, record, readers.worktreesDir) };
}

const scopeOf = (f) => ({ unit: f?.unit ?? NOT_RECORDED, project: f?.project ?? NOT_RECORDED, attempt: f?.attempt ?? NOT_RECORDED });

/** Each job with `scope`, and `startedAt`, `unit`, `places: [{folder, branch?}]` (at most 5, `morePlaces` counts the rest) where recorded. */
export async function withJobFacts(jobs, readers) {
  if (!Array.isArray(jobs)) return jobs;
  const listed = listReader(readers.jobsDir);
  return Promise.all(jobs.map(async (j) => {
    const f = await factsOf(j, readers, listed);
    if (!f) return { ...j, scope: scopeOf(null) };
    const places = f.folders.slice(0, MAX_PLACES).map(({ path, branch }) => ({ folder: shortFolder(path), ...(branch && { branch }) }));
    return {
      ...j, scope: scopeOf(f), ...(f.startedAt && { startedAt: f.startedAt }), ...(f.unit && { unit: f.unit }), ...(places.length && { places }),
      ...(f.folders.length > MAX_PLACES && { morePlaces: f.folders.length - MAX_PLACES }),
    };
  }));
}

/** The whole path of the one folder of this job that is shown as `folder`, or null (none, or two with the same short name). */
export async function jobFolderPath({ job, session, folder } = {}, readers) {
  const f = await factsOf({ id: job, session }, readers, listReader(readers.jobsDir));
  const hits = (f?.folders ?? []).filter((p) => shortFolder(p.path) === folder);
  return hits.length === 1 ? hits[0].path : null;
}
