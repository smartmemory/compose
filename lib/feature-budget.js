/**
 * feature-budget.js: what one feature has cost, the ceiling a person set for it, and the calls nobody has a price for.
 *
 * Three separate values, never added or taken from each other. The spend comes from the record of agent calls
 * (`dispatch-ledger.js`), the ceiling sits in the feature's entry of the budget ledger beside its rounds and time.
 * What nobody recorded is unknown, never 0: the sum then reads "at least" (`unknown-usage.js`).
 */
import { join } from 'node:path';
import { readLedger as readCalls } from './dispatch-ledger.js';
import { readBuildHistory } from './build-history.js';
import { readBudget, readLedger as readBudgetLedger, updateFeatureBudget } from './budget-ledger.js';
import { unknownCalls } from './unknown-usage.js';

// ── 1. Types and constants ───────────────────────────────────────────────────

/** What happens at the ceiling. A setting of the project (`budget.at_ceiling`). */
export const AT_CEILING = Object.freeze(['warn', 'stop']);
const MAX_USD = 1_000_000;
/** Sums of cents drift in binary: ten times 0.10 has to reach 1.00. */
const MICRO = 1e6;

/** The ceiling is not the one the person saw. `current` is what is set now. */
export class CeilingChanged extends Error {
  constructor(current) {
    super('Somebody changed the limit of this feature in the meantime. Look at it again.');
    this.name = 'CeilingChanged';
    this.code = 'CeilingChanged';
    this.current = current;
  }
}

/** The amount is not a sum of money a limit can be. */
export class CeilingAmountInvalid extends Error {
  constructor() {
    super(`The amount must be more than 0 and at most ${MAX_USD.toLocaleString('en-US')} dollars, in whole cents.`);
    this.name = 'CeilingAmountInvalid';
    this.code = 'CeilingAmountInvalid';
  }
}

// ── 2. Measured spend ────────────────────────────────────────────────────────

/** A past build whose steps called an agent. A record without its steps (an old one) counts by their number. */
function calledAnAgent(build) {
  if (Array.isArray(build.steps)) return build.steps.some((step) => step?.agent);
  return build.stepCount > 0;
}

/** Builds of the feature that called agents and left no record of those calls. Their own cost is not added: it may overlap. */
function countBuildsWithoutCalls(projectRoot, featureCode, rows) {
  const known = new Set(rows.map((row) => row.build_id).filter(Boolean));
  const lost = readBuildHistory(join(projectRoot, '.compose', 'data'), { limit: Infinity })
    .filter((build) => build?.featureCode === featureCode && calledAnAgent(build) && !known.has(build.accumulator_build_id));
  const named = new Set(lost.map((build) => build.accumulator_build_id).filter(Boolean));
  return named.size + lost.filter((build) => !build.accumulator_build_id).length;
}

function unreadableSpend(error) {
  console.warn(`[feature-budget] WARNING: the record of agent calls could not be read (${error.code ?? error.message}): the spend is unknown`);
  return {
    state: 'unknown', usd: null, calls: null, unpricedCalls: null, estimatedCalls: null,
    buildsWithoutCalls: null, damagedLines: null, unreadable: true,
  };
}

/**
 * The measured spend of a feature.
 * `state`: 'none' no call was ever recorded, 'complete' every call has a price, 'at_least' part is known, 'unknown' nothing is.
 * @param {string} projectRoot
 * @param {string} featureCode
 */
export function measuredSpend(projectRoot, featureCode) {
  let read;
  let buildsWithoutCalls;
  try {
    read = readCalls(projectRoot, { kind: 'dispatch', feature: featureCode });
    buildsWithoutCalls = countBuildsWithoutCalls(projectRoot, featureCode, read.rows);
  } catch (error) { return unreadableSpend(error); }
  const priced = read.rows.filter((row) => unknownCalls(row).unknownCostCalls === 0);
  const unpricedCalls = read.rows.length - priced.length;
  const usd = priced.length ? Math.round(priced.reduce((sum, row) => sum + row.usd, 0) * MICRO) / MICRO : null;
  const gaps = unpricedCalls + buildsWithoutCalls + read.skipped > 0;
  let state = 'complete';
  if (usd == null) state = gaps ? 'unknown' : 'none';
  else if (gaps) state = 'at_least';
  return {
    state, usd, calls: read.rows.length, unpricedCalls,
    estimatedCalls: priced.filter((row) => row.usd_source === 'estimated').length,
    buildsWithoutCalls, damagedLines: read.skipped,
  };
}

