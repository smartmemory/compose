/** The group of an item nobody gave one. */

/** A code in a title has at least two hyphen-separated parts: one capitalized word is an ordinary title. */
const CODE_PREFIX_RE = /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)(?![A-Za-z0-9])/;

/**
 * The first 2 hyphen-separated tokens of the feature code (or of the code the title starts with), after any trailing
 * number segments (-2, -2-1-1) are taken off. This collapses sibling families:
 *   COMP-WORKSPACE-HTTP, COMP-WORKSPACE-ID, COMP-WORKSPACE-WATCHERS  → COMP-WORKSPACE
 *   COMP-MCP-COMPLETION, COMP-MCP-PUBLISH, COMP-MCP-MIGRATION-2-1-1  → COMP-MCP
 *   STRAT-REV, STRAT-REV-7                                           → STRAT-REV
 *   COMP-DESIGN (only 2 tokens already)                              → COMP-DESIGN
 * Null when there is no code to read it from.
 */
export function deriveGroup(title, featureCode) {
  const candidate = featureCode || (title || '').match(CODE_PREFIX_RE)?.[1];
  if (!candidate) return null;
  const tokens = candidate.replace(/(?:-\d+)+$/, '').split('-').filter(Boolean);
  return tokens.length === 0 ? null : tokens.slice(0, 2).join('-');
}
