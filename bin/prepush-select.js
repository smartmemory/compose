#!/usr/bin/env node
// COMP-PREPUSH-TOUCHED-TESTS-1: pick the test files a push touches, so the pre-push
// hook runs those instead of the whole suite (the full `npm test` stays the release gate).
//
//   prepush-select.js --plan <plan.json> <remote:local>...   write the plan, print one summary line
//   prepush-select.js --run  <plan.json>                      run the plan (node --test, vitest)
//
// Selection: (a) changed test files; (b) node test files that import a changed file,
// directly or through one level of re-export; (c) vitest files the same way; plus any
// test that names a changed path as a string (spawned bins, fixtures); (d) every test
// marked "tree-wide: <reason>", whatever changed: its result depends on repository files it
// neither imports nor names. test/tree-wide-marks.test.js goes red when a mark is missing.
// The full suite runs only when somebody asks for it: COMPOSE_PREPUSH_FULL=1, or
// .compose/compose.json verify.prePush: full. When package.json / lockfile, test/helpers/**,
// a test setup file, the hook template or a vitest config changes, the plan says that the
// other tests are left to the nightly run. A new branch, or a range that cannot be read, is
// compared with the point where it left the main branch. Without such a point the push stops.
// After a red push that is repaired in test files only, the green results of that run are kept
// (section 4): the plan is then what the repair reaches, what was not green, and what is new.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { gitSync } from '../lib/git-process.js';
import { checkEngine, repoUsesEngine } from '../lib/preflight.js';
import { dropRecord, readRecord, startRecord } from './prepush-results.js';
import { spawnSync } from 'node:child_process';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ZERO = /^0+$/;
const CODE = /\.(?:m?js|cjs|jsx|ts|tsx)$/;
/** A change here can reach any test. The push runs what names or imports the file, and says that the rest waits for the nightly run. */
const SHARED = [
  /^package\.json$/, /^package-lock\.json$/, /^test\/helpers\//, /^test\/ui\/setup\.js$/,
  /^test\/suppress-expected-drift\.js$/, /^bin\/git-hooks\//, /^vitest[^/]*\.config\.[cm]?js$/,
];

// ── 1. Classification ───────────────────────────────────────────────────────
export function testKind(f) {
  if (/^test\/(?:[^/]+|comp-obs-branch\/[^/]+|integration\/[^/]+|golden\/[^/]+|tracker\/[^/]+)\.test\.js$/.test(f)) return 'node';
  if (/^(?:test\/ui\/.+|src\/.+)\.test\.jsx?$/.test(f)) return 'ui';
  if (/^tests\/.+\.test\.js$/.test(f)) return 'tracker';
  return null;
}
const MARK = /^(tree-wide|tree-wide, full run only|not tree-wide): \S/;
/**
 * The marks of a test file: 'tree-wide', 'tree-wide, full run only' or 'not tree-wide'. Only a comment line above the first
 * statement is one. The same words in a text or in a later comment are not. A test has one mark at most
 * (test/tree-wide-marks.test.js). This is the only reader of marks.
 */
