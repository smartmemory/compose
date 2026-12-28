import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';

// A consistency check for local writers, never a substitute for access control.
// Two worktrees can intentionally have the same workspace ID and feature codes.
export const ROOT_HEADER = 'x-compose-expected-root';
export function rootBinding(root) {
  return createHash('sha256').update(realpathSync(root)).digest('hex');
}
