/**
 * smart-memory-checkout.js: a file of the SmartMemory checkout beside Compose, for the few tests that compare with the real one.
 * The checkout is found as the ontology pack is (lib/ontology/resolve-pack.js): by walking up from this repository. Without one
 * the answer is null, and the test says that it was skipped.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findSmartMemoryRoot } from '../../lib/ontology/resolve-pack.js';

/** The file at `parts` in the checkout itself, or null. */
export function checkoutFile(...parts) {
  const root = findSmartMemoryRoot();
  const file = root && join(root, ...parts);
  return file && existsSync(file) ? file : null;
}

/** The file at `parts` in one of the repositories directly inside the checkout, or null. */
export function checkoutRepoFile(...parts) {
  const root = findSmartMemoryRoot();
  if (!root) return null;
  return readdirSync(root).sort().map((name) => join(root, name, ...parts)).find((file) => existsSync(file)) ?? null;
}
