// Path-based commands can run outside the workspace. Resolve both ends before
// planning changes, including a destination folder that does not exist yet.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { resolveFeaturesPath } from '../project-paths.js';
import { ownership } from './membership.js';
import { scopedSource } from './scope.js';

/** On the refusals that mean "this roadmap is changed only by its own preview and apply". */
export const ROADMAP_AUTHORITY = 'ROADMAP_AUTHORITY';
const authority = (message) => Object.assign(Error(message), { code: ROADMAP_AUTHORITY });

function enrolled(root) {
  const file = join(root, '.compose/roadmap-portfolio.json');
  return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).enrollment;
}

export function assertLegacyWriter(root, code) {
  const rules = ownership(root);
  if (code !== undefined) rules.assert(code);
  if (enrolled(root)) throw authority('Enrolled roadmap. Use roadmap_preview and roadmap_apply.');
  return rules.member;
}

// A partial local cache cannot reproduce the child rows or unclassified text.
export function preserveRoadmap(root) {
  return Boolean(ownership(root).member || enrolled(root));
}

function workspace(path) {
  for (let dir = resolve(path); dirname(dir) !== dir; dir = dirname(dir)) {
    if (
      ['compose.json', 'roadmap.json', 'roadmap-portfolio.json'].some((name) => existsSync(join(dir, '.compose', name)))
    )
      return dir;
  }
  return null;
}

// A product's records can live under another .compose folder. Check the
// exact record path against ancestor portfolios as well as the nearest owner.
function checkPortfolio(path, owner, seen) {
  const base = path.toLowerCase();
  for (let dir = path; dirname(dir) !== dir; dir = dirname(dir)) {
    const file = join(dir, '.compose/roadmap-portfolio.json');
    if (!existsSync(file)) continue;
    if (!seen.has(file)) seen.set(file, JSON.parse(readFileSync(file, 'utf8')));
    const portfolio = seen.get(file);
    if (portfolio.enrollment && (dir === owner || resolveFeaturesPath(dir).toLowerCase() === base))
      throw authority('Enrolled roadmap. Use roadmap_preview and roadmap_apply.');
    for (const product of portfolio.products) {
      const records = product.projects?.map((p) => p.records ?? 'docs/features/' + p.id) ?? ['docs/features'];
      if (records.some((folder) => resolve(dir, product.root, folder).toLowerCase() === base))
        throw authority('Portfolio records require the roadmap authority');
    }
  }
}

export function legacyAccess(paths, { write = true } = {}) {
  const homes = new Map(),
    seen = new Map();
  for (const path of paths) {
    const target = resolve(path);
    let existing = target;
    while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
    const physical = join(realpathSync(existing), relative(existing, target));
    for (const actual of new Set([target, physical])) {
      const root = workspace(actual);
      if (write) checkPortfolio(actual, root, seen);
      if (!root) continue;
      const home = realpathSync(root);
      if (!homes.has(home)) homes.set(home, root);
    }
  }
  for (const [home, root] of homes) {
    const rules = ownership(home);
    if (!rules.member) continue;
    if (homes.size !== 1) throw Error('Roadmap and destination must belong to the same workspace');
    const check = (path) => scopedSource(root, path);
    for (const path of paths) check(path);
    return { ...rules, check };
  }
  // Even an ordinary workspace can contain a linked record folder.
  // Permit a configured folder outside the project, never links below it.
  const check = (path) => {
    const target = resolve(path);
    const base = paths
      .map((p) => resolve(p))
      .filter((p) => target.startsWith(p + '/'))
      .sort((a, b) => b.length - a.length)[0];
    if (!base) throw Error('Destination outside workspace');
    if (existsSync(base)) scopedSource(base, target);
  };
  return { member: null, reason: () => null, assert() {}, check };
}

export function requireLocalRecord({ roadmapPath, featuresDir, code, dryRun }) {
  const rules = legacyAccess([roadmapPath, featuresDir], { write: !dryRun });
  rules.assert(code);
  rules.check(join(featuresDir, code, 'feature.json'));
}
