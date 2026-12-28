/** Create a full local clone, without shared refs, writable links or a remote push destination. */
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gitSpawn } from '../git-process.js';
import { processTermination } from '../process-termination.js';
import { agentAtWork } from '../program-end.js';
import { ancestor, checkPrivate, git, gitEnvironment, targetTip } from './git.js';
import { renewPolicy } from './git-settings.js';
import { returnInputs } from './inputs.js';
import { bringLargeFiles } from './large-files.js';
import { activateWork, assertOwned, checkpoint, contains, readWork, reserveWork } from './record.js';
import { carryPolicy, prepareInputs } from './setup.js';
import { checkSubmodules } from './submodules.js';

export async function createWork(options) {
  const { signal } = options;
  signal?.throwIfAborted();
  const work = reserveWork(options);
  try {
    checkSubmodules(work);
    // 1. No checkout until the target's identity, filters and hook paths have been installed.
    const source = work.targetBranch.slice('refs/heads/'.length);
    await run(work, work.target, ['clone', '--local', '--no-hardlinks', '--no-checkout', '--no-tags',
      '--single-branch', '--branch', source, '--origin', 'origin', '--', work.target, work.root], signal);
    assertOwned(work);
    if (existsSync(join(work.root, '.git/objects/info/alternates'))) {
      throw new Error('The source uses a borrowed object store. Make its objects local before starting a build.');
    }
    git(work.root, ['remote', 'remove', 'origin']);
    git(work.root, ['branch', '-m', work.branch]);
    carryPolicy(work);
    bringLargeFiles(work, work.base);
    // 2. Checkout the saved revision, even if a second build advanced the target in the meantime.
    // No hook runs here: what it would call is not in the copy yet.
    await run(work, work.root, ['-c', 'core.hooksPath=/dev/null', 'checkout', '-qB', work.branch, work.base], signal);
    targetTip(work);
    activateWork(work);
    // 3. Keep project-owned working inputs separate from source changes.
    const inputs = options.inputs?.map(path => {
      if (!options.item || contains(work.target, resolve(path))) return path;
      return { path: join(realpathSync(dirname(path)), basename(path)), file: join(work.subdir, options.item, basename(path)) };
    });
    await prepareInputs(work, { ...options, inputs });
    return work;
  } catch (error) {
    checkpoint(work, 'setup-failed', { reason: error.message });
    throw new Error('Build setup stopped. ' + error.message + ' Folder of this start: ' + dirname(work.root), { cause: error });
  }
}

// Resume only the exact recorded checkout. Reusing a feature code is never sufficient.
export function resumeWork({ project, id, code, mode, target = project, flowId }) {
  const work = readWork(project, id);
  if (work.code !== code || work.mode !== mode || (flowId && work.flowId !== flowId) ||
      realpathSync(target) !== join(work.target, work.subdir) || work.delivery ||
      ['creating', 'setup', 'setup-failed', 'removed'].includes(work.phase)) {
    throw new Error('This saved build folder does not match the requested attempt.');
  }
  assertOwned(work);
  targetTip(work);
  renewPolicy(work);
  const tip = checkPrivate(work);
  reopen(work, tip);
  return work;
}

// Agents go on in this copy, so nothing that was saved, checked or approved before counts for what they will leave.
function reopen(work, tip) {
  const previous = work.candidate?.previous;
  const start = previous && ancestor(work.root, previous, tip) ? previous : work.start;
  checkpoint(work, 'working', { status: null, reason: null, hold: null, conflict: null, ready: null, seal: null, candidate: null,
    checkedTree: null, checkedTests: null, approvedTree: null, reviewed: false, completion: null, inputsChanged: null, inputsAccepted: null, stagedTree: null,
    ...(start && { start }) }); // the copy already contains the project up to here: that is not work of this build
  returnInputs(work);
}

// A canceled checkout may still have filters or hook descendants. Wait for its process group before releasing ownership.
async function run(work, cwd, args, signal) {
  signal?.throwIfAborted();
  const group = process.platform !== 'win32';
  const child = gitSpawn(args, { cwd, detached: group, env: gitEnvironment(), stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = processTermination(child, group);
  const unregister = agentAtWork(stop.terminate);
  const abort = () => { void stop.terminate(); };
  let error;
  let detail = '';
  child.once('error', e => { error = e; });
  child.stderr.setEncoding('utf8').on('data', chunk => { detail = (detail + chunk).slice(-2048); });
  signal?.addEventListener('abort', abort, { once: true });
  try {
    checkpoint(work, 'creating', { creatingPid: child.pid, creatingStep: args[0] });
    await stop.close;
    await stop.finish();
    signal?.throwIfAborted();
    if (error || child.exitCode !== 0) throw error ?? new Error('Git ' + args[0] + ' failed. ' + detail.trim());
    checkpoint(work, 'creating', { creatingPid: null, creatingStep: null });
  } catch (failure) {
    await stop.terminate();
    throw failure;
  } finally {
    signal?.removeEventListener('abort', abort);
    unregister();
  }
}
