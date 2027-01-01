/**
 * build-work-read.js: what a person may know about the private copies of the builds, read only.
 *
 *   GET /api/build/work        every build folder of this project: its phase, the result of the attempt, place, age, reason
 *   GET /api/build/work/:id/contents  a private copy and the current destination, for review before merging or discarding
 *   GET /api/build/work-sizes  how much disk the folders that are still there take, counted on demand
 *   GET /api/build/work-start  what a start would use now (branch, commit, drafts that stay behind), or what stops it
 *
 * Nothing here changes a receipt, a folder or Git. Phase (where the work is) and result (how the attempt ended) stay two fields:
 * a folder that was merged or cleaned up says nothing about the approval of the item.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import YAML from 'yaml';
import { loadPipelineProfiles, resolveTemplatePath } from '../lib/build.js';
import { STANDARD } from '../lib/build-again.js';
import { startIsClaimed } from '../lib/build-start-claim.js';
import { workActions } from '../lib/build-work/actions.js';
import { committable, uncommittedFiles } from '../lib/build-changes.js';
import { git, line, repository } from '../lib/build-work/git.js';
import { listWork, readWork } from '../lib/build-work/record.js';
import { inspectCopy, inspectDestination } from '../lib/build-work/inspection.js';
import { pendingFiles } from '../lib/build-work/seal.js';
import { waitsHere } from '../lib/build-work/test-slot.js';
import { devinProblem } from '../lib/devin-switch.js';
import { gsdSpecPath } from '../lib/gsd.js';
import { getTargetRoot } from './project-root.js';

const run = promisify(execFile);
/** A build is at work in these. Without a live claim the program ended in the middle of it. */
const ACTIVE = new Set(['creating', 'setup', 'working', 'running', 'sealing', 'sealed', 'checking', 'checked', 'delivering', 'removing']);
const FILES_SHOWN = 50;
const SIZE_LANES = 4;
const SIZE_KEPT_MS = 60_000;

