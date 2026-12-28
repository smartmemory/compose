import { initiativeScope } from './initiativeScope.js';
import { useMemo, useState } from 'react';

// Keep choices out of copied roadmap links and request URLs. Never store the
// records or their titles in the browser. The current owner supplies them.
function restore(key) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (typeof draft?.revision === 'string' && Array.isArray(draft.picks) &&
        draft.picks.every(id => typeof id === 'string') &&
        Number.isInteger(draft.width) && draft.width >= 1 && draft.width <= 32)
      return { revision: draft.revision, width: draft.width, picks: [...new Set(draft.picks)] };
  } catch { /* Private storage may be disabled. */ }
  return { picks: [], width: 3 };
}

export function useShortlist(family, review = false, fromInitiative = '') {
  const key = fromInitiative ? 'compose.portfolio.held.v1.' + JSON.stringify([family.root, fromInitiative])
    : (family.comparison ? 'compose.portfolio.comparison.v1.' : 'compose.portfolio.shortlist.v1.') + family.root;
  const [draft, set] = useState(() => restore(key));
  const [temporary, warn] = useState(false);
  const [shown, show] = useState(review);
  const [view, changeView] = useState('Paths');
  const scope = useMemo(() => fromInitiative ? initiativeScope(family, fromInitiative) : null, [family, fromInitiative]);
  const outside = id => scope && !scope.eligible.has(id);
  const stale = !!draft.picks.length && (draft.revision !== family.revision || draft.picks.some(outside));
  const update = next => {
    set(next);
    try {
      if (!next.picks.length) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
    } catch { warn(true); }
  };
  const toggle = id => {
    const remove = draft.picks.includes(id);
    if (!remove && (stale || outside(id))) return;
    const picks = remove ? draft.picks.filter(k => k !== id) : [...draft.picks, id];
    update({ ...draft, picks, revision: remove ? draft.revision : family.revision });
    if (!picks.length) show(false);
  };
  return { fromInitiative, scope, outside, draft, stale, update, toggle, temporary, shown, show, view, changeView };
}
