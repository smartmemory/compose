/** One spelling comparison for paths which may have equivalent on-disk names. */
import { join, relative, resolve } from 'node:path';
import { contains } from './limits.js';

export const foldPath = name => name.normalize('NFKC').toLowerCase().replace(/\p{Default_Ignorable_Code_Point}/gu, '');

// Check both the work in progress and the receiving project's actual candidate.
// The latter can include a combination or a correction since the first save.
export function requireProjectRecords(work, files) {
  const reserved = [work.roadmap];
  if (work.featureDir) reserved.push(join(work.featureDir, 'feature.json'), join(work.featureDir, 'audit.json'));
  const names = new Set(reserved.filter(Boolean).map(path => foldPath(relative(work.root, path))));
  const blocked = files.filter(file => {
    const key = foldPath(file);
    return names.has(key) || /(^|\/)\.compose\/(?:data|routing)(?:\/|$)/.test(key);
  });
  if (blocked.length) throw new Error('Compose maintains these project records. Review the private changes to ' + blocked.join(', ') +
    ' in ' + work.root + ' and take them back there, then merge again.');
}

// Both arguments to contains must be absolute. Git reports the folder and the
// incoming file names relative to the project, including '' for the root.
export function changesHookFolder(target, place, files) {
  if (place === null) return false;
  const hooks = resolve(target, foldPath(place));
  return files.some(file => contains(hooks, resolve(target, foldPath(file))));
}
