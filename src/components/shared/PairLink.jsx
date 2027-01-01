/** The one way to the pairing page from a page that was refused. It opens beside the page, so what is typed there stays. */
import React from 'react';
import { pairLinkBackTo } from '../../lib/wsFetch.js';

// An app on the home screen may open a new tab in another browser, whose pairing it never sees. It stays in its own window.
const ownWindow = () => typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)')?.matches === true;

/** `words`: false where the page around it already says how to pair. */
export default function PairLink({ words = true }) {
  const alone = ownWindow();
  return (
    <>
      <a className="underline" target={alone ? undefined : '_blank'} href={pairLinkBackTo(window.location.pathname + window.location.search)}
        onClick={(e) => e.stopPropagation()}>Pair this browser</a>
      {words && (alone
        ? ' with a code from the computer. Copy what you typed first, this page closes.'
        : ' with a code from the computer. It opens a new tab, and this page stays as it is. Then try again here.')}
    </>
  );
}
