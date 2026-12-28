/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (report-q, point 2): every command the end of a build prints for a lesson works as printed.
 * The rows come from a stand-in; the printed commands are then run against the Stratum that is installed.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { learnSummaryLines } from '../lib/learn-summary.js';
import { resolveStratumBin } from '../lib/stratum-engine.js';

const id = (c) => c.repeat(64);
const kinds = { a: 'retire-candidate', b: 'not-holding', c: 'contract-changed', d: 'recurred-after-retirement' };
let dir, fake, engine;

before(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'compose learn-')));
  fake = join(dir, 'fake.mjs');
  const lessons = [{ revisionId: id('9'), clusterId: id('e'), claim: 'a lesson', guidance: 'do so' }];
  const reviews = Object.entries(kinds).map(([c, kind]) => ({ kind, clusterId: id(c), detail: 'look at it' }));
  writeFileSync(fake, `console.log(JSON.stringify(process.argv.includes('--reviews') ? ${JSON.stringify(reviews)} : ${JSON.stringify(lessons)}))`);
  engine = resolveStratumBin('cli', dir, { env: process.env });
});
after(() => rmSync(dir, { recursive: true, force: true }));

const lines = () => learnSummaryLines(dir, { env: { ...process.env, COMPOSE_STRATUM_TS_CLI_BIN: fake } });
const commands = (all) => all.map((l) => l.trim().replace(/^dismiss: /, '')).filter((l) => /^stratum learn (retire|dismiss|ack|reactivate) /.test(l));

test('each lesson and each review has its own commands, with its own id', async () => {
  const all = commands(await lines());
  assert.ok(all.some((l) => l.startsWith('stratum learn dismiss ' + id('e'))), all.join('\n'));
  for (const c of 'abc') {
    assert.ok(all.some((l) => l.includes('retire ' + id(c)) && l.includes('--fix-ref')), c);
    assert.ok(all.some((l) => l.includes('retire ' + id(c)) && l.includes('--withdrawn')), c);
  }
  // A lesson that came back after it was closed cannot be closed again, only taken up or noted.
  assert.deepEqual(all.filter((l) => l.includes(id('d'))).map((l) => l.split(' ')[2]), ['reactivate', 'ack']);
});

test('Stratum takes every printed command, from another folder too', async () => {
  const all = commands(await lines());
  assert.ok(all.length >= 14, all.join('\n'));
  const run = (command) => execFileSync('/bin/sh', ['-c', command.replace(/^stratum/, `"${process.execPath}" "${engine}"`)
    .replace('<why>', 'seen').replace('<commit>', 'abc1234')], { cwd: tmpdir(), stdio: 'pipe' });
  for (const command of all) {
    // A lesson is closed once, so each command starts from a project where nothing was decided yet.
    rmSync(join(dir, '.stratum'), { recursive: true, force: true });
    if (command.includes(' reactivate ')) run(command.replace(' reactivate ', ' dismiss '));
    assert.doesNotThrow(() => run(command), command);
  }
});
