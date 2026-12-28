/**
 * feature-writer.test.js — coverage for lib/feature-writer.js
 * (COMP-MCP-ROADMAP-WRITER T3).
 */
import './helpers/own-port.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  addRoadmapEntry,
  setFeatureStatus,
  roadmapDiff,
  linkFeatures,
} from '../lib/feature-writer.js';
import { readFeature, writeFeature } from '../lib/feature-json.js';
import { readEvents } from '../lib/feature-events.js';

function freshCwd() {
  const cwd = mkdtempSync(join(tmpdir(), 'feature-writer-'));
  // ROADMAP regen needs the docs/features dir to exist.
  mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
  return cwd;
}

function seedFeature(cwd, feature) {
  writeFeature(cwd, {
    created: '2026-05-02',
    updated: '2026-05-02',
    ...feature,
  });
}

// ---------------------------------------------------------------------------
// addRoadmapEntry
// ---------------------------------------------------------------------------

describe('addRoadmapEntry', () => {
  test('creates feature.json and regenerates ROADMAP.md', async () => {
    const cwd = freshCwd();
    const r = await addRoadmapEntry(cwd, {
      code: 'FOO-1',
      description: 'first feature',
      phase: 'Phase 0',
      complexity: 'S',
    });
    assert.equal(r.code, 'FOO-1');
    assert.equal(r.phase, 'Phase 0');

    const feature = readFeature(cwd, 'FOO-1');
    assert.equal(feature.status, 'PLANNED');
    assert.equal(feature.complexity, 'S');
    assert.equal(feature.phase, 'Phase 0');

    assert.ok(existsSync(join(cwd, 'ROADMAP.md')), 'ROADMAP.md regenerated');
    const roadmap = readFileSync(join(cwd, 'ROADMAP.md'), 'utf-8');
    assert.match(roadmap, /FOO-1/);
    assert.match(roadmap, /first feature/);
  });

  test('rejects duplicate code', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'BAR-1', description: 'x', phase: 'P' });
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'BAR-1', description: 'y', phase: 'P' }),
      /already exists/
    );
  });

  test('rejects invalid code format', async () => {
    const cwd = freshCwd();
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'lowercase-1', description: 'x', phase: 'P' }),
      /invalid feature code/
    );
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: '-LEADING-DASH', description: 'x', phase: 'P' }),
      /invalid feature code/
    );
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'TRAILING-', description: 'x', phase: 'P' }),
      /invalid feature code/
    );
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: '', description: 'x', phase: 'P' }),
      /invalid feature code/
    );
  });

  test('rejects missing required fields', async () => {
    const cwd = freshCwd();
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'ABC-1', phase: 'P' }),
      /description is required/
    );
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'ABC-1', description: 'x' }),
      /phase is required/
    );
  });

  test('rejects bad complexity', async () => {
    const cwd = freshCwd();
    await assert.rejects(
      () => addRoadmapEntry(cwd, { code: 'X-1', description: 'd', phase: 'P', complexity: 'huge' }),
      /invalid complexity/
    );
  });

  test('appends an event', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'EVT-1', description: 'd', phase: 'P' });
    const events = readEvents(cwd, { tool: 'add_roadmap_entry' });
    assert.equal(events.length, 1);
    assert.equal(events[0].code, 'EVT-1');
    assert.equal(events[0].phase, 'P');
  });

  test('idempotency key prevents double-mutation', async () => {
    const cwd = freshCwd();
    const r1 = await addRoadmapEntry(cwd, {
      code: 'IDM-1', description: 'd', phase: 'P',
      idempotency_key: 'add-IDM-1-once',
    });
    const r2 = await addRoadmapEntry(cwd, {
      code: 'IDM-1', description: 'd', phase: 'P',
      idempotency_key: 'add-IDM-1-once',
    });
    assert.deepEqual(r1, r2, 'replay returns cached result');

    // Only one event despite two calls.
    const events = readEvents(cwd, { tool: 'add_roadmap_entry', code: 'IDM-1' });
    assert.equal(events.length, 1);
  });

  test('omitted position defaults to max+1 in same phase', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'POS-1', description: 'a', phase: 'P1' });
    await addRoadmapEntry(cwd, { code: 'POS-2', description: 'b', phase: 'P1' });
    await addRoadmapEntry(cwd, { code: 'POS-3', description: 'c', phase: 'P2' });
    assert.equal(readFeature(cwd, 'POS-1').position, 1);
    assert.equal(readFeature(cwd, 'POS-2').position, 2);
    assert.equal(readFeature(cwd, 'POS-3').position, 1, 'new phase starts at 1');
  });

  test('explicit position is preserved and does not shift the next default', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'POSE-1', description: 'a', phase: 'P', position: 10 });
    await addRoadmapEntry(cwd, { code: 'POSE-2', description: 'b', phase: 'P' });
    assert.equal(readFeature(cwd, 'POSE-1').position, 10);
    assert.equal(readFeature(cwd, 'POSE-2').position, 11, 'default = max+1');
  });

  test('audit append failure does not roll back the mutation', async () => {
    const cwd = freshCwd();
    // Make the events file unwritable: replace it with a directory of the
    // same name. appendFileSync will throw EISDIR, but the mutation should
    // commit anyway.
    const eventsDir = join(cwd, '.compose', 'data');
    mkdirSync(eventsDir, { recursive: true });
    mkdirSync(join(eventsDir, 'feature-events.jsonl'), { recursive: true });

    const r = await addRoadmapEntry(cwd, { code: 'AUDIT-1', description: 'd', phase: 'P' });
    assert.equal(r.code, 'AUDIT-1');
    assert.ok(readFeature(cwd, 'AUDIT-1'), 'feature.json should still be written');
  });

  test('writeRoadmap failure surfaces ROADMAP_PARTIAL_WRITE with err.cause', async () => {
    const cwd = freshCwd();
    // Sabotage writeRoadmap: make ROADMAP.md a directory so writeFileSync throws EISDIR.
    mkdirSync(join(cwd, 'ROADMAP.md'));

    await assert.rejects(
      addRoadmapEntry(cwd, { code: 'PART-1', description: 'd', phase: 'P' }),
      err => {
        assert.equal(err.code, 'ROADMAP_PARTIAL_WRITE');
        assert.match(err.message, /PART-1/);
        assert.match(err.message, /compose roadmap generate/);
        assert.ok(err.cause, 'err.cause should carry the underlying writeRoadmap error');
        assert.ok(err.cause instanceof Error, 'err.cause should be an Error');
        assert.match(err.cause.message, /EISDIR|directory/i);
        return true;
      },
    );

    // feature.json was committed before the failure — caller can recover.
    const f = readFeature(cwd, 'PART-1');
    assert.ok(f, 'feature.json should be committed despite the partial write');
    assert.equal(f.code, 'PART-1');
  });

  test('persists optional fields', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, {
      code: 'OPT-1',
      description: 'd',
      phase: 'P',
      position: 7,
      parent: 'PARENT-1',
      tags: ['mcp', 'writer'],
    });
    const f = readFeature(cwd, 'OPT-1');
    assert.equal(f.position, 7);
    assert.equal(f.parent, 'PARENT-1');
    assert.deepEqual(f.tags, ['mcp', 'writer']);
  });
});

