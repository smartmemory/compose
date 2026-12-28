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
export function fingerprintOf(dir) {
  const lines = filesBelow(dir).sort().map((name) => `${sha256(readFileSync(join(dir, name)))}  ${name}\n`);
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
export function folderIdentity(dir) {
  const { name = null, version = null } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (existsSync(join(dir, '.git'))) return { package: name, version, ...checkoutState(dir), fingerprint: null, source: 'checkout' };
  return { package: name, version, ...readStamp(dir), fingerprint: fingerprintOf(dir), source: 'package' };
}

/** Git ignores each of these files of the project, there or not. */
function allIgnored(root, names) {
  if (!names.length) return true;
  const { status, stdout } = spawnSync('git', ['-C', root, 'check-ignore', '-z', '--stdin'], { encoding: 'utf8', timeout: 10000, input: names.join('\0') + '\0' });
  return status === 0 && stdout.split('\0').filter(Boolean).length === names.length;
}

/**
 * The commit of an unpacked package that carries none: the project's current one, when each file of the package that Git
 * keeps is byte for byte the one of that commit. A file the commit does not have is a build only when Git ignores it or when
 * it lies in the project just so. That leaves open what it was made from. Any other one comes from another commit.
 */
function commitByFiles(root, dir) {
  const commit = git(root, 'rev-parse', '--verify', 'HEAD^{commit}');
  const listed = commit && git(root, 'ls-tree', '-r', '-z', commit);
  if (!listed) return {};
  const kept = new Map(listed.split('\0').filter(Boolean).map((line) => { const [head, name] = line.split(/\t(.*)/s); return [name, head.split(' ')[2]]; }));
  const blob = (name) => { const bytes = readFileSync(join(dir, name)); return createHash(commit.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'); };
  const files = filesBelow(dir);
  if (!kept.has('package.json') || files.some((name) => kept.has(name) && kept.get(name) !== blob(name))) return {};
  const more = files.filter((name) => !kept.has(name));
  const elsewhere = more.filter((name) => { try { return !readFileSync(join(root, name)).equals(readFileSync(join(dir, name))); } catch { return true; } });
  if (!allIgnored(root, elsewhere)) return {};
  return { commit, uncommitted: more.length ? null : false };
}

/** The same for a file `npm pack` made, with the checksum of the file itself. `project` is the folder it was packed from. */
export function packageFileIdentity(file, { project } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'compose-package-'));
  try {
    execFileSync('tar', ['-xzf', resolve(file), '-C', dir], { stdio: ['ignore', 'ignore', 'pipe'] });
    let identity = folderIdentity(join(dir, 'package'));
    if (!identity.commit && project) identity = { ...identity, ...commitByFiles(project, join(dir, 'package')) };
    return { ...identity, file: { name: basename(file), path: realpathSync(file), sha256: sha256(readFileSync(file)), at: statSync(file).mtime.toISOString() } };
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
