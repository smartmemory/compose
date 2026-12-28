/** Proof-bound teardown and restart. Unmerged work stays inspectable, even after the start claim is gone. */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { claimBuildStart, startIsClaimed } from '../build-start-claim.js';
import { withDirLock } from '../dir-lock.js';
import { ancestor, head, line, paths, targetTip, tree } from './git.js';
import { settingsFolder } from './git-settings.js';
import { reasonOf } from './held.js';
import { bringKeptWork } from './keep-beside.js';
import { assertMarker, assertOwned, checkpoint, listWork, readWork } from './record.js';
import { recoverDelivery, removeRef } from './deliver.js';
import { pendingFiles, requireClean } from './seal.js';
import { dropModules } from './modules.js';

const run = promisify(execFile);

// 1. Remove one copy. Only the three callers below decide that it may go.

const isEmpty = folder => existsSync(folder) && !readdirSync(folder).length;

/**
 * Nothing in the copy that is only there: no late file, commit, branch or linked folder. Asked every time the copy still
 * stands in its place, also when an earlier cleanup stopped halfway, because the person can have worked in it since.
 */
function requireNothingLeft(work) {
  assertOwned(work);
  const commit = work.delivery?.commit ?? work.seal?.commit;
  if (commit) requireClean(work, commit);
  else if (!asItStarted(work)) throw new Error('The unused copy ' + work.root + ' has changed since. Look at it, then discard it.');
  if (commit || checkedOut(work)) checkReferences(work);
}

/** Say first why the copy goes, so that a crash in the middle is finished and never reported as something else. */
async function retire(work, why = {}) {
  const parent = dirname(work.root);
  const retiring = join(parent, 'removing');
  const discarded = work.discarded ?? why.discarded; // the person's order covers whatever is in it
  if (!discarded && existsSync(work.root)) requireNothingLeft(work);
  if (work.phase !== 'removing') checkpoint(work, 'removing', why);
  if (existsSync(parent) && !isEmpty(parent)) {
    assertMarker(work);
    if (existsSync(work.root)) {
      if (existsSync(retiring)) throw new Error('An earlier cleanup needs review. Check ' + retiring);
      if (!work.discarded) bringKeptWork(work);
      renameSync(work.root, retiring);
    }
    if (existsSync(retiring)) {
      if (realpathSync(retiring) !== retiring) throw new Error('The cleanup folder has moved.');
      await rm(retiring, { recursive: true });
    }
    rmSync(settingsFolder(work), { recursive: true, force: true });
    rmSync(join(parent, 'owner.json'));
  }
  if (existsSync(parent)) rmdirSync(parent);
  checkpoint(work, 'removed', { dependencies: [], ...(work.delivery && { reason: null }) });
}

export async function cleanupWork(work) {
  if (!work.delivery?.commit) throw new Error('Missing proof of delivery. Retain the private work.');
  if (work.phase === 'removed') return;
  const { commit, tree: verified } = work.delivery;
  if (!ancestor(work.target, commit, head(work.target)) || tree(work.target, commit) !== verified) {
    throw new Error('Review the recorded delivery before removing this private folder.');
  }
  if (work.phase !== 'removing' && existsSync(dirname(work.root))) {
    assertMarker(work);
    if (!existsSync(work.root)) throw new Error('Build folder missing before cleanup.');
    requireNothingLeft(work);
    removeRef(work, commit);
  }
  await retire(work);
}

// A checkpoint of a wave that Compose itself wrote: a state the folder went through on its way to the seal.
function isWaveCheckpoint(work, name) {
  const flow = name.match(/^refs\/heads\/compose\/wave\/(.+)$/)?.[1];
  if (!flow) return false;
  const subjects = line(work.root, 'log', '--format=%s', work.base + '..' + name, '--').split('\n').filter(Boolean);
  return subjects.length > 0 && subjects.every(subject => subject.startsWith('Compose wave ') && subject.includes(' run ' + flow + ' gate '));
}

function checkReferences(work) {
  const expected = 'refs/heads/' + work.branch;
  const refs = line(work.root, 'for-each-ref', '--format=%(refname)').split('\n').filter(name => !isWaveCheckpoint(work, name));
  const folders = paths(work.root, 'worktree', 'list', '--porcelain', '-z').filter(x => x.startsWith('worktree '));
  if (refs.length !== 1 || refs[0] !== expected || folders.length !== 1) {
    throw new Error('Review extra branches, refs or linked worktrees before cleanup.');
  }
}

/** A person's explicit order. The caller has checked the claim, the confirmation and that nothing was merged. */
export async function discardWork(work) {
  if (work.delivery || work.incoming) throw new Error('A merge of this build has begun. It cannot be discarded.');
  if (existsSync(work.root)) assertOwned(work);
  await retire(work, { discarded: { at: new Date().toISOString(), ...(work.seal && { commit: work.seal.commit }) }, hold: null, conflict: null });
}

/** A build that ended well and changed nothing: its copy equals the start. */
export async function reclaimWork(work) {
  await retire(work, { reclaimed: { at: new Date().toISOString() } });
}

/** A copy in which no agent ever ran and no file differs from its start holds nobody's work. */
function neverUsed(work) {
  if (work.phase !== 'setup-failed' || work.flowId || work.seal || work.history.some(row => row.phase === 'running')) return false;
  if (!existsSync(work.root)) return true;
  assertOwned(work);
  if (!checkedOut(work)) return true; // the checkout itself never ended
  try { checkReferences(work); } catch { return false; } // somebody keeps a branch in it
  return asItStarted(work);
}

