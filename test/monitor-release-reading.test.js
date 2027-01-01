// T03. Version labels help locate roadmap groups but cannot prove package contents.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { releaseLabel, versionTags } from '../lib/release-label.js';
import { changeState, includesVersion, readPackages, roadmapGroups, versionOptions } from '../src/overview/monitor/releaseReading.js';

test('whole labels give major, minor and exact choices without guessing patches or combining prereleases', () => {
  const tags = ['2.10.7', 'v2.1', '2.1.x', '2.1.0-beta.3', '2.x', 'v2.1', '0.8.5+rc', '3.0.0'];
  assert.deepEqual(versionTags([...tags, '2', '2026-12-12', '2.1.0.8', '1.2r', '0.02.0', '9.0!', '2.1.', 'test', 'CORE-v3.2', 'v2.1 docs', null, 6, {}]), [...new Set(tags)]);
  const versions = tags.map(version => ({ version }));
  assert.deepEqual(versionOptions([], [{ versions }]), ['3.x', '3.0.x', '3.0.0', '2.x', '2.10.x', '2.10.7', '2.1.x', '2.1.0-beta.3', '0.x', '0.8.x', '0.8.5+rc']);
  assert.equal(includesVersion(releaseLabel('2.1.0-beta.3'), '2.1.0'), false);
  assert.equal(includesVersion(releaseLabel('2.1'), '2.1.0'), false);
  assert.equal(includesVersion(releaseLabel('2.10.7'), '2.1.x'), false);
  assert.equal(includesVersion(releaseLabel('v2.1.8'), '2.1.x'), true);
  assert.equal(includesVersion(null, ''), true);
  assert.equal(includesVersion(null, '3.x'), false);
});

test('only version tags leave the record, with a stable revision until the actual file changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'test-release-reader-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'docs/features/COST-21');
  mkdirSync(path, { recursive: true });
  const file = join(path, 'feature.json');
  const write = tags => writeFileSync(file, JSON.stringify({ code: 'COST-21', status: 'PLANNED', description: 'See 2.1 instructions', tags }));
  write(['v2.1', 'ux', 'internal label', '2.0.2']);
  const bytes = readFileSync(file);
  const before = capture(root).data;
  assert.deepEqual(before.features[0].versionTags, ['v2.1', '2.0.2']);
  assert.equal(before.features[0].tags, undefined);
  assert.equal(capture(root).data.revision, before.revision);
  assert.deepEqual(readFileSync(file), bytes);
  write(['something else']);
  const after = capture(root).data;
  assert.notEqual(after.revision, before.revision);
  assert.deepEqual(roadmapGroups(after), []);
});

test('separate registered scopes even for the same codes and versions, and group direct children once', () => {
  const feature = (project, code, title, extra) => ({
    id: project + ':' + code, product: project, project, title, status: 'PLANNED', itemLevel: 'feature', ...extra,
  });
  const a = (code, fields = {}, title = code) => feature('atlas', code, title, fields);
  const portfolio = { products: [{ id: 'atlas', name: 'Atlas Research' }, { id: 'beta', name: 'Beta' }] };
  const features = [
    a('FIRST', { itemParent: 'atlas:REL', versionTags: ['v2.1', '2.1.x'] }, '[Search](plan.md)'),
    a('REL', { itemLevel: 'initiative', versionTags: ['v2.1'] }, 'Atlas Research 2.1 · Essentials'),
    a('NEXT', { itemParent: 'atlas:REL', status: 'PLANNED', shown: 'FAILED' }),
    feature('beta', 'FIRST', 'Second scope', { versionTags: ['2.1'] }),
    feature('beta', 'OTHER', 'Outside group', { itemParent: 'atlas:REL' }),
    a('NESTED', { itemParent: 'atlas:FIRST' }),
    a('HIDDEN', { itemLevel: 'initiative' }, 'Upgrade to 2.0.2'),
    a('CHILD', { itemParent: 'atlas:HIDDEN' }),
    a('FUTURE-2.1', { sourceVersion: '2.1', targetRelease: '2.1' }, 'Release 2.1'),
    a('BAD', { invalidRecord: true, versionTags: ['v2.1'] }),
  ];
  const [atlas, beta, extra] = roadmapGroups({ features, portfolio });
  assert.equal(extra, undefined);
  assert.deepEqual(atlas.rows.map(r => r.title), ['Search', 'NEXT']);
  assert.equal(atlas.rows[1].word, 'Failed');
  assert.deepEqual(beta.rows.map(r => r.title), ['Second scope']);
  const [reversed] = roadmapGroups({ features: [...features].reverse(), portfolio });
  assert.deepEqual(reversed.rows.map(r => r.title).sort(), ['NEXT', 'Search']);
  assert.deepEqual(versionOptions([atlas, beta], []), ['2.x', '2.1.x']);
  assert.equal(changeState({ status: 'COMPLETE', ownerSays: { status: 'BLOCKED' } }).word, 'Blocked');
  assert.equal(changeState({ status: 'COMPLETE', invalidRecord: true }).word, 'Check source');
});

test('an unreadable or different workspace cannot turn into zero packages', () => {
  const data = { workspaceId: 'project', packages: [] };
  assert.deepEqual(readPackages(data, 'project'), []);
  assert.equal(readPackages(data, 'other'), null);
  for (const value of [null, {}, { ...data, packages: [{ more: -1, versions: [] }] },
    { ...data, packages: [{ more: 0, versions: [{ id: 'A', fingerprint: 8, steps: [] }] }] },
    { ...data, packages: [{ more: 0, versions: [{}] }] }]) assert.equal(readPackages(value, 'project'), null);
});
