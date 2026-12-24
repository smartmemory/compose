import { createHash } from 'node:crypto';
import path from 'node:path';
import { COMPUTER_ONLY, holdsKeys } from './project-files.js';

/**
 * A gate as it goes to a phone: when its document holds keys, one sentence stands in its place and the name is left out.
 * Used on the finished answer, after gateReview(): the review version still covers the real document, so the phone can decide.
 */
export function gateForPhone(root, gate) {
  if (typeof gate?.artifact !== 'string' || !gate.artifact) return gate;
  // artifactHoldsKeys was noted when the gate was made: a link may be gone or lead elsewhere since.
  if (!gate.artifactHoldsKeys && !holdsKeys(path.resolve(root, gate.artifact))) return gate;
  return { ...gate, artifact: null, artifactSnapshot: COMPUTER_ONLY };
}

// Version the pending evidence, including the item's current policy and phase.
// A wire projection keeps transport fields out of the persisted input.
export function gateReview(store, gate) {
  if (gate.status !== 'pending') return gate;
  const item = store.items.get(gate.itemId);
  const { reviewVersion: _transport, ...evidence } = gate;
  const input = [evidence, !!item, item?.governance, item?.lifecycle, item?.featureCode];
  return { ...gate, reviewVersion: createHash('sha256').update(JSON.stringify(input)).digest('hex') };
}
