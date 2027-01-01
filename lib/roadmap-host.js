// Enrollment in the workspace alone is never permission to write or choose observation sources.
import { ownership } from './roadmap-reader/membership.js';
import { qualified } from './roadmap-execution.js';
import { deriveId } from './discover-workspaces.js';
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

// Use this same host binding when releasing a manual hold on a reviewed plan.
export function roadmapScope(root, input) {
  const policy = hostPolicy(root);
  if (
    !policy ||
    policy.root !== root ||
    !policy.actor?.trim() ||
    policy.workspace !== input.workspace ||
    deriveId({ root }).id !== policy.workspace ||
    !Object.hasOwn(policy.projects, input.project)
  )
    throw Error('Roadmap access denied');
  const rules = ownership(root);
  return {
    ...policy.projects[input.project],
    root,
    membershipDigest: rules.member ? hash(rules.member) : undefined,
    assertOwned: code => rules.assert(qualified(input.project, code)),
    verifyMembership() {
      if (hash(ownership(root).member) !== hash(rules.member)) throw Error('Roadmap membership changed');
    },
    actor: policy.actor,
    // A reviewed plan belongs to this owner. Enrolling a second, unrelated
    // project must not revoke this one's approval or prevent lifting its stop.
    planPolicy: hash({ ...policy, projects: { [input.project]: policy.projects[input.project] },
      activity: undefined, ...(rules.member ? { membership: rules.member } : {}) }),
    policy: hash({ ...policy, activity: undefined, ...(rules.member ? { membership: rules.member } : {}) }),
    retryPolicy: hash({ ...policy, activity: undefined, root: undefined }),
  };
}
