// tree-wide: reads every source file under bin, lib and server
/** lib/build-record.js: one place that finds and writes the record of a build, also for programs that write at the same moment (C9-G11-6). */
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildRecords, changeBuildRecord, claimBuildRecord, deleteActiveBuild, openBuilds, readActiveBuild, recordOfFeature, recordOfRun, takeLatestPlace,
  writeActiveBuild,
} from '../lib/build-record.js';
import { noteStopRequest, stopRequestFor } from '../lib/build-stop.js';
import { hasPersistedWork } from '../server/workspace-activity.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GONE = 2 ** 22 + 1; // no program has this number

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'build-record-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const build = (code, more = {}) => ({ featureCode: code, flowId: `flow-${code}`, mode: 'feature', status: 'running', startedAt: `2026-12-26T0${code.length}:00:00.000Z`, steps: [], ...more });
const codes = (records) => records.map((r) => r.featureCode);
/** A program that does `body` with the module and the folder. */
const program = (dir, body) => new Promise((done) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `import * as m from ${JSON.stringify(join(ROOT, 'lib/build-record.js'))}; const dir = ${JSON.stringify(dir)};\n${body}`], { stdio: ['ignore', 'ignore', 'inherit'] });
  child.on('exit', (code, signal) => done(signal ?? code));
});

test('two programs write the records of two builds, and one of them, at the same moment: no write is lost', async (t) => {
  const dir = folder(t);
  takeLatestPlace(dir, build('A'));
  takeLatestPlace(dir, build('BB'));
  const count = (code, key) => program(dir, `for (let i = 0; i < 60; i += 1) m.changeBuildRecord(dir, { featureCode: '${code}', flowId: 'flow-${code}' }, (r) => ({ ...r, ${key}: (r.${key} ?? 0) + 1 }));`);
  assert.deepEqual(await Promise.all([count('A', 'one'), count('A', 'one'), count('BB', 'two')]), [0, 0, 0]);
  assert.equal(recordOfRun(dir, 'flow-A').one, 120);
  assert.equal(recordOfRun(dir, 'flow-A').two, undefined);
  assert.equal(recordOfRun(dir, 'flow-BB').two, 60);
});

test('two programs start a build at the same moment: both have a record', async (t) => {
  const dir = folder(t);
  const start = (code) => program(dir, `m.takeLatestPlace(dir, { featureCode: '${code}', flowId: 'flow-${code}', status: 'running', startedAt: 'x' });
    await new Promise((r) => setTimeout(r, 300)); m.changeBuildRecord(dir, { featureCode: '${code}', flowId: 'flow-${code}' }, (r) => ({ ...r, status: 'complete' }));`);
  await Promise.all(['A', 'BB', 'CCC'].map(start));
  assert.deepEqual(codes(buildRecords(dir)).sort(), ['A', 'BB', 'CCC']);
  assert.ok(buildRecords(dir).every((r) => r.status === 'complete'));
});

test('a program dies between read and write: its record is as it was, and the next one writes', async (t) => {
  const dir = folder(t);
  takeLatestPlace(dir, build('A', { currentStepId: 'one' }));
  takeLatestPlace(dir, build('BB'));
  const ended = await program(dir, `m.changeBuildRecord(dir, { featureCode: 'A', flowId: 'flow-A' }, () => process.kill(process.pid, 'SIGKILL'));`);
  assert.equal(ended, 'SIGKILL');
  assert.equal(recordOfRun(dir, 'flow-A').currentStepId, 'one');
  changeBuildRecord(dir, build('A'), (r) => ({ ...r, currentStepId: 'two' }));
  assert.equal(recordOfRun(dir, 'flow-A').currentStepId, 'two');
});

test('a program dies after the copy and before the place: one build, one record', (t) => {
  const dir = folder(t);
  takeLatestPlace(dir, build('A', { currentStepId: 'one' }));
  mkdirSync(join(dir, 'build-records'), { recursive: true });
  writeFileSync(join(dir, 'build-records', 'flow-A.json'), JSON.stringify(build('A', { currentStepId: 'one' }))); // the copy it left
  changeBuildRecord(dir, build('A'), (r) => ({ ...r, currentStepId: 'two' }));
  assert.deepEqual(buildRecords(dir).map((r) => r.currentStepId), ['two']);
  takeLatestPlace(dir, build('BB'));
  assert.deepEqual(buildRecords(dir).map((r) => r.currentStepId), [undefined, 'two']);
});

test('before the engine names the run, its program and its start say whose record it is', (t) => {
  const dir = folder(t);
  const a = { featureCode: 'A', status: 'running', startedAt: 's1' };
  takeLatestPlace(dir, a);
  takeLatestPlace(dir, { featureCode: 'BB', status: 'running', startedAt: 's2' });
  writeActiveBuild(dir, { ...a, flowId: 'flow-A', currentStepId: 'one' }); // the engine answers after the other one was started
  assert.deepEqual(codes(buildRecords(dir)), ['BB', 'A']);
  assert.equal(recordOfRun(dir, 'flow-A').currentStepId, 'one');
  assert.deepEqual(readdirSync(join(dir, 'build-records')).filter((f) => f.endsWith('.json')), ['flow-A.json']);
});

