/**
 * build-approvals.js: which approvals of a build wait for a person and which are given without one.
 *
 * Read-only, asked by the page before its "Build all" question. The answer comes from the same two files as the build's own
 * decision: the pipeline of the project and its saved rules. Both hold for the whole project, so it is one answer for every
 * feature of the list. The size of a feature leaves out steps, never an approval.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

import { evaluatePolicy } from '../server/policy-evaluator.js';
import { loadPipelineProfiles, resolveTemplatePath } from './build.js';
import { readProjectSettings } from './project-rules.js';

/** Compose answers this one itself from the result of the review, whatever the rules say (lib/build.js). */
const ANSWERED_BY_COMPOSE = 'review_gate';

/**
 * `asked`: a person answers. `given`: a saved rule answers. `judged`: the result answers, and a person is asked when it does not.
 * @param {string} cwd
 * @returns {{ asked: string[], given: string[], judged: string[] } | null} step ids in the order of the pipeline, null when nobody can tell
 */
export function buildApprovals(cwd) {
  try {
    const file = resolveTemplatePath('build', cwd);
    const { flows } = YAML.parse(readFileSync(file, 'utf8'));
    const steps = flows[flows.entry ?? 'build'].steps;
    const profiles = loadPipelineProfiles(file);
    const settings = readProjectSettings(join(cwd, '.compose', 'data'));
    const answer = { asked: [], given: [], judged: [] };
    for (const { id, gate, when } of steps) {
      if (!gate || when === 'false' || id === ANSWERED_BY_COMPOSE) continue;
      if (profiles[id]?.decide_from) answer.judged.push(id);
      else answer[evaluatePolicy(settings, id).mode === 'gate' ? 'asked' : 'given'].push(id);
    }
    return answer;
  } catch (err) {
    console.warn(`[build] WARNING: which approvals the builds of this project wait for could not be read: ${err.message}`);
    return null;
  }
}
