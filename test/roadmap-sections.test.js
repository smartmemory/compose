/**
 * roadmap-sections.test.js — COMP-ROADMAP-BLOCKS-1 section-mode parse,
 * dry-run convert, and the get_roadmap fallback. No network.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { parseRoadmapSections } from '../lib/roadmap-sections.js';
import { convertDryRun } from '../lib/roadmap-convert.js';
import { getRoadmap } from '../lib/get-roadmap.js';

const FIXTURE = `# Roadmap

## Group One

### AAA-1 — complete one
**Status:** COMPLETE. **Initiative:** INIT-A. **Lane:** after demo

### AAA-2 — planned two
**Status:** PLANNED
**Blocks:** AAA-1

### AAA-3: in progress
**Status:** IN_PROGRESS

### AAA-4 - partial
**Status:** PARTIAL (1a done)

### AAA-5 — superseded
**Status:** SUPERSEDED by AAA-9

### AAA-6 — parked
**Status:** PARKED

### AAA-7 — killed
**Status:** KILLED (2026-06-15)

### AAA-8 — blocked
**Status:** BLOCKED

### AAA-9 — open maps to planned
**Status:** OPEN

### AAA-10 — split maps to superseded
**Status:** SPLIT

## Group Two

## BBB-1
**Status:** PLANNED. **Lane:** later

### AAA-2 — duplicate of planned two
**Status:** PLANNED

### CCC-1 — no status here
Just prose.

### CCC-2 — odd status
**Status:** WIBBLE

### Not an id heading
**Status:** PLANNED

### lower-1b — carved id
**Status:** PLANNED

\`\`\`
### FENCE-1 — inside a fence
**Status:** PLANNED
\`\`\`
`;

describe('parseRoadmapSections', () => {
  const warns = [];
  const r = parseRoadmapSections(FIXTURE, { warn: (m) => warns.push(m) });
  const by = Object.fromEntries(r.entries.map((e) => [e.code, e]));

  test('every status token parses; OPEN/SPLIT mapped', () => {
    assert.equal(by['AAA-1'].status, 'COMPLETE');
    assert.equal(by['AAA-2'].status, 'PLANNED');
    assert.equal(by['AAA-3'].status, 'IN_PROGRESS');
    assert.equal(by['AAA-4'].status, 'PARTIAL');
    assert.equal(by['AAA-5'].status, 'SUPERSEDED');
    assert.equal(by['AAA-6'].status, 'PARKED');
    assert.equal(by['AAA-7'].status, 'KILLED');
    assert.equal(by['AAA-8'].status, 'BLOCKED');
    assert.equal(by['AAA-9'].status, 'PLANNED');
    assert.equal(by['AAA-10'].status, 'SUPERSEDED');
    assert.equal(r.entries.length, 11);
  });

  test('one WARNING per alias kind', () => {
    assert.equal(warns.length, 2);
    assert.match(warns[0], /OPEN mapped to PLANNED/);
    assert.match(warns[1], /SPLIT mapped to SUPERSEDED/);
  });

  test('record shape: title, phaseId, position, initiative, lane, blocks, line', () => {
    assert.equal(by['AAA-1'].description, 'complete one');
    assert.equal(by['AAA-1'].phaseId, 'Group One');
    assert.equal(by['AAA-1'].initiative, 'INIT-A');
    assert.equal(by['AAA-1'].lane, 'after demo');
    assert.equal(by['AAA-2'].blocks, 'AAA-1');
    assert.equal(by['BBB-1'].phaseId, 'Group Two');
    assert.equal(by['BBB-1'].lane, 'later');
    assert.equal(by['AAA-1'].position, 0);
    assert.equal(FIXTURE.split('\n')[by['AAA-1'].line - 1], '### AAA-1 — complete one');
  });

  test('rejects carry line and reason; nothing is guessed', () => {
    const reasons = Object.fromEntries(r.rejects.map((x) => [x.heading.split(/[\s—:]/)[0], x.reason]));
    assert.equal(reasons['AAA-2'], 'duplicate-id');
    assert.equal(reasons['CCC-1'], 'no-status-line');
    assert.equal(reasons['CCC-2'], 'unknown-status');
    assert.equal(reasons['Not'], 'heading-not-id');
    assert.equal(reasons['lower-1b'], 'heading-not-id');
    assert.ok(r.rejects.every((x) => Number.isInteger(x.line) && x.line > 0));
    assert.equal(by['FENCE-1'], undefined);
    assert.equal(r.rejects.length, 5);
  });
});

describe('convertDryRun', () => {
  test('counts, rejects table, and no file changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rs-conv-'));
    const p = join(dir, 'ROADMAP.md');
    writeFileSync(p, FIXTURE);
    const { json, report } = convertDryRun(p);
    assert.equal(json.parsed, 11);
    assert.equal(json.rejected, 5);
    assert.equal(json.byReason['duplicate-id'], 1);
    assert.match(report, /Parsed: 11  Rejected: 5/);
    assert.match(report, /## Duplicate ids/);
    assert.match(report, /most common shapes/);
    assert.equal(readFileSync(p, 'utf8'), FIXTURE);
  });
});

describe('get_roadmap', () => {
  function ws(markdown) {
    const cwd = mkdtempSync(join(tmpdir(), 'rs-get-'));
    mkdirSync(join(cwd, '.compose'), { recursive: true });
    mkdirSync(join(cwd, 'docs'), { recursive: true });
    writeFileSync(join(cwd, '.compose', 'compose.json'), JSON.stringify({ roadmap: { narrative: true } }));
    writeFileSync(join(cwd, 'ROADMAP.md'), markdown);
    writeFileSync(join(cwd, 'docs', 'ROADMAP.md'), markdown);
    return cwd;
  }

  test('section-style narrative roadmap reads its entries', () => {
    const out = getRoadmap(ws(FIXTURE), { check_drift: false });
    assert.equal(out.parseMode, 'sections');
    assert.equal(out.rejectsTotal, 5);
    assert.equal(out.summary.complete, 1);
    assert.equal(out.summary.killed, 1);
    assert.equal(out.summary.blocked, 1);
    assert.equal(out.blocked[0].code, 'AAA-8');
  });

  test('table-format narrative roadmap is unchanged (no sections mode, no killed key)', () => {
    const table = `# R\n\n## Phase 0: Bootstrap\n\n| Feature | Description | Status |\n|---|---|---|\n| HAND-1 | curated | COMPLETE |\n| HAND-2 | next | PLANNED |\n`;
    const out = getRoadmap(ws(table), { check_drift: false });
    assert.equal(out.parseMode, undefined);
    assert.equal(out.rejectsTotal, undefined);
    assert.equal('killed' in out.summary, false);
    assert.equal(out.summary.complete, 1);
    assert.equal(out.summary.planned, 1);
  });
});
