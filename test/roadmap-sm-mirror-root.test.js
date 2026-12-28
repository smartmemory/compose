/**
 * roadmap-sm-mirror-root.test.js — COMP-ROADMAP-SM-MIRROR-FU-1
 * The mirror root follows the roadmap path, not the cwd. Real CLI runs against temp trees.
 * Run: node --test test/roadmap-sm-mirror-root.test.js
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readOutbox } from '../lib/records-sm-mirror.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');
let base, real, scratch, foreign;

function layout(root, mirror) {
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'ws', smartmemory: mirror ? { enabled: true, records_mirror: true, baseUrl: 'http://127.0.0.1:1', apiKeyEnv: 'X_NO_KEY' } : { enabled: false } }));
  const docs = join(root, 'smart-memory-docs', 'docs');
  mkdirSync(join(docs, 'features'), { recursive: true });
  writeFileSync(join(docs, 'ROADMAP.md'), '# Roadmap\n');
  return { roadmap: join(docs, 'ROADMAP.md'), features: join(docs, 'features'), outbox: join(root, '.compose', 'data') };
}
const run = (cwd, roadmap, features, args) => spawnSync(process.execPath, [BIN, 'roadmap', ...args, '--roadmap', roadmap, '--features', features], { cwd, encoding: 'utf8' });

describe('mirror root follows the roadmap path', () => {
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'mirror-root-')));
    foreign = join(base, 'elsewhere'); mkdirSync(foreign);
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  test('a run from a foreign cwd queues to the real-shaped root', () => {
    real = join(base, 'SmartMemory');
    const l = layout(real, true);
    const r = run(foreign, l.roadmap, l.features, ['file', 'BUG-Z-1', '--title', 'Z', '--priority', 'P2']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(readOutbox(l.outbox).filter((e) => e.code === 'BUG-Z-1').length, 1);
    const s = run(foreign, l.roadmap, l.features, ['set-status', 'BUG-Z-1', 'IN_PROGRESS']);
    assert.equal(s.status, 0, s.stderr);
    assert.equal(readOutbox(l.outbox).filter((e) => e.code === 'BUG-Z-1').length, 2);
  });

  test('a scratch tree outside any mirror root queues nothing, even with the cwd inside a mirror root', () => {
    real = join(base, 'SmartMemory');
    const l = layout(real, true);
    scratch = join(base, 'scratch');
    const sc = layout(scratch, false);
    const r = run(real, sc.roadmap, sc.features, ['file', 'BUG-S-1', '--title', 'S', '--priority', 'P2']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(readOutbox(l.outbox), []);
    assert.deepEqual(readOutbox(sc.outbox), []);
  });

  test('mirror-backfill uses the roadmap path root', () => {
    real = join(base, 'SmartMemory');
    const l = layout(real, true);
    run(foreign, l.roadmap, l.features, ['file', 'BUG-B-1', '--title', 'B', '--priority', 'P2']);
    writeFileSync(join(l.outbox, 'records-sm-outbox.jsonl'), '');
    const r = run(foreign, l.roadmap, l.features, ['mirror-backfill']);
    assert.match(r.stdout, /1 queued/, r.stdout + r.stderr);
  });
});
