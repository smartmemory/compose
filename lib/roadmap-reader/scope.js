// Public roadmap reads are rooted in a registered workspace. The legacy file
// utility also supports an explicitly supplied external folder for D7 imports.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
function outside(rel) {
  return rel === '..' || rel.startsWith('..' + sep);
}
export function scopedSource(root, path, { external = false } = {}) {
  const home = realpathSync(root);
  const target = resolve(path);
  const logical = relative(resolve(root), target);
  let start = home,
    rel = logical;
  if (outside(logical)) {
    rel = relative(home, target);
    if (outside(rel)) {
      if (!external) throw Error('Roadmap source outside workspace');
      // Preserve explicit non-workspace import folders, never another workspace.
      start = realpathSync(dirname(target));
      for (let p = start; dirname(p) !== p; p = dirname(p))
        if (existsSync(join(p, '.compose', 'compose.json'))) throw Error('Roadmap source outside workspace');
      rel = relative(dirname(target), target);
    }
  }
  let cursor = start;
  for (const part of rel.split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    let st;
    try {
      st = lstatSync(cursor);
    } catch (e) {
      if (e.code === 'ENOENT') break;
      throw e;
    }
    if (st.isSymbolicLink() || (st.isDirectory() && existsSync(join(cursor, '.compose', 'compose.json'))))
      throw Error('Roadmap source outside workspace');
  }
  return join(start, rel);
}
