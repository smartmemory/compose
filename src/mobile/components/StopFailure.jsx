import React from 'react';
import PairLink from '../../components/shared/PairLink.jsx';
import { stopFailureText } from './stopWords.js';

/** What a stop that failed said, with the way to pair when that is what is missing. Nothing when it no longer holds. */
export default function StopFailure({ failure, build }) {
  const text = stopFailureText(failure, build);
  if (!text) return null;
  return <>{text}{failure.notPaired && <> <PairLink /></>}</>;
}
