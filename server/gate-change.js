/**
 * gate-change.js: what an approval is about, as the version before, the version after and the difference
 * (COMP-ROOM-REVIEW 093, B-AR; contract docs/features/COMP-ROOM-REVIEW/gate-change-contract.json).
 *
 * A gate records two things beside its document (`artifactSnapshot`):
 *   artifactVersions  { opened, before, answered }: the hash of the file when the gate was opened, where the version before
 *                     is, and the hash of the version that was answered. Written once each. A gate without it is an old one:
 *                     its version before is unknown and nothing fills it in afterwards.
 *   artifactTexts     { hash: { text, at } }: the texts of this file that were shown and are nowhere else. Never sent
 *                     with a gate (withoutTexts), only under their own address.
 * An address names a text by its hash, so it answers that text or nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gitSync } from '../lib/git-process.js';
import { createTwoFilesPatch, structuredPatch } from 'diff';
import { git } from '../lib/checkpoint/git.js';
import { COMPUTER_ONLY, holdsKeys, readProjectFile } from './project-files.js';
import { gateFile, isGateDocument } from './gate-review.js';

const TEXT_MAX = 1_000_000;
const COMPARE_MS = 2000;
const KEYS_NOT_KEPT = 'This file may hold keys, so its text is not kept or shown here.';
const NO_TEXT = 'This file has no text that can be shown here.';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// 1. Git: the version of one file at a commit
// ---------------------------------------------------------------------------

/** Where to ask Git about the file: its own folder, so a repository inside the project or behind a link is the right one. */
function placeOf(root, name) {
  const full = path.resolve(root, name);
  const folder = path.dirname(full);
  return fs.existsSync(folder) ? { cwd: folder, name: path.basename(full) } : { cwd: root, name: path.relative(root, full) };
}

/** The exact text at a commit, or null. A link is not followed: Git holds only where it leads. */
function textAt({ cwd, name }, commit) {
  const row = git(cwd, ['ls-tree', commit, '--', `:(literal)${name}`]) ?? '';
  const blob = /^100\d+ blob ([0-9a-f]+)\t/.exec(row)?.[1];
  if (!blob) return null;
  const read = gitSync(['cat-file', 'blob', blob], { cwd, encoding: 'utf8', maxBuffer: 64 * TEXT_MAX });
  return read.status === 0 ? read.stdout : null;
}

const isShallow = (cwd) => git(cwd, ['rev-parse', '--is-shallow-repository']) === 'true';

