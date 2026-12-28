/** Is a build of this person at work, in any project? A setting that agents must not reach waits until none is. */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startIsClaimed } from '../build-start-claim.js';

/** The code of one build at work, or null. Every private copy names its project beside it. */
export function buildAtWork(copies = join(realpathSync(homedir()), '.compose', 'builds')) {
  if (!existsSync(copies)) return null;
  for (const name of readdirSync(copies)) {
    let owner;
    try { owner = JSON.parse(readFileSync(join(copies, name, 'owner.json'), 'utf8')); } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) console.warn('[build] WARNING: ' + join(copies, name) + ' does not say whose it is: ' + error.message);
      continue;
    }
    if (owner?.project && owner.code && startIsClaimed(owner.project, owner.code)) return owner.code;
  }
  return null;
}