test('a write for a build without a record goes nowhere', (t) => {
  const dir = folder(t);
  assert.equal(changeBuildRecord(dir, build('A'), (r) => r), null);
  assert.equal(existsSync(join(dir, 'build-records')), false);
  takeLatestPlace(dir, build('BB'));
  const before = readActiveBuild(dir);
  assert.equal(changeBuildRecord(dir, build('A'), (r) => ({ ...r, status: 'failed' })), null);
  assert.equal(changeBuildRecord(dir, build('BB', { flowId: 'another' }), (r) => ({ ...r, status: 'failed' })), null);
  assert.deepEqual(readActiveBuild(dir), before);
  assert.equal(claimBuildRecord(dir, build('A')).reason, 'ownership_lost');
});

test('a start that comes to nothing gives back what was there, also what the other build wrote meanwhile', (t) => {
  const dir = folder(t);
  takeLatestPlace(dir, build('A'));
  const undo = takeLatestPlace(dir, { featureCode: 'BB', status: 'running', startedAt: 'x' });
  changeBuildRecord(dir, build('A'), (r) => ({ ...r, currentStepId: 'later' }));
  undo();
  assert.equal(readActiveBuild(dir).currentStepId, 'later');
  assert.deepEqual(codes(buildRecords(dir)), ['A']);
  const again = takeLatestPlace(dir, { featureCode: 'A', status: 'running', startedAt: 'y' });
  again();
  assert.deepEqual(buildRecords(dir).map((r) => r.flowId), ['flow-A']);
});

test('the files of earlier packages: one record, one note of a stop, no folder', (t) => {
  const dir = folder(t);
  // 0.7.3: no start moment of the program. Today's package: with it, and one stop note for the whole project.
  writeFileSync(join(dir, 'active-build.json'), JSON.stringify(build('A', { pid: GONE })));
  assert.equal(recordOfFeature(dir, 'A').flowId, 'flow-A');
  assert.equal(recordOfRun(dir, 'flow-A').featureCode, 'A');
  assert.deepEqual(openBuilds(dir), []); // its program is gone: interrupted, to be continued
  const { flowId, startedAt } = build('A');
  writeFileSync(join(dir, 'build-stop.json'), JSON.stringify({ featureCode: 'A', flowId, pid: GONE, startedAt, requestedAt: 'then' }));
  assert.equal(stopRequestFor(dir, readActiveBuild(dir))?.requestedAt, 'then');
  takeLatestPlace(dir, build('BB'));
  assert.deepEqual(codes(buildRecords(dir)), ['BB', 'A']); // kept: it can be continued
});

test('what is over and closed is not kept, what can go on or is being stopped is', (t) => {
  const dir = folder(t);
  const put = (record) => writeFileSync(join(dir, 'active-build.json'), JSON.stringify(record));
  put(build('A', { status: 'complete', pid: GONE }));
  takeLatestPlace(dir, build('BB'));
  assert.deepEqual(codes(buildRecords(dir)), ['BB']);
  put(build('A', { status: 'failed', pid: GONE }));
  takeLatestPlace(dir, build('BB'));
  assert.deepEqual(codes(buildRecords(dir)), ['BB', 'A']);
  const stopped = build('CCC', { status: 'aborted', pid: GONE });
  put(stopped);
  noteStopRequest(dir, stopped, { agentsLeft: true });
  takeLatestPlace(dir, build('BB'));
  assert.deepEqual(codes(buildRecords(dir)).sort(), ['A', 'BB', 'CCC']);
  deleteActiveBuild(dir, { featureCode: 'A' });
  assert.deepEqual(codes(buildRecords(dir)).sort(), ['BB', 'CCC']);
});

test('a project with a build beside the latest one is at work', (t) => {
  const dir = folder(t);
  takeLatestPlace(dir, build('A'));
  takeLatestPlace(dir, build('BB'));
  changeBuildRecord(dir, build('BB'), (r) => ({ ...r, status: 'complete' }));
  assert.equal(hasPersistedWork(dir), true);
  changeBuildRecord(dir, build('A'), (r) => ({ ...r, status: 'complete' }));
  assert.equal(hasPersistedWork(dir), false);
  changeBuildRecord(dir, build('A'), (r) => ({ ...r, status: 'killed' })); // turned down at an approval
  assert.equal(hasPersistedWork(dir), false);
});

test('no code goes around the module: it alone names the files, and whole records are written where a build starts or goes on', () => {
  const sources = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.m?js$/.test(f.name)).map((f) => relative(ROOT, join(f.parentPath, f.name)));
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n');
  const named = []; const whole = {}; const announced = {};
  for (const file of ['bin', 'lib', 'server'].flatMap(sources)) {
    if (file === join('lib', 'build-record.js')) continue;
    const text = code(readFileSync(join(ROOT, file), 'utf8'));
    if (/active-build\.json|build-records/.test(text)) named.push(file);
    const n = text.match(/\b(?:writeActiveBuild|takeLatestPlace)\(/g)?.length;
    if (n) whole[file] = n;
    const shown = text.match(/(?<!function )\bannounceStart\(/g)?.length;
    if (shown) announced[file] = shown;
  }
  assert.deepEqual(named, [join('lib', 'build-stop.js')]); // the notes of a stop are in the same folder
  // A build has two whole writes: a start and a resume, each once its run id is known. Before that id there is one place that
  // announces, `announceStart`, for a start, a resume and a New. A step, a question or an end is a `changeBuildRecord` with whose it is.
  assert.deepEqual(whole, { [join('lib', 'build-preparation.js')]: 1, [join('lib', 'build.js')]: 2 });
  assert.deepEqual(announced, { [join('lib', 'build.js')]: 2, [join('lib', 'new.js')]: 1 });
});
