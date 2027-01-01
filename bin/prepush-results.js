// COMP-PREPUSH-TOUCHED-TESTS-1, COMP-PREPUSH-NO-REDUNDANT-RUNS-1: which test files were green on which content, for bin/prepush-select.js.
//
// One folder for all clones and worktrees of this computer: ~/.compose/prepush-results/<package name>/. Each run has a file of its own.
// Line 1 says what was tested and with what. Then one line per file that ended without a skipped or todo test, added while the run
// goes on, so a run that is broken off leaves only what had ended. trees/ holds the list of files (name and hash) of each tested
// commit: the pushing clone need not know that commit. A file older than 30 days is removed.
// The lines come from the test runner's own report: the default export is a reporter for `node --test` and for vitest.
import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { gunzipSync, gzipSync } from 'node:zlib';
import { gitSync } from '../lib/git-process.js';

const TARGET = 'COMPOSE_PREPUSH_RESULTS';
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const isText = (v) => typeof v === 'string' && v !== '';

// ── 1. Content ──────────────────────────────────────────────────────────────
function git(args) {
  const r = gitSync(args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed');
  return r.stdout;
}
const parseTree = (raw) => new Map(raw.split('\0').filter(Boolean).map((line) => { const tab = line.indexOf('\t'); return [line.slice(tab + 1), line.slice(0, tab)]; }));

/** What package.json says about the installed packages. The engine is left out: a record names its content (engineContent). */
function packagesOf(text) {
  const app = JSON.parse(text);
  const parts = ['type', 'imports', 'exports', 'overrides', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].map((key) => {
    if (!app[key] || typeof app[key] !== 'object') return [key, app[key] ?? null];
    return [key, Object.entries(app[key]).filter(([name]) => name !== '@smartmemory/stratum').sort(([a], [b]) => (a < b ? -1 : 1))];
  });
  return sha256(JSON.stringify(parts)).slice(0, 12);
}

/** A commit as content: the id of its tree, every file with its hash, and the packages it asks for. */
export function contentOf(commit) {
  const raw = git(['ls-tree', '-r', '-z', '--full-tree', commit]), files = parseTree(raw);
  return { tree: git(['rev-parse', commit + '^{tree}']).trim(), raw, files, packages: files.has('package.json') ? packagesOf(git(['show', commit + ':package.json'])) : null };
}

/** The same 12 characters as tree_hash in smart-memory-ops (claude/remote-runner/compose_full.py), which a box run records. */
function folderHash(folder) {
  const names = [];
  const walk = (at, prefix) => { for (const e of readdirSync(at, { withFileTypes: true })) if (e.isDirectory()) walk(join(at, e.name), prefix + e.name + '/'); else names.push(prefix + e.name); };
  walk(folder, '');
  return sha256(names.sort().map((name) => name + ':' + sha256(readFileSync(join(folder, name))) + '\n').join('')).slice(0, 12);
}

/** The engine by its program code, not by its version or place: the same code under another number is the same engine. */
export function engineContent(fingerprint) {
  const parts = Object.values(fingerprint).map(({ realPath, sha256: own }) => {
    for (let at = dirname(realPath); at !== dirname(at); at = dirname(at)) {
      if (basename(at) === 'dist' || basename(at) === 'src') return basename(at) + ':' + folderHash(at);
    }
    return 'file:' + own.slice(0, 12);
  });
  return [...new Set(parts)].sort().join(',');
}

// ── 2. The store ────────────────────────────────────────────────────────────
/** The folder of this project. One without a package name shares nothing with other checkouts. */
export function storeFolder() {
  let name = null;
  try { name = JSON.parse(readFileSync('package.json', 'utf8')).name; } catch { /* no name */ }
  const key = isText(name) ? name.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '_') : 'checkout-' + sha256(realpathSync('.')).slice(0, 12);
  return join(process.env.COMPOSE_PREPUSH_STORE || join(homedir(), '.compose', 'prepush-results'), key);
}
const treeFile = (tree) => join(storeFolder(), 'trees', tree + '.gz');

function removeOld(folder) {
  for (const at of [folder, join(folder, 'trees')]) for (const e of readdirSync(at, { withFileTypes: true })) {
    try { if (e.isFile() && Date.now() - statSync(join(at, e.name)).mtimeMs > KEEP_MS) rmSync(join(at, e.name), { force: true }); } catch { /* another push removed it */ }
  }
}

/** Whole or not at all. */
function put(path, data) {
  const fresh = path + '.' + randomUUID();
  try { writeFileSync(fresh, data); renameSync(fresh, path); } catch (e) { rmSync(fresh, { force: true }); throw e; }
}

/** Opens a record. `head`: commit, clean, node, engine, at, from, files (to run), and root, base or whole where they apply. */
export function startRecord(head) {
  const { tree, raw, packages } = contentOf(head.commit), folder = storeFolder(), path = join(folder, Date.parse(head.at) + '-' + randomUUID() + '.jsonl');
  mkdirSync(join(folder, 'trees'), { recursive: true });
  removeOld(folder);
  // The list of files first: a record never points to one that is not there.
  try { utimesSync(treeFile(tree), new Date(), new Date()); } catch { put(treeFile(tree), gzipSync(raw)); }
  put(path, JSON.stringify({ v: 2, ...head, tree, packages }) + '\n');
  const fd = openSync(path, 'a'), red = new Set();
  const add = (line) => appendFileSync(fd, JSON.stringify(line) + '\n');
  return {
    path,
    // For the test runner: its own process writes. The tests do not get the variable.
    env: { ...process.env, [TARGET]: resolve(path) },
    green: (file) => add({ file, green: true }),
    red: (file) => { red.add(file); add({ file, green: false }); },
    reds: () => new Set([...red, ...readRecord(path).red]),
    spoil: (why) => add({ spoiled: why }),
    close: () => closeSync(fd),
  };
}

