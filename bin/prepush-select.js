#!/usr/bin/env node
// COMP-PREPUSH-TOUCHED-TESTS-1: pick the test files a push touches, so the pre-push
// hook runs those instead of the whole suite (the full `npm test` stays the release gate).
//
//   prepush-select.js --plan <plan.json> <remote:local>...   write the plan, print one summary line
//   prepush-select.js --run  <plan.json>                      run the plan (node --test, vitest)
//   prepush-select.js --take <results.json>                   results of another machine (compose_prepush_receipt.py)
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
// A test file that is known green on this content is not run again (section 4), in a full run as well: the plan leaves out every file
// with a green result that nothing in the difference between the tested commit and this one reaches. A green belongs to all content the
// test could read. Where nobody can tell which tests read a changed file, those that could are asked for, and the plan names the reason.
// Only the pushed commit is tested: a push from a changed checkout, or of another commit than the one checked out, is refused.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gitSync } from '../lib/git-process.js';
import { isProse, select, SETUP, SHARED, testKind } from './prepush-reach.js';
import { aroundKey, changedBetween, inShort, outsideSince, surroundings } from './prepush-around.js';
import { contentOf, readRecords, readTree, startRecord } from './prepush-results.js';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export { marks, resolveSpec, select, specifiers, testKind } from './prepush-reach.js';

const ZERO = /^0+$/;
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

/** Nothing is tested and nothing is accepted: no other way of running the tests may follow. */
class Refused extends Error {}
/** Tests say something about the pushed commit only when its files are the ones here. */
function refuseOthers({ clean, loose, head }, pushes) {
  if (!clean) throw new Refused('this push is refused, because ' + loose + ' is not as in the commit: commit or remove what you changed here, then push again.');
  const tip = pushes.map((one) => one.tip).find((one) => one !== head);
  if (tip) throw new Refused('this push is refused, because ' + tip.slice(0, 12) + ' is not the commit that is checked out here (' + head.slice(0, 12) + '): check it out, then push again.');
}
function look() {
  try { return surroundings(); } catch (e) { throw new Refused('this push is refused, because nobody can tell which files are here: ' + e.message); }
}

const NODE_TESTS = ['test/*.test.js', 'test/comp-obs-branch/*.test.js', 'test/design-review/*.test.js', 'test/integration/*.test.js', 'test/golden/*.test.js', 'test/tracker/*.test.js'];
const PAGE_TESTS = 'vitest run', TRACKER_TESTS = 'vitest run --config vitest.tracker.config.js';
/** Whether `npm test` of this project is every test file by testKind(), run as runPlan() runs them. Of another command nobody knows which files it ran. */
export function runsEveryTest(scripts = {}) {
  const { test = '', pretest, posttest } = scripts;
  const named = test.split(/[\s;]+/).filter((word) => word.includes('*')).sort();
  return !pretest && !posttest && JSON.stringify(named) === JSON.stringify([...NODE_TESTS].sort()) && test.startsWith('node --import ./test/suppress-expected-drift.js --test ')
    && scripts['test:ui'] === PAGE_TESTS && scripts['test:tracker'] === TRACKER_TESTS && /npm run test:ui;/.test(test) && /npm run test:tracker;/.test(test);
}
const scriptsHere = () => { try { return JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {}; } catch { return {}; } };

const NOTHING = { node: [], ui: [], tracker: [] };
const count = (p) => p.node.length + p.ui.length + p.tracker.length;

