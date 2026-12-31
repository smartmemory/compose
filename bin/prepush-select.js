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
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gitSync } from '../lib/git-process.js';
import { spawnSync } from 'node:child_process';
import { dirname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';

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

export function select(changed, files, readText) {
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
  const reach = new Set([...changedSet, ...reexporters]);
  const pathPats = changed.filter((f) => !CODE.test(f) || !testKind(f)).map((f) => {
    const seg = f.split('/').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { f, re: new RegExp(seg.map((s) => "['\"]" + s + "['\"]").join('\\s*,\\s*')) };
  });
  const picked = new Set(), left = [];
  for (const t of tests) {
    if (changedSet.has(t)) { picked.add(t); continue; }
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
/** The files between two commits. A new branch, or a commit that is not here, is compared with the point where `to` left main. */
function changedFiles(from, to) {
  const between = (a) => git(['diff', '--name-only', '--no-renames', '-z', a + '..' + to]).split('\0').filter(Boolean);
  if (from && !ZERO.test(from)) try { return between(from); } catch { /* not here: compared with main below */ }
  for (const main of MAIN) {
    let base;
    try { base = git(['merge-base', main, to]).trim(); } catch { continue; }
    return between(base);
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
  const changed = new Set(), tips = [];
  for (const pair of ranges) {
    const [from, to] = pair.split(':');
    if (!to || ZERO.test(to)) continue; // a branch that is deleted brings no code
    tips.push(to);
    for (const f of changedFiles(from, to)) changed.add(f);
  }
  const list = [...changed].sort();
  const files = new Set(git(['ls-files', '-z']).split('\0').filter(Boolean));
  const code = list.filter((f) => !isDoc(f));
  if (!code.length) return { mode: 'none', reason: list.length ? 'docs only' : 'nothing new', changed: list.length, node: [], ui: [], tracker: [] };
  const sel = select(code, files, readTracked);
  const shared = code.filter((f) => SHARED.some((re) => re.test(f)));
  const head = git(['rev-parse', 'HEAD']).trim();
  const other = tips.filter((tip) => git(['rev-parse', tip + '^{commit}']).trim() !== head);
  return { mode: 'touched', reason: 'touched', changed: code.length, ...sel, ...(shared.length && { shared }), ...(other.length && { other }) };
}

// ── 4. Run ──────────────────────────────────────────────────────────────────
function spawnPart(cmd, args) {
  console.log('+ ' + cmd + ' ' + args.join(' '));
  return spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1;
}

/** Runs every part, also after a red one, and says how each ended. 1 when one of them is red. */
export function runPlan(p, run = spawnPart) {
  const parts = [
    ['node', p.node, process.execPath, ['--import', './test/suppress-expected-drift.js', '--test', '--test-concurrency=4', '--test-timeout=900000']],
    ['page', p.ui, 'npx', ['vitest', 'run']],
    ['tracker', p.tracker, 'npx', ['vitest', 'run', '--config', 'vitest.tracker.config.js']],
  ].filter(([, files]) => files.length);
  const ended = parts.map(([name, files, cmd, args]) => ({ name, files: files.length, code: run(cmd, [...args, ...files]) }));
  for (const { name, files, code } of ended) console.log('pre-push ' + name + ' tests (' + files + ' files): ' + (code ? 'FAILED, exit ' + code : 'passed'));
  return ended.some(({ code }) => code) ? 1 : 0;
}

// ── 5. CLI ──────────────────────────────────────────────────────────────────
function main(argv) {
  if (argv[0] === '--run') {
    const p = JSON.parse(readFileSync(argv[1], 'utf8'));
    console.log('pre-push touched mode: ' + (p.node.length + p.ui.length + p.tracker.length) + ' test files');
    for (const f of [...p.node, ...p.ui, ...p.tracker]) console.log('  ' + f);
    for (const f of p.left ?? []) console.log('  left to the full run: ' + f);
    return runPlan(p);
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
    console.log(p.mode + '\t' + n + left + rest + other + '\t' + (p.changed ?? 0) + '\t' + p.reason);
    return 0;
  }
  console.error('usage: prepush-select.js --plan <out.json> <remote:local>... | --run <plan.json>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
