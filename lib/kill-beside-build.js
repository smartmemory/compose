/**
 * kill-beside-build.js: a feature is not killed while a build of it is open.
 *
 * Such a build goes on, can ask a question later and can commit, for a feature that says "killed". So the build is stopped
 * first, with the Stop that is there, and once that stop is confirmed the feature can be killed. Asked by every writer of
 * "killed": the item on the page and the phone (server/vision-routes.js) and the status writer (lib/feature-writer.js).
 */
import { join } from 'node:path';
import { openBuilds } from './build-record.js';
import { startIsClaimed } from './build-start-claim.js';

const KIND = { bug: 'fix', plan: 'plan run', new: '"New" run', gsd: 'GSD run' };
const COMMAND = { bug: 'compose fix', plan: 'compose plan' };

export class KillBesideBuild extends Error {
  constructor(message) {
    super(message);
    this.name = 'KillBesideBuild';
    this.code = 'KILL_BESIDE_BUILD';
    this.status = 409;
  }
}

function words(code, build) {
  if (!build) return `${code} was not killed, because a run of it is just starting or ending. Look at Live build, then try again.`;
  const kind = KIND[build.mode] ?? 'build';
  const state = build.status === 'stopping' ? 'was asked to stop and its end is not confirmed yet' : 'is still open and could go on to change files';
  const step = build.currentStepId ? ` (at step ${build.currentStepId})` : '';
  const terminal = build.mode === 'gsd' || build.mode === 'new' ? '' : `, or with "${COMMAND[build.mode] ?? 'compose build'} ${code} --abort" in a terminal`;
  return `${code} was not killed, because its ${kind}${step} ${state}: stop it first in Live build${terminal}, then kill ${code}.`;
}

/** Throws KillBesideBuild while a run of `code` is running, waiting, paused or not proven to have stopped. */
export function refuseKillBesideBuild(root, code) {
  if (!root || !code) return;
  const build = openBuilds(join(root, '.compose', 'data')).find((open) => open.featureCode === code);
  if (build || startIsClaimed(root, code)) throw new KillBesideBuild(words(code, build));
}