export function plan(ranges, { env = process.env, setting = readSetting() } = {}) {
  const full = env.COMPOSE_PREPUSH_FULL === '1' ? 'COMPOSE_PREPUSH_FULL=1' : setting === 'full' ? 'verify.prePush: full' : null;
  const changed = new Set(), pushes = [];
  for (const pair of ranges) {
    const [from, to] = pair.split(':');
    if (!to || ZERO.test(to)) continue; // a branch that is deleted brings no code
    const tip = git(['rev-parse', to + '^{commit}']).trim();
    let push;
    try { push = changedFiles(from, to); } catch (e) { if (!full) throw e; push = { base: null, names: null }; } // a full run need not know
    if (!push.names || push.names.some((f) => !isProse(f))) pushes.push({ base: push.base, tip });
    for (const f of push.names ?? []) changed.add(f);
  }
  const list = [...changed].sort(), code = list.filter((f) => !isProse(f));
  if (!code.length && !full) return { mode: 'none', reason: list.length ? 'docs only' : 'nothing new', changed: list.length, ...NOTHING };
  const now = look(); // before the first file is read: the run compares with it
  refuseOthers(now, pushes);
  if (full && !runsEveryTest(scriptsHere())) return { mode: 'full', reason: full + ', recorded for no later push: nobody knows which files `npm test` runs here', seen: inShort(now) };
  const files = new Set(git(['ls-files', '-z']).split('\0').filter(Boolean));
  const shared = full ? [] : code.filter((f) => SHARED.some((re) => re.test(f)));
  const sel = full ? everyTest(files, full) : select(code, files, readTracked);
  const p = { mode: full ? 'every' : 'touched', reason: full ?? 'touched', changed: code.length, ...sel, ...(shared.length && { shared }), pushes };
  const q = { ...p, ...keepGreen(p, files, now), seen: inShort(now) };
  // Nothing is left to run: no setup check, no run.
  return Object.keys(q.kept ?? {}).length && !count(q) ? { ...q, mode: 'none', reason: full ? 'every test is known green' : 'nothing left to run' } : q;
}
function everyTest(files, reason) {
  const all = [...files].filter(testKind).sort(), by = (k) => all.filter((f) => testKind(f) === k);
  return { node: by('node'), ui: by('ui'), tracker: by('tracker'), left: [], why: Object.fromEntries(all.map((f) => [f, reason])) };
}

// ── 4. What is known green ──────────────────────────────────────────────────
/** The reason why no result of this record counts here, or null. */
function unusable({ head, at, closed, spoiled }, now, content) {
  if (spoiled) return spoiled;
  if (!closed) return 'the last run was broken off';
  if (at > Date.now()) return 'the results of ' + head.commit.slice(0, 12) + ' are from the future';
  if (head.clean !== true) return 'the last run had changes that were not committed';
  if (head.node !== now.node) return 'the last run used node ' + head.node;
  if (head.engine !== now.engine) return 'the Stratum engine changed';
  if (head.packages !== content.packages) return 'the packages or the test scripts in package.json changed';
  return null;
}
const differing = (then, now) => [...new Set([...then.keys(), ...now.keys()])].filter((f) => then.get(f) !== now.get(f)).sort();

/** Says of a test file why these differences can change its result, or null. Words for people count for nothing, as in plan(). */
function reachOf(names, outside, files) {
  const code = names.filter((f) => !isProse(f));
  if (!code.length && !outside.length) return () => null;
  const sel = select(code, files, readTracked, { named: true, outside });
  const setup = (kind) => SETUP[kind].find((f) => sel.reach.has(f)) ?? (code.includes('package-lock.json') ? 'package-lock.json' : null);
  const kinds = Object.fromEntries(Object.keys(SETUP).map((kind) => [kind, setup(kind)]));
  const why = (test) => sel.why[test] ?? (kinds[testKind(test)] ? 'runs with ' + kinds[testKind(test)] : sel.left.includes(test) ? 'tree-wide' : null);
  return why;
}

const MOST_LOADED = 60, MOST_COMPARED = 8; // a limit here only makes more tests run

/**
 * The plan without the files that are known green, or the whole plan (`notKept` says why). A result stays with the commit it was
 * measured on, and the difference is measured from there, file by file, so results of several runs and machines add up. A red result
 * takes back every green one before it. `still`: why each file that is left to run is not known green. Everything that is not certain
 * ends here as an error, and the whole plan runs.
 */
