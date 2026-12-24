/**
 * block-tracker.js — Work block detection and classification.
 *
 * These functions operate on a session object passed by reference,
 * extracted from SessionManager to keep it under the line limit.
 */

// ---------------------------------------------------------------------------
// Block detection
// ---------------------------------------------------------------------------

/**
 * Detect block boundaries: a new block starts when the set of resolved items changes.
 *
 * @param {object} session — the current session object (mutated in place)
 * @param {string[]} itemIds — current resolved item IDs
 * @param {string} now — ISO timestamp
 * @param {string} category — tool category string
 */
export function updateBlock(session, itemIds, now, category) {
  const currentSet = session.currentBlock?.itemIds;

  const sameBlock = currentSet
    && itemIds.length === currentSet.size
    && itemIds.every(id => currentSet.has(id));

  if (sameBlock) {
    session.currentBlock.toolCount++;
    if (category) session.currentBlock.categories.add(category);
    return;
  }

  // Different set → close current block, start new one
  closeCurrentBlock(session);

  session.currentBlock = {
    itemIds: new Set(itemIds),
    startedAt: now,
    toolCount: 1,
    categories: new Set(category ? [category] : []),
  };
}

/** Count an event that is told late in the block it falls into, else as a block of its own. The current block goes on. */
export function insertPastBlock(session, itemIds, at, category) {
  const hit = session.blocks.find((b) => b.startedAt <= at && at <= b.endedAt
    && b.itemIds.length === itemIds.length && itemIds.every((id) => b.itemIds.includes(id)));
  if (hit) {
    hit.toolCount++;
    hit.categories = [...new Set([...(hit.categories ?? []), ...(category ? [category] : [])])];
    hit.intent = classifyBlockIntent({ categories: new Set(hit.categories) });
    return;
  }
  const open = session.currentBlock;
  if (open && open.startedAt <= at && itemIds.length === open.itemIds.size && itemIds.every((id) => open.itemIds.has(id))) {
    updateBlock(session, itemIds, at, category);
    return;
  }
  const categories = category ? [category] : [];
  session.blocks.push({
    itemIds: [...itemIds], startedAt: at, endedAt: at, toolCount: 1, categories, intent: classifyBlockIntent({ categories: new Set(categories) }),
  });
  session.blocks.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

// ---------------------------------------------------------------------------
// Block closing
// ---------------------------------------------------------------------------

/**
 * Close the current block and push it to session.blocks.
 *
 * @param {object} session — the current session object (mutated in place)
 * @param {string} [endedAt] — ISO timestamp
 */
export function closeCurrentBlock(session, endedAt = new Date().toISOString()) {
  if (!session?.currentBlock) return;

  const block = session.currentBlock;
  session.blocks.push({
    itemIds: Array.from(block.itemIds),
    startedAt: block.startedAt,
    endedAt,
    toolCount: block.toolCount,
    categories: Array.from(block.categories || []),
    intent: classifyBlockIntent(block),
  });

  session.currentBlock = null;
}

// ---------------------------------------------------------------------------
// Block classification
// ---------------------------------------------------------------------------

/**
 * Classify a work block's intent from the categories of tools used.
 *
 * @param {object} block — block with a categories Set
 * @returns {'building'|'debugging'|'testing'|'exploring'|'thinking'|'mixed'}
 */
export function classifyBlockIntent(block) {
  const cats = block.categories || new Set();
  const hasWriting = cats.has('writing');
  const hasExecuting = cats.has('executing');
  const hasReading = cats.has('reading') || cats.has('searching');
  if (hasWriting && !hasExecuting) return 'building';
  if (hasWriting && hasExecuting) return 'debugging';
  if (hasExecuting && !hasWriting) return 'testing';
  if (hasReading && !hasWriting && !hasExecuting) return 'exploring';
  if (cats.size === 0) return 'thinking';
  return 'mixed';
}
