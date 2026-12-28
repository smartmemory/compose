/**
 * Whether a project has a roadmap yet. None yet is the normal state of a new project and no failed read, so the screens say
 * how one starts. Asked only after a read found nothing.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { parseRoadmap } from './roadmap-parser.js';
import { parseRoadmapSections } from './roadmap-sections.js';

export const NO_ROADMAP_YET =
  'This project has no roadmap yet. It starts with its first item: run "compose feature" in the project folder, with a code and a short description.';

const template = () => join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'ROADMAP.md');

/** True when no item is recorded anywhere: no shared roadmap, no feature record and no item in the roadmap text. */
export function noRoadmapYet(root) {
  if (existsSync(join(root, '.compose/roadmap-portfolio.json'))) return false;
  const dir = resolveFeaturesPath(root);
  if (existsSync(dir) && readdirSync(dir).some((id) => existsSync(join(dir, id, 'feature.json')))) return false;
  const path = resolveRoadmapPath(root);
  if (!existsSync(path)) return true;
  const text = readFileSync(path, 'utf8');
  // The example rows that "compose init" writes are no items. A row somebody wrote counts, with or without a code.
  const examples = new Set(parseRoadmap(readFileSync(template(), 'utf8')).map((row) => row.description));
  return !parseRoadmap(text).some((row) => !examples.has(row.description)) && !parseRoadmapSections(text, { relaxed: true, warn: () => {} }).entries.length;
}
