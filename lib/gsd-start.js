/**
 * gsd-start.js: may "Run GSD" start for this code? The page asks before its question, the service asks again before the start.
 *
 * A code is known when the project has a folder for the feature or its roadmap names it, spelled exactly so. GSD works from the
 * feature's blueprint (lib/gsd.js, precondition 1), so a known code without one is refused here in words a person can act on.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readFeature } from './feature-json.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { parseRoadmap } from './roadmap-parser.js';
import { readDocument } from './key-files.js';
import { notHereFault } from './item-place.js';
import { unreadableFor, unreadableWords } from './unreadable-start.js';

const readOr = (read, missing) => { try { return read(); } catch (e) { if (e.code === 'ENOENT') return missing; throw e; } };

/** @returns {{ok: true, code: string, title: string|null} | {ok: false, status: number, error: string}} */
export function checkGsdStart(root, code) {
  try {
    const features = resolveFeaturesPath(root);
    const notHere = notHereFault(root, code);
    if (notHere) return { ok: false, status: 409, error: notHere };
    const hasFolder = readOr(() => readdirSync(features, { withFileTypes: true }), []).some((e) => e.name === code && !e.isFile());
    const onRoadmap = () => readOr(() => parseRoadmap(readDocument(resolveRoadmapPath(root))), []).some((e) => e.code === code);
    if (!hasFolder && !onRoadmap()) return { ok: false, status: 404, error: `This project has no feature ${code}. Nothing was started. Check the code.` };
    const unreadable = unreadableFor(root, code);
    if (unreadable) return { ok: false, status: 409, error: unreadableWords(unreadable) };
    if (!hasFolder || !existsSync(join(features, code, 'blueprint.md'))) {
      return { ok: false, status: 409, error: `${code} has no blueprint yet, and GSD works from one. Nothing was started. Build ${code} first.` };
    }
    return { ok: true, code, title: readFeature(root, code, features, () => {})?.title || null };
  } catch (e) {
    console.warn('[gsd-start] cannot read the features of the project:', e.message);
    return { ok: false, status: 503, error: `The features of this project cannot be read, so nobody can tell whether ${code} is one of them. Nothing was started.` };
  }
}
