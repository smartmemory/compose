/** The step of a build in which an agent runs the tests. Like the check before a merge it needs a test slot where one is asked for. */
import { withTestSlot } from './test-slot.js';

/** The steps of the bundled pipelines whose work is to run tests. A step of the same name in another pipeline is one too. */
const TEST_STEPS = new Set(['run_tests', 'test', 'tests', 'snapshot', 'sweep', 'reproduce', 'bisect', 'verify']);
const runsTests = stepId => TEST_STEPS.has(String(stepId).split('/').at(-1));

/**
 * Calls `run({ stratum })`. For the tests step under a slot that is an engine process of its own, because an engine passes on the
 * environment it was started with, and `env` for an agent that Compose starts itself.
 */
export async function inTestSlot(stepId, { stratum, progress, ...build }, run) {
  if (!runsTests(stepId)) return run({ stratum });
  return withTestSlot({ ...build, say: progress ? text => progress.info(text) : undefined }, async (slot, requireSlot) => {
    if (!slot) return run({ stratum });
    const own = await stratum.beside(slot);
    try { requireSlot(); return await run({ stratum: own, env: { ...process.env, ...slot } }); } finally { await own.close(); }
  });
}