/** The commit that holds the version before `text`: the one the project is on, or, when `text` is committed, the one before. */
function commitBefore(place, text) {
  const head = git(place.cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const atHead = head && textAt(place, head);
  if (atHead == null) return null;
  if (atHead !== text) return { commit: head, text: atHead };
  const [, earlier] = (git(place.cwd, ['log', '-2', '--format=%H', head, '--', `:(literal)${place.name}`]) ?? '').split('\n');
  const before = earlier ? textAt(place, earlier) : null;
  if (before != null) return { commit: earlier, text: before };
  return isShallow(place.cwd) ? { unknown: true } : { first: true };
}

// ---------------------------------------------------------------------------
// 2. What a gate records
// ---------------------------------------------------------------------------

const hasKeys = (root, gate) => !!gate.artifactHoldsKeys || holdsKeys(path.resolve(root, gate.artifact));
const isText = (text) => text.length <= TEXT_MAX && !text.includes('\0');

/** A text of this gate by its hash: `{ text, at, keys }`, or null. `keys`: kept by an earlier version although it may hold keys, so no phone gets it. */
function keptText(gate, hash) {
  if (gate?.artifactSnapshot && sha256(gate.artifactSnapshot) === hash) {
    return { text: gate.artifactSnapshot, at: gate.createdAt, keys: !!gate.artifactHoldsKeys };
  }
  return gate?.artifactTexts?.[hash] ?? null;
}

/** The entry to keep for a file just read, or null when it is kept already or may not be: a text that may hold keys never is. */
function textToKeep(root, gate, file) {
  if (file?.state !== 'read' || keptText(gate, file.hash)) return null;
  const keys = hasKeys(root, gate);
  if (keys || (!isGateDocument(root, gate.artifact) && !isText(file.text))) return null;
  return { text: file.text, at: now() };
}

/** The version a gate ended with: the one that was answered, else the one it was opened with. */
function lastVersion(gate) {
  const { answered, opened } = gate.artifactVersions ?? {};
  return answered ?? opened ?? (gate.artifactSnapshot ? sha256(gate.artifactSnapshot) : null);
}

/** The text an earlier gate of the same item and file kept. */
function gateBefore(root, gate, gates) {
  const file = path.resolve(root, gate.artifact);
  const same = (g) => g.id !== gate.id && g.artifact && path.resolve(root, g.artifact) === file
    && (g.itemId ?? null) === (gate.itemId ?? null) && (gate.itemId || g.flowId === gate.flowId);
  const earlier = gates.filter(same).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .find((g) => keptText(g, lastVersion(g)));
  if (!earlier) return null;
  return { source: 'gate', gate: earlier.id, version: lastVersion(earlier), at: earlier.resolvedAt ?? earlier.createdAt };
}

/** Where the version before is. Undefined when nobody can say, `{ source: 'none' }` for a first version. */
function versionBefore(root, gate, gates, text) {
  const place = placeOf(root, fs.realpathSync(path.resolve(root, gate.artifact)));
  const found = commitBefore(place, text);
  if (found?.unknown) return undefined;
  if (found?.first) return { source: 'none' };
  if (!found) return gateBefore(root, gate, gates) ?? { source: 'none' };
  const at = git(place.cwd, ['show', '-s', '--format=%cI', found.commit]);
  return { source: 'commit', commit: found.commit, version: sha256(found.text), at };
}

/**
 * The document a gate is opened with, for both places that open one: its text, or, when it may hold keys, only that it does.
 * It can still be opened on the computer, the record keeps no copy.
 */
export function openedDocument(root, artifact, forPhone) {
  if (!root || typeof artifact !== 'string' || !artifact) return { artifactSnapshot: null };
  let text = null;
  try {
    // The file check decides, so a link out of the project gives no text here either.
    if (isGateDocument(root, artifact)) text = readProjectFile(root, artifact, forPhone);
  } catch (error) {
    console.warn(`[vision] WARNING the gate is shown without its document: ${error.message}`);
  }
  if (holdsKeys(path.resolve(root, artifact))) return { artifactSnapshot: null, artifactHoldsKeys: true };
  return { artifactSnapshot: text || null };
}

/**
 * The version fields of a gate that is being opened. Both places that open one use it (vision-routes.js, lib/vision-writer.js).
 * @param {object} gate the new record, with `artifact`, `itemId`, `flowId` and `artifactSnapshot` set
 * @param {object[]} gates the gates that exist already
 */
export function openedVersions(root, gate, gates) {
  if (!root || !gate.artifact) return {};
  const file = gateFile(root, gate.artifact);
  if (file?.state !== 'read') {
    console.warn(`[gate] WARNING ${gate.id} is opened without the versions of its file, which is ${file?.state ?? 'not named'}`);
    return {};
  }
  const keep = textToKeep(root, gate, file);
  let before;
  try { before = versionBefore(root, gate, gates, file.text); } catch (error) {
    console.warn(`[gate] WARNING the version before of ${gate.id} is unknown: ${error.message}`);
  }
  return {
    artifactVersions: { opened: file.hash, ...(before && { before }) },
    ...(keep && { artifactTexts: { [file.hash]: keep } }),
  };
}

/** Keep the text of `file` with the gate. True when it is addressable afterwards. */
export function keepText(root, gate, file) {
  const keep = textToKeep(root, gate, file);
  if (keep) gate.artifactTexts = { ...gate.artifactTexts, [file.hash]: keep };
  return !!keptText(gate, file.hash);
}

/** Note which version of the file an answer was about. The caller saves the gate. */
export function noteAnswered(root, gate, file) {
  if (!root || file?.state !== 'read') return;
  keepText(root, gate, file);
  gate.artifactVersions = { ...gate.artifactVersions, answered: file.hash };
}

/** A gate as it is sent: its extra texts stay behind their addresses. */
export function withoutTexts(gate) {
  if (!gate?.artifactTexts) return gate;
  const { artifactTexts: _texts, ...sent } = gate;
  return sent;
}

// ---------------------------------------------------------------------------
// 3. Reading
// ---------------------------------------------------------------------------

const base = (gate) => `/api/vision/gates/${encodeURIComponent(gate.id)}`;
const versionAddress = (gate, hash) => `${base(gate)}/versions/${hash}`;

/** Why this reader gets no text at all, or null. */
function withheld(root, gate, forPhone) {
  const keys = hasKeys(root, gate);
  if (forPhone && (keys || Object.values(gate.artifactTexts ?? {}).some((entry) => entry.keys))) return COMPUTER_ONLY;
  if (keys) return KEYS_NOT_KEPT;
  if (isGateDocument(root, gate.artifact)) return null;
  return forPhone ? 'This file opens only on the computer.' : null;
}

/** The recorded version before with its text, which is null when it is no longer there. Null when none is recorded. */
function readBefore(store, root, gate, forPhone) {
  const before = gate.artifactVersions?.before;
  if (!before || before.source === 'none') return null;
  let text = null;
  let outcome = null;
  if (before.source === 'gate') {
    const earlier = store.gates.get(before.gate);
    outcome = earlier?.outcome ?? null; // what became of that gate: a version sent back was never approved
    const entry = keptText(earlier, before.version);
    if (entry && !(forPhone && entry.keys)) text = entry.text;
  } else {
    let name = gate.artifact;
    try { name = fs.realpathSync(path.resolve(root, name)); } catch { /* gone since: ask at the place it had */ }
    text = textAt(placeOf(root, name), before.commit);
    if (text !== null && sha256(text) !== before.version) text = null;
  }
  return { ...before, ...(outcome && { outcome }), text, address: text === null ? null : versionAddress(gate, before.version) };
}

/** What a version was to this gate. `shown`: the file had this text while the gate waited. */
const roleOf = (gate, hash) => {
  if (gate.artifactVersions?.answered === hash) return 'answered';
  return (gate.artifactVersions?.opened ?? lastVersion(gate)) === hash ? 'opened' : 'shown';
};

/** The version after: the one asked for, the file as it is while the gate waits, or the one the gate ended with. */
function readAfter(store, root, gate, to, file) {
  if (!to && gate.status === 'pending' && file?.state === 'read') {
    if (!isGateDocument(root, gate.artifact) && !isText(file.text)) return null;
    const addressed = !!keptText(gate, file.hash) || store.keepGateText(root, gate, file);
    return { version: file.hash, role: roleOf(gate, file.hash), text: file.text, now: true, address: addressed ? versionAddress(gate, file.hash) : null };
  }
  const hash = to ?? lastVersion(gate);
  const entry = hash && keptText(gate, hash);
  return entry ? { version: hash, role: roleOf(gate, hash), text: entry.text, now: file?.hash === hash, address: versionAddress(gate, hash) } : null;
}

function difference(gate, before, after) {
  const name = path.basename(gate.artifact);
  const options = { context: 3, timeout: COMPARE_MS };
  const address = after.address && `${base(gate)}/change?to=${after.version}`;
  const parts = structuredPatch(name, name, before.text, after.text, '', '', options);
  if (!parts) return { added: null, removed: null, patch: null, address };
  const lines = parts.hunks.flatMap((hunk) => hunk.lines);
  const count = (sign) => lines.filter((line) => line.startsWith(sign)).length;
  return { added: count('+'), removed: count('-'), patch: createTwoFilesPatch(name, name, before.text, after.text, 'before', 'after', options), address };
}

function stateOf(gate, before, after) {
  if (!after) return 'no_text';
  const recorded = gate.artifactVersions?.before;
  if (!recorded) return 'unknown';
  if (recorded.source === 'none') return 'first';
  if (before.text === null) return 'gone';
  return before.version === after.version ? 'same' : 'changed';
}

/**
 * What this gate is about. Null when `to` names a version the gate does not have.
 * @param {{ to?: string, forPhone: boolean }} ask `to`: the hash of the version after, for the address of one difference
 */
export function gateChange(store, gate, root, { to, forPhone }) {
  const none = { gateId: gate.id, file: null, state: 'no_file', before: null, after: null, difference: null };
  if (!gate.artifact) return none;
  const reason = withheld(root, gate, forPhone);
  if (reason) return { ...none, state: 'withheld', reason };
  const file = gateFile(root, gate.artifact);
  const after = readAfter(store, root, gate, to, file);
  if (to && !after) return null;
  const before = readBefore(store, root, gate, forPhone);
  const state = stateOf(gate, before, after);
  return {
    ...none, file: gate.artifact, state, before, after,
    ...(state === 'no_text' && { reason: NO_TEXT }),
    difference: state === 'changed' ? difference(gate, before, after) : null,
  };
}

/** One text by its address, or null. */
export function gateVersion(store, gate, root, version, forPhone) {
  if (!gate.artifact || withheld(root, gate, forPhone)) return null;
  const kept = keptText(gate, version);
  const text = kept ? kept.text : [readBefore(store, root, gate, forPhone)].find((b) => b?.version === version)?.text;
  return text == null ? null : { gateId: gate.id, file: gate.artifact, version, text };
}

/** The changes of an item's files, the newest gate of each file. The texts are under their addresses. */
export function itemChanges(store, itemId, root, forPhone) {
  const newest = new Map();
  for (const gate of store.getAllGates().filter((g) => g.itemId === itemId && g.artifact)) {
    const file = path.resolve(root, gate.artifact);
    if (!newest.has(file) || newest.get(file).createdAt <= gate.createdAt) newest.set(file, gate);
  }
  const bare = (version) => { if (!version) return null; const { text: _text, ...rest } = version; return rest; };
  return [...newest.values()].map((gate) => {
    const change = gateChange(store, gate, root, { forPhone });
    return { ...change, before: bare(change.before), after: bare(change.after) };
  });
}