// ---------------------------------------------------------------------------
// setFeatureStatus
// ---------------------------------------------------------------------------

describe('setFeatureStatus', () => {
  test('valid transition flips status, regenerates ROADMAP, appends event', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'STAT-1', description: 'x', phase: 'P', status: 'PLANNED' });

    const r = await setFeatureStatus(cwd, { code: 'STAT-1', status: 'IN_PROGRESS' });
    assert.equal(r.from, 'PLANNED');
    assert.equal(r.to, 'IN_PROGRESS');

    const feature = readFeature(cwd, 'STAT-1');
    assert.equal(feature.status, 'IN_PROGRESS');

    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'STAT-1' });
    assert.equal(events.length, 1);
    assert.equal(events[0].from, 'PLANNED');
    assert.equal(events[0].to, 'IN_PROGRESS');
  });

  test('invalid transition rejects', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'BAD-1', description: 'x', phase: 'P', status: 'PLANNED' });
    await assert.rejects(
      () => setFeatureStatus(cwd, { code: 'BAD-1', status: 'PARTIAL' }),
      /invalid transition/
    );
  });

  test('COMPLETE is refused unconditionally — force, derived, any source status (COMP-COMPLETION-GATE AC-9)', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'GATE-9', description: 'x', phase: 'P', status: 'IN_PROGRESS' });
    for (const extra of [{}, { force: true }, { derived: true }, { force: true, derived: true }]) {
      await assert.rejects(
        () => setFeatureStatus(cwd, { code: 'GATE-9', status: 'COMPLETE', ...extra }),
        (e) => e.code === 'COMPLETE_VIA_GATE_ONLY' && /completion gate/.test(e.message),
        `refused with ${JSON.stringify(extra)}`,
      );
    }
    assert.equal(readFeature(cwd, 'GATE-9').status, 'IN_PROGRESS', 'nothing written');
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'GATE-9' });
    assert.equal(events.length, 0, 'no audit row for a refusal');
  });

  test('COMPLETE -> SUPERSEDED requires force', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'SUP-1', description: 'x', phase: 'P', status: 'COMPLETE' });
    await assert.rejects(
      () => setFeatureStatus(cwd, { code: 'SUP-1', status: 'SUPERSEDED' }),
      /invalid transition/
    );
    const r = await setFeatureStatus(cwd, { code: 'SUP-1', status: 'SUPERSEDED', force: true });
    assert.equal(r.to, 'SUPERSEDED');
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'SUP-1' });
    assert.equal(events[0].forced, true);
  });

  test('force flag bypasses transition policy and records it', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'FRC-1', description: 'x', phase: 'P', status: 'COMPLETE' });
    const r = await setFeatureStatus(cwd, { code: 'FRC-1', status: 'PLANNED', force: true });
    assert.equal(r.to, 'PLANNED');
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'FRC-1' });
    assert.equal(events[0].forced, true);
  });

  test('reason and commit_sha are persisted in event', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'REA-1', description: 'x', phase: 'P', status: 'IN_PROGRESS' });
    await setFeatureStatus(cwd, {
      code: 'REA-1',
      status: 'PARTIAL',
      reason: 'shipped in commit abc',
      commit_sha: 'abc1234',
    });
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'REA-1' });
    assert.equal(events[0].reason, 'shipped in commit abc');
    assert.equal(events[0].commit_sha, 'abc1234');
    const feature = readFeature(cwd, 'REA-1');
    assert.equal(feature.commit_sha, 'abc1234');
  });

  test('same-status flip returns noop, no event', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'NOO-1', description: 'x', phase: 'P', status: 'PLANNED' });
    const r = await setFeatureStatus(cwd, { code: 'NOO-1', status: 'PLANNED' });
    assert.equal(r.noop, true);
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'NOO-1' });
    assert.equal(events.length, 0);
  });

  test('missing feature rejects', async () => {
    const cwd = freshCwd();
    await assert.rejects(
      () => setFeatureStatus(cwd, { code: 'GHOST-1', status: 'IN_PROGRESS' }),
      /not found/
    );
  });

  test('invalid status rejects', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'BST-1', description: 'x', phase: 'P', status: 'PLANNED' });
    await assert.rejects(
      () => setFeatureStatus(cwd, { code: 'BST-1', status: 'WHATEVER' }),
      /invalid status/
    );
  });

  test('idempotency key prevents double-mutation', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'IDS-1', description: 'x', phase: 'P', status: 'PLANNED' });
    const r1 = await setFeatureStatus(cwd, {
      code: 'IDS-1', status: 'IN_PROGRESS', idempotency_key: 'flip-IDS-1',
    });
    const r2 = await setFeatureStatus(cwd, {
      code: 'IDS-1', status: 'IN_PROGRESS', idempotency_key: 'flip-IDS-1',
    });
    assert.deepEqual(r1, r2);
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'IDS-1' });
    assert.equal(events.length, 1);
  });

  test('writeRoadmap failure surfaces ROADMAP_PARTIAL_WRITE with err.cause', async () => {
    const cwd = freshCwd();
    seedFeature(cwd, { code: 'PART-2', description: 'x', phase: 'P', status: 'PLANNED' });
    // Sabotage writeRoadmap mid-flight: ROADMAP.md becomes a directory.
    mkdirSync(join(cwd, 'ROADMAP.md'));

    await assert.rejects(
      setFeatureStatus(cwd, { code: 'PART-2', status: 'IN_PROGRESS' }),
      err => {
        assert.equal(err.code, 'ROADMAP_PARTIAL_WRITE');
        assert.match(err.message, /PART-2/);
        assert.match(err.message, /PLANNED → IN_PROGRESS/);
        assert.match(err.message, /compose roadmap generate/);
        assert.ok(err.cause instanceof Error, 'err.cause should be an Error');
        assert.match(err.cause.message, /EISDIR|directory/i);
        return true;
      },
    );

    // feature.json was updated before the failure — caller can recover.
    const f = readFeature(cwd, 'PART-2');
    assert.equal(f.status, 'IN_PROGRESS', 'status flip should be committed despite the partial write');

    // Audit was NOT appended (event log writes happen after writeRoadmap succeeds).
    const events = readEvents(cwd, { tool: 'set_feature_status', code: 'PART-2' });
    assert.equal(events.length, 0, 'audit should not be appended on partial write');
  });
});

