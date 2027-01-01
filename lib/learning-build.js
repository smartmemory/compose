// Attach the compatibility of this build, never its prompt, token, input text, full path or host name.
// Earlier terminal records stay readable but cannot establish independent, comparable work.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, hostname, release } from 'node:os';
import { routingDigest } from './model-router.js';

/** Only a finished Compose build and an identical engine record can identify a comparison. */
export function learningBuild(dataDir, build) {
  const {featureCode,flowId,mode,startedAt,completedAt} = build;
  if (typeof flowId !== 'string' || !/^[\w-]+$/.test(flowId) || !featureCode || !mode ||
      !(Date.parse(startedAt) <= Date.parse(completedAt))) return;
  try {
    const root = process.env.STRATUM_STATE_ROOT || join(homedir(),'.stratum','ts','flows');
    const path = join(root,flowId+'.json');
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return;
    const run = JSON.parse(readFileSync(path,'utf8'));
    if (run.id !== flowId || typeof run.flowName !== 'string' || !run.flowName ||
        run.input?.featureCode !== featureCode || !run.spec || run.revisionDigest !== routingDigest(run.spec) ||
        realpathSync(run.workspaceRoot) !== realpathSync(join(dataDir,'..','..')) ||
        !['completed','failed'].includes(run.status)) return;
    const {featureCode:work,description,...settings} = run.input;
    const runtime = [hostname(), process.platform, release(), process.arch, process.versions.node];
    const signature = routingDigest({mode,revision:run.revisionDigest,runtime,settings});
    return {version:1,flow:run.flowName,revision:run.revisionDigest,signature,
      work:routingDigest(work),proof:routingDigest({id:flowId,start:startedAt,end:completedAt,signature})};
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[learning] Could not verify this build for later comparison.');
    return undefined;
  }
}

/** Look up an exact run only. Multiple terminal rows, incomplete identity or inconsistent times stay unverified. */
export function buildIndex({builds,damaged}) {
  const byRun = new Map(), byWork = new Map();
  for (const row of builds) {
    if (!row.flowId) continue; // no step ever ran
    const work = routingDigest(row.featureCode);
    byWork.set(work,[...byWork.get(work) ?? [],row]);
    byRun.set(row.flowId, byRun.has(row.flowId) ? null : row);
  }
  /** Another build of the same feature began first, or cannot say when it began. Verified for comparison or not. */
  const repeats = (item,runId) => (byWork.get(item.work) ?? []).some(b =>
    b.flowId !== runId && !(Date.parse(b.startedAt) >= Date.parse(item.start)));
  return { damaged, repeats, match(row,sample) {
    const build = byRun.get(row.runId);
    const identity = build?.learning;
    if (!identity || identity.version !== 1 || identity.flow !== sample.flow ||
        !/^[a-f0-9]{64}$/.test(identity.signature) || identity.work !== routingDigest(build.featureCode) ||
        identity.proof !== routingDigest({id:row.runId,start:build.startedAt,end:build.completedAt,signature:identity.signature})) return null;
    const steps = build.steps?.filter(s => s.id === sample.stepId) ?? [];
    if (steps.length !== 1 || !(Date.parse(build.startedAt) <= Date.parse(row.at) &&
      Date.parse(row.at) <= Date.parse(build.completedAt))) return null;
    const {cost_usd,usd_source,usd_unknown_count} = build;
    const priced = usd_source === 'reported' && usd_unknown_count === 0 && Number.isFinite(cost_usd) && cost_usd >= 0;
    return { work:identity.work, signature:identity.signature, start:build.startedAt, end:build.completedAt,
      retry:build.retryOf != null || steps[0].retries > 0 || row.reportedUse?.attempt > 1,
      micro:priced && Number.isSafeInteger(Math.round(cost_usd*1e6)) ? Math.round(cost_usd*1e6) : null };
  }};
}
