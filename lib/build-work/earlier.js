/** What the last build of an item left behind, decided under the claim before a new start writes anything. */
import { existsSync } from 'node:fs';
import { listWork } from './record.js';
import { recoverWorkspaces } from './recovery.js';

/** The words "Refusing to start" are read by the start route, which answers 409. */
export class WorkWaiting extends Error {
  constructor(message, work) {
    super('Refusing to start: ' + message);
    this.name = 'WorkWaiting';
    this.code = 'BUILD_WORK_WAITING';
    this.work = work;
  }
}

const merged = work => 'the last build of ' + work.code + ' is already merged as ' + work.delivery.commit.slice(0, 10);

function lastOf(project, flowId) {
  return flowId ? listWork(project).filter(work => work.flowId === flowId).sort((a, b) => a.createdAt < b.createdAt ? 1 : -1)[0] ?? null : null;
}

/** The copy of this run is gone, so its remaining steps have nothing to go on with. Runs of older versions had no copy. */
export function copyIsGone(project, flowId) {
  const work = lastOf(project, flowId);
  return Boolean(work && (work.phase === 'removed' || !existsSync(work.root)));
}

/** Where a run worked. A copy keeps its own Git state, or is gone with it. Runs of older versions worked in the project. */
export function folderOfRun(project, flowId) {
  const work = lastOf(project, flowId);
  return work ? { cwd: work.cwd, isPrivate: true, gone: copyIsGone(project, flowId) } : { cwd: project, isPrivate: false, gone: false };
}

function nameOthers(project, code, last) {
  const others = listWork(project).filter(work => work.code === code && work.id !== last?.id && work.seal?.files.length !== 0 &&
    !work.delivery && !['removed', 'creating', 'setup', 'setup-failed', 'unreadable'].includes(work.phase));
  for (const work of others) {
    console.warn('[build] An earlier build of ' + code + ' is not merged: ' + work.root + (work.ready ? '. Merge it with `compose builds merge ' + work.id + '`' : '') +
      '. Discard it with `compose builds discard ' + work.id + '`.');
  }
}

/**
 * A finished build is merged, never built twice. Returns { fresh: true } when there is nothing to go on with.
 * @param {boolean} a.resume  the person asked for that very run, not only for a build of the item
 */
export async function settleEarlier({ project, code, flowId, fresh, resume }) {
  const recovered = await recoverWorkspaces(project, { own: code });
  const late = recovered.find(work => work.code === code && work.delivery && work.flowId === flowId);
  if (late && !fresh) throw new WorkWaiting(merged(late) + '. The program had ended before it could say so. Start again if you want another build.', late);
  const last = fresh ? null : lastOf(project, flowId);
  nameOthers(project, code, last);
  if (!last) return {};
  if (last.delivery) {
    if (resume) throw new WorkWaiting(merged(last) + '. There is nothing left to go on with.', last);
    return { fresh: true };
  }
  if (last.phase === 'removed' || !existsSync(last.root)) {
    const what = last.phase === 'removed' ? 'was ' + (last.discarded ? 'discarded' : 'removed') : 'is missing: ' + last.root;
    if (resume) throw new WorkWaiting('the build folder of this run ' + what + '. Its steps have nothing to go on with. Start the build from the beginning.', last);
    console.warn('[build] The build folder of the last run of ' + code + ' ' + what + '. This build starts from the beginning.');
    return { fresh: true };
  }
  // Failed checks need another look by an agent. Everything else needs only the merge.
  if (last.ready && last.hold?.kind !== 'checks') {
    throw new WorkWaiting('the last build of ' + code + ' is finished and not merged. ' + (last.reason ?? '') +
      ' Merge it with `compose builds merge ' + last.id + '` or on the build page, discard it, or start from the beginning with --fresh.', last);
  }
  return {};
}