// ---------------------------------------------------------------------------
// roadmapDiff
// ---------------------------------------------------------------------------

describe('roadmapDiff', () => {
  test('returns added and status_changed within window', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'DIFF-1', description: 'a', phase: 'P' });
    await addRoadmapEntry(cwd, { code: 'DIFF-2', description: 'b', phase: 'P' });
    await setFeatureStatus(cwd, { code: 'DIFF-1', status: 'IN_PROGRESS' });

    const r = roadmapDiff(cwd, { since: '24h' });
    assert.deepEqual(r.added, ['DIFF-1', 'DIFF-2']);
    assert.equal(r.status_changed.length, 1);
    assert.deepEqual(r.status_changed[0], { code: 'DIFF-1', from: 'PLANNED', to: 'IN_PROGRESS' });
    assert.equal(r.events.length, 3);
  });

  test('filters by feature_code', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'FLT-1', description: 'a', phase: 'P' });
    await addRoadmapEntry(cwd, { code: 'FLT-2', description: 'b', phase: 'P' });
    const r = roadmapDiff(cwd, { feature_code: 'FLT-1' });
    assert.equal(r.added.length, 1);
    assert.equal(r.added[0], 'FLT-1');
  });

  test('filters by tool', async () => {
    const cwd = freshCwd();
    await addRoadmapEntry(cwd, { code: 'TOOLF-1', description: 'a', phase: 'P' });
    await setFeatureStatus(cwd, { code: 'TOOLF-1', status: 'IN_PROGRESS' });
    const r = roadmapDiff(cwd, { tool: 'set_feature_status' });
    assert.equal(r.added.length, 0);
    assert.equal(r.status_changed.length, 1);
    assert.equal(r.events.length, 1);
  });

  test('returns empty when no events match', () => {
    const cwd = freshCwd();
    const r = roadmapDiff(cwd, { since: '24h' });
    assert.deepEqual(r, { events: [], added: [], status_changed: [] });
  });
});

