/** Attribute actions to the build that initiated them, even when another
 * build or a manual request is running in the same server process. */
import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage();

export const withBuildIdentity = work => scope.run({ id: null }, work);

export function selectBuildIdentity(id) {
  scope.getStore().id = id;
}

/** Undefined outside a build. The CLI can still inherit its caller's id. */
export const scopedBuildId = () => scope.getStore()?.id;

// Agent processes receive this build's control directory without mutating server-wide process.env.
export function selectBuildWork(work) {
  scope.getStore().work = work;
}

export const scopedBuildWork = () => scope.getStore()?.work;

/** For a record of this very build: that an agent worked in it without the protection of the original project. Else nothing. */
export function scopedProtection({ featureCode }) {
  const work = scopedBuildWork();
  return work?.writeProtection && work.code === featureCode ? { writeProtection: work.writeProtection } : {};
}

/** The same for what a run answers to its caller. */
export const withProtection = (featureCode, answer) => (answer && typeof answer === 'object'
  ? Object.assign(answer, scopedProtection({ featureCode })) : answer);
