/**
 * find-root.js — Pure project-root resolution utility.
 *
 * Side-effect-free at import time. Safe to import from CLI entry points
 * (bin/compose.js) without triggering process.exit or other side effects.
 */

export { ANCHOR_MARKERS as MARKERS, findAnchor as findProjectRoot } from '../lib/discover-workspaces.js';