function keepGreen(p, files, now) {
  try {
    const { records, doubt } = readRecords();
    if (!records.length) return doubt ? { notKept: 'the record is damaged' } : {};
    if (now.error) throw new Error(now.error);
    const content = contentOf(now.head);
    const wanted = new Set([...p.node, ...p.ui, ...p.tracker, ...leftOver(records, p.pushes, now, content, files)]);
    const reds = new Map(); // file -> the last time it was red
    for (const { red, end } of records) for (const f of red) reds.set(f, Math.max(reds.get(f) ?? 0, end));
    const why = records.map((r) => unusable(r, now, content) ?? (r.at > doubt ? null : 'the record is damaged'));
    const good = records.filter((_, i) => !why[i]).map((r) => ({ ...r, green: [...r.green].filter((f) => wanted.has(f) && !(reds.get(f) >= r.at)) })).filter((r) => r.green.length);
    const kept = {}, still = {};
    for (const { names, around, runs } of nearest(good, content)) {
      const open = runs.filter((r) => r.green.some((f) => !kept[f]));
      if (!open.length) continue;
      const reached = reachOf(names, outsideSince(around, now), files);
      for (const { head, green } of open) for (const f of green) {
        if (kept[f]) continue;
        const because = reached(f);
        if (because) still[f] ??= 'green at ' + head.commit.slice(0, 12) + ', and since then: ' + because;
        else kept[f] = { commit: head.commit, at: head.at, from: head.from, ...(!head.installed && { unstated: true }) };
      }
    }
    const run = [...wanted].filter((f) => !kept[f]).sort(), by = (k) => run.filter((f) => testKind(f) === k);
    for (const f of run) still[f] ??= notGreen(f, records);
    const none = Object.keys(kept).length ? {} : { notKept: why.find(Boolean) ?? 'every test was red, was not run or is reached by a change' };
    return { node: by('node'), ui: by('ui'), tracker: by('tracker'), left: p.left.filter((f) => !run.includes(f)), kept, still: Object.fromEntries(run.map((f) => [f, still[f]])), ...none };
  } catch (e) { return { notKept: e.message }; }
}
/** Why a file has no green result, from the newest record that names it. */
function notGreen(f, records) {
  const last = records.find(({ head }) => head.files.includes(f)), at = last && ' at ' + last.head.commit.slice(0, 12) + ' on ' + last.head.from;
  if (!last) return 'no result';
  return (last.bad.has(f) ? 'red' : last.skipped.has(f) ? 'has a skipped test' : last.green.has(f) ? 'its green result does not count' : 'no complete result') + at;
}

/** The tested contents that differ least from this one, each with what was around it: [{ names of the files that differ, around, runs }]. */
function nearest(good, content) {
  const groups = new Map();
  for (const r of good) {
    const key = r.head.tree + aroundKey(r.head), had = groups.get(key);
    if (had) had.runs.push(r); else if (groups.size < MOST_LOADED) groups.set(key, { tree: r.head.tree, around: r.head, runs: [r] });
  }
  return [...groups.values()].map(({ tree, around, runs }) => {
    const then = tree === content.tree ? content.files : readTree(tree);
    return then && { names: differing(then, content.files), around, runs };
  }).filter(Boolean).sort((a, b) => a.names.length - b.names.length).slice(0, MOST_COMPARED);
}

/** From the last run of this push here: what was not green, and what names a test that is repaired since. The push itself may not bring them. */
function leftOver(records, pushes, now, content, files) {
  const last = records.find(({ head }) => head.root === now.root && pushes.some(({ base }) => base === head.base));
  if (!last) return [];
  const then = readTree(last.head.tree), tests = then ? differing(then, content.files).filter(testKind) : [];
  const sel = tests.length ? select(tests, files, readTracked, { named: true }) : { node: [], ui: [], tracker: [] };
  return [...sel.node, ...sel.ui, ...sel.tracker, ...last.head.files.filter((f) => files.has(f) && !last.green.has(f))];
}

