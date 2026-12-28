/**
 * devin-switch.js: may Devin work in a build? Stratum decides, and the person can allow it in Settings.
 *
 * A build works in a private copy, and Stratum starts only agents that it can keep out of the original project. Devin is not
 * one of them. The switch that allows it all the same is in the person's own Stratum config, for the whole computer. Compose has
 * no copy of it: every answer here comes from the functions of the Stratum that will also start the agents.
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stratumInstallation } from './model-catalog.js';
import { resolveStratumBin } from './stratum-engine.js';

// 1. The functions of the installed Stratum

const WHOLE_DISK = { cwd: '/', env: { STRATUM_PROTECTED_ROOTS: '["/"]' } }; // refused for Devin before a path is looked at

/**
 * `available` is false for a Stratum without the switch. `path` is for tests: without it the person's real file is meant.
 * @returns {Promise<{available: boolean, warning: string|null, read: () => {on: boolean, path?: string, problem?: string},
 *   set: (on: boolean) => object, check: (run: {cwd: string, env: object}) => object|undefined, refusal: () => string|null}>}
 */
export async function loadDevinSwitch({ cwd = process.cwd(), bin = resolveStratumBin('mcp', cwd), path } = {}) {
  const { root } = stratumInstallation(bin);
  const load = async (...file) => {
    const place = join(root, 'dist', ...file);
    return existsSync(place) ? import(pathToFileURL(realpathSync(place)).href) : null;
  };
  const config = await load('config', 'devin-protection.js');
  const runs = await load('connectors', 'protected-work.js');
  const platform = await load('connectors', 'devin-sandbox.js');
  const read = () => config?.readDevinSwitch(path) ?? { on: false };
  const said = (ask) => { try { ask(); return null; } catch (error) { return error.message; } };
  return {
    available: Boolean(config), warning: config?.DEVIN_UNPROTECTED_WARNING ?? null, read,
    set: (on) => {
      if (!config) throw new Error('The installed Stratum has no switch for Devin.');
      return config.setDevinSwitch(on, path);
    },
    /** What Stratum says to a run of Devin with these protected folders: throws its refusal, else what the run gives up. */
    check: ({ cwd: folder, env }) => runs?.assertProtectedRun?.({ agent: 'devin', cwd: folder, env })?.writeProtection,
    /** Why Devin does not start in a build now, in the words of Stratum, or null when it does. */
    refusal: () => (read().on ? said(() => platform?.assertDevinPlatform?.('workspace-write'))
      : said(() => runs?.assertProtectedRun?.({ agent: 'devin', ...WHOLE_DISK }))),
  };
}

// 2. Before a build

export const isDevin = (agent) => typeof agent === 'string' && /^devin(:|$)/.test(agent.trim());
const some = (value, test) => (value && typeof value === 'object' ? Object.entries(value).some(([key, inner]) => test(inner, key) || some(inner, test)) : false);

/** True when a step, a profile beside the workflow or a chosen role names Devin. */
export const plansDevin = ({ spec, profiles, roles = [] }) => roles.some(isDevin)
  || some(spec, (value, key) => key === 'agent' && isDevin(value)) || some(profiles, isDevin);

/** Why this plan cannot run as a build, or null. Stratum is asked only for a plan that names Devin. */
export async function devinProblem(plan, { cwd, devin } = {}) {
  if (!plansDevin(plan)) return null;
  const refusal = (devin ?? await loadDevinSwitch({ cwd })).refusal();
  return refusal && 'This build can use Devin, so it was not started. ' + refusal;
}

/** Asked before a copy is made or an agent is paid. */
export async function requireDevinAllowed(plan, options) {
  const problem = await devinProblem(plan, options);
  if (problem) throw Object.assign(new Error(problem), { code: 'BUILD_DEVIN_REFUSED' });
}

// 3. The file of the switch, for the limits around the commands of a build

/** The place Stratum reads (`devinSwitchPath`, compared in test/devin-switch.test.js), known without loading Stratum. */
export function devinSwitchFile() {
  try { return join(userInfo().homedir, '.stratum', 'config.toml'); }
  catch { return join(homedir(), '.stratum', 'config.toml'); }
}
