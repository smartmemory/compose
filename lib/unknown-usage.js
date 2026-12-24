/**
 * unknown-usage.js: spending nobody measured is unknown, never 0.
 *
 * An agent (or Stratum) can leave out what a call cost or how many tokens it used. A budget cannot add what it does not
 * know, so the calls are counted beside the sums, and every place that shows a sum says that it is incomplete.
 */

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function measuredTokens(entry) {
  return isNumber(entry.tokens) || isNumber(entry.input_tokens) || isNumber(entry.output_tokens);
}

/** A cost of 0 counts as known only when the agent's own report or a price list says so: the summary of a run starts at 0. */
function measuredCost(entry) {
  const cost = entry.cost_usd ?? entry.usd;
  return isNumber(cost) && (cost > 0 || ['reported', 'estimated'].includes(entry.usd_source ?? entry.usdSource));
}

/** How many calls of one agent run have no known cost, and no known tokens. `usage` null = the agent reported nothing. */
export function unknownCalls(usage) {
  const entries = Array.isArray(usage?.usages) && usage.usages.length ? usage.usages : [usage ?? {}];
  return {
    unknownCostCalls: entries.filter((e) => !measuredCost(e ?? {})).length,
    unknownTokenCalls: entries.filter((e) => !measuredTokens(e ?? {})).length,
  };
}

const calls = (n) => (n === 1 ? '1 call' : `${n} calls`);

/** A sum for a person: "unknown", "at least X, N calls did not report it", or the plain sum when everything was measured. */
export function sumText(value, unknown, format) {
  if (value == null || (!value && unknown > 0)) return 'unknown';
  return unknown > 0 ? `at least ${format(value)}, ${calls(unknown)} did not report it` : format(value);
}

/** One sentence for a run that has a limit on something it cannot fully measure, or null. */
export function unknownLimitText({ unknownCostCalls = 0, unknownTokenCalls = 0 }, { cost, tokens }) {
  const parts = [];
  if (cost && unknownCostCalls > 0) parts.push(`the cost of ${calls(unknownCostCalls)}`);
  if (tokens && unknownTokenCalls > 0) parts.push(`the tokens of ${calls(unknownTokenCalls)}`);
  if (!parts.length) return null;
  return `${parts.join(' and ')} ${parts.length > 1 ? 'are' : cost && unknownCostCalls > 0 ? 'is' : 'are'} unknown. The limit counts only what is known, so more may have been spent.`
    .replace(/^t/, 'T');
}
