// Display attribution only. The engine's project, gate identity and answer
// still belong to the original run. Never use these hints to resolve a gate.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { copyAround } from '../lib/build-work/place.js';
import { assertOwned, listWork } from '../lib/build-work/record.js';

function directory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.split('/').includes('..')) return null;
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat?.isDirectory() ? stat.dev + ':' + stat.ino : null;
}

// Let the filesystem follow a link before asking for its parent. dirname,
// resolve and join would instead walk up from the name of the link.
function inside(owner, project) {
  let child = directory(owner);
  for (let path = owner; child; ) {
    if (child === project) return true;
    path += '/..';
    const parent = statSync(path, { bigint: true });
    const id = parent.dev + ':' + parent.ino;
    if (id === child) return false;
    child = id;
  }
  return null;
}

// A list can span several projects. Read each owner's receipts at most once.
// A second receipt for a run is inconclusive even if one folder matches.
function byRun(project, warn) {
  const result = new Map();
  for (const work of listWork(project)) {
    if (work.phase === 'unreadable') warn();
    if (!work.flowId || work.phase === 'removed') continue;
    result.set(work.flowId, result.has(work.flowId) ? null : work);
  }
  return result;
}

function ownerOf(row, receipts, storage, warn) {
  const folder = row.project?.root;
  const cwd = directory(folder);
  if (!cwd) return null;
  const copy = copyAround(folder);
  if (!copy) {
    // A partially removed private copy must not become a home-folder gate.
    if (storage && inside(folder, storage)) return null;
    return { path: folder, kind: 'folder' };
  }
  if (!directory(copy.project)) return null;
  if (!receipts.has(copy.project)) receipts.set(copy.project, byRun(copy.project, warn));
  const work = receipts.get(copy.project).get(row.runId ?? row.flow_id);
  if (!work || directory(work.cwd) !== cwd) return null;
  assertOwned(work);
  return { path: work.project, kind: 'build' };
}

export function approvalProjects(gates, project) {
  const receipts = new Map();
  let warned = false;
  function warn() {
    if (warned) return;
    warned = true;
    console.warn('[approvals] Some private build records could not be verified. Unconfirmed approvals remain listed separately.');
  }
  let root, storage;
  try {
    storage = directory(join(homedir(), '.compose', 'builds'));
    root = directory(project);
  } catch { warn(); }
  return gates.map(row => {
    try {
      const owner = root && ownerOf(row, receipts, storage, warn);
      const here = owner && inside(owner.path, root);
      if (typeof here === 'boolean') {
        return { ...row, approvalProject: { placement: here ? 'here' : 'elsewhere', kind: owner.kind } };
      }
    } catch { warn(); }
    return { ...row, approvalProject: { placement: 'unverified' } };
  });
}
