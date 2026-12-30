/**
 * roadmap-generated-entry.js: file an entry into a ROADMAP.md that is generated from the records.
 *
 * `compose roadmap file --roadmap <file> --features <dir>` takes any path. In a hand-written roadmap only bytes are added.
 * In a generated one the entry also needs its table row, and the text must be what the renderer makes of it, or the next
 * render changes the file again. Nothing here writes a file.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadFeaturesDir, resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { isNarrativeOwned } from './roadmap-config.js';
import { preserveRoadmap } from './roadmap-reader/legacy-access.js';
import { byRoadmapOrder, listRoadmapFeatures } from './feature-json.js';
import { assertRecordsReadable, generateRoadmapFromBase } from './roadmap-gen.js';
import { cutPhases, readPhaseOrder } from './roadmap-preservers.js';
import { assertTextKept, textFault } from './roadmap-residue.js';
import { splitPhaseHeading } from './roadmap-heading.js';

const TABLE_LINE_RE = /^\s*\|.*\|\s*$/m;
const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
const refusal = (code, message) => Object.assign(new Error(message), { code, refused: true });

// 1. Which project generates this roadmap ---------------------------------------------------------------------------------
/**
 * The project above `roadmapPath` whose settings name it as its generated roadmap, or null when it is hand-written,
 * combined, or named by no settings.
 * @throws when the settings cannot be read, or the records folder is not that project's own
 */
export function generatedRootFor(roadmapPath, featuresDir) {
  const target = real(roadmapPath);
  let root = null;
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    const config = join(dir, '.compose', 'compose.json');
    if (existsSync(config) && real(resolveRoadmapPath(dir)) === target) {
      try { JSON.parse(readFileSync(config, 'utf8')); } catch (err) {
        throw refusal('bad-config', `${config} cannot be read (${err.message}), so it is unknown how ${roadmapPath} is kept. Nothing was changed`);
      }
      if (isNarrativeOwned(dir) || preserveRoadmap(dir)) return null;
      root ??= dir;
    }
    if (dirname(dir) === dir) break;
  }
  if (root && real(resolveFeaturesPath(root)) !== real(featuresDir)) {
    throw refusal('other-records', `${roadmapPath} is generated from ${resolveFeaturesPath(root)}, not from ${featuresDir}: the records and the roadmap must belong together. Nothing was changed`);
  }
  return root;
}

// 2. The new text ---------------------------------------------------------------------------------------------------------
/** Put the section at the end of its phase's own text, before the separator or preserved section that follows it. */
function appendToPhase(text, phase, section) {
  const { lines, phases } = cutPhases(text);
  const block = phases.find(({ title }) => title === phase);
  if (!block) throw refusal('render-unreadable', `"${phase}" does not read back from the rendered roadmap. Nothing was changed`);
  let { end } = block;
  for (;;) {
    while (/^\s*(---)?\s*$/.test(lines[end - 1])) end--;
    const last = block.kept.find((kept) => kept.end === end);
    if (!last) break;
    end = last.start;
  }
  return [...lines.slice(0, end), '', ...section.trimEnd().split('\n'), ...lines.slice(end)].join('\n');
}

/**
 * The generated roadmap with the feature's row and section.
 * @param {{root: string, old: string, feature: object, section: string, body?: string, mayAddPhase: boolean, sweep?: object|null}} args
 */
export function renderGeneratedEntry({ root, old: file, feature, section, body = '', mayAddPhase, sweep }) {
  const old = file.replaceAll('\r\n', '\n');
  const { phase } = feature;
  if (TABLE_LINE_RE.test(body)) {
    throw refusal('bad-body', 'the body may not contain a table: this roadmap is generated, and the renderer would take its lines for feature rows. Put the table in the feature folder');
  }
  const found = readPhaseOrder(old).filter((title) => title === phase).length;
  if (found > 1) throw refusal('ambiguous-phase', `"${phase}" is a heading ${found} times. Nothing was changed`);
  if (!found && !mayAddPhase) throw refusal('unknown-phase', `no "## ${phase}" heading on the roadmap; use an existing one, or leave --phase out`);
  assertRecordsReadable(root);
  const featuresDir = loadFeaturesDir(root);
  const existing = listRoadmapFeatures(root, featuresDir).filter(f => !sweep?.held.has(f.code));
  const features = [...existing, feature].sort(byRoadmapOrder);
  const render = (base) => generateRoadmapFromBase(base, features, { featuresDir, suppressDrift: true });
  const next = appendToPhase(render(old), phase, section.replaceAll('\r\n', '\n'));
  try { assertTextKept(old, next, features); } catch (err) { throw Object.assign(err, { refused: true }); }
  if (render(next) !== next || textFault(next, next, features)) throw refusal('render-unreadable', `the renderer does not keep the entry ${feature.code} as written. Nothing was changed`);
  return old === file ? next : next.replaceAll('\n', '\r\n');
}

/** A phase as the renderer names it: the heading without its status word. */
export const phaseTitle = (phase) => splitPhaseHeading(phase).title;
