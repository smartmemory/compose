// A read of current wave claims, shared by the list and the final admission check.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// The steps that take a place now, counted as wave_plan.running_claims does: the run still holds the claimed token.
// null = not known: a record that cannot be read may hold a step. A run whose file is gone holds none, as in the launcher.
function runningSteps({claimsDir, stratumRoot}) {
  if (!claimsDir || !stratumRoot) return null;
  const read = (file) => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  try {
    const names = existsSync(claimsDir) ? readdirSync(claimsDir).filter((name) => name.endsWith('.json')) : [];
    let count = 0;
    for (const name of names) {
      const wave = read(join(claimsDir, name));
      if (!wave?.claims || typeof wave.claims !== 'object' || Array.isArray(wave.claims)) return null;
      const claims = Object.entries(wave.claims);
      if (claims.some(([, claim]) => typeof claim?.token !== 'string' || !claim.token)) return null;
      if (!claims.length) continue;
      if (!/^[A-Za-z0-9-]{1,80}$/.test(wave.run_id ?? '')) return null;
      const run = read(join(stratumRoot, wave.run_id + '.json'));
      if (run && typeof run.status !== 'string') return null;
      if (run?.status !== 'running') continue;
      if (!run.steps || typeof run.steps !== 'object' || Array.isArray(run.steps)) return null;
      count += claims.filter(([id, claim]) => ['ready', 'running'].includes(run.steps?.[id]?.status) && run.steps[id].dispatchToken === claim.token).length;
    }
    return count;
  } catch (error) {
    console.warn('[roadmap] running wave steps unknown:', error.message);
    return null;
  }
}

// wave_plan.settings uses a positive integer and falls back to three.
// Report the origin separately. A cap is not a count of unclaimed places: `running` says how many of them are taken.
export async function waveLimit({cfg, env}) {
  const running = runningSteps(cfg);
  const taken = running == null ? {} : {running};
  try {
    const file = env.CADENCE_LIST_CONFIG || join(cfg.scriptsDir,'cadence_list.json');
    const {wave_concurrency: max} = JSON.parse(await readFile(file, 'utf8'));
    if (Number.isSafeInteger(max) && max > 0) return {max, source:'configured', ...taken};
  } catch { /* The launcher handles an unreadable file as a default. */ }
  return {max:3,source:'default', ...taken};
}