/** One record. Throws on anything it does not understand. */
function readRecord(path) {
  const text = readFileSync(path, 'utf8');
  const must = (ok) => { if (!ok) throw new Error('damaged'); };
  must(text.endsWith('\n'));
  const [head, ...lines] = text.slice(0, -1).split('\n').map((line) => JSON.parse(line));
  must(head?.v === 2 && isText(head.commit) && /^[0-9a-f]{40,64}$/.test(head.tree) && isText(head.from) && Number.isFinite(Date.parse(head.at)) && Array.isArray(head.files));
  const planned = new Set(head.files), green = new Set(), red = new Set();
  let spoiled = null;
  for (const line of lines) {
    if (isText(line?.spoiled)) { spoiled = line.spoiled; continue; }
    must(planned.has(line?.file) && typeof line.green === 'boolean');
    (line.green ? green : red).add(line.file);
  }
  for (const file of red) green.delete(file); // one bad word about a file is enough
  return { head, at: Date.parse(head.at), spoiled, green, red };
}

/**
 * Every record, the newest first, and `doubt`: a record that cannot be read may have held a red test, so no result from before its
 * last change counts.
 */
export function readRecords() {
  const folder = storeFolder(), records = [];
  let names, doubt = 0;
  try { names = readdirSync(folder).filter((name) => name.endsWith('.jsonl')); } catch (e) { if (e.code === 'ENOENT') return { records, doubt }; throw e; }
  for (const name of names) {
    const path = join(folder, name);
    let changed;
    try { changed = statSync(path).mtimeMs; } catch { continue; } // another push removed it
    if (Date.now() - changed > KEEP_MS) continue;
    try { records.push(readRecord(path)); } catch { doubt = Math.max(doubt, changed); console.error('WARNING: ' + path + ' cannot be read. Results from before it do not count'); }
  }
  return { records: records.filter(({ at }) => Date.now() - at <= KEEP_MS).sort((a, b) => b.at - a.at), doubt };
}

/** The files of a tested commit, or null when its list is gone or damaged. */
export function readTree(tree) {
  try { return parseTree(gunzipSync(readFileSync(treeFile(tree))).toString('utf8')); }
  catch (e) { console.error('WARNING: the list of files of ' + tree.slice(0, 12) + ' cannot be read (' + (e.code ?? e.message) + '). Its results do not count'); return null; }
}

// ── 3. The reporter ─────────────────────────────────────────────────────────
/** `node --test` writes its events into it. vitest calls onTestRunEnd. Both make one with `new`. */
export default class ResultsReporter extends Transform {
  constructor() {
    super({ writableObjectMode: true });
    this.target = process.env[TARGET];
    delete process.env[TARGET]; // not for the tests
    this.failed = new Set(); // a failed `after` of a suite is in no count, and node 22 ends such a file with exit 0
    this.skipped = new Set(); // a skipped or todo test is no result: such a file gets no line, and the next push runs it again
    this.skipping = false; // the same for the file that reports now: a test in an imported file carries the name of that one
    this.own = new Map(); // what the process of a file says about its tests
    this.ended = new Map(); // what the runner says when that process is gone: this one knows the exit code
  }

  add(path, green) {
    const file = relative(process.cwd(), path).split(sep).join('/');
    try { appendFileSync(this.target, JSON.stringify({ file, green }) + '\n'); }
    catch (e) { console.error('WARNING: the result of ' + file + ' was not recorded (' + e.message + '); the next push runs it again'); }
  }

  _transform({ type, data }, _encoding, done) {
    let path = null;
    if (type === 'test:fail' && data.file && !data.todo) this.failed.add(resolve(data.file));
    if (data.skip !== undefined || data.todo !== undefined) { // a skipped suite is in no count
      if (type !== 'test:complete') this.skipping = true; // that one comes when a test ends, also between the reports of another file
      if (data.file) this.skipped.add(resolve(data.file));
    }
    if (type === 'test:summary' && data.file) { // the last word of a file. The runner passes the files on one after the other
      path = resolve(data.file);
      if (this.skipping || data.counts?.skipped !== 0 || data.counts?.todo !== 0) this.skipped.add(path);
      this.skipping = false;
      this.own.set(path, data.success === true && data.counts?.failed === 0 && data.counts?.cancelled === 0);
    } else if (type === 'test:complete' && data.nesting === 0 && data.file && resolve(data.name) === resolve(data.file)) {
      path = resolve(data.file);
      this.ended.set(path, data.details?.passed === true && !data.details.error);
      if (!this.ended.get(path)) this.add(path, false);
    }
    // Green takes both words. Without a word from the file itself (it left in the middle, or has no tests) there is no result.
    if (path && this.ended.get(path) && this.own.has(path)) {
      const good = this.own.get(path) && !this.failed.has(path);
      if (!good || !this.skipped.has(path)) this.add(path, good);
    }
    done();
  }

  onTestRunEnd(modules, unhandled, reason) {
    // An error outside of a test makes vitest red without naming a file: then no file of this run is green.
    const whole = !unhandled.length && reason !== 'interrupted';
    const skips = (one) => one.options.mode === 'skip' || one.options.mode === 'todo' || (one.type === 'test' && one.result().state === 'skipped');
    for (const m of modules) {
      const state = m.state();
      if (state === 'failed') this.add(m.moduleId, false);
      else if (state === 'passed' && whole && ![...m.children.allTests(), ...m.children.allSuites()].some(skips)) this.add(m.moduleId, true);
    }
  }
}