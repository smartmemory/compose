/**
 * wave-hand-work.js: what somebody changes in the project folder while the parallel steps of a build work.
 *
 * A step starts from the folder as it is, so it sees everything that lies there, also what a person wrote meanwhile. Measured
 * against that start, a step that writes such a line anew looks as if it had only changed its own work, and the line would be
 * gone without a word. So the run keeps a second state: what the build itself knows (`known`). The work of a step is put
 * together against that one. A line it left alone stays, and one it wrote over is a conflict that everybody hears of.
 *
 * All states are git trees. Nothing here moves HEAD, a branch or the index of the project.
 */

import { mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { checkoutTreeDelta, fanoutGit as git, withTemporaryIndex } from './consumer-fanout.js';
import { replaceFile } from './replace-file.js';

const COMPOSE = { GIT_AUTHOR_NAME: 'Compose', GIT_AUTHOR_EMAIL: 'compose@localhost', GIT_COMMITTER_NAME: 'Compose', GIT_COMMITTER_EMAIL: 'compose@localhost' };

/** A commit that no branch names, for a state somebody may start from or compare with. */
export function commitOfTree(cwd, tree, parent, message) {
  return git(cwd, ['commit-tree', tree, ...(parent ? ['-p', parent] : [])], { env: { ...process.env, ...COMPOSE }, input: message });
}

export const treeOf = (cwd, commit) => git(cwd, ['rev-parse', `${commit}^{tree}`]);

/** The files in which two states differ. */
export function pathsBetween(cwd, from, to) {
  if (from === to) return [];
  return git(cwd, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', from, to], { trim: false }).split('\0').filter(Boolean);
}

/** Only the delta proved by this merge. Parallel edits and files shared with a person stay out. */
export function mergeOutputs(cwd, transaction) {
  const { baselineTree, witnessChain, beside = [] } = transaction;
  const shared = new Set(beside);
  return pathsBetween(cwd, baselineTree, witnessChain.at(-1)).filter((file) => !shared.has(file));
}

/** Mode and content id of every file of a state. */
function entriesOf(cwd, tree) {
  return new Map(git(cwd, ['ls-tree', '-r', '-z', tree], { trim: false }).split('\0').filter(Boolean).map((line) => {
    const [mode, , id] = line.slice(0, line.indexOf('\t')).split(' ');
    return [line.slice(line.indexOf('\t') + 1), `${mode} ${id}`];
  }));
}

/** `tree` with these files as `entries` has them. */
function withEntries(cwd, tree, entries, files) {
  if (files.length === 0) return tree;
  const gone = files.filter((file) => !entries.has(file)).map((file) => `0 ${'0'.repeat(tree.length)}\t${file}\0`);
  const there = files.filter((file) => entries.has(file)).map((file) => `${entries.get(file)}\t${file}\0`);
  return withTemporaryIndex(cwd, (env) => {
    git(cwd, ['read-tree', tree], { env });
    git(cwd, ['update-index', '-z', '--index-info'], { env, input: [...gone, ...there].join('') });
    return git(cwd, ['write-tree'], { env });
  });
}

const diffOf = (cwd, from, to) => git(cwd, ['diff', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', from, to, '--'], { trim: false, timeout: 60_000 });

/** `tree` with the change `from` to `to` on top, or null when that does not fit. */
function mergedTree(cwd, tree, from, to) {
  const diff = diffOf(cwd, from, to);
  if (!diff) return tree;
  return withTemporaryIndex(cwd, (env) => {
    git(cwd, ['read-tree', tree], { env });
    try { git(cwd, ['apply', '--cached', '--3way', '--binary', '-'], { env, input: diff, timeout: 60_000 }); } catch { return null; }
    return git(cwd, ['write-tree'], { env });
  });
}

/**
 * `known` with what happened to `files` between two states of the folder.
 * @returns {{ tree: string, left: string[] }} `left`: files whose change does not fit, because somebody else's lies beside it
 */
export function carryInto(cwd, known, from, to, files) {
  const [knownAt, fromAt, toAt] = [known, from, to].map((tree) => entriesOf(cwd, tree));
  const plain = files.filter((file) => knownAt.get(file) === fromAt.get(file));
  let tree = withEntries(cwd, known, toAt, plain);
  const left = [];
  for (const file of files.filter((name) => !plain.includes(name))) {
    const next = mergedTree(cwd, tree, from, withEntries(cwd, from, toAt, [file]));
    if (next) tree = next; else left.push(file);
  }
  return { tree, left };
}

/** The work of a step in `lane`: the files it changed since `baseCommit`, compared with `mergeBase`. */
export function laneDiff(cwd, lane, baseCommit, mergeBase) {
  const made = withTemporaryIndex(lane, (env) => {
    git(lane, ['read-tree', baseCommit], { env });
    git(lane, ['add', '-A'], { env });
    return git(lane, ['write-tree'], { env });
  });
  const files = pathsBetween(cwd, treeOf(cwd, baseCommit), made);
  const known = treeOf(cwd, mergeBase);
  return diffOf(cwd, known, withEntries(cwd, known, entriesOf(cwd, made), files));
}

/** Where work lies that is not in the project. The folder is Compose's own and never part of a commit. */
const keptPath = (cwd, runId, name) => join(cwd, '.compose', 'data', 'unmerged', safeName(runId), name);
const safeName = (text) => String(text).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'step';

/** Write one piece of work down beside the project. Returns its path in the project. Throws when that fails. */
export function keepBeside(cwd, runId, name, content) {
  const path = keptPath(cwd, runId, safeName(name));
  mkdirSync(dirname(path), { recursive: true });
  replaceFile(path, content, { flush: true });
  return relative(cwd, path);
}

/** The state of these files in the folder now, everything else as in `tree`. */
function liveTree(cwd, tree, files) {
  return withTemporaryIndex(cwd, (env) => {
    git(cwd, ['read-tree', tree], { env });
    git(cwd, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { env, input: files.map((file) => `${file}\0`).join('') });
    return git(cwd, ['write-tree'], { env });
  });
}

/**
 * Take the work of a round out of the folder again. Only its files are touched, and in them only its lines.
 *
 * A file can hold half of the round's work (the program died while it wrote) and what somebody wrote since. Where the two
 * cannot be told apart the file goes back to `baseline` and what it held is kept beside the project.
 * @param {string[]} states the states the round wrote, in their order, without `baseline`
 * @returns {{ file: string, keptAs: string }[]} the files that were kept beside the project
 */
export function takeRoundOut(cwd, runId, baseline, states) {
  const files = [...new Set(states.flatMap((state) => pathsBetween(cwd, baseline, state)))];
  if (files.length === 0) return [];
  const live = liveTree(cwd, baseline, files);
  const liveAt = entriesOf(cwd, live);
  const known = [baseline, ...states].map((state) => entriesOf(cwd, state));
  const strange = files.filter((file) => !known.some((entries) => entries.get(file) === liveAt.get(file)));
  let target = baseline;
  const kept = [];
  for (const file of strange) {
    const from = withEntries(cwd, baseline, liveAt, [file]);
    let undone = null;
    for (const entries of [...known.slice(1)].reverse()) {
      undone ??= mergedTree(cwd, from, withEntries(cwd, baseline, entries, [file]), baseline);
    }
    if (undone) target = withEntries(cwd, target, entriesOf(cwd, undone), [file]);
    else if (liveAt.has(file)) {
      const content = git(cwd, ['cat-file', 'blob', liveAt.get(file).split(' ')[1]], { trim: false, encoding: 'buffer' });
      const keptAs = keepBeside(cwd, runId, `${file.replaceAll('/', '_')}.${Date.now()}`, content);
      console.warn(`[build] WARNING: ${file} held unfinished work of this build and maybe changes of somebody else, and nobody can tell them apart. The file is as before this round, and what it held is in ${keptAs}.`);
      kept.push({ file, keptAs });
    }
  }
  if (target !== live) checkoutTreeDelta(cwd, live, target);
  return kept;
}

const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * What a person must know of the parallel steps when the build ends, in plain words.
 * @param {object} journal the record of the run
 * @param {boolean} complete the build came to its end
 */
export function handWorkNotes(journal, { complete }) {
  const rounds = journal?.mergeTransactions ?? [];
  const notes = [];
  const clash = complete ? null : rounds.at(-1)?.conflict;
  if (clash?.outside.length > 0) {
    const one = clash.outside.length === 1;
    notes.push(`${list(clash.outside)} ${one ? 'was' : 'were'} also changed outside of the parallel steps, on the same lines. ${one ? 'The file is' : 'The files are'} as you left ${one ? 'it' : 'them'}, and the last work of the steps is not in the project.`);
  } else if (clash?.files.length > 0) {
    notes.push(`Parallel steps${clash.steps.length > 1 ? ` (${list(clash.steps)})` : ''} changed the same lines of ${list(clash.files)}, so their work does not fit together. Their last work is not in the project.`);
  }
  const beside = [...new Set(rounds.filter((round) => round.state === 'complete').flatMap((round) => round.beside ?? []))];
  if (beside.length > 0) notes.push(`${list(beside)} ${beside.length === 1 ? 'was' : 'were'} also changed outside of the parallel steps while they worked. Both changes are in the project.`);
  const work = (journal?.issuances ?? []).filter((entry) => entry.keptAs && entry.state !== 'merged');
  if (work.length > 0) {
    notes.push(`The work of ${work.length === 1 ? 'the step' : 'the steps'} ${list(work.map((entry) => entry.keptName).sort())} that is not in the project is kept in ${list([...new Set(work.map((entry) => dirname(entry.keptAs)))])}. "git apply --3way <file>" puts one into the project.`);
  }
  const copies = rounds.flatMap((round) => round.recovery?.kept ?? []);
  for (const { file, keptAs } of copies) notes.push(`${file} held unfinished work of this build and maybe your changes. What it held is in ${keptAs}.`);
  return notes;
}
