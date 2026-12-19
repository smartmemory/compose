// A composition names other registered workspaces. It cannot register one, select a folder,
// change work links or make a child's records writable in its parent.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { guardedFile } from '../roadmap-entry-read.js';

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
function check(ok) {
  if (!ok) throw Error('Invalid roadmap membership');
}
const keys = (o, names) =>
  o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => names.includes(k));
function ids(list) {
  check(
    Array.isArray(list) &&
      list.every(
        (x) => typeof x === 'string' && x.split(':').length <= 2 && x.split(':').every((v) => idPattern.test(v)),
      ) &&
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