export function marks(text) {
  const found = [];
  let rest = text.replace(/^\uFEFF?(?:#!.*)?/, '');
  for (let m; (m = /^\s*(?:\/\/(.*)|\/\*([^]*?)\*\/)/.exec(rest)); rest = rest.slice(m[0].length)) {
    for (const line of (m[1] ?? m[2]).split('\n')) {
      const mark = MARK.exec(line.replace(/^[\s*]+/, ''));
      if (mark) found.push(mark[1]);
    }
  }
  return found;
}
const isDoc = (f) => f.startsWith('docs/') || f.endsWith('.md');

// ── 2. Import scan ──────────────────────────────────────────────────────────
const SPEC_RES = [
  /\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
];
const REEXPORT_RE = /\bexport\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g;

export function specifiers(text) {
  const out = new Set();
  for (const re of SPEC_RES) for (const m of text.matchAll(re)) out.add(m[1]);
  return out;
}

export function resolveSpec(fromFile, spec, files) {
  let base;
  if (spec.startsWith('@/')) base = posix.join('src', spec.slice(2));
  else if (spec.startsWith('.')) base = posix.join(posix.dirname(fromFile), spec);
  else return null;
  for (const c of [base, base + '.js', base + '.jsx', base + '.mjs', base + '.ts', base + '.tsx', base + '/index.js', base + '/index.jsx']) {
    if (files.has(c)) return c;
  }
  return null;
}

/**
 * What a changed test reaches by its name: the files under test/ that name it, then what imports one of those or names such a helper,
 * and so on until no file is new. A test passes it on only to what imports that test.
 */
function reachedByName(changed, files, text, known) {
  const reached = new Set(changed);
  const names = new Set(changed.filter(testKind).map((f) => posix.basename(f)));
  let open = [...files].filter((f) => CODE.test(f) && !reached.has(f)).map((f) => ({
    f, body: text(f), kind: testKind(f), imports: [...specifiers(text(f))].map((s) => resolveSpec(f, s, known)),
  }));
  for (let before = -1; before !== reached.size;) {
    before = reached.size;
    open = open.filter(({ f, body, kind, imports }) => {
      const helper = !kind && /^tests?\//.test(f);
      if (!imports.some((i) => reached.has(i)) && !((kind || helper) && [...names].some((name) => body.includes(name)))) return true;
      reached.add(f);
      if (helper) names.add(posix.basename(f));
      return false;
    });
  }
  return reached;
}

/** `named`: a changed test file also brings everything that names it or uses a helper that does (reachedByName). */
export function select(changed, files, readText, { named = false } = {}) {
  const changedSet = new Set(changed);
  const tests = [...files].filter(testKind);
  const known = new Set([...files, ...changed]); // a deleted file is still what a test imports
  const texts = new Map();
  const text = (f) => { if (!texts.has(f)) texts.set(f, readText(f)); return texts.get(f); };
  // one level of re-export: a file that re-exports a changed file counts as changed
  const reexporters = new Set();
  for (const f of files) {
    if (!CODE.test(f) || changedSet.has(f)) continue;
    for (const m of text(f).matchAll(REEXPORT_RE)) {
      const r = resolveSpec(f, m[1], known);
      if (r && changedSet.has(r)) reexporters.add(f);
    }
  }
  const reach = new Set([...changedSet, ...reexporters, ...(named ? reachedByName(changed, files, text, known) : [])]);
  const pathPats = changed.filter((f) => !CODE.test(f) || !testKind(f)).map((f) => {
    const seg = f.split('/').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { f, re: new RegExp(seg.map((s) => "['\"]" + s + "['\"]").join('\\s*,\\s*')) };
  });
  const picked = new Set(), left = [];
  for (const t of tests) {
    if (changedSet.has(t) || (named && reach.has(t))) { picked.add(t); continue; }
    const body = text(t);
    for (const s of specifiers(body)) {
      const r = resolveSpec(t, s, known);
      if (r && reach.has(r)) { picked.add(t); break; }
    }
    if (picked.has(t)) continue;
    const marked = marks(body);
    if (marked.includes('tree-wide') || pathPats.some(({ f, re }) => body.includes(f) || re.test(body))) picked.add(t);
    // Too slow for a push (it installs the package from the network): picked like any other test, else named as left out.
    else if (marked.includes('tree-wide, full run only')) left.push(t);
  }
  const by = (k) => [...picked].filter((t) => testKind(t) === k).sort();
  return { node: by('node'), ui: by('ui'), tracker: by('tracker'), left: left.sort() };
}

// ── 3. Plan ─────────────────────────────────────────────────────────────────
function git(args) {
  const r = gitSync(args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed');
  return r.stdout;
}

export function readSetting(root = '.') {
  try {
    const v = JSON.parse(readFileSync(join(root, '.compose/compose.json'), 'utf8'))?.verify?.prePush;
    if (v === 'full' || v === 'touched') return v;
    if (v !== undefined) console.error('WARNING: .compose/compose.json verify.prePush must be touched|full, got ' + JSON.stringify(v) + '; using touched');
  } catch { /* no config: default */ }
  return 'touched';
}

const MAIN = ['origin/main', 'origin/master', 'origin/HEAD'];
// A submodule counts whatever .gitmodules or the Git settings say about ignoring it: here, and in surroundings().
const between = (a, b) => git(['diff', '--name-only', '--no-renames', '--ignore-submodules=none', '-z', a + '..' + b]).split('\0').filter(Boolean);
/** The files between two commits, and the commit compared with. A new branch, or a commit that is not here, is compared with the point where `to` left main. */
function changedFiles(from, to) {
  if (from && !ZERO.test(from)) try { return { base: from, names: between(from, to) }; } catch { /* not here: compared with main below */ }
  for (const main of MAIN) {
    let base;
    try { base = git(['merge-base', main, to]).trim(); } catch { continue; }
    return { base, names: between(base, to) };
  }
  throw new Error('cannot tell what this push changes: ' + to.slice(0, 12) + ' has no commit in common with ' + MAIN.join(', ') +
    '. Run `git fetch origin` and push again, or run every test with COMPOSE_PREPUSH_FULL=1 git push.');
}

function readTracked(f) {
  try { return readFileSync(f, 'utf8'); }
  catch (e) { throw new Error('cannot read ' + f + ', which Git knows (' + e.code + '). Put it back or commit its removal, then push again.'); }
}

export function plan(ranges, { env = process.env, setting = readSetting() } = {}) {
  const full = (reason) => ({ mode: 'full', reason });
  if (env.COMPOSE_PREPUSH_FULL === '1') return full('COMPOSE_PREPUSH_FULL=1');
  if (setting === 'full') return full('verify.prePush: full');
  const changed = new Set(), tips = [], pushes = [];
  for (const pair of ranges) {
    const [from, to] = pair.split(':');
    if (!to || ZERO.test(to)) continue; // a branch that is deleted brings no code
    tips.push(to);
    const { base, names } = changedFiles(from, to);
    pushes.push({ base, tip: git(['rev-parse', to + '^{commit}']).trim() });
    for (const f of names) changed.add(f);
  }
  const list = [...changed].sort();
  const code = list.filter((f) => !isDoc(f));
  if (!code.length) return { mode: 'none', reason: list.length ? 'docs only' : 'nothing new', changed: list.length, node: [], ui: [], tracker: [] };
  const seen = look(); // before the first file is read: the run compares with it
  const files = new Set(git(['ls-files', '-z']).split('\0').filter(Boolean));
  const sel = select(code, files, readTracked);
  const shared = code.filter((f) => SHARED.some((re) => re.test(f)));
  const head = git(['rev-parse', 'HEAD']).trim();
  const other = tips.filter((tip) => git(['rev-parse', tip + '^{commit}']).trim() !== head);
  const p = { mode: 'touched', reason: 'touched', changed: code.length, ...sel, ...(shared.length && { shared }), ...(other.length && { other }), pushes };
  return { ...p, ...keepGreen(p, files, seen) };
}

// ── 4. Green results of the run before ──────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000;

/** What a result depends on besides the commit: the checkout, the files as they lie here, node, the Stratum engine, the installed packages. */
function surroundings() {
  // The hook's own data, and a link to the packages of another checkout, are no part of the version.
  const dirty = git(['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none']).split('\0')
    .some((line) => line && line !== '?? node_modules' && !line.startsWith('?? .compose/data/'));
  let engine = null, modules = null;
  if (repoUsesEngine('.')) {
    const seen = checkEngine({ requireFrom: resolve('package.json'), probe: false });
    if (!seen.ok) throw new Error('the Stratum engine cannot be read');
    engine = JSON.stringify(seen.fingerprint);
  }
  try { modules = realpathSync('node_modules'); } catch { /* none installed */ }
  const root = realpathSync(git(['rev-parse', '--show-toplevel']).replace(/\n$/, ''));
  return { root, head: git(['rev-parse', 'HEAD']).trim(), clean: !dirty, node: process.version, engine, modules };
}
/** The surroundings, or { error } when they cannot be read. */
const look = () => { try { return surroundings(); } catch (e) { return { error: e.message }; } };

/** The tests that the changes since `commit` reach. Throws when its results may not be used for this push. */
function reachedSince(commit, at, { base, tip }, files) {
  const age = Date.now() - Date.parse(at), short = commit.slice(0, 12);
  if (!(age >= 0 && age < DAY_MS)) throw new Error('the results of ' + short + ' are not from the last 24 hours');
  const meet = (a, b) => { try { return git(['merge-base', a, b]).trim(); } catch { return null; } }; // null: nothing in common
  const start = meet(base, commit);
  if (meet(commit, tip) !== commit && (!start || start !== meet(base, tip))) throw new Error('the tested ' + short + ' has another starting point');
  const names = between(commit, tip), other = names.find((f) => !testKind(f));
  if (other) throw new Error(other + ' changed since ' + short + ' and is not a test file');
  const sel = select(names, files, readTracked, { named: true });
  return new Set([...sel.node, ...sel.ui, ...sel.tracker]);
}

function checkSame({ head: then, spoiled }, pushes, now) {
  const must = (ok, why) => { if (!ok) throw new Error(why); };
  must(!spoiled, spoiled);
  must(pushes.length === 1, 'more than one branch is pushed');
  must(then.base === pushes[0].base, 'the last run compared with another commit of the other side');
  must(then.pushed === true, 'the last run tested another version than the pushed one');
  must(then.clean === true, 'the last run had changes that were not committed');
  must(!now.error, now.error);
  must(now.root === then.root, 'the last run was in another checkout');
  must(now.head === pushes[0].tip, 'the pushed version is not the one checked out');
  must(now.clean, 'there are changes that are not committed');
  must(now.node === then.node, 'the last run used node ' + then.node);
  must(now.engine === then.engine, 'the Stratum engine changed');
  must(now.modules === then.modules, 'the installed packages are in another place');
}

/**
 * The plan without the files that are green already, or the whole plan (`notKept` says why). A result stays with the commit it was
 * measured on, and the difference is measured from there. Everything that is not certain ends here as an error, and the whole plan runs.
 */
function keepGreen(p, files, seen) {
  try {
    const last = readRecord();
    if (!last) return {};
    checkSame(last, p.pushes, seen);
    const { green } = last, reached = new Map();
    for (const { commit, at } of green.values()) if (!reached.has(commit)) reached.set(commit, reachedSince(commit, at, p.pushes[0], files));
    if (!reached.size) return { notKept: 'the last run had no green file' };
    const again = [...reached.values()].flatMap((set) => [...set]);
    const wanted = new Set([...p.node, ...p.ui, ...p.tracker, ...again, ...last.files.filter((f) => files.has(f) && !green.has(f))]);
    const kept = {}, run = [];
    for (const f of [...wanted].sort()) {
      const from = green.get(f);
      if (from && !reached.get(from.commit).has(f)) kept[f] = from; else run.push(f);
    }
    const by = (k) => run.filter((f) => testKind(f) === k);
    return { node: by('node'), ui: by('ui'), tracker: by('tracker'), left: p.left.filter((f) => !run.includes(f)), kept, seen };
  } catch (e) { return { notKept: e.message }; }
}

const CHANGED = {
  root: 'this is another checkout', head: 'another commit is checked out', clean: 'files changed', node: 'node is another version',
  engine: 'the Stratum engine changed', modules: 'the installed packages are in another place',
};
/** What changed between the choice of the tests and now, or null. It counts only when results are kept: they hold for what the plan saw. */
function changedSincePlan({ kept, seen }, now) {
  if (!Object.keys(kept ?? {}).length) return null;
  return now.error ?? Object.keys(CHANGED).filter((k) => seen?.[k] !== now[k]).map((k) => CHANGED[k])[0] ?? null;
}

/** Opens the record of this run, or null: then nothing is recorded, and the next push runs its whole plan. */
function openRecord(p, now) {
  try {
    if (now.error) throw new Error(now.error);
    const one = p.pushes?.length === 1 ? p.pushes[0] : null;
    const record = startRecord({
      root: now.root, base: one?.base ?? null, tested: now.head, pushed: one?.tip === now.head,
      clean: now.clean, node: now.node, engine: now.engine, modules: now.modules, at: new Date().toISOString(),
      files: [...p.node, ...p.ui, ...p.tracker], kept: p.kept ?? {},
    });
    return { ...record, close() {
      let after;
      try { after = JSON.stringify(surroundings()); } catch { /* counts as changed */ }
      if (after !== JSON.stringify(now)) record.spoil('the files, the checked-out commit or the engine changed during the last run');
      record.close();
    } };
  } catch (e) {
    dropRecord();
    console.error('WARNING: the results of this run are not recorded (' + e.message + '); the next push runs its whole plan');
    return null;
  }
}

// ── 5. Run ──────────────────────────────────────────────────────────────────
function spawnPart(cmd, args, options = {}) {
  console.log('+ ' + cmd + ' ' + args.join(' '));
  return spawnSync(cmd, args, { stdio: 'inherit', ...options }).status ?? 1;
}

const REPORTER = fileURLToPath(new URL('./prepush-results.js', import.meta.url));
/** Runs one part with the reporter that writes the result of each file, beside the output it always had. */
const spawnRecorded = (record) => (cmd, args) => {
  const node = cmd === process.execPath;
  const shown = process.stdout.isTTY || Number(process.versions.node.split('.')[0]) >= 23 ? 'spec' : 'tap'; // what node takes by itself
  const reporters = node
    ? ['--test-reporter=' + shown, '--test-reporter-destination=stdout', '--test-reporter=' + pathToFileURL(REPORTER).href, '--test-reporter-destination=stderr']
    : ['--reporter=default', '--reporter=' + REPORTER];
  const at = args.findIndex((a) => testKind(a));
  return spawnPart(cmd, [...args.slice(0, at), ...reporters, ...args.slice(at)], { env: record.env });
};

/** A part that is red without a red file: nobody knows which result is wrong, so none of them counts. */
function distrustSilentRed(p, ended, record) {
  const { red } = readRecord();
  for (const { name, code } of ended) {
    const files = { node: p.node, page: p.ui, tracker: p.tracker }[name];
    if (!code || files.some((f) => red.has(f))) continue;
    console.log('WARNING: the ' + name + ' tests failed and no file was named: none of their results is kept');
    for (const f of files) record.red(f);
  }
}

/** Runs the plan and records what each file did. */
function runRecorded(p, now) {
  const record = openRecord(p, now);
  if (!record) return runPlan(p);
  let ended = [];
  const code = runPlan(p, spawnRecorded(record), (all) => { ended = all; });
  try { distrustSilentRed(p, ended, record); record.close(); }
  catch (e) { dropRecord(); console.error('WARNING: the results of this run are not kept (' + e.message + ')'); }
  return code;
}

/** Runs every part, also after a red one, and says how each ended. 1 when one of them is red. */
export function runPlan(p, run = spawnPart, tell = () => {}) {
  const parts = [
    ['node', p.node, process.execPath, ['--import', './test/suppress-expected-drift.js', '--test', '--test-concurrency=4', '--test-timeout=900000']],
    ['page', p.ui, 'npx', ['vitest', 'run']],
    ['tracker', p.tracker, 'npx', ['vitest', 'run', '--config', 'vitest.tracker.config.js']],
  ].filter(([, files]) => files.length);
  const ended = parts.map(([name, files, cmd, args]) => ({ name, files: files.length, code: run(cmd, [...args, ...files]) }));
  for (const { name, files, code } of ended) console.log('pre-push ' + name + ' tests (' + files + ' files): ' + (code ? 'FAILED, exit ' + code : 'passed'));
  tell(ended);
  return ended.some(({ code }) => code) ? 1 : 0;
}

// ── 6. CLI ──────────────────────────────────────────────────────────────────
/** For the push: how many results are kept, from which commit and when, or why none is. */
function keptWords(p) {
  if (p.notKept) return ' (no earlier result is kept: ' + p.notKept + ')';
  const from = new Map();
  for (const { commit, at } of Object.values(p.kept ?? {})) from.set(commit, { at, n: (from.get(commit)?.n ?? 0) + 1 });
  if (!from.size) return '';
  return ' (' + [...from].map(([commit, { at, n }]) => n + ' green results kept from ' + commit.slice(0, 12) + ', ' + at.slice(0, 16).replace('T', ' ') + ' UTC').join('; ') + ')';
}

function main(argv) {
  if (argv[0] === '--run') {
    const p = JSON.parse(readFileSync(argv[1], 'utf8')), now = look(), changed = changedSincePlan(p, now);
    if (changed) { console.error('pre-push: stopped before the tests, because since they were chosen ' + changed + '. Push again.'); return 1; }
    console.log('pre-push touched mode: ' + (p.node.length + p.ui.length + p.tracker.length) + ' test files');
    for (const f of [...p.node, ...p.ui, ...p.tracker]) console.log('  ' + f);
    for (const f of p.left ?? []) console.log('  left to the full run: ' + f);
    for (const [f, { commit }] of Object.entries(p.kept ?? {})) console.log('  green already at ' + commit.slice(0, 12) + ': ' + f);
    return runRecorded(p, now);
  }
  if (argv[0] === '--plan') {
    const out = argv[1];
    let p;
    try { p = plan(argv.slice(2)); } catch (e) { console.error('pre-push: ' + e.message); return 1; }
    writeFileSync(out, JSON.stringify(p, null, 2));
    const n = (p.node?.length ?? 0) + (p.ui?.length ?? 0) + (p.tracker?.length ?? 0);
    // The hook prints the second field on every push, also a green one, so the tests that are left out are named in it.
    const left = p.left?.length ? ' (left to the full run: ' + p.left.join(', ') + ')' : '';
    const rest = p.shared ? ' (' + p.shared.join(', ') + ' can reach any test: the others are left to the nightly run)' : '';
    const other = p.other ? ' (WARNING: tests run on the files checked out here, not on the pushed ' + p.other.map((tip) => tip.slice(0, 12)).join(', ') + ')' : '';
    console.log(p.mode + '\t' + n + keptWords(p) + left + rest + other + '\t' + (p.changed ?? 0) + '\t' + p.reason);
    return 0;
  }
  console.error('usage: prepush-select.js --plan <out.json> <remote:local>... | --run <plan.json>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));