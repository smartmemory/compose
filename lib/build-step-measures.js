// Step observations have two lifetimes. The active record can resume a
// run with its original checks. Finished history needs only the numbers.

/** Capture checks once, on the step that just ended. A retry can repeat the ID. */
export function captureStepChecks(latest, state) {
  if (!latest || latest.stepId !== state.currentStepId) return;
  latest.retries ??= state.retries || 0;
  latest.violations ??= Array.isArray(state.violations) ? [...state.violations] : [];
}

/** Use the same fields when saving and resuming an active build. */
export function activeStepMeasures(step) {
  return {
    retries: step.retries ?? 0,
    violations: Array.isArray(step.violations) ? [...step.violations] : [],
    input_tokens: step.input_tokens ?? 0,
    output_tokens: step.output_tokens ?? 0,
    ...(Number.isFinite(step.cost_usd) && { cost_usd: step.cost_usd }),
    ...(step.usd_source && { usd_source: step.usd_source }),
    ...(step.policyFindings && { policyFindings: step.policyFindings }),
  };
}

// Only measures observed for this occurrence. A normalized usage may reconstruct
// the input/output split, and two default zeroes do not prove any usage. A run
// may also pay for calls outside these steps, so its total stays independent.
export function stepMeasures(h) {
  const result = {};
  if (['reported', 'estimated'].includes(h?.usd_source) && Number.isFinite(h.cost_usd) && h.cost_usd >= 0) {
    result.cost_usd = h.cost_usd;
    result.usd_source = h.usd_source;
  }
  const { input_tokens: input, output_tokens: output, retries, violations, policyFindings } = h ?? {};
  if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0 &&
      Number.isSafeInteger(input + output) && input + output > 0) result.tokens = input + output;
  if (Number.isSafeInteger(retries) && retries > 0) result.retries = retries;
  const count = (Array.isArray(violations) ? violations.length : 0)
    + (Number.isSafeInteger(policyFindings) && policyFindings > 0 ? policyFindings : 0);
  if (Number.isSafeInteger(count) && count > 0) result.violationCount = count;
  return result;
}
