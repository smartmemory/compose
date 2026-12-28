// Enrollment in the workspace alone is never permission to write or choose observation sources.
import { homedir } from 'node:os';
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from './roadmap-journal.js';

// The policy every roadmap writer uses: the COMPOSE_ROADMAP_POLICY override, else the host file.
export function hostPolicy(root) {
  return process.env.COMPOSE_ROADMAP_POLICY ? JSON.parse(process.env.COMPOSE_ROADMAP_POLICY) : readHostBinding(root);
}

export function readHostBinding(root) {
  const file = join(homedir(), '.compose', 'roadmap-authorities', hash(root) + '.json');
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st || !st.isFile() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.() || realpathSync(file) !== file)
    return null;
  const binding = JSON.parse(readFileSync(file, 'utf8'));
  return binding.root === root ? binding : null;
}