describe('write-time roundtrip guard', () => {
  test('addRoadmapEntry still succeeds on a normal (convergent) mutation', async () => {
    const cwd = freshCwd();
    const r = await addRoadmapEntry(cwd, { code: 'FOO-1', description: 'x', phase: 'Phase 0' });
    assert.equal(r.code, 'FOO-1');
    assert.ok(existsSync(join(cwd, 'ROADMAP.md')));
    const { checkRoundtrip } = await import('../lib/roadmap-roundtrip.js');
    const { listFeatures } = await import('../lib/feature-json.js');
    const text = readFileSync(join(cwd, 'ROADMAP.md'), 'utf-8');
    const rt = checkRoundtrip(text, listFeatures(cwd), { now: '0000-00-00' });
    assert.equal(rt.fixedPoint, true);
    assert.equal(rt.lossless, true);
  });

  test('guard result is exposed on the return value', async () => {
    const cwd = freshCwd();
    const r = await addRoadmapEntry(cwd, { code: 'FOO-2', description: 'y', phase: 'Phase 0' });
    assert.equal(r.roundtrip.fixedPoint, true);
  });
});


describe('Forgejo provider registration', () => {
  test('create preserves promotion provenance on disk', async () => {
    const cwd = freshCwd();
    const promoted_from = { provider: 'forgejo', repo: 'owner/repo', issue: 7 };
    await addRoadmapEntry(cwd, { code: 'PROMO-1', description: 'promoted', phase: 'P', promoted_from });
    assert.deepEqual(readFeature(cwd, 'PROMO-1').promoted_from, promoted_from);
  });

  for (const provider of ['github', 'forgejo']) {
    test(`${provider}: persists fields, dedupes by identity, force replaces only the target`, async () => {
      const cwd = freshCwd();
      seedFeature(cwd, { code: 'EXT-1', description: 'external', status: 'PLANNED', phase: 'P' });
      const args = { from_code: 'EXT-1', kind: 'external', provider, repo: 'owner/repo', issue: 7,
        push: true, derive_expect: true, expect_labels: ['tracked'], note: 'accepted' };
      await linkFeatures(cwd, args);
      assert.deepEqual(readFeature(cwd, 'EXT-1').links[0], {
        kind: 'external', provider, repo: 'owner/repo', issue: 7,
        push: true, derive_expect: true, expect_labels: ['tracked'], note: 'accepted',
      });
      assert.equal((await linkFeatures(cwd, { ...args, derive_expect: false })).noop, true);
      await linkFeatures(cwd, { ...args, issue: 8 });
      await linkFeatures(cwd, { ...args, repo: 'other/repo' });
      await linkFeatures(cwd, { ...args, provider: provider === 'github' ? 'forgejo' : 'github' });
      const before = readFeature(cwd, 'EXT-1').links;
      assert.equal(before.length, 4);
      await linkFeatures(cwd, { ...args, force: true, derive_expect: false, expect: 'closed', expect_labels: [] });
      const after = readFeature(cwd, 'EXT-1').links;
      assert.equal(after.length, 4);
      assert.equal(after[0].derive_expect, false);
      assert.equal(after[0].expect, 'closed');
      assert.deepEqual(after[0].expect_labels, []);
      assert.deepEqual(after.slice(1), before.slice(1));
    });

    test(`${provider}: rejects malformed fields before writing`, async () => {
      const cwd = freshCwd();
      seedFeature(cwd, { code: 'EXT-1', description: 'external', status: 'PLANNED', phase: 'P' });
      const args = { from_code: 'EXT-1', kind: 'external', provider, repo: 'owner/repo', issue: 7 };
      for (const bad of [
        { repo: '' }, { repo: 'owner' }, { repo: 'ow#ner/repo' }, { repo: 'o/r/x' },
        { issue: undefined }, { issue: 0 }, { issue: -1 }, { issue: 1.5 }, { issue: '7' },
        { expect: 'COMPLETE' }, { push: 'true' }, { expect_labels: 'done' },
        { expect_labels: [''] }, { expect_labels: [5] },
        { derive_expect: 'true' }, { derive_expect: 1 }, { derive_expect: null },
      ]) {
        await assert.rejects(() => linkFeatures(cwd, { ...args, ...bad }), /feature-writer:/);
      }
      assert.equal(readFeature(cwd, 'EXT-1').links, undefined);
    });
  }

  for (const provider of ['local', 'url', 'jira', 'linear', 'notion', 'obsidian']) {
    test(`${provider}: rejects derive_expect, including false`, async () => {
      const cwd = freshCwd();
      const target = provider === 'local' ? { repo: 'compose', to_code: 'EXT-2' } : { url: 'https://example.com' };
      for (const derive_expect of [true, false, null, 'true']) {
        await assert.rejects(() => linkFeatures(cwd, {
          from_code: 'EXT-1', kind: 'external', provider, ...target, derive_expect,
        }), /derive_expect.*github\/forgejo/);
      }
    });
  }
});
