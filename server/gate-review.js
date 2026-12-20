import { createHash } from 'node:crypto';

// Version the pending evidence, including the item's current policy and phase.
// A wire projection keeps transport fields out of the persisted input.
export function gateReview(store, gate) {
  if (gate.status !== 'pending') return gate;
  const item = store.items.get(gate.itemId);
  const { reviewVersion: _transport, ...evidence } = gate;
  const input = [evidence, !!item, item?.governance, item?.lifecycle, item?.featureCode];
  return { ...gate, reviewVersion: createHash('sha256').update(JSON.stringify(input)).digest('hex') };
}
