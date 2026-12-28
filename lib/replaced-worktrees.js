/** A revised wave has a new set of lanes. A prior lane may still contain
 * a person's edits. Only release it once the run has actually finished
 * and the exact rejected work is recoverable outside the temporary tree. */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fanoutGit as git } from './consumer-fanout.js';
import { keepBeside, laneDiff } from './wave-hand-work.js';

const digest = text => createHash('sha256').update(text).digest('hex');

function checkLane(record, runRoot) {
  const { key, path, baseCommit } = record;
  const expected = join(realpathSync(runRoot), 'worktrees', digest(key).slice(0, 32));
  if (realpathSync(path) !== expected || git(path, ['rev-parse', 'HEAD']) !== baseCommit ||
      git(path, ['rev-parse', '--abbrev-ref', 'HEAD']) !== 'HEAD') {
    throw new Error('the worktree or its revision changed');
  }
  if (git(path, ['diff', '--cached', '--name-only', '-z'])) throw new Error('there are staged changes');
  if (git(path, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'])) {
    throw new Error('there are ignored files outside the saved patch');
  }
}

export function releaseReplaced(artifacts, cumulativeDiff) {
  const { journal, targetCwd, runRoot, runId } = artifacts;
  const archived = new Set();
  for (const record of journal.worktrees) {
    if (!record.superseded) continue;
    const entries = journal.issuances.filter(e => e.worktreeKey === record.key);
    for (const entry of entries) archived.add(entry.dispatchToken);
    if (record.cleanedAt || !existsSync(record.path)) continue;
    try {
      const last = entries.findLast(entry => entry.hadCumulativeDiff);
      if (!last || last.state !== 'superseded' || typeof last.diff !== 'string' || digest(last.diff) !== last.diffDigest) {
        throw new Error('the last patch could not be verified');
      }
      const verify = () => {
        checkLane(record, runRoot);
        const actual = record.mergeBase
          ? laneDiff(targetCwd, record.path, record.baseCommit, record.mergeBase)
          : cumulativeDiff(record.path, record.baseCommit);
        if (actual !== last.diff) throw new Error('the worktree contains additional edits');
      };
      verify();
      if (last.diff) {
        const copy = keepBeside(targetCwd, runId, `replaced-${record.generation}-${randomUUID()}.patch`, last.diff);
        if (digest(readFileSync(join(targetCwd, copy))) !== last.diffDigest) throw new Error('patch copy did not match');
        record.savedPatch = copy;
        verify();
      }
      git(targetCwd, ['worktree', 'remove', '--force', record.path], { timeout: 60_000 });
      record.cleanedAt = new Date().toISOString();
      record.cleanupReason = 'replaced by a later wave';
      delete record.retainedReason;
    } catch (error) {
      record.retainedReason = error.message;
      console.warn(`[build] Kept the earlier worktree at ${record.path} because ${error.message}.`);
    }
  }
  return archived;
}
