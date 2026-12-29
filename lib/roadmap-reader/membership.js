// A composition names other registered workspaces. It cannot register one, select a folder,
// change work links or make a child's records writable in its parent.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { guardedFile } from '../roadmap-entry-read.js';

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const recordPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/;
function check(ok) {
  if (!ok) throw Error('Invalid roadmap membership');
}
const keys = (o, names) =>
  o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => names.includes(k));
function ids(list) {
  check(
    Array.isArray(list) &&
      list.every((x) => {
        if (typeof x !== 'string') return false;
        const parts = x.split(':');
        return (
          parts.length <= 2 && recordPattern.test(parts.at(-1)) && (parts.length === 1 || idPattern.test(parts[0]))
        );
      }) &&
      new Set(list).size === list.length,
  );
  return list;
}
export function membershipOf(root) {
  const file = join(root, '.compose', 'roadmap.json');
  let st;
  try {
    st = lstatSync(file);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  check(st.isFile() && st.size <= 262144 && realpathSync(file) === file);
  const config = JSON.parse(readFileSync(guardedFile(file, root), 'utf8'));
  check(
    keys(config, ['workspaces', 'integrationItems']) &&
      Array.isArray(config.workspaces) &&
      config.workspaces.length > 0 &&
      config.workspaces.length <= 64,
  );
  const taken = new Set(ids(config.integrationItems ?? [])),
    names = new Set();
  for (const w of config.workspaces) {
    check(keys(w, ['id', 'links']) && typeof w.id === 'string' && idPattern.test(w.id) && !names.has(w.id));
    names.add(w.id);
    for (const code of ids(w.links ?? [])) {
      check(!taken.has(code));
      taken.add(code);
    }
  }
  return config;
}

// Membership can restrict existing authority. It never grants write access.
// Compile once for a snapshot or a bulk operation, including its implicit changes.
export function ownership(root) {
  const member = membershipOf(realpathSync(root));
  const integrations = new Set(member?.integrationItems);
  const links = new Map();
  for (const child of member?.workspaces ?? []) {
    for (const id of child.links ?? []) links.set(id, child.id);
  }
  function reason(id) {
    if (!member || integrations.has(id)) return null;
    if (links.has(id)) return id + ' is owned by ' + links.get(id) + '. Open that workspace to make changes.';
    return 'Classify ' + id + ' as an integration item or a child link before editing it.';
  }
  return {
    member,
    reason,
    assert(id) {
      const hold = reason(id);
      if (hold) throw Object.assign(Error(hold), { code: 'ROADMAP_MEMBERSHIP' });
    },
  };
}

// Membership changes can reassign a prerequisite without changing any feature.
export function membershipRevision(member) {
  return member ? createHash('sha256').update(JSON.stringify(member)).digest('hex') : undefined;
}

// A reviewed source includes the actual checkout and the membership that assigns its work.
export function sourceRevision(data, physicalRoot, membershipDigest) {
  return createHash('sha256').update(JSON.stringify([data.workspace, physicalRoot, membershipDigest, data.revision])).digest('hex');
}

export function withOwnership(root, data) {
  let rules;
  try {
    rules = ownership(root);
    if (!rules.member) return data;
  } catch {
    // A malformed manifest must not make existing records disappear.
    rules = { reason: () => 'Roadmap membership unavailable. Check the parent configuration.' };
  }
  const annotate = (row) => {
    const ownershipHold = rules.reason(row.id);
    return ownershipHold ? { ...row, ownershipHold } : row;
  };
  return {
    ...data,
    membershipRevision: membershipRevision(rules.member),
    features: data.features.map(annotate),
    ...(data.references && { references: data.references.map(annotate) }),
  };
}
