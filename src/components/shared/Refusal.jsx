import React, { useEffect } from 'react';
import { pairLinkBackTo } from '../../lib/wsFetch.js';
import { NOT_ALLOWED } from './ideaPromotionRequests.js';

export const NOT_PAIRED = 'This browser is not paired with Compose, so it cannot change anything.';
/** What the service answers a browser it does not know (server/security.js), alone or behind "Save unconfirmed · ". */
const UNKNOWN_BROWSER = /(?:^|· )(?:Unauthorized|HTTP 401|Sensitive endpoint disabled: missing COMPOSE_API_TOKEN\b.*)$/;

/** True when pairing this browser is what is missing. */
export const needsPairing = (text) => typeof text === 'string' && (text === NOT_ALLOWED || UNKNOWN_BROWSER.test(text));

/** Why an action failed, in the words it came with. A browser that is not paired reads that, with the way to pair. */
export default function Refusal({ text }) {
  const raw = typeof text === 'string' && UNKNOWN_BROWSER.test(text) ? text : null;
  useEffect(() => { if (raw) console.warn('[compose] WARNING refused, this browser is not paired:', raw); }, [raw]);
  if (!needsPairing(text)) return <>{text}</>;
  return (
    <>
      {raw ? NOT_PAIRED : text}{' '}
      <a className="underline" href={pairLinkBackTo(window.location.pathname + window.location.search)} onClick={(e) => e.stopPropagation()}>Pair this browser</a>
    </>
  );
}