const HERE = 'this computer';
/** Opens the record of this run, or null: then nothing is recorded, and the next push runs these tests again. */
function openRecord(p, now) {
  try {
    if (now.error) throw new Error(now.error);
    return startRecord({
      commit: now.head, clean: now.clean, node: now.node, engine: now.engine, installed: now.installed, beside: now.beside, at: new Date().toISOString(), from: HERE,
      root: now.root, base: p.pushes?.[0]?.base ?? null, files: [...p.node, ...p.ui, ...p.tracker],
    });
  } catch (e) {
    console.error('WARNING: the results of this run are not recorded (' + e.message + '); the next push runs its whole plan');
    return null;
  }
}

/**
 * Results of another machine: { commit, node, engine, installed, beside, at, closed, from, files, red, not }. `files`: green ones, each
 * proved by the log or report of that run. `not`: files with a test that did not run there. `installed` and `beside` are null when that
 * machine did not say them. The caller has checked the run. Here the commit says what the files are.
 */
function take({ commit, node, engine, installed, beside, at, closed = at, from, files = [], red = [], not = [] }) {
  const there = contentOf(commit).files, must = (ok, why) => { if (!ok) throw new Error(why); };
  must(/^[0-9a-f]{40}$/.test(commit) && /^v\d+\./.test(node) && from && Date.parse(at) <= Date.parse(closed) && Date.parse(closed) <= Date.now(), 'the commit, node, place or time is missing or wrong');
  must(engine !== undefined, 'the engine is not named');
  must(installed !== undefined && beside !== undefined, 'the installed packages or the checkouts beside it are not named');
  const all = [...new Set([...files, ...red, ...not])].sort(), wrong = all.find((f) => !there.has(f) || !testKind(f));
  must(!wrong, wrong + ' is not a test file of ' + commit.slice(0, 12));
  must(files.length || red.length, 'no test file has a result');
  const record = startRecord({ commit, clean: true, node, engine, installed, beside, at, from, files: all });
  for (const f of files) record.green(f);
  for (const f of red) record.red(f);
  for (const f of not) record.skipped(f);
  record.close(closed);
  const { green } = record.so();
  console.log('recorded ' + green.size + ' green test files of ' + commit.slice(0, 12) + ', ' + red.length + ' red, ' + not.length + ' with a skipped test: ' + record.path);
  return 0;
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
  const red = record.so().bad;
  for (const { name, code } of ended) {
    const files = { node: p.node, page: p.ui, tracker: p.tracker }[name];
    if (!code || files.some((f) => red.has(f))) continue;
    console.log('WARNING: the ' + name + ' tests failed and no file was named: none of their results is kept');
    for (const f of files) record.red(f);
  }
}

/** Runs the plan and records what each file did. Red as well when the files here were not the pushed commit all the time. */
function runRecorded(p, now) {
  const record = openRecord(p, now);
  let ended = [];
  const code = record ? runPlan(p, spawnRecorded(record), (all) => { ended = all; }) : runPlan(p);
  const moved = changedBetween(inShort(now), inShort(look()));
  if (moved) console.error('pre-push: this run proves nothing about the pushed commit, because while it ran ' + moved + '. Push again.');
  if (record) try {
    distrustSilentRed(p, ended, record);
    if (moved) record.spoil('while the last run ran, ' + moved);
    record.close();
    const skipped = [...record.so().skipped];
    if (skipped.length) console.log('pre-push: not fully green, because a test in it was skipped: ' + skipped.join(', '));
  } catch (e) { rmSync(record.path, { force: true }); console.error('WARNING: the results of this run are not kept (' + e.message + ')'); }
  return moved ? 1 : code;
}

