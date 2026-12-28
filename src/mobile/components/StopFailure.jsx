import React from 'react';
import { pairLinkBackTo } from '../../lib/wsFetch.js';
import { stopFailureText } from './stopWords.js';

/** What a stop that failed said, with the way to pair when that is what is missing. Nothing when it no longer holds. */
export default function StopFailure({ failure, build }) {
  const text = stopFailureText(failure, build);
  if (!text) return null;
  return <>{text}{failure.notPaired && <> <a className="underline" href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair this browser</a></>}</>;
}
