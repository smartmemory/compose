/** A later round retires an unanswered request without recording any decision. */
export const REPLACED_REVIEW = 'A newer review has replaced this one. Open the newer review to decide.';

const later = (a, b) => (!a || (b.round ?? 1) > (a.round ?? 1) || ((b.round ?? 1) === (a.round ?? 1) && Date.parse(b.createdAt) > Date.parse(a.createdAt)) ? b : a);
const newer = (a, b) => (!a || Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a);
const runKey = (g) => (g.flowId && g.stepId ? JSON.stringify([g.flowId, g.stepId]) : null);
const itemKey = (g) => (g.itemId && g.stepId ? JSON.stringify([g.itemId, g.stepId]) : null);

/**
 * Which gate took the place of which, over all gates of the project: a later round of the same run, or for a gate that no
 * longer waits also a newer gate about the same step of the same item. Two waiting gates of two runs both stand.
 */
export function supersession(all) {
  const lastRound = new Map(), lastOfItem = new Map();
  for (const g of all) {
    const run = runKey(g), item = itemKey(g);
    if (run) lastRound.set(run, later(lastRound.get(run), g));
    if (item) lastOfItem.set(item, newer(lastOfItem.get(item), g));
  }
  return (gate) => {
    const round = lastRound.get(runKey(gate));
    if (round && (round.round ?? 1) > (gate.round ?? 1)) return round.id;
    if (gate.status === 'pending') return null;
    const again = lastOfItem.get(itemKey(gate));
    return again && again.id !== gate.id && Date.parse(again.createdAt) > Date.parse(gate.createdAt) ? again.id : null;
  };
}
