/**
 * design-gate.js: which feature an approval is proven to be about, from what the server wrote on it. Never from a title.
 *
 * `deletedItem` on a gate: its item was deleted, so the code alone ties it to no other item. `reusedFor`: the items filed
 * later for which the exact same design was verified. The gate itself stays as it was asked and answered.
 */

/** The feature a design review names in its server-written link (`design-<feature code>`), or ''. */
export function designCode(gate) {
  return gate.stepId === 'design_gate' && typeof gate.flowId === 'string' && gate.flowId.startsWith('design-')
    ? gate.flowId.slice('design-'.length) : '';
}

/** The code the deleted item of this approval recorded, or null when it had none or the review's own link names another. */
export function deletedFeatureCode(gate) {
  const code = (gate.itemId && gate.deletedItem?.featureCode) || null;
  const named = designCode(gate);
  return named && named !== code ? null : code;
}

/** The id of the item filed later that this approval was verified for, when that item is still there. */
export const reusedItemId = (gate, has) => (gate.reusedFor ?? []).findLast((id) => has(id)) ?? null;