const branchName = (ref) => (typeof ref === 'string' ? ref.replace(/^refs\/heads\//, '') : null);
const some = (files) => (Array.isArray(files) ? { count: files.length, files: files.slice(0, FILES_SHOWN) } : null);

// 1. The build folders of a project

/** One receipt as a page may show it. Everything technical it does not need stays out. */
function workView(work, live) {
  if (work.phase === 'unreadable') return { id: null, file: work.file, phase: 'unreadable', live: false, reason: work.reason, refused: workActions(work) };
  const { delivery, seal } = work;
  const folder = existsSync(work.root);
  const open = !delivery && work.phase !== 'removed';
  return {
    id: work.id, code: work.code, mode: work.mode ?? 'feature', buildId: work.buildId ?? null, flowId: work.flowId ?? null,
    phase: work.phase, result: work.status ?? null, live: live.here,
    interrupted: !live.code && ACTIVE.has(work.phase),
    project: work.target, path: work.cwd, folder, branch: branchName(work.targetBranch), base: work.base,
    createdAt: work.createdAt, updatedAt: work.updatedAt, reason: work.reason ?? null,
    drafts: some(work.drafts),
    seal: seal ? { commit: seal.commit, ...some(seal.files ?? []) } : null,
    hook: seal?.hookFiles?.length ? { ...some(seal.hookFiles), unchecked: Boolean(work.hookChanged) } : null,
    // A wait of a program that has ended is none. `stop`: this server waits, so a page can end it.
    testSlot: live.here && work.testSlot ? { waitingSince: work.testSlot.waitingSince, stop: waitsHere(work.id) } : null,
    checks: checksOf(work), writeProtection: work.writeProtection ?? null,
    conflict: work.conflict ?? null,
    inputsChanged: work.inputsChanged?.length ? work.inputsChanged.map(({ file }) => file) : null,
    delivery: delivery ? { commit: delivery.commit, at: delivery.at, ...(delivery.testDecision && { testDecision: delivery.testDecision }),
      ...some(delivery.files ?? []) } : null,
    completion: work.completion ? { held: work.completion.held, reason: work.completion.reason ?? null } : null,
    hold: work.hold ?? null, ready: Boolean(work.ready), discarded: work.discarded ?? null, reclaimed: work.reclaimed ?? null,
    refused: workActions(work, { claimed: live.code }),
    inspectBeforeAction: open,
    busy: Boolean(open && live.code && !live.here),
  };
}

/**
 * Only what the receipt proves about the merged candidate. The tests of the build itself are in its history. `no-signal`: no test
 * said anything about it, because the project has none or their output could not be read.
 */
function checksOf({ checkedTree, checkedTests, candidate, phase }) {
  if (phase === 'checking') return 'running';
  if (!checkedTree || candidate?.tree !== checkedTree) return null;
  return checkedTests === 'passed' ? 'passed' : 'no-signal';
}

/** Newest first. The live claim is per code, so it belongs to the newest folder of that code that is not at rest. */
export function readBuildWork(project) {
  const rows = listWork(project).sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const claims = new Map();
  const taken = new Set();
  return rows.map((work) => {
    if (!work.code) return workView(work, {});
    if (!claims.has(work.code)) claims.set(work.code, startIsClaimed(project, work.code));
    const code = claims.get(work.code);
    const here = code && ACTIVE.has(work.phase) && !taken.has(work.code);
    if (here) taken.add(work.code);
    return workView(work, { code, here });
  });
}

/**
 * What a folder holds that is in no branch of the project: read from the folder itself, because an unfinished build has files that no
 * receipt names. Throws when the folder is gone or is not the one of the receipt.
 */
export function readWorkContents(project, id) {
  const work = readWork(project, id);
  const { files, commit, copyRevision } = inspectCopy(work);
  const target = inspectDestination(work);
  return { id, commit, copyRevision, ...some(files), destination: target.destination, projectChanges: some(target.files) };
}

// 2. Their size

const sizes = new Map();

async function sizeOf({ id, root, updatedAt }) {
  const known = sizes.get(id);
  if (known && known.updatedAt === updatedAt && Date.now() - known.at < SIZE_KEPT_MS) return known.bytes;
  let bytes = null;
  try {
    const { stdout } = await run('du', ['-sk', root], { timeout: 10_000 });
    const kb = Number.parseInt(stdout, 10);
    if (Number.isSafeInteger(kb)) bytes = kb * 1024;
  } catch (error) {
    console.warn('[build] WARNING: the size of the build folder ' + id + ' could not be read: ' + error.message);
  }
  if (bytes !== null) sizes.set(id, { updatedAt, at: Date.now(), bytes });
  return bytes;
}

/** `bytes` is the sum of what could be read, `unread` the number of folders it leaves out. */
export async function readBuildWorkSizes(project) {
  const there = listWork(project).filter((work) => work.id && work.phase !== 'removed' && existsSync(work.root));
  const found = {};
  const queue = [...there];
  await Promise.all(Array.from({ length: SIZE_LANES }, async () => {
    for (let work = queue.shift(); work; work = queue.shift()) found[work.id] = await sizeOf(work);
  }));
  const read = Object.values(found).filter((bytes) => bytes !== null);
  return { sizes: found, bytes: read.reduce((sum, bytes) => sum + bytes, 0), unread: there.length - read.length };
}

// 3. Before a start

/** Names only: a private copy never receives these files, and their content is nobody's business here. */
function localSettings(folders) {
  const isLocal = (folder, name) => /^\.env(\.|$)/.test(name) && !/\.(example|sample|template)$/.test(name)
    && statSync(join(folder, name), { throwIfNoEntry: false })?.isFile() && git(folder, ['ls-files', '--', name]) === '';
  return [...new Set(folders.flatMap((folder) => readdirSync(folder).filter((name) => isLocal(folder, name))))].sort();
}

/** What a start would use now. `state: 'held'` with `why` when the build engine would refuse to make a copy. */
export function readWorkStart(project) {
  let source;
  try { source = repository(project); }
  catch (error) { return { state: 'held', project, why: heldWords(error, project) }; }
  const objects = line(source.target, 'rev-parse', '--path-format=absolute', '--git-path', 'objects/info/alternates');
  if (existsSync(objects)) {
    return { state: 'held', project, why: 'This project borrows its Git objects from another folder. Make its objects local ("git repack -a -d", then remove .git/objects/info/alternates) and start again.' };
  }
  const drafts = (committable(uncommittedFiles(project) ?? [])).filter((file) => !/^(?:\.compose|\.stratum)\//.test(file));
  const { staged } = pendingFiles(source.target);
  return {
    state: 'ready', project, name: basename(project), branch: branchName(source.targetBranch), base: source.base,
    subject: line(source.target, 'log', '-1', '--format=%s', source.base),
    drafts: some(drafts), staged: staged.length,
    settings: localSettings([...new Set([project, source.target])]),
    kept: readBuildWork(project).filter((work) => work.id && !work.delivery && work.phase !== 'removed' && !work.live)
      .map(({ id, code, createdAt }) => ({ id, code, createdAt })),
  };
}

/** The same for the workflow that `mode` runs: one that can use Devin is held while Stratum refuses Devin. */
export async function readModeStart(project, { mode, devin } = {}) {
  const start = readWorkStart(project);
  if (start.state !== 'ready' || !mode) return start;
  const path = mode === 'gsd' ? gsdSpecPath(project) : resolveTemplatePath(STANDARD[mode] ?? STANDARD.feature, project);
  if (!existsSync(path)) return start; // the start itself says what is missing
  const plan = { spec: YAML.parse(readFileSync(path, 'utf8')), profiles: loadPipelineProfiles(path) };
  const why = await devinProblem(plan, { cwd: project, devin });
  return why ? { state: 'held', project, why } : start;
}

function heldWords({ message }, project) {
  if (/Check out the intended branch/.test(message)) return 'No branch is checked out in ' + basename(project) + '. Check out the branch that should receive the result, then start again.';
  if (/needs a Git project/.test(message)) return basename(project) + ' has no Git repository with a first commit. A build works from committed code. Commit the project once, then start again.';
  return message;
}

// 4. The routes

export function attachBuildWorkReadRoutes(app, { getProject = getTargetRoot, devin } = {}) {
  const answer = (what, read) => async (req, res) => {
    try { res.json(await read(getProject(), req)); }
    catch (error) {
      console.warn('[build] WARNING: ' + what + ' could not be read: ' + error.message);
      res.status(503).json({ error: what + ' could not be read.' });
    }
  };
  app.get('/api/build/work', answer('The build folders', (project) => ({ work: readBuildWork(project) })));
  app.get('/api/build/work/:id/contents', (req, res) => {
    try { res.json(readWorkContents(getProject(), req.params.id)); }
    catch (error) {
      console.warn('[build] WARNING: the contents of a build folder could not be read: ' + error.message);
      res.status(409).json({ error: 'What this folder holds could not be read.' });
    }
  });
  app.get('/api/build/work-sizes', answer('The size of the build folders', (project) => readBuildWorkSizes(project)));
  app.get('/api/build/work-start', answer('What a start would use', (project, { query }) => readModeStart(project, { mode: query.mode, devin })));
}
