/**
 * Whether a project has a roadmap yet. None yet is the normal state of a new project and no failed read, so the screens say
 * how one starts. Asked only after a read found nothing.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { parseRoadmap } from './roadmap-parser.js';
import { parseRoadmapSections } from './roadmap-sections.js';

export const NO_ROADMAP_YET =
  'This project has no roadmap yet. It starts with its first item: run "compose feature" in the project folder, with a code and a short description.';

/** True when no item is recorded anywhere: no shared roadmap, no feature record and no item in the roadmap text. */
export function noRoadmapYet(root) {
  if (existsSync(join(root, '.compose/roadmap-portfolio.json'))) return false;
  const dir = resolveFeaturesPath(root);
  if (existsSync(dir) && readdirSync(dir).some((id) => existsSync(join(dir, id, 'feature.json')))) return false;
  const path = resolveRoadmapPath(root);
  if (!existsSync(path)) return true;
  const text = readFileSync(path, 'utf8');
  return !parseRoadmap(text).length && !parseRoadmapSections(text, { relaxed: true, warn: () => {} }).entries.length;
}
