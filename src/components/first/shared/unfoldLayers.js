/**
 * unfoldLayers.js — COMP-EFFORTS-UNFOLD-1: the unfold depth, defined ONCE (a tab never re-implements it).
 *   1 effort -> its pieces   2 a piece's story   3 today's jobs, reviews, timeline   4 open it in the day chart
 * Layers 1 to 3 open in place; layer 4 is a jump. State is `{open, piece, today}`; one piece is open per effort.
 */
export const UNFOLD_LAYERS = [
  { layer: 1, name: 'pieces' },
  { layer: 2, name: 'story' },
  { layer: 3, name: 'today' },
  { layer: 4, name: 'day chart' },
];
export const CLOSED = { open: false, piece: null, today: false };

/** Esc or a second click folds the deepest open layer first. */
export function foldOne(s) {
  if (s.today) return { ...s, today: false };
  if (s.piece != null) return { ...s, piece: null };
  if (s.open) return CLOSED;
  return s;
}
/** Opening a piece closes any other (one per effort) and its today layer. */
export const togglePiece = (s, id) => (s.piece === id ? { ...s, piece: null, today: false } : { ...s, piece: id, today: false });

/** The states in words (a picture never stands alone). */
export const STATE_WORDS = { you: 'waits on you', held: 'held', moving: 'moving', next: 'next', wait: 'waiting', done: 'done' };

/** Counts a visual draws, from `vis`, so the words beside it say the same thing (N2). */
export function visCounts(vis) {
  if (!vis) return { total: null, done: null, running: null, ready: null };
  if (Array.isArray(vis.nodes)) {
    const n = vis.nodes;
    const c = (st) => n.filter((x) => x.state === st).length;
    return { total: n.length, done: c('done'), running: c('running') + c('moving'), ready: c('ready') };
  }
  return { total: vis.total ?? null, done: vis.done ?? null, running: vis.running ?? null, ready: vis.ready ?? null };
}
export function visWords(vis) {
  const c = visCounts(vis);
  if (c.total == null) return 'no step count in the source';
  const parts = [c.done + ' of ' + c.total + ' done'];
  if (c.running) parts.push(c.running + ' running');
  if (c.ready) parts.push(c.ready + ' ready');
  return parts.join(', ');
}
