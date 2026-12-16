/**
 * roadmap-narrative-phase.test.js — ROADMAP-MIGRATE-1: where `compose roadmap file` puts an entry and which phase it
 * records, and the `rephase` repair. The fixture is the SmartMemory shape: a history note is the last real phase heading,
 * then hand-filed `## BUG-X` entries.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { readNarrativeRoadmap } from '../lib/roadmap-narrative-read.js';
import { fileNarrativeEntry } from '../lib/roadmap-narrative-write.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');
const NOTE = 'Reconciliation Note (2026-05-07, RECON-1)';
const DEFAULT = 'Unsorted / filed';
const st = (s = 'PLANNED') => `**Status:** \`${s}\` (filed 2026-12-12)`;
const ROADMAP = [
  '# Roadmap', '', '## Active Development', '', '### ACT-ONE-1 — Active one', '', st('IN_PROGRESS'), '',
  '```', '## Archive', '```', '',
  '## Archive', '', 'Old things.', '', `## ${NOTE}`, '', 'History prose.', '',
  '### OLD-ONE-1 — Filed by hand', '', st('COMPLETE'), '', '## BUG-LAST-1', '', st(), '', '### BUG-LAST-2 — Last', '', st('PARKED'), '',
].join('\n');

function ws(text = ROADMAP) {
  const root = mkdtempSync(join(tmpdir(), 'sm-roadmap-phase-'));
  const featuresDir = join(root, 'docs', 'features');
  mkdirSync(featuresDir, { recursive: true });
  const roadmapPath = join(root, 'docs', 'ROADMAP.md');
  writeFileSync(roadmapPath, text);
  return { root, roadmapPath, featuresDir };
}
const text = (w) => readFileSync(w.roadmapPath, 'utf8');
const record = (w, c) => JSON.parse(readFileSync(join(w.featuresDir, c, 'feature.json'), 'utf8'));
const groups = (w) => Object.fromEntries(readNarrativeRoadmap(text(w)).sections.map((s) => [s.code, s.group]));
const cli = (w, ...a) => spawnSync(process.execPath, [BIN, 'roadmap', ...a, '--roadmap', w.roadmapPath, '--features', w.featuresDir], { encoding: 'utf8', cwd: w.root });
const snap = (w) => [text(w), ...readdirSync(w.featuresDir).sort().map((c) => readFileSync(join(w.featuresDir, c, 'feature.json'), 'utf8'))];

describe('compose roadmap file: phase placement', () => {
  test('no --phase: one default section is created at the end, once; never the last heading by accident', () => {
    const w = ws();
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-1', title: 'One' });
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-2', title: 'Two' });
    assert.equal(record(w, 'BUG-NEW-1').phase, DEFAULT);
    assert.equal(record(w, 'BUG-NEW-2').phase, DEFAULT);
    assert.ok(text(w).startsWith(ROADMAP), 'old bytes are a prefix');
    assert.equal(text(w).split('\n').filter((l) => l === `## ${DEFAULT}`).length, 1);
    assert.equal(groups(w)['BUG-LAST-2'], NOTE, 'existing entries are not moved');
  });
  test('a hand-filed `## ID` after the default section is an entry, not the end of it', () => {
    const w = ws(ROADMAP + `\n## ${DEFAULT}\n\n## BUG-HAND-1\n\n${st()}\n`);
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-1', title: 'One' });
    assert.equal(record(w, 'BUG-NEW-1').phase, DEFAULT);
    assert.match(text(w), /## BUG-HAND-1[\s\S]*### BUG-NEW-1 — One/);
  });
  test('--phase puts the entry at the end of that phase; a fenced heading is not a phase; other bytes are kept', () => {
    const w = ws();
    const r = cli(w, 'file', 'BUG-NEW-1', '--title', 'One', '--phase', 'Active Development');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(record(w, 'BUG-NEW-1').phase, 'Active Development');
    const at = text(w).indexOf('### BUG-NEW-1');
    assert.ok(at > text(w).indexOf('```\n\n') && at < text(w).lastIndexOf('## Archive'));
    const cut = ROADMAP.lastIndexOf('## Archive');
    assert.ok(text(w).startsWith(ROADMAP.slice(0, cut)) && text(w).endsWith(ROADMAP.slice(cut)));
  });
  test('an unknown phase, an entry id as phase, and a phase named twice refuse; nothing written', () => {
    for (const [body, phase, code] of [[ROADMAP, 'No Such Phase', 'unknown-phase'], [ROADMAP, 'BUG-LAST-1', 'bad-phase'],
      [ROADMAP + '\n## Archive\n', 'Archive', 'ambiguous-phase']]) {
      const w = ws(body);
      assert.throws(() => fileNarrativeEntry({ ...w, code: 'BUG-NEW-1', title: 'One', phase }), (e) => e.code === code, code);
      assert.equal(text(w), body);
      assert.deepEqual(readdirSync(w.featuresDir), []);
    }
  });
  test('--phase with no value refuses instead of using the default', () => {
    const w = ws();
    assert.equal(cli(w, 'file', 'BUG-NEW-1', '--title', 'One', '--phase', '--dry-run').status, 1);
    assert.equal(text(w), ROADMAP);
  });
});

describe('compose roadmap rephase', () => {
  const seeded = (body) => {
    const w = ws(body);
    for (const [c, status, phase] of [['ACT-ONE-1', 'IN_PROGRESS', 'Active Development'], ['OLD-ONE-1', 'COMPLETE', NOTE], ['BUG-LAST-1', 'PLANNED', NOTE], ['BUG-LAST-2', 'PARKED', NOTE]]) {
      mkdirSync(join(w.featuresDir, c));
      writeFileSync(join(w.featuresDir, c, 'feature.json'), JSON.stringify({ code: c, description: 'é', status, phase, updated: '2026-01-01', roadmap: { group: phase } }, null, 2) + '\n');
    }
    return w;
  };
  test('dry run is the default and writes nothing', () => {
    const w = seeded();
    const before = snap(w);
    const r = cli(w, 'rephase', '--from', NOTE);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would rephase 3 of 3/);
    assert.deepEqual(snap(w), before);
  });
  test('--write adds one heading and changes only phase and group; ids and statuses stay; a rerun changes nothing', () => {
    const w = seeded();
    assert.equal(cli(w, 'rephase', '--from', NOTE, '--write').status, 0);
    assert.equal(text(w).replace(`## ${DEFAULT}\n\n`, ''), ROADMAP);
    assert.deepEqual(groups(w), { 'ACT-ONE-1': 'Active Development', 'OLD-ONE-1': DEFAULT, 'BUG-LAST-1': DEFAULT, 'BUG-LAST-2': DEFAULT });
    assert.deepEqual(record(w, 'BUG-LAST-2'), { code: 'BUG-LAST-2', description: 'é', status: 'PARKED', phase: DEFAULT, updated: '2026-01-01', roadmap: { group: DEFAULT } });
    assert.equal(record(w, 'ACT-ONE-1').phase, 'Active Development');
    const once = snap(w);
    assert.equal(cli(w, 'rephase', '--from', NOTE, '--write').status, 0);
    assert.deepEqual(snap(w), once);
  });
  test('--start limits it to that entry and the ones after it', () => {
    const w = seeded();
    assert.equal(cli(w, 'rephase', '--from', NOTE, '--start', 'BUG-LAST-2', '--write').status, 0);
    assert.equal(record(w, 'BUG-LAST-1').phase, NOTE);
    assert.equal(record(w, 'BUG-LAST-2').phase, DEFAULT);
  });
  test('when a filing already created the default section, its heading moves up and stays single', () => {
    const w = seeded();
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-1', title: 'One' });
    const filed = text(w);
    assert.equal(cli(w, 'rephase', '--from', NOTE, '--write').status, 0);
    const strip = (t) => t.replace(`## ${DEFAULT}\n\n`, '');
    assert.equal(strip(text(w)), strip(filed));
    assert.equal(groups(w)['OLD-ONE-1'], DEFAULT);
    assert.equal(groups(w)['BUG-NEW-1'], DEFAULT);
  });
});
