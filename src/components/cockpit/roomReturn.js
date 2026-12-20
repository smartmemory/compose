// Only the entry we leave owns the return point. Store identifiers, never the
// record contents or permission to act. The destination re-reads its sources.
export function rememberRoom(workspace, room, focus) {
  if (!workspace) return;
  const roomReturn = { workspace, room, focus };
  window.history.replaceState({ ...window.history.state, roomReturn }, '');
}

export function withoutRoomReturn(state) {
  if (!state?.roomReturn) return state;
  const { roomReturn, ...other } = state;
  return other;
}

export function returningTo(state, workspace, view, pane) {
  const saved = state?.roomReturn;
  if (!workspace || saved?.workspace !== workspace) return null;
  if (view === 'sessions' && pane === 'fleet' && saved.room === 'fleet') return saved;
  if (view === 'cadence' && saved.room === 'cadence') return saved;
  return null;
}
