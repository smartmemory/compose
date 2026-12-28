/**
 * known-feature.js — whether a code names a feature of this project.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { enrolledFeatures } from './roadmap-reader/enrolled-feature.js';
import { capture } from './roadmap-reader/snapshot.js';

/**
 * True when the feature has a folder, or stands in the roadmap file or in an enrolled roadmap, by its code or an earlier one.
 * A short name that several projects of one roadmap have is known too: which one is meant is for the caller to ask.
 * A roadmap that cannot be read says nothing about the feature, so the answer is true then, with a warning.
 */
export function isKnownFeature(root, code) {
  // The names as they are written: the Mac would also find RD-4 under rd-4.
  const folders = resolveFeaturesPath(root);
  if (existsSync(folders) && readdirSync(folders).includes(code)) return true;
  try {
    // Codes are letters, digits, "_" and "-": a longer code that only starts with this one is another feature.
    const roadmap = resolveRoadmapPath(root);
    if (existsSync(roadmap) && new RegExp(`(?<![\\w-])${code}(?![\\w-])`).test(readFileSync(roadmap, 'utf-8'))) return true;
    // The records of an enrolled roadmap carry the name of their project in their id, a person writes the code alone.
    const { enrolled, byCode, shared, fault } = enrolledFeatures(root);
    if (byCode.has(code) || shared.has(code)) return true;
    // An enrolled roadmap was read whole here. Its evidence, which capture() needs too, says nothing about which items there are.
    if (enrolled) return fault !== null;
    const { data, entries } = capture(root, { allowEmpty: true });
    return [...data.features, ...data.references].some((row) => row.id === code) || !!entries?.has(code);
  } catch (err) {
    console.warn(`[features] The roadmap could not be read, so ${code} was not checked: ${err.message}`);
    return true;
  }
}
