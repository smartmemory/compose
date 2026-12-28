/**
 * Which runner, account, model and tools a step uses (COMP-ROOM-FLEET, B-RC).
 *
 * Stratum owns the lookup and the record. Compose only loads it from the installation that also runs
 * the steps, and carries the record of a dispatch into the step's answer. An older Stratum has no
 * lookup: then nothing is recorded, because it would refuse an answer with a field it does not know.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stratumInstallation } from './model-catalog.js';
import { resolveStratumBin } from './stratum-engine.js';

const LOOKUP_FILE = join('dist', 'connectors', 'runner-facts.js');

/** A loader of its own is a test seam; production loads once. Resolves null when there is no lookup. */
export function createRunnerFactsLoader({
  resolveBin = () => resolveStratumBin('mcp', process.cwd()),
  warn = (message) => console.warn(message),
} = {}) {
  let loaded;
  const load = async () => {
    try {
      const file = join(stratumInstallation(resolveBin()).root, LOOKUP_FILE);
      if (!existsSync(file)) {
        warn('[runner-facts] this Stratum cannot look up runners; the runs of Claude inside Compose record no runner, account or tools. Update Stratum.');
        return null;
      }
      return await import(pathToFileURL(file).href);
    } catch (error) {
      warn(`[runner-facts] the lookup could not be loaded, so no runner, account or tools are recorded: ${error?.message ?? error}`);
      return null;
    }
  };
  return () => (loaded ??= load());
}

export const loadRunnerFacts = createRunnerFactsLoader();

/**
 * The part of a dispatch's telemetry a step's answer may carry, as `{ telemetry }` to spread.
 * Stratum fails an attempt whose telemetry has no time or no model, so half a record is left out.
 */
export function telemetryField(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const { durationMs, model, effort, runner } = raw;
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return {};
  if (typeof model !== 'string' || model.length === 0) return {};
  return {
    telemetry: {
      durationMs,
      model,
      ...(typeof effort === 'string' && effort.length > 0 ? { effort } : {}),
      ...(runner && typeof runner === 'object' && !Array.isArray(runner) ? { runner } : {}),
    },
  };
}