const checkedOut = work => work.history.some(row => ['setup', 'working'].includes(row.phase));

function asItStarted(work) {
  if (!checkedOut(work)) return true;
  const seeded = new Set(work.inputs?.map(row => row.file));
  const { staged, unstaged } = pendingFiles(work.root);
  return head(work.root) === work.base && ![...staged, ...unstaged].some(file => !seeded.has(file));
}

// 2. After a program that ended without a word

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};
const interrupted = {
  creating: 'The program ended while the copy was being made. Nothing was built. Start the build again.',
  setup: 'The program ended while the copy was being prepared. Nothing was built. Start the build again.',
  other: 'The program ended during this build. Its work is saved in the build folder. Start the build again to go on, or discard it.',
  ready: 'The program ended before the merge. The build itself is finished. Merge it again.',
};
const active = ['working', 'running', 'sealing', 'sealed', 'checking', 'checked', 'delivering'];

function needsRecovery(work) {
  if (['unreadable', 'removed'].includes(work.phase)) return false;
  if (work.phase === 'paused') return Boolean(work.incoming);
  if (work.phase === 'retained') return Boolean(work.incoming || work.delivery || work.dependencies?.length || work.copying);
  return true;
}

// The program ended between the merge and the completion of the item. The copy goes after both.
async function closeAndClean(work) {
  const { closeMerged, inBuild } = await import('./complete.js'); // it needs the whole completion, a start with nothing to recover does not
  await inBuild(work, () => closeMerged(work));
  await cleanupWork(work);
}

/** The caller holds the claim of this item. A merge is only ever confirmed or taken back here, never begun. */
export async function recoverWork(work) {
  try {
    if (['creating', 'setup'].includes(work.phase)) {
      if (work.creatingPid && alive(work.creatingPid)) return; // Git still writes there
      checkpoint(work, 'setup-failed', { reason: interrupted[work.phase], creatingPid: null, copying: null });
    }
    if (work.phase === 'removing' && !work.delivery) {
      if (!work.discarded && !work.reclaimed) throw new Error('Nothing says why this copy was being deleted. It stays. Look at ' + dirname(work.root) + ', then discard it.');
      return await retire(work);
    }
    if (!work.delivery && work.incoming) {
      await withDirLock(join(work.common, 'compose-delivery.lock'), () => recoverDelivery(work));
    }
    if (work.delivery) return await closeAndClean(work);
    if (neverUsed(work)) return await retire(work, { reclaimed: { at: new Date().toISOString() } });
    if (active.includes(work.phase)) {
      checkpoint(work, 'retained', { reason: work.ready ? interrupted.ready : work.reason ?? interrupted.other, status: work.ready ? 'complete' : 'failed' });
    }
    if (work.phase === 'retained' && existsSync(work.root)) await dropModules(work);
  } catch (error) {
    const reason = reasonOf(error);
    console.warn('[build] WARNING: the saved build ' + work.id + ' of ' + work.code + ' needs a look. ' + reason);
    if (work.reason !== reason) checkpoint(work, work.phase, { reason });
  }
}

/** Never replay a merge on open. `own` = the item whose claim the caller holds already. */
export async function recoverWorkspaces(project, { own } = {}) {
  const recovered = [];
  for (const observed of listWork(project)) {
    if (!needsRecovery(observed) || (observed.code !== own && startIsClaimed(project, observed.code))) continue;
    let release;
    try { release = observed.code === own ? null : claimBuildStart(project, observed.code, 'recovery'); } catch (error) {
      if (error.code === 'BUILD_ALREADY_CLAIMED') continue;
      throw error;
    }
    try {
      const work = readWork(project, observed.id);
      if (needsRecovery(work)) await recoverWork(work);
      recovered.push(work);
    } catch (error) { // its own receipt could not be written: that never stops another item
      console.warn('[build] WARNING: the saved build ' + observed.id + ' of ' + observed.code + ' could not be looked after. ' + reasonOf(error));
    } finally { release?.(); }
  }
  return recovered;
}

// 3. What is kept

async function sizeOf(work) {
  try {
    assertOwned(work);
    const { stdout } = await run('du', ['-sk', work.root], { timeout: 10000 });
    return { size: Number.parseInt(stdout, 10) * 1024 };
  } catch (error) {
    if (!existsSync(work.root ?? '')) return { size: null, problem: 'The build folder ' + work.root + ' is missing. Its work cannot be merged.' };
    console.warn('[build] WARNING: the size of ' + work.root + ' could not be read. ' + error.message);
    return { size: null };
  }
}

// Report size on demand, never on every build event or for folders that have already gone.
export async function workSummary(project) {
  const retained = [];
  let bytes = 0;
  for (const work of listWork(project)) {
    if (work.phase === 'removed' || (work.code && startIsClaimed(project, work.code))) continue;
    const { size, problem } = work.phase === 'unreadable' ? { size: null } : await sizeOf(work);
    bytes += size ?? 0;
    retained.push({ id: work.id, code: work.code, flowId: work.flowId, createdAt: work.createdAt,
      ageMs: work.createdAt ? Date.now() - Date.parse(work.createdAt) : null,
      bytes: size, phase: work.phase, path: work.root, reason: problem ?? work.reason ?? 'Unmerged work retained for review.',
      ...(work.writeProtection && { writeProtection: work.writeProtection }), delivered: work.delivery?.commit, retryable: Boolean(work.ready && !work.delivery && !problem), ...(work.file && { file: work.file }) });
  }
  return { retained, bytes };
}
