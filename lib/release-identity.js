/**
 * release-identity.js: which exact version a Compose folder or a package file is (COMP-ROOM-REVIEW, row B-RV; A11 G2).
 *
 * A version number does not tell two builds apart. The commit and a fingerprint of the packed files do. `npm pack` writes the
 * commit into the package (package.json, prepack), because an installed copy has no Git. The fingerprint is counted over the
 * files, so a package file, its installed copy and the server that runs it give the same one, and a changed copy another.
 *
 * 1. Files and fingerprint: fingerprintOf
 * 2. The commit inside a package: writeStamp, removeStamp
 * 3. Identity: folderIdentity, packageFileIdentity, runningIdentity
 * 4. Replaced under a running program: watchReplaced, isModuleError
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Beside package.json, only inside a package. Never committed. */
export const STAMP = '.compose-release.json';
const HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// npm renames .gitignore when it unpacks, and puts dependencies below the package. The rest is written into an installed copy by
// running it: the supervisor's process file (server/supervisor.js) and Python's cache.
const NOT_COUNTED = new Set(['node_modules', '.git', '.gitignore', '.npmignore', '.DS_Store', '.compose-supervisor.pid', '__pycache__']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---- 1. Files and fingerprint --------------------------------------------------------------------------------------------
function filesBelow(dir, below = '') {
  return readdirSync(join(dir, below), { withFileTypes: true }).flatMap((entry) => {
    if (NOT_COUNTED.has(entry.name)) return [];
    const name = below ? `${below}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return filesBelow(dir, name);
    return entry.isFile() ? [name] : [];
  });
}

/** SHA-256 over the name and the content of every file of an unpacked package. */
export function fingerprintOf(dir, files) {
  const lines = filesBelow(dir).sort().map((name) => {
    const hash = sha256(readFileSync(join(dir, name)));
    files?.set(name, hash);
    return `${hash}  ${name}\n`;
  });
  return sha256(lines.join(''));
}

// ---- 2. The commit inside a package --------------------------------------------------------------------------------------
function git(root, ...args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
}

/** The commit of a source folder and whether its files differ from it. Null for what Git does not say. */
function checkoutState(root) {
  const commit = git(root, 'rev-parse', '--verify', 'HEAD^{commit}');
  const changes = commit ? git(root, 'status', '--porcelain') : null;
  return { commit, uncommitted: changes === null ? null : changes !== '' };
}

/** Written by `npm pack` before it reads the files. Without Git nothing is written, and the package says "commit unknown". */
export function writeStamp(root) {
  removeStamp(root);
  const { commit, uncommitted } = checkoutState(root);
  if (!commit) return null;
  writeFileSync(join(root, STAMP), JSON.stringify({ commit, uncommitted }) + '\n');
  return { commit, uncommitted };
}

/** A stamp left behind would give the next package the commit of this one. */
export function removeStamp(root) { rmSync(join(root, STAMP), { force: true }); }

function readStamp(dir) {
  try {
    const { commit, uncommitted } = JSON.parse(readFileSync(join(dir, STAMP), 'utf8'));
    if (/^[0-9a-f]{40,64}$/.test(commit)) return { commit, uncommitted: typeof uncommitted === 'boolean' ? uncommitted : null };
  } catch { /* no stamp: the commit is unknown */ }
  return { commit: null, uncommitted: null };
}

// ---- 3. Identity ---------------------------------------------------------------------------------------------------------
/** { package, version, commit, uncommitted, fingerprint, source }. A source folder is no package, so it has no fingerprint. */
export function folderIdentity(dir, { files } = {}) {
  const { name = null, version = null } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (existsSync(join(dir, '.git'))) return { package: name, version, ...checkoutState(dir), fingerprint: null, source: 'checkout' };
  return { package: name, version, ...readStamp(dir), fingerprint: fingerprintOf(dir, files), source: 'package' };
}

/** Git ignores each of these files of the project, there or not. */
function allIgnored(root, names) {
  if (!names.length) return true;
  const { status, stdout } = spawnSync('git', ['-C', root, 'check-ignore', '-z', '--stdin'], { encoding: 'utf8', timeout: 10000, input: names.join('\0') + '\0' });
  return status === 0 && stdout.split('\0').filter(Boolean).length === names.length;
}

const literal = (text) => text.replace(/[.+^$()|\\{}[\]*?]/g, '\\$&');

/** One npm selection as a test of a path: a file or folder, or in a folder the wildcards *, ** and {a,b}. Null for anything else. */
function selection(value) {
  const name = typeof value === 'string' ? value.replace(/^\.\//, '').replace(/\/(?:\*\*)?$/, '') : '';
  const wild = /[*{]/.test(name);
  if (!name || name.startsWith('/') || /[\\!?[\]]/.test(name) || (wild && !name.includes('/'))) return null;
  const parts = name.split(/(\*\*\/|\*|\{[^{}*/]*\})/);
  if (parts.some((part, i) => i % 2 === 0 && /[{}]/.test(part))) return null;
  const source = parts.map((part, i) => (i % 2 === 0 ? literal(part) : part === '**/' ? '(?:.*/)?' : part === '*' ? '[^/]*'
    : `(?:${part.slice(1, -1).split(',').map(literal).join('|')})`)).join('');
  return new RegExp(`^${source}(?:/.*)?$`);
}

// A file-by-file match alone would also accept a package containing only
// package.json. Require the committed contents its npm file declarations
// select. Leave unfamiliar patterns, an exclusion included, unproved.
function requiredPaths(meta) {
  if (meta.files === undefined) return () => true;
  if (!Array.isArray(meta.files)) return null;
  const entries = [...meta.files];
  if (meta.main) entries.push(meta.main);
  if (meta.bin) entries.push(...(typeof meta.bin === 'string' ? [meta.bin] : Object.values(meta.bin)));
  const selections = entries.map(selection);
  if (selections.includes(null)) return null;
  return path => /^(?:package\.json|readme(?:\.[^/]+)?|licen[cs]e(?:\.[^/]+)?)$/i.test(path) ||
    selections.some(chosen => chosen.test(path));
}

/** The id Git gives these bytes in the repository of this commit. */
export const blobId = (bytes, commit) => createHash(commit.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** Compare both directions against the exact Git tree. A null result means
 * missing or changed input. Extra files need separate build evidence. */
export function comparePackedTree(dir, commit, listed) {
  if (!listed) return null;
  const files = new Set(filesBelow(dir));
  const required = requiredPaths(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')));
  if (!required || !files.has('package.json')) return null;
  for (const line of listed.split('\0')) {
    if (!line) continue;
    const [head, name] = line.split(/\t(.*)/s);
    if (!name) return null;
    if (!files.has(name)) {
      if (required(name) && !name.split('/').some(part => NOT_COUNTED.has(part))) return null;
      continue;
    }
    const [mode, kind, expected] = head.split(' ');
    if (kind !== 'blob' || !['100644', '100755'].includes(mode)) return null;
    const bytes = readFileSync(join(dir, name));
    if (blobId(bytes, commit) !== expected) return null;
    files.delete(name);
  }
  if (files.has('package.json')) return null;
  return [...files];
}

/** For an unstamped archive, infer a commit only from the files. A local or
 * ignored build output can match, but its origin stays unknown. */
function commitByFiles(root, dir) {
  const commit = git(root, 'rev-parse', '--verify', 'HEAD^{commit}');
  const listed = commit && git(root, 'ls-tree', '-r', '-z', commit);
  const more = comparePackedTree(dir, commit, listed);
  if (!more) return {};
  const elsewhere = more.filter((name) => { try { return !readFileSync(join(root, name)).equals(readFileSync(join(dir, name))); } catch { return true; } });
  if (!allIgnored(root, elsewhere)) return {};
  return { commit, uncommitted: more.length ? null : false };
}

/** The same for a file `npm pack` made, with the checksum of the file itself. `project` is the folder it was packed from.
 * `locate` finds the commit of an archive without a stamp, { commit, uncommitted: false }, or null. */
export function packageFileIdentity(file, { project, inspect, locate } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'compose-package-'));
  try {
    // Hash and unpack one read. Replacing the archive during inspection cannot splice two builds.
    const bytes = readFileSync(file), files = inspect ? new Map() : undefined;
    execFileSync('tar', ['-xzf', '-', '-C', dir], { input: bytes, stdio: ['pipe', 'ignore', 'pipe'] });
    let identity = folderIdentity(join(dir, 'package'), { files });
    if (!identity.commit) identity = { ...identity, ...locate?.(join(dir, 'package')) };
    if (inspect && identity.commit && identity.uncommitted === false) inspect(identity, files, join(dir, 'package'));
    if (!identity.commit && project) identity = { ...identity, ...commitByFiles(project, join(dir, 'package')) };
    return { ...identity, file: { name: basename(file), path: realpathSync(file), sha256: sha256(bytes), at: statSync(file).mtime.toISOString() } };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

let running;
/** This program as it was when it was first asked, at its start. An update below it does not change what runs. */
export function runningIdentity() {
  if (running !== undefined) return running;
  try { running = folderIdentity(HOME); } catch (error) {
    console.warn(`[compose] WARNING: this copy cannot say which version it is: ${error.message}`);
    running = null;
  }
  return running;
}

// ---- 4. Replaced under a running program ---------------------------------------------------------------------------------
/** The files an update writes: the manifest and the package stamp, and in a checkout Git's record of where HEAD moved. */
function watchedFiles(dir) {
  const moved = existsSync(join(dir, '.git')) ? git(dir, 'rev-parse', '--git-path', 'HEAD', '--git-path', 'logs/HEAD') : null;
  return [join(dir, 'package.json'), join(dir, STAMP), ...(moved ? moved.split('\n').map((path) => resolve(dir, path)) : [])];
}

/** Changes when one of the files is written or replaced. A missing manifest throws, every other file may be absent. */
function signature(files) {
  return files.map((path, i) => {
    const stat = statSync(path, { throwIfNoEntry: i === 0 });
    return stat ? `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : '';
  }).join(' ');
}

/** 'other': another program is on disk (version, source, or an installed package's files). 'moved': a checkout of the same
 * version is at another commit. null: the same program. */
function difference(then, now) {
  if (then.version !== now.version || then.source !== now.source) return 'other';
  if (then.source === 'package') return then.fingerprint === now.fingerprint ? null : 'other';
  if (!then.commit) return null;
  if (!now.commit) throw new Error('Git does not name the commit of this folder');
  return then.commit === now.commit ? null : 'moved';
}

/** For a program that loads parts of itself late. The returned check gives null while the folder still holds the program
 * that started, and { kind, from, to } from the first time it does not. 'other' stays. 'moved' stays until another program
 * is on disk. Only stats the watched files unless one was written.
 * A check that cannot read says so once and keeps its last answer: a read failure is not an update. */
export function watchReplaced({ dir = HOME, identity = runningIdentity } = {}) {
  const then = identity();
  let files, seen, replaced = null, warned = false;
  const warn = (why) => {
    if (!warned) console.warn(`[compose] WARNING: the check for an update could not read its source, so this call goes on unchecked: ${why}`);
    warned = true;
  };
  try { files = watchedFiles(dir); seen = signature(files); } catch (error) { warn(error.message); }
  if (then?.source === 'checkout' && !then.commit) console.warn('[compose] WARNING: Git does not name a commit here, so an update that keeps the version number is not noticed.');
  return () => {
    if (replaced?.kind === 'other') return replaced;
    if (!then) { warn('this copy could not say which version it is at its start'); return null; }
    try {
      files ??= watchedFiles(dir);
      const current = signature(files);
      if (current !== seen) {
        const now = folderIdentity(dir);
        const kind = difference(then, now);
        if (kind) replaced = { kind, from: then, to: now };
        seen = current;
      }
      warned = false;
    } catch (error) { warn(error.message); }
    return replaced;
  };
}

// Node gives a code for a module it cannot find. A missing export is a plain SyntaxError from linking, known by its words.
const MODULE_CODES = new Set(['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_UNSUPPORTED_DIR_IMPORT']);
const LINK_ERROR = /does not provide an export named|^Named export '.+' not found|conflicting star exports for name/;

/** Whether a module could not be loaded or linked, by the error or by one of its causes. */
export function isModuleError(error) {
  for (let it = error; it; it = it.cause) {
    if (MODULE_CODES.has(it.code) || (it.name === 'SyntaxError' && LINK_ERROR.test(it.message))) return true;
  }
  return false;
}
