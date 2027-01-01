/**
 * release-hold.js: is this feature held back on purpose? (C9-G04-1)
 *
 * "Release: hold" among the planning factors of a feature is a decision not to start it yet. The waves leave it out, and every
 * start asks here: the page, "Build all", the phone, a request, a retry and the terminal. A run that has begun may go on.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { readFeature } from './feature-json.js';
import { resolveFeaturesPath } from './project-paths.js';
import { capture } from './roadmap-reader/snapshot.js';

/** The reason in a list, in the words of the waves. */
export const ON_HOLD = 'on release hold';

/** The refusal in full, the same at every door. */
export const holdWords = (code) => `${code} is ${ON_HOLD}. To build it, first set "Release" to "clear" in its planning factors. Nothing was started.`;

/** The words "Refusing to start" are read by the start route, which answers 409. */
export class ReleaseHoldRefused extends Error {
  constructor(code) {
    super(`Refusing to start: ${holdWords(code)}`);
    this.name = 'ReleaseHoldRefused';
    this.code = 'RELEASE_HOLD';
  }
}

/**
 * A lookup `(code) => boolean` for one project. An enrolled roadmap is read once, at the first question. A hold that is there
 * stands while another product's folder is missing. An item without a record here may be held in the missing one: that is an
 * error, as for any roadmap that cannot be read, and never an answer of "not held".
 */
export function releaseHolds(cwd) {
  const held = (row) => row?.planningFactors?.release === 'hold';
  if (!existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'))) return (code) => held(readFeature(cwd, code, resolveFeaturesPath(cwd)));
  let holds, missing;
  return (code) => {
    if (!holds) {
      const { features, project, portfolio } = capture(cwd, { showAbsent: true }).data;
      const mine = (id) => !project || id === project, rows = features.filter((row) => mine(row.project));
      holds = new Map(rows.map((row) => [row.code, false]));
      for (const row of rows) if (held(row)) holds.set(row.code, true);
      missing = (portfolio?.projects ?? []).filter((one) => one.absent && mine(one.id)).map((one) => one.name);
    }
    if (!holds.has(code) && missing.length) throw new Error(`it has no record here, and the roadmap folder of ${missing.join(', ')} is missing`);
    return holds.get(code) ?? false;
  };
}

/**
 * Refuse a start of a held feature, whoever makes it. `active` = the record of its latest build: a run that has begun and has
 * not ended goes on. A start that never became a run is a new start.
 */
export function refuseOnReleaseHold(cwd, code, active, { resume, resumeFlowId, retryOf, fresh } = {}) {
  const ended = ['complete', 'aborted', 'killed', ...(resume ? [] : ['failed'])];
  const begun = !retryOf && !fresh && (resumeFlowId || (active?.featureCode === code && active.flowId && !ended.includes(active.status)));
  if (begun || /[\\/]/.test(code) || code.startsWith('.')) return;
  let held = false;
  try { held = releaseHolds(cwd)(code); } catch (error) {
    console.warn(`[build] WARNING: whether ${code} is ${ON_HOLD} could not be read, so the build starts without that check: ${error.message}`);
  }
  if (held) throw new ReleaseHoldRefused(code);
}
