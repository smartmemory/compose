/**
 * initiative-paths-ownership.js (COMP-INITIATIVE-PATHS fix r2): is a build plan step this project's work?
 *
 * Every build plan on the machine is in one claims folder, and two projects may use one unit code. A step is used only when
 * the config lists its plan, or the plan's units folder is the config's own or belongs to the source the record came from.
 * Folders are compared by repository and exact path, never by name, and a source is its place in the config, so two sources of
 * one name stay two sources. Anything else is said in `problems` and not applied.
 * The ops reader follows the same rules in claude/scripts/initiative_ownership.py; keep the two texts equal.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const UNUSED = ' Its state, order, gates and brief are not used.';
const real = (p) => { try { return realpathSync(p); } catch { return null; } };

/** The shared git folder of a checkout, so a worktree equals its main checkout; null outside a repository. */
function gitFolder(root) {
  const dot = join(root, '.git');
  try {
    if (statSync(dot).isDirectory()) return real(dot);
    const own = resolve(root, readFileSync(dot, 'utf8').replace(/^gitdir:\s*/, '').trim());
    return real(resolve(own, readFileSync(join(own, 'commondir'), 'utf8').trim()));
  } catch { return null; } // not a repository: the folder itself is the identity
}

/** One text per units folder: its repository and the path inside it, else its resolved path. null = the folder is gone. */
export function folderId(folder) {
  const at = real(folder);
  if (!at) return null;
  for (let root = dirname(at); ; root = dirname(root)) {
    const git = gitFolder(root);
    if (git) return git + '::' + relative(root, at);
    if (root === dirname(root)) return at;
  }
}

/** The folder holding `units/`, three levels above a plan file; null when the claim does not record the file. */
export const planRoot = (waveFile) => (typeof waveFile === 'string' && isAbsolute(waveFile) ? dirname(dirname(dirname(waveFile))) : null);

/**
 * -> (code, {wave, step, waveFile}) => {use, clear, text}; `clear` false = whose plan it is stays open. A source is its position in
 * `sources` = [{name, label, repo}]. `copies` = Map code -> every source that records it, `used` = code -> the source whose
 * record is used, `unitsDir` = the config's own units folder.
 */
export function ownershipOf({ listed, copies, used, sources, unitsDir }) {
  const home = folderId(unitsDir);
  const owners = sources.map((s, at) => [folderId(join(s.repo, 'units')), at]).filter(([id]) => id);
  const label = (at) => sources[at].label;
  const ids = new Map();
  const idOf = (file) => { if (!ids.has(file)) ids.set(file, planRoot(file) ? folderId(dirname(dirname(file))) : null); return ids.get(file); };
  return (code, { wave, step, waveFile }) => {
    const row = listed.find((p) => p.wave === wave);
    const id = row ? null : idOf(waveFile);
    const own = row ? !row.source : id === home && id !== null;
    const from = row?.source ? sources.flatMap((s, at) => (s.name === row.source ? [at] : [])) : owners.filter(([x]) => x === id).map(([, at]) => at);
    const held = copies.get(code);
    const named = from.filter((at) => held.includes(at));
    const plan = code + ': plan ' + wave + ' step ' + step;
    if (row?.source && from.length > 1) return { use: false, clear: false, text: plan + ' does not say which source it belongs to (' + from.length + ' sources are named ' + row.source + ').' + UNUSED };
    if (!row && !id) return { use: false, clear: false, text: plan + ' does not say which project it belongs to.' + UNUSED };
    if (named.length === 1 && named[0] === used(code)) return { use: true };
    if (named.length === 1 || (!own && from.length)) return { use: false, clear: true, text: plan + ' belongs to ' + label(named[0] ?? from[0]) + ', and the ' + label(used(code)) + ' record is used.' + UNUSED };
    if (!own) return { use: false, clear: true, text: plan + ' belongs to another project.' + UNUSED };
    if (held.length > 1) return { use: false, clear: false, text: plan + ' does not say which record it builds (' + held.map(label).join(', ') + ').' + UNUSED };
    return { use: true };
  };
}

/** What each source is called on the page: its name, and its repository too when another source has the same name. */
export const sourceLabels = (sources) => sources.map((s) => (sources.filter((x) => x.name === s.name).length > 1 ? s.name + ' (' + s.repo + ')' : s.name));

/** One line per code that more than one source records: the first source in the config wins, and that is said. */
export const copiesText = (code, names) => code + ': recorded in ' + names.join(' and ') + '. The ' + names[0] + ' record is used.';