import { wsFetch } from './wsFetch.js';
import { withComposeToken } from './compose-api.js';

/** The question before a build is stopped, the same on the page and on the phone. */
export const stopQuestion = (code) => ({
  title: `Stop the build of ${code || 'this project'}?`,
  body: 'Its agents are ended. You can start it again later.',
  confirmLabel: 'Stop the build',
  destructive: true,
});

export const NOT_PAIRED_TO_STOP = 'This browser is not paired with Compose, so it cannot stop a build.';
export const isNotPaired = (status) => status === 401 || status === 403;
/** Two records of the same build? Before its run exists, a build is known by when it started. */
export const sameBuild = (a, b) => Boolean(a && b) && a.featureCode === b.featureCode
  && (a.startupId && b.startupId ? a.startupId === b.startupId
    : a.flowId && b.flowId ? a.flowId === b.flowId : a.startedAt === b.startedAt);
/** A read-only selection follows a resumed workflow. A Stop still names the original start. */
export const sameWorkflowRun = (a, b) => a?.flowId && b?.flowId
  ? a.featureCode === b.featureCode && a.flowId === b.flowId
  : sameBuild(a, b);
export const attemptOfBuild = (build) => ({
  flowId: build.flowId ?? null, pid: build.pid ?? null, startedAt: build.startedAt ?? null,
  ...(build.startupId && { startupId: build.startupId }),
});

/** Asks the service to stop the build that is shown. @returns {Promise<{ok: boolean, notPaired?: boolean, text?: string}>} */
export async function stopBuild(build) {
  try {
    const res = await wsFetch('/api/build/abort', {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ featureCode: build.featureCode, attempt: attemptOfBuild(build) }),
    });
    const said = await res.json().catch(() => null);
    if (res.ok) return { ok: true };
    console.warn(`[stop build] WARNING refused (${res.status}): ${said?.reason ?? said?.error ?? 'no reason given'}`);
    if (isNotPaired(res.status)) return { ok: false, notPaired: true, text: NOT_PAIRED_TO_STOP };
    return { ok: false, text: said?.message || 'Compose could not stop the build. Try again.' };
  } catch (error) {
    console.warn('[stop build] WARNING no answer:', error);
    return { ok: false, text: 'Compose did not answer, so it is not known whether the build stops. Look at the build before you try again.' };
  }
}
