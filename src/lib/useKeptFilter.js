/**
 * useKeptFilter: useState for the text of a search box or the choice of a filter. It is still there after Back or a
 * reload, in this window and for this project only (the store of formDraft.js, as Decisions uses it).
 *
 * `place` names the page and the field, plus whatever the filter belongs to (a focused feature): another place has its
 * own value. While the project is unknown nothing is kept. A damaged entry reads as nothing kept. A saved view that puts
 * the filters back (savedViews.js) is followed by a filter already on screen.
 */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { draftSlot, dropDraft, onRestore, readDraft, restoreCount, saveDraft } from './formDraft.js';
import { getWorkspaceId } from './wsFetch.js';

function kept(slot, start) {
  const value = readDraft(slot)?.value;
  return typeof value === 'string' ? value : start;
}

export default function useKeptFilter(place, start = '') {
  const slot = draftSlot(getWorkspaceId(), 'filter', ...place);
  const where = JSON.stringify(place);
  const turn = useSyncExternalStore(onRestore, restoreCount, restoreCount);
  const [state, setState] = useState(() => ({ slot, where, turn, value: kept(slot, start) }));
  // Typed before the project was known: it stays on screen when the project answers.
  const mine = state.where === where && state.turn === turn && (state.slot === slot || (state.slot === null && state.value !== start));
  const shown = mine ? state.value : kept(slot, start);

  const set = useCallback((next) => {
    setState({ slot, where, turn, value: next });
    if (next === start) dropDraft(slot);
    else saveDraft(slot, { value: next }, 'kept'); // an emptied box under a focus is a choice too
  }, [slot, where, turn, start]);

  return [shown, set];
}