// ── 3. The ceiling ───────────────────────────────────────────────────────────

/** The ceiling as it is stored: `{revision, ceiling, changes}`. An entry without one reads "no limit set", revision 0. */
function storedCeiling(entry) {
  return { revision: entry?.ceilingRevision ?? 0, ceiling: entry?.ceiling ?? null, changes: entry?.ceilingChanges ?? [] };
}

function isAmount(usd) {
  return typeof usd === 'number' && Number.isFinite(usd) && usd > 0 && usd <= MAX_USD
    && Math.abs(usd * 100 - Math.round(usd * 100)) < 1e-6;
}

function changeCeiling(composeDir, featureCode, revision, change) {
  return storedCeiling(updateFeatureBudget(composeDir, featureCode, (entry) => {
    const now = storedCeiling(entry);
    if (now.revision !== revision) throw new CeilingChanged(now);
    const { ceiling, action, usd, by } = change(now);
    const at = new Date().toISOString();
    if (ceiling) entry.ceiling = { usd, setBy: by, setAt: at };
    else delete entry.ceiling;
    entry.ceilingRevision = now.revision + 1;
    entry.ceilingChanges = [...now.changes, { action, usd, by, at }];
  }));
}

/** Set or change the ceiling. `revision` is the one the person saw; another one now is refused (`CeilingChanged`). */
export function setCeiling(composeDir, featureCode, { usd, by, revision }) {
  if (!isAmount(usd)) throw new CeilingAmountInvalid();
  return changeCeiling(composeDir, featureCode, revision, () => ({ ceiling: true, action: 'set', usd, by }));
}

/** Take the ceiling away. Refused where none is set. */
export function removeCeiling(composeDir, featureCode, { by, revision }) {
  return changeCeiling(composeDir, featureCode, revision, (now) => {
    if (!now.ceiling) throw new CeilingChanged(now);
    return { ceiling: false, action: 'removed', usd: now.ceiling.usd, by };
  });
}

// ── 4. Both side by side ─────────────────────────────────────────────────────

/**
 * Spend and ceiling of a feature. `reached` only on what is known, `unsure` when more may have been spent than is known.
 * @param {object} [settings] the project settings; without them the default ("warn") applies
 */
export function featureMoney(projectRoot, featureCode, settings) {
  const stored = storedCeiling(readBudgetLedger(join(projectRoot, '.compose')).features[featureCode]);
  const spend = measuredSpend(projectRoot, featureCode);
  const reached = Boolean(stored.ceiling && spend.usd != null && spend.usd >= stored.ceiling.usd);
  return {
    spend, ...stored, reached,
    unsure: Boolean(stored.ceiling && !reached && ['unknown', 'at_least'].includes(spend.state)),
    atCeiling: settings?.budget?.at_ceiling === 'stop' ? 'stop' : 'warn',
  };
}

/** Everything about the budget of one feature: rounds, time and limits of loops as before, and the money apart from them. */
export function readFeatureBudget(projectRoot, featureCode, settings) {
  return {
    ...readBudget(join(projectRoot, '.compose'), featureCode, settings),
    money: featureMoney(projectRoot, featureCode, settings),
  };
}

// ── 5. Words for a person ────────────────────────────────────────────────────

/** Dollars and cents; what is under a cent keeps the digits that say so. */
export const dollars = (usd) => `$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`;

const SPEND_WORDS = {
  none: () => 'nothing measured yet',
  unknown: () => 'unknown',
  at_least: (usd) => `at least ${dollars(usd)}`,
  complete: dollars,
};

/** The three values as text, each on its own. */
export function moneyText({ spend, ceiling }) {
  const n = spend.unpricedCalls;
  return {
    spend: SPEND_WORDS[spend.state](spend.usd),
    ceiling: ceiling ? dollars(ceiling.usd) : 'No limit set',
    unpriced: n == null ? 'unknown' : n === 1 ? '1 call has no price' : n ? `${n} calls have no price` : 'none',
  };
}

/** One sentence when the ceiling is reached, else null. */
export function reachedText(money) {
  if (!money.reached) return null;
  return `This feature has reached its limit of ${dollars(money.ceiling.usd)}: ${moneyText(money).spend} measured.`;
}

/** Why no new step may start, or null when work may go on. */
export function stopReason(money) {
  if (!money.reached || money.atCeiling !== 'stop') return null;
  return `${reachedText(money)} No new step starts. Raise or remove the limit, then start the build again to go on.`;
}
