// COMP-V2-ACCEPTANCE-FIXES-1 (A02-F1): said wherever decisions are shown while a place they are recorded could not be read,
// so an unread source never looks like "nothing waits on you". What could be read stays listed below it.
import React from 'react';
import { stamp } from './model.js';
import { notLoadedWords } from '../lib/sourceWords.js';

export function DecisionsUnread({ data, refresh, busy }) {
  const known = data.asks?.length ?? 0;
  return (
    <p className="caution" role="alert" data-testid="overview-decisions-unread">
      {notLoadedWords(known ? 'Some decisions could not be read.' : 'Decisions could not be read.', data.asksWhy)}{' '}
      {known ? 'Only the ' + (known === 1 ? 'one' : known) + ' that could be read ' + (known === 1 ? 'is' : 'are') + ' shown.' : 'There may be some waiting for you.'}{' '}
      Replies are paused until Compose can read all question sources.{' '}
      {data.lastDecisions && <span>Last complete reading · {stamp(data.lastDecisions)}. </span>}
      {refresh && <button className="ghost" disabled={busy} onClick={refresh}>Retry</button>}
    </p>
  );
}
