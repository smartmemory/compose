// COMP-PREPUSH-TOUCHED-TESTS-1: the result of each test file of the last touched run, for bin/prepush-select.js.
//
// One record, .compose/data/pre-push-results.jsonl, replaced by the next run. Line 1 says what was tested and how. Then one
// line per file that ended without a skipped or todo test, added while the run goes on, so a run that is broken off leaves only what had ended.
// The lines come from the test runner's own report: the default export is a reporter for `node --test` and for vitest.
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';

export const RECORD = '.compose/data/pre-push-results.jsonl';
const TARGET = 'COMPOSE_PREPUSH_RESULTS', RUN = 'COMPOSE_PREPUSH_RUN';

// ── 1. The record ───────────────────────────────────────────────────────────
/** Replaces the record. `head`: root, base, tested, clean, pushed, node, engine, modules, at, files (to run), kept ({file: {commit, at}}). */
export function startRecord(head) {
  const id = randomUUID(), fresh = RECORD + '.' + id;
  mkdirSync(dirname(RECORD), { recursive: true });
  try {
    writeFileSync(fresh, JSON.stringify({ v: 1, id, ...head }) + '\n');
    renameSync(fresh, RECORD);
  } catch (e) { rmSync(fresh, { force: true }); throw e; }
  const fd = openSync(RECORD, 'a');
  const add = (line) => appendFileSync(fd, JSON.stringify({ id, ...line }) + '\n');
  return {
    // For the test runner. Its own process writes: the preload that refuses .compose/data is loaded by the test files only.
    env: { ...process.env, [TARGET]: resolve(RECORD), [RUN]: id },
    red: (file) => add({ file, green: false }),
    spoil: (why) => add({ spoiled: why }),
    close: () => closeSync(fd),
  };
}

export function dropRecord() {
  try { rmSync(RECORD, { force: true }); } catch (e) { console.error('WARNING: ' + RECORD + ' cannot be removed (' + e.code + ')'); }
}

const isText = (v) => typeof v === 'string' && v !== '';
/** The last record, or null without one. `green`: file -> {commit, at} it was measured on. Throws on anything it does not understand. */
export function readRecord() {
  let text;
  try { text = readFileSync(RECORD, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error('the record cannot be read (' + e.code + ')'); }
  const damaged = () => new Error('the record is damaged');
  let head, lines;
  if (!text.endsWith('\n')) throw damaged();
  try { [head, ...lines] = text.slice(0, -1).split('\n').map((line) => JSON.parse(line)); } catch { throw damaged(); }
  if (head?.v !== 1 || !isText(head.id) || !isText(head.tested) || !isText(head.at) || !Array.isArray(head.files) || !head.kept || typeof head.kept !== 'object') throw damaged();
  const planned = new Set(head.files), green = new Map(), red = new Set();
  for (const [file, from] of Object.entries(head.kept)) {
    if (!isText(from?.commit) || !isText(from.at)) throw damaged();
    if (!planned.has(file)) green.set(file, { commit: from.commit, at: from.at });
  }
  let spoiled = null;
  for (const line of lines) {
    if (line?.id !== head.id) throw new Error('two runs wrote the record');
    if (isText(line.spoiled)) spoiled = line.spoiled;
    else if (!planned.has(line.file) || typeof line.green !== 'boolean') throw damaged();
    else if (line.green) green.set(line.file, { commit: head.tested, at: head.at });
    else red.add(line.file);
  }
  for (const file of red) green.delete(file); // one bad word about a file is enough
  return { head, spoiled, green, red, files: [...planned, ...Object.keys(head.kept)] };
}

// ── 2. The reporter ─────────────────────────────────────────────────────────
/** `node --test` writes its events into it. vitest calls onTestRunEnd. Both make one with `new`. */
export default class ResultsReporter extends Transform {
  constructor() {
    super({ writableObjectMode: true });
    this.target = process.env[TARGET];
    this.run = process.env[RUN];
    delete process.env[TARGET]; delete process.env[RUN]; // not for the tests
    this.failed = new Set(); // a failed `after` of a suite is in no count, and node 22 ends such a file with exit 0
    this.skipped = new Set(); // a skipped or todo test is no result: such a file gets no line, and the next push runs it again
    this.skipping = false; // the same for the file that reports now: a test in an imported file carries the name of that one
    this.own = new Map(); // what the process of a file says about its tests
    this.ended = new Map(); // what the runner says when that process is gone: this one knows the exit code
  }

  add(path, green) {
    const file = relative(process.cwd(), path).split(sep).join('/');
    try { appendFileSync(this.target, JSON.stringify({ id: this.run, file, green }) + '\n'); }
    catch (e) { console.error('WARNING: the result of ' + file + ' was not recorded (' + e.message + '); the next push runs it again'); }
  }

  _transform({ type, data }, _encoding, done) {
    let path = null;
    if (type === 'test:fail' && data.file && !data.todo) this.failed.add(resolve(data.file));
    if (data.skip !== undefined || data.todo !== undefined) { // a skipped suite is in no count
      this.skipping = true;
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