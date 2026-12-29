/** Inspect committed settings in the receiving project, without checking out a branch or running a filter. */
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ownerGateSessions } from '../owner-gates.js';
import { receiveCommit } from './combine.js';
import { foldPath as fold, requireProjectRecords } from './project-files.js';
import { filesBetween, git, paths } from './git.js';

export const unknown = Symbol('unverified settings');
const settings = '.compose/compose.json';
const configName = path => /(^|\/)\.compose\/compose\.json$/.test(fold(path));

/** The receiving repository supplies every input to the delivery decision. No branch or visible ref moves here. */
export function settingsDifferences(work, before, after) {
  receiveCommit(work, after);
  const files = filesBetween(work.target, before, after);
  return { files, differences: compareSettings(work, before, after, files) };
}

/** Repeat the same read immediately before a fast-forward. Both revisions are already present. */
export function compareSettings(work, before, after, files) {
  requireProjectRecords(work, files);
  const { target, subdir } = work;
  const left = versionedFiles(target, before);
  const right = versionedFiles(target, after);
  const all = new Set([settings, posix.join(subdir, settings), ...left.files.keys(), ...right.files.keys()]);
  const changed = new Set(files.map(fold));
  const links = files.some(path => left.links.has(path) || right.links.has(path));
  const attributes = [...changed].some(path => posix.basename(path) === '.gitattributes');
  const context = { target, after, changed, links, attributes };
  // Git's incoming attribute lookup uses the literal name. Ask when the
  // checkout may recognize another spelling that the lookup cannot verify.
  const results = files.filter(file => posix.basename(fold(file)) === '.gitattributes' && posix.basename(file) !== '.gitattributes')
    .map(file => [file, unknown, unknown, 'attributes alias']);
  for (const file of all) {
    let pair;
    try { pair = comparison(context, file, left.files.get(file), right.files.get(file)); }
    catch { pair = [unknown, unknown, 'unreadable']; }
    if (pair && (pair.includes(unknown) || !isDeepStrictEqual(pair[0], pair[1]))) results.push([file, ...pair]);
  }
  return results;
}

function versionedFiles(target, revision) {
  const files = new Map(), links = new Set();
  for (const entry of paths(target, 'ls-tree', '-rz', '--full-tree', revision)) {
    const tab = entry.indexOf('\t');
    const file = entry.slice(tab + 1);
    const [mode, kind, object] = entry.slice(0, tab).split(' ');
    if (mode === '120000') links.add(file);
    if (configName(file)) files.set(file, { mode, kind, object });
    else if (/(^|\/)\.compose$/.test(fold(file))) files.set(file + '/compose.json', { mode, kind: 'container', object });
  }
  return { files, links };
}

// Query both the actual checkout and the incoming rules. Never run a filter to find out what it might produce.
function transformations(target, file, after) {
  const read = flags => {
    const values = paths(target, 'check-attr', ...flags, '-z', 'filter', 'working-tree-encoding', 'ident', '--', file);
    if (values.length !== 9) throw Error('Incomplete attributes');
    return [values[2], values[5], values[8]];
  };
  const rules = [...read([]), ...read(['--source=' + after])];
  return rules.some(v => !['unspecified', 'unset'].includes(v)) ? rules : null;
}

// Resolve the link name even when the last component does not exist yet.
// An unreadable link or a cycle still requires review. No linked file is read.
function linkedPath(path, depth = 0) {
  if (depth > 40) throw Error('Too many linked settings paths');
  try { return realpathSync(path); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const parent = dirname(path);
  if (parent === path) throw Error('Unknown location');
  const destination = join(linkedPath(parent, depth + 1), relative(parent, path));
  if (!lstatSync(destination, { throwIfNoEntry: false })?.isSymbolicLink()) return destination;
  return linkedPath(resolve(dirname(destination), readlinkSync(destination)), depth + 1);
}

function checkout(target, file) {
  let path = target;
  for (const name of file.split('/')) {
    path = join(path, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) return { linked: fold(relative(target, linkedPath(join(target, file)))) };
    if (!stat) return {};
  }
  if (!lstatSync(path).isFile()) throw Error('Settings are not a regular file');
  return { path };
}

function parse(text) {
  let config;
  try { config = JSON.parse(text); } catch { return unknown; }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return unknown;
  let invalid = false;
  const sessions = ownerGateSessions(config, () => { invalid = true; });
  if (invalid || config.ownerGateSessions === null) return unknown;
  return config.ownerGateSessions === undefined ? undefined : sessions;
}

function declared(target, entry) {
  if (!entry) return undefined;
  if (entry.kind !== 'blob' || !/^100(644|755)$/.test(entry.mode)) return unknown;
  return parse(git(target, ['cat-file', 'blob', entry.object]));
}

function comparison({ target, after, changed, links, attributes }, file, old, next) {
  const same = isDeepStrictEqual(old, next);
  const { linked, path } = checkout(target, file);
  if (linked !== undefined || old?.mode === '120000' || next?.mode === '120000') {
    if (same && !attributes && !links && linked !== undefined && !changed.has(linked)) return null;
    return [unknown, unknown, ['linked', linked]];
  }
  if (same && (!attributes || !next)) return null;
  if (old?.kind === 'container' || next?.kind === 'container') return [unknown, unknown, 'container'];
  if (!file.endsWith(settings)) return [unknown, unknown, 'alias'];
  const rules = transformations(target, file, after);
  if (rules) return [unknown, unknown, rules];
  const before = declared(target, old);
  const actual = path ? parse(readFileSync(path, 'utf8')) : undefined;
  const verified = !!old === !!path && isDeepStrictEqual(before, actual);
  return [verified ? before : unknown, declared(target, next), verified ? null : ['local', actual]];
}
