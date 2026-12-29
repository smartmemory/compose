/**
 * COMP-NEWUSER-README-1: `compose init` -> `compose feature` -> `compose roadmap`
 * must work in an empty project. A clean-install walk found `feature` writing a
 * 4-column row into the 3-column table `init` creates, after which `roadmap`
 * exited 1 with "no named feature rows were parsed".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { promisify } from 'node:util';
import { lockStatus } from '../lib/status-lock.js';
import { appendFeatureRow } from '../lib/roadmap-append.js';
import { parseRoadmap } from '../lib/roadmap-parser.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function compose(args, cwd, home) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, HOME: home, NO_COLOR: '1', COMPOSE_NO_UPDATE_CHECK: '1' },
  });
}

test('filing refuses invalid codes and an unreadable roadmap before creating any files', t => {
  const root = mkdtempSync(join(tmpdir(), 'test_filing_refusal_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  const bad = compose(['feature', '../BAD-1', 'Outside the list'], root, root);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Invalid feature code/);
  assert.equal(existsSync(join(root, 'docs/BAD-1')), false);
  mkdirSync(join(root, 'ROADMAP.md'));
  const result = compose(['feature', 'OK-1', 'Good code'], root, root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ROADMAP\.md.*folder/i);
  assert.doesNotMatch(result.stderr, /EISDIR/);
  assert.deepEqual(readdirSync(join(root, 'docs/features')), []);
});

test('a project with linked documents saves the feature and row in their actual folder', t => {
  const root = mkdtempSync(join(tmpdir(), 'test_filing_link_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work'), shared = join(root, 'manual');
  mkdirSync(join(work, '.compose'), { recursive: true });
  writeFileSync(join(work, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  mkdirSync(join(shared, 'features'), { recursive: true });
  writeFileSync(join(shared, 'ROADMAP.md'), '# Roadmap\n');
  symlinkSync(shared, join(work, 'docs'));
  const result = compose(['feature', 'DOC-1', 'A shared folder'], work, root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(shared, 'features/DOC-1/feature.json'))).code, 'DOC-1');
  assert.equal(parseRoadmap(readFileSync(join(shared, 'ROADMAP.md'), 'utf8'))[0].code, 'DOC-1');
});

test('init -> feature -> feature -> roadmap parses both features in an empty project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-newuser-'));
  const home = mkdtempSync(join(tmpdir(), 'compose-newuser-home-'));
  try {
    assert.equal(compose(['init'], dir, home).status, 0, 'init failed');
    assert.equal(compose(['feature', 'AUTH-1', 'JWT middleware'], dir, home).status, 0);
    assert.equal(compose(['feature', 'AUTH-2', 'Rate limiting'], dir, home).status, 0);

    const roadmap = compose(['roadmap'], dir, home);
    assert.equal(roadmap.status, 0, `roadmap exited ${roadmap.status}: ${roadmap.stderr}${roadmap.stdout}`);
    assert.doesNotMatch(roadmap.stderr + roadmap.stdout, /no named feature rows/);
    assert.match(roadmap.stdout, /AUTH-1/);
    assert.match(roadmap.stdout, /AUTH-2/);

    const codes = parseRoadmap(readFileSync(join(dir, 'ROADMAP.md'), 'utf-8')).map((e) => e.code);
    assert.ok(codes.includes('AUTH-1') && codes.includes('AUTH-2'), `parsed: ${codes}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('appendFeatureRow adds a Feature column to a 3-column table, keeping old rows anonymous', () => {
  const src = '## Phase 1: A — PLANNED\n\n| # | Item | Status |\n|---|------|--------|\n| 1 | Setup | PLANNED |\n';
  const { text, itemNumber } = appendFeatureRow(src, 'X-1', 'Thing');
  assert.equal(itemNumber, 2);
  const entries = parseRoadmap(text);
  assert.deepEqual(entries.map((e) => e.description), ['Setup', 'Thing']);
  assert.equal(entries[1].code, 'X-1');
  assert.ok(entries[0].code.startsWith('_anon_'));
});

test('appendFeatureRow leaves an existing 4-column Feature table shape alone', () => {
  const src = '## Phase 1: A — PLANNED\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n| 1 | A-1 | One | COMPLETE |\n| 2 | A-2 | Two | PLANNED |\n';
  const { text } = appendFeatureRow(src, 'A-3', 'Three');
  assert.match(text, /\| 3 \| A-3 \| Three \| PLANNED \|/);
  assert.deepEqual(parseRoadmap(text).map((e) => e.code), ['A-1', 'A-2', 'A-3']);
});

test('appendFeatureRow with no table creates a Features section the parser reads', () => {
  const { text } = appendFeatureRow('# R\n', 'B-1', 'Only');
  assert.deepEqual(parseRoadmap(text).map((e) => e.code), ['B-1']);
});

test('simultaneous feature commands wait for a pending writer and both rows survive', async t => {
  const root = mkdtempSync(join(tmpdir(), 'test_feature_parallel_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(compose(['init'], root, root).status, 0);
  const release = await lockStatus(root);
  const file = join(root, 'ROADMAP.md');
  const before = readFileSync(file, 'utf8');
  const jobs = ['AX-1', 'AX-2'].map(code => promisify(execFile)(process.execPath, [BIN, 'feature', code, 'A new feature'], {
    cwd: root, env: { ...process.env, HOME: root, COMPOSE_NO_UPDATE_CHECK: '1' }, timeout: 60_000,
  }));
  const both = Promise.allSettled(jobs);
  const observed = await Promise.race([both, new Promise(resolve => setTimeout(() => resolve(null), 1000))]);
  const held = readFileSync(file, 'utf8');
  release();
  const results = await both;
  for (const result of results) assert.equal(result.status, 'fulfilled', result.reason?.message);
  assert.equal(observed, null, 'writers must wait their turn');
  assert.equal(held, before);
  const rows = parseRoadmap(readFileSync(file, 'utf8')).map(e => e.code);
  for (const code of ['AX-1', 'AX-2']) assert.equal(rows.filter(row => row === code).length, 1);
});
