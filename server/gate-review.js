/**
 * gate-review.js: what a person decides on when they answer a gate, as one version.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readProjectFile } from './project-files.js';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// ---------------------------------------------------------------------------
// 1. The file a gate is about
// ---------------------------------------------------------------------------

/**
 * The file as it is on disk now: `{ state: 'read', hash, text }`, `missing` or `unreadable`. The last two are states of
 * their own, so a file that goes away or comes back is a change too. Null for a gate about no file.
 */
export function gateFile(root, artifact) {
  if (!root || typeof artifact !== 'string' || !artifact) return null;
  try {
    const text = readProjectFile(root, artifact);
    return { state: 'read', hash: sha256(text), text };
  } catch (error) {
    return { state: error.status === 404 || error.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
}

/** One word for the state of the file, to compare with later. */
export const gateFileMark = (file) => (file ? file.hash ?? file.state : null);

/** Only documents of the project are shown with a gate. */
export function isGateDocument(root, artifact) {
  const docs = path.resolve(root, 'docs');
  const full = path.resolve(root, artifact);
  return full.startsWith(docs + path.sep) && full.endsWith('.md');
}

/** What the page says and shows when the document is no longer the one the gate was opened with. */
function sinceOpened(root, gate, file) {
  if (!gate.artifactSnapshot || !file || !isGateDocument(root, gate.artifact)) return {};
  if (file.state !== 'read') return { artifactChange: file.state };
  return file.text === gate.artifactSnapshot ? {} : { artifactChange: 'changed', artifactNow: file.text };
}

// ---------------------------------------------------------------------------
// 2. The version
// ---------------------------------------------------------------------------

/**
 * Version the pending evidence, including the item's current policy and phase and the file on disk. The added fields
 * travel with the reply only; they are kept out of the persisted input.
 */
export function gateReview(store, gate, root) {
  if (gate.status !== 'pending') return gate;
  const item = store.items.get(gate.itemId);
  const { reviewVersion: _version, artifactChange: _change, artifactNow: _now, ...evidence } = gate;
  const file = gateFile(root, gate.artifact);
  const input = [evidence, !!item, item?.governance, item?.lifecycle, item?.featureCode, gateFileMark(file)];
  return { ...evidence, ...sinceOpened(root, gate, file), reviewVersion: sha256(JSON.stringify(input)) };
}

// ---------------------------------------------------------------------------
// 3. An answer from a command, where nothing was on a screen
// ---------------------------------------------------------------------------

const SHORT = 12;
const CHANGE_WORDS = {
  changed: 'changed after the gate was opened',
  missing: 'is no longer there',
  unreadable: 'can no longer be read',
};

/** The short form a list prints and a person can type back. */
export const shortVersion = (gate) => (gate?.reviewVersion ?? '').slice(0, SHORT);

/**
 * The version an answer sends for `gate`, as the service just returned it. `named` is what the person or agent typed;
 * the service judges it. With none typed the gate must be about the same file it was opened with, else this throws.
 */
export function versionForAnswer(gate, named) {
  const current = gate?.reviewVersion;
  if (named) return current && named.length >= SHORT && current.startsWith(named) ? current : named;
  if (gate?.artifactChange) {
    throw new Error(`The file of this gate (${gate.artifact}) ${CHANGE_WORDS[gate.artifactChange]}. `
      + `Look at it, then answer again and name version ${shortVersion(gate)}.`);
  }
  return current;
}
