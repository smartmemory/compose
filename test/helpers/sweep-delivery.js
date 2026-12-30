// The worker boundary for Build all tests. Use the actual claims, completion
// writer and project files in place of running a paid workflow.
import { completionGate } from '../../lib/completion-gate.js';
import { withBuildClaim, startIsClaimed, SWEEP } from '../../lib/build-start-claim.js';
import { put, read } from './build-work.js';

export const jobs = new Map();

export function runBuild(code, { cwd, description }) {
  return withBuildClaim(cwd, code, 'feature', async () => {
    const job = jobs.get(cwd);
    if (!job || !startIsClaimed(cwd, SWEEP)) throw Error('Expected the confirmed project under its sweep claim');
    job.started.push(code);
    if (job.edit && code === job.when) {
      const before = read(cwd, 'ROADMAP.md');
      const after = job.edit(before);
      if (after === before) throw Error('The edit did not change this layout');
      put(cwd, 'ROADMAP.md', after);
    }
    if (code === job.when) await job.during?.();
    await job.each?.(code, description);
    const result = await completionGate({ workspaceRoot: cwd, featureCode: code, testsPass: true });
    if (!result.ok || result.partial) throw Error(JSON.stringify(result));
    await job.after?.(code);
    return { ok: true };
  });
}

export function deleteActiveBuild() { throw Error('No worker process in this project'); }
