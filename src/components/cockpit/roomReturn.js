// Only the entry we leave owns the return point. Store identifiers, never the
// record contents or permission to act. The destination re-reads its sources.
export function rememberRoom(workspace, room, focus, view) {
  if (!workspace) return;
  const roomReturn = { workspace, room, focus, ...(view ? { view } : {}) };
  window.history.replaceState({ ...window.history.state, roomReturn }, '');
}

export function withoutRoomReturn(state) {
  if (!state?.roomReturn && !state?.wikiReader) return state;
  const { roomReturn, wikiReader, ...other } = state;
  return other;
}

export function returningTo(state, workspace, view, pane) {
  const saved = state?.roomReturn;
  if (!workspace || saved?.workspace !== workspace) return null;
  if (saved.room === 'app-origin' && view === saved.view && saved.focus?.app === view) return saved;
  if (saved.room === 'context-origin' && view === saved.view) return saved;
  if (saved.room === 'wiki-origin' && view === saved.view && view !== 'wiki') return saved;
  if (view === 'sessions' && pane === 'fleet' && saved.room === 'fleet') return saved;
  if (view === 'cadence' && saved.room === 'cadence') return saved;
  return null;
}
