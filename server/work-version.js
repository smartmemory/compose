/**
 * work-version.js: which version of the work a record is about (COMP-V2-GAPS-WAVE-1, B-LC1 and B-OL1 to 3).
 *
 * One shape for a step in a feature's history and for a question: `{ commit, uncommitted, plan }`.
 *   commit       the full commit the project was on; null when nobody can tell (no Git, no commit yet)
 *   uncommitted  true when files of the project (Compose's own `.compose/` aside) differed from that commit; null = unknown
 *   plan         the hash of the feature's plan.md, the same mark a gate keeps of its file; null when there was no readable plan
 *   repo         the folder name of another repository, only when `commit` is a commit there
 * It is read when the record is written. A record without it is of an unknown version, and nothing fills it in afterwards.
 */
import path from 'node:path';
import { gateFile } from './gate-review.js';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { git } from '../lib/checkpoint/git.js';

const NAME = /^[A-Za-z0-9][\w.-]*$/;

function planMark(root, featureCode) {
  if (typeof featureCode !== 'string' || !NAME.test(featureCode)) return null;
  const file = path.relative(root, path.join(resolveFeaturesPathFromConfig(root), featureCode, 'plan.md'));
  return gateFile(root, file)?.hash ?? null;
}

const fullCommit = (root, ref) => git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]) || null;

/**
 * The version of `featureCode`'s work in `root` now. `named` is the commit a completion named, in `namedRoot`: that one is the
 * version then, and a name that is no commit there leaves it unknown instead of falling back to where the project stands.
 */
export function workVersion(root, featureCode, { named, namedRoot = root } = {}) {
  const plan = planMark(root, featureCode);
  if (named) {
    const elsewhere = namedRoot !== root;
    return { commit: fullCommit(namedRoot, String(named).trim()), uncommitted: null, plan, ...(elsewhere && { repo: path.basename(namedRoot) }) };
  }
  const commit = fullCommit(root, 'HEAD');
  const status = commit && git(root, ['status', '--porcelain', '--', '.', ':(exclude,glob)**/.compose/**']);
  return { commit, uncommitted: typeof status === 'string' && commit ? status !== '' : null, plan };
}
