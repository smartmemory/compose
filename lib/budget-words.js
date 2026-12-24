/**
 * budget-words.js: the budget of a feature in words, the same on the screen, in the build and in the record. Pure: no Node, no React.
 *
 * The words are given the money as `featureMoney` (feature-budget.js) answers it. Unknown is said, never shown as 0.
 */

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

/** One sentence when more may have been spent than is known, else null. */
export function unsureText(money) {
  if (!money.unsure) return null;
  const { spend, unpriced } = moneyText(money);
  const calls = money.spend.unpricedCalls ? `, ${unpriced}` : '';
  return `This feature has a limit of ${dollars(money.ceiling.usd)}. Spend: ${spend}${calls}. The limit may be reached already.`;
}

const NOTHING_STARTS = 'No new step starts.';

/** Why no new step may start, or null when work may go on. A sum that is only incomplete does not stop: nobody knows it is reached. */
export function stopReason(money) {
  if (money.atCeiling !== 'stop' || !money.ceiling) return null;
  if (money.spend.unreadable) {
    return `This feature has a limit of ${dollars(money.ceiling.usd)}, and the record of what it spent cannot be read. ${NOTHING_STARTS} `
      + 'Repair the record or remove the limit, then start the build again to go on.';
  }
  if (!money.reached) return null;
  return `${reachedText(money)} ${NOTHING_STARTS} Raise or remove the limit, then start the build again to go on.`;
}
