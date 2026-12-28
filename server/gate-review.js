/**
 * gate-review.js: what a person decides on when they answer a gate, as one version.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { COMPUTER_ONLY, holdsKeys, readProjectFile } from './project-files.js';
import { resolveFeaturesPath } from '../lib/project-paths.js';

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
    // Always the real file, so phone and computer get the same version. gateForPhone() keeps its text from a phone.
    const text = readProjectFile(root, artifact, false);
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
  if (!full.endsWith('.md')) return false;
  if (full.startsWith(docs + path.sep)) return true;
  // A project can place its feature designs outside docs/. The same
  // project-file reader still checks the actual target at every read.
  return full.startsWith(path.resolve(root) + path.sep) && path.basename(full) === 'design.md'
    && path.dirname(path.dirname(full)) === resolveFeaturesPath(root);
}

/** What the page says and shows when the document is no longer the one the gate was opened with. */
function sinceOpened(root, gate, file) {
  const keys = gate.artifactHoldsKeys || holdsKeys(path.resolve(root, gate.artifact ?? ''));
  if (!(gate.artifactSnapshot || keys) || !file || !isGateDocument(root, gate.artifact)) return {};
  if (file.state !== 'read') return { artifactChange: file.state };
  // Of a file that may hold keys only the change is told, never the text.
  if (keys) return !gate.artifactVersions || file.hash === gate.artifactVersions.opened ? {} : { artifactChange: 'changed', artifactHoldsKeys: true };
  return file.text === gate.artifactSnapshot ? {} : { artifactChange: 'changed', artifactNow: file.text };
}

// ---------------------------------------------------------------------------
// 2. The version
// ---------------------------------------------------------------------------

/**
 * Version the pending evidence, including the item's current policy and phase and the file on disk. The added fields
 * travel with the reply only; they are kept out of the persisted input. The texts kept for the difference (gate-change.js)
 * are left out of both: looking at a difference changes no version. So are the notes Compose keeps with an item for itself
 * (lifecycle_ext: drift figures, branches, loops): it works them out again at any moment, and nobody decides on them.
 */
export function gateReview(store, gate, root, file = gate.status === 'pending' ? gateFile(root, gate.artifact) : null) {
  if (gate.status !== 'pending') return gate;
  const item = store.items.get(gate.itemId);
  const { reviewVersion: _version, artifactChange: _change, artifactNow: _now, artifactTexts: _texts, ...evidence } = gate;
  const { lifecycle_ext: _notes, ...lifecycle } = item?.lifecycle ?? {};
  const input = [evidence, !!item, item?.governance, item?.lifecycle && lifecycle, item?.featureCode, gateFileMark(file)];
  return { ...evidence, ...sinceOpened(root, gate, file), reviewVersion: sha256(JSON.stringify(input)) };
}

/**
 * A gate as it goes to a phone: when its document holds keys, one sentence stands in its place and the name is left out.
 * That the document changed (artifactChange) is still said, its new text is not.
 * Used on the finished answer, after gateReview(): the review version still covers the real document, so the phone can decide.
 */
export function gateForPhone(root, gate) {
  if (typeof gate?.artifact !== 'string' || !gate.artifact) return gate;
  // artifactHoldsKeys was noted when the gate was made: a link may be gone or lead elsewhere since.
  if (!gate.artifactHoldsKeys && !holdsKeys(path.resolve(root, gate.artifact))) return gate;
  return { ...gate, artifact: null, artifactSnapshot: COMPUTER_ONLY, artifactNow: undefined };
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
