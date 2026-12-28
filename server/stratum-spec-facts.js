/**
 * stratum-spec-facts.js — what the list of saved workflows says about each one beside its name (COMP-V2-GAPS-WAVE-2, B-SV1):
 * its version, its project, and who may start or change it. Shape: `contracts/stratum-specs.schema.json`.
 *
 * The version is the engine's own number (`ts/dist/engine/revision.js`), the one a run of that workflow stores and answers
 * with. An older engine without that file, or a workflow the engine refuses, has none: `null`, shown as unknown.
 *
 * "Who may" is no permission system. It says what the checks on the way really do: starting goes through the engine, which
 * must be there and accept the workflow; changing goes through the save route, which needs the engine and a folder it can
 * write in. Neither asks who the person is, so what passes is open to everyone in the workspace.
 */
import { constants, existsSync, realpathSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { plansDevin } from '../lib/devin-switch.js';

const EVERYONE = { who: 'everyone', why: null };
const nobody = (why) => ({ who: 'nobody', why });

/** `(spec) => {ok, version|null}` from the engine, or null without one. `validator` answers for an engine that has no version. */
export function specJudge(engineDist, validator) {
  if (!engineDist || !validator) return null;
  const file = join(engineDist, 'engine', 'revision.js');
  let versionOf;
  if (existsSync(file)) versionOf = () => import(pathToFileURL(realpathSync(file)).href).then((m) => m.workflowVersion);
  else console.warn('[stratum-spec-facts] this Stratum engine cannot tell the version of a workflow; the list shows it as unknown');
  return async (spec) => {
    if (!versionOf) return { ok: (await validator())(spec).ok, version: null };
    const answer = (await versionOf())(spec);
    return { ok: answer.ok, version: answer.ok ? answer.version : null };
  };
}

export const projectOfRoot = (root) => ({ name: basename(root) || root });

/** True when a save can put a file into the folder. */
export const folderWritable = (dir) => access(dir, constants.W_OK | constants.X_OK).then(() => true, () => false);

async function judged(path, judge) {
  let spec;
  try {
    spec = YAML.parse(await readFile(path, 'utf8'));
  } catch (error) {
    console.warn(`[stratum-spec-facts] ${basename(path)} cannot be read: ${error.message}`);
    return { ok: false, version: null, why: 'unreadable' };
  }
  const answer = await judge(spec);
  return { ...answer, why: answer.ok ? null : 'refused', spec };
}

/** The facts of one saved workflow. */
export async function specFacts(path, { judge, writable, project, devinRefused }) {
  if (!judge) return { workflowVersion: null, project, access: { start: nobody('no-engine'), change: nobody('no-engine') } };
  const verdict = await judged(path, judge);
  if (verdict.ok && devinRefused && plansDevin(verdict) && await devinRefused()) Object.assign(verdict, { ok: false, why: 'devin-refused' });
  return {
    workflowVersion: verdict.version,
    project,
    access: { start: verdict.ok ? EVERYONE : nobody(verdict.why), change: writable ? EVERYONE : nobody('read-only') },
  };
}