/** Runs every part, also after a red one, and says how each ended. 1 when one of them is red. */
export function runPlan(p, run = spawnPart, tell = () => {}) {
  const parts = [
    ['node', p.node, process.execPath, ['--import', './test/suppress-expected-drift.js', '--test', '--test-concurrency=4', '--test-timeout=900000']],
    ['page', p.ui, 'npx', PAGE_TESTS.split(' ')],
    ['tracker', p.tracker, 'npx', TRACKER_TESTS.split(' ')],
  ].filter(([, files]) => files.length);
  const ended = parts.map(([name, files, cmd, args]) => ({ name, files: files.length, code: run(cmd, [...args, ...files]) }));
  for (const { name, files, code } of ended) console.log('pre-push ' + name + ' tests (' + files + ' files): ' + (code ? 'FAILED, exit ' + code : 'passed'));
  tell(ended);
  return ended.some(({ code }) => code) ? 1 : 0;
}

// ── 6. CLI ──────────────────────────────────────────────────────────────────
const words = ({ commit, from, at }) => commit.slice(0, 12) + ' on ' + from + ', ' + new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
/** For the push: how many are known green, from which commits, or why none is. */
function keptWords(p) {
  const kept = Object.values(p.kept ?? {}), from = new Map();
  if (p.notKept) return ' (none is known green: ' + p.notKept + ')';
  if (!kept.length) return '';
  for (const one of kept) { const key = one.commit + one.from, had = from.get(key); from.set(key, { n: (had?.n ?? 0) + 1, one: had && Date.parse(had.one.at) > Date.parse(one.at) ? had.one : one }); }
  const unstated = kept.filter((one) => one.unstated).length;
  return ' (' + kept.length + (count(p) ? ' more' : '') + ' are known green: ' + [...from.values()].map(({ n, one }) => n + ' from ' + words(one)).join('; ')
    + (unstated ? '; ' + unstated + ' of them from a machine that did not say which package versions it had' : '') + ')';
}

function run(p) {
  const now = look(), changed = changedBetween(p.seen, inShort(now));
  if (changed) { console.error('pre-push: stopped before the tests, because since they were chosen ' + changed + '. Push again.'); return 1; }
  console.log('pre-push ' + (p.mode === 'every' ? 'full check' : 'touched mode') + ': ' + count(p) + ' test files');
  for (const f of [...p.node, ...p.ui, ...p.tracker]) console.log('  ' + f + ': ' + [p.why?.[f], p.still?.[f]].filter(Boolean).join(' | '));
  for (const f of p.left ?? []) console.log('  left to the full run: ' + f);
  for (const [f, { commit }] of Object.entries(p.kept ?? {})) console.log('  green already at ' + commit.slice(0, 12) + ': ' + f);
  return runRecorded(p, now);
}

/** Writes the plan and prints one line for the hook. 4: refused. */
function choose(out, ranges) {
  const p = plan(ranges), n = p.node ? count(p) : 0;
  writeFileSync(out, JSON.stringify(p, null, 2));
  // The hook prints the second field on every push, also a green one, so the tests that are left out are named in it.
  const left = p.left?.length ? ' (left to the full run: ' + p.left.join(', ') + ')' : '';
  const rest = p.shared ? ' (' + p.shared.join(', ') + ' can reach any test: the others are left to the nightly run)' : '';
  console.log(p.mode + '\t' + n + keptWords(p) + left + rest + '\t' + (p.changed ?? 0) + '\t' + p.reason);
  return 0;
}

function main(argv) {
  const [what, path, ...ranges] = argv;
  try {
    if (what === '--run') return run(JSON.parse(readFileSync(path, 'utf8')));
    if (what === '--take') return take(JSON.parse(readFileSync(path, 'utf8')));
    if (what === '--plan') return choose(path, ranges);
  } catch (e) { console.error('pre-push: ' + (what === '--take' ? 'not recorded: ' : '') + e.message); return e instanceof Refused ? 4 : 1; }
  console.error('usage: prepush-select.js --plan <out.json> <remote:local>... | --run <plan.json> | --take <results.json>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
