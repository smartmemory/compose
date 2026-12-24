import React, { useRef } from 'react';

/**
 * DecisionFollows — which decision took the place of a changed one, as a way to get there and back.
 *
 * `replacedBy` is stored with the changed decision (server/design-successor.js). Without it nothing is said to follow: the
 * page says that the new answer is still open, or that it was not recorded.
 */

/** Place of the decision that took the place of number `index`, null when none is recorded. */
export function successorOf(decisions, index) {
  const next = decisions[index]?.superseded ? decisions[index].replacedBy : null;
  return Number.isInteger(next) && next > index && next < decisions.length ? next : null;
}

export const decisionTitle = (decision) => decision?.selectedOption?.title || decision?.selectedOption?.id || decision?.question || 'a decision without a name';

/** The entry a link leads to: it can take the focus and shows it. */
export const FOLLOW_TARGET = 'rounded-md outline-none focus:ring-2 focus:ring-accent';

/** Gives each entry of one list its place, and goes to an entry. */
export function useDecisionPlaces() {
  const places = useRef([]);
  return {
    placeOf: (index) => (node) => { places.current[index] = node; },
    goTo: (index) => {
      const node = places.current[index];
      if (!node) return;
      node.scrollIntoView?.({ block: 'center' });
      node.focus({ preventScroll: true });
    },
  };
}

const LINK = 'text-left text-accent underline underline-offset-2 break-words cursor-pointer min-h-[24px]';

export default function DecisionFollows({ decisions, index, goTo, open = false }) {
  const decision = decisions[index];
  const next = successorOf(decisions, index);
  const before = decisions.flatMap((_, i) => (successorOf(decisions, i) === index ? [i] : []));
  return (
    <>
      {next !== null && (
        <button type="button" className={LINK} onClick={() => goTo(next)}>Replaced by: {decisionTitle(decisions[next])}</button>
      )}
      {decision.superseded && next === null && (
        <span className="text-muted-foreground">
          {open && Number.isInteger(decision.askedAgainAt) ? 'Replaced. The new decision is still open.' : 'Replaced. Which decision followed is unknown.'}
        </span>
      )}
      {before.map((i) => (
        <button key={i} type="button" className={LINK} onClick={() => goTo(i)}>Took the place of: {decisionTitle(decisions[i])}</button>
      ))}
    </>
  );
}
