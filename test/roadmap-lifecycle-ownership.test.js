import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertNarrative } from '../lib/roadmap-narrative-convert.js';
import { runArchive } from '../lib/roadmap-archive.js';
import { setNarrativeStatus, fileNarrativeEntry } from '../lib/roadmap-narrative-write.js';
import { writeFeature } from '../lib/feature-json.js';

const text = (path) => readFileSync(path, 'utf8');
const write = (path, data) => writeFileSync(path, JSON.stringify(data));
const section = (code, status = 'PLANNED', body = '') =>
  '### ' + code + ' — Work on ' + code + '\n**Status:** ' + status + '\n' + body + '\n';
function workspace(t, source) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_lifecycle_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const featuresDir = join(root, 'docs/features'),
    archiveDir = join(root, 'docs/archive'),
    roadmapPath = join(root, 'docs/ROADMAP.md');
  for (const path of [featuresDir, archiveDir, join(root, '.compose')]) mkdirSync(path, { recursive: true });
  write(join(root, '.compose/compose.json'), { paths: { roadmap: 'docs/ROADMAP.md' } });
  write(join(root, '.compose/roadmap.json'), {
    workspaces: [{ id: 'engine', links: ['CHILD-1', 'CHILD-2'] }],
    integrationItems: ['APP-1', 'APP-2', 'APP-3', 'APP-4'],
  });
  writeFileSync(roadmapPath, source);
  function record(code, status = 'PLANNED') {
    mkdirSync(join(featuresDir, code), { recursive: true });
    const path = join(featuresDir, code, 'feature.json');
    write(path, { code, status, description: code });
    return path;
  }
  return { root, featuresDir, roadmapPath, archiveDir, date: '2026-12-20', docsSha: 'abc', record };
}

test('conversion previews and applies only declared integration work, including sync and descriptions', (t) => {
  const w = workspace(
    t,
    section('APP-1') +
      section('CHILD-1', 'COMPLETE') +
      section('CHILD-2') +
      section('OTHER-1') +
      section('APP-2', 'COMPLETE'),
  );
  const child = w.record('CHILD-1'),
    before = text(child),
    local = w.record('APP-2');
  const preview = convertNarrative({ ...w, fillDescriptions: true });
  assert.deepEqual(
    preview.written.map((row) => row.code),
    ['APP-2', 'APP-1', 'APP-1'],
  );
  assert.deepEqual(
    preview.held.map((row) => row.code),
    ['CHILD-1', 'CHILD-2', 'OTHER-1'],
  );
  assert.match(preview.held[0].reason, /engine/);
  const applied = convertNarrative({ ...w, fillDescriptions: true, write: true });
  assert.deepEqual(applied.held, preview.held);
  assert.deepEqual(
    applied.written.map(({ sha256, ...row }) => row),
    preview.written,
  );
  assert.deepEqual(applied.filled, preview.filled);
  for (const receipt of applied.written)
    assert.equal(receipt.sha256, createHash('sha256').update(readFileSync(receipt.path)).digest('hex'));
  assert.equal(text(child), before);
  assert.equal(JSON.parse(text(local)).status, 'COMPLETE');
  assert.equal(JSON.parse(text(local)).description, 'Work on APP-2');
  assert.equal(existsSync(join(w.featuresDir, 'APP-1/notes.md')), true);
  for (const code of ['CHILD-2', 'OTHER-1']) assert.equal(existsSync(join(w.featuresDir, code)), false);
  assert.equal(convertNarrative({ ...w, write: true }).written.length, 0);
});

test('archive preserves held closed children, their parents, embedded list records and unassigned pointers', (t) => {
  const retained =
    section('APP-2', 'COMPLETE') +
    section('CHILD-1', 'COMPLETE', '**Parent:** APP-2') +
    section('APP-3', 'KILLED', '0. **CHILD-2** `PLANNED` — See child') +
    section(
      'OTHER-1',
      'COMPLETE (2026-03-01). Full deep-dive moved to [archive](archive/ROADMAP_ARCHIVE_OLD.md#other-1).',
    );
  const w = workspace(t, section('APP-1', 'COMPLETE') + retained);
  const preview = runArchive({ ...w, dryRun: true });
  assert.equal(preview.summary.moved, 1);
  assert.equal(preview.summary.stubsRemoved, 0);
  assert.deepEqual(
    preview.summary.held.map((x) => x.code),
    ['CHILD-1', 'APP-3', 'OTHER-1'],
  );
  const result = runArchive(w);
  assert.deepEqual(result.summary, preview.summary);
  assert.equal(result.proof.ok, true);
  assert.equal(text(w.roadmapPath), retained);
  assert.deepEqual(
    JSON.parse(text(result.rec.path)).records.map((r) => r.code),
    ['APP-1'],
  );
  assert.equal(runArchive(w).written, false);
});

test('explicit paths and absolute feature folders enforce the workspace even from outside', (t) => {
  const w = workspace(t, section('CHILD-1') + section('APP-1'));
  const old = text(w.roadmapPath),
    child = w.record('CHILD-1'),
    bytes = text(child);
  w.record('APP-1');
  assert.throws(() => setNarrativeStatus({ ...w, code: 'CHILD-1', status: 'COMPLETE' }), /engine/);
  assert.throws(() => fileNarrativeEntry({ ...w, code: 'CHILD-2', title: 'No copy' }), /engine/);
  assert.throws(() => writeFeature('/', { code: 'CHILD-1', status: 'COMPLETE' }, w.featuresDir), /engine/);
  assert.equal(text(child), bytes);
  assert.equal(text(w.roadmapPath), old);
  assert.equal(setNarrativeStatus({ ...w, code: 'APP-1', status: 'IN_PROGRESS' }).to, 'IN_PROGRESS');
});

test('refuse crossed destinations and invalid membership before making a partial change', (t) => {
  const w = workspace(t, section('APP-1') + section('APP-2', 'COMPLETE'));
  const other = workspace(t, section('APP-1'));
  const before = text(w.roadmapPath);
  assert.throws(() => convertNarrative({ ...w, featuresDir: other.featuresDir, write: true }), /workspace/);
  assert.throws(() => runArchive({ ...w, archiveDir: other.archiveDir }), /workspace/);
  const dst = join(other.featuresDir, 'APP-1');
  mkdirSync(dst);
  symlinkSync(dst, join(w.featuresDir, 'APP-1'), 'dir');
  assert.throws(() => convertNarrative({ ...w, write: true }), /workspace/);
  assert.equal(existsSync(join(dst, 'feature.json')), false);
  write(join(w.root, '.compose/roadmap.json'), { workspaces: [] });
  assert.throws(() => runArchive(w), /membership/);
  assert.equal(text(w.roadmapPath), before);
});

test('an enrolled roadmap keeps migration inputs intact while allowing inspection', (t) => {
  const w = workspace(t, section('APP-1') + section('APP-2', 'COMPLETE'));
  write(join(w.root, '.compose/roadmap-portfolio.json'), { products: [], enrollment: { project: 'sample' } });
  const before = text(w.roadmapPath);
  assert.equal(runArchive({ ...w, dryRun: true }).written, false);
  assert.throws(() => runArchive(w), /Enrolled roadmap/);
  assert.throws(() => convertNarrative({ ...w, write: true }), /Enrolled roadmap/);
  assert.equal(text(w.roadmapPath), before);
  assert.equal(existsSync(join(w.featuresDir, 'APP-1')), false);
});

test('independent child remains editable below the parent, CLI prints holds and preserves source', (t) => {
  const w = workspace(t, section('CHILD-1', 'COMPLETE') + section('OTHER-1'));
  const root = join(w.root, 'engine');
  mkdirSync(join(root, '.compose'), { recursive: true });
  write(join(root, '.compose/compose.json'), {});
  writeFeature(root, { code: 'CHILD-1', status: 'PLANNED' });
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  for (const args of [
    ['archive', '--dry-run'],
    ['narrative-convert', '--features', w.featuresDir],
  ]) {
    const run = spawnSync(process.execPath, [cli, 'roadmap', ...args, '--roadmap', w.roadmapPath], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /CHILD-1 is owned by engine/);
  }
});

test('two passes on one date preserve prior releases and a failed proof leaves the source intact', (t) => {
  const w = workspace(t, section('APP-1', 'COMPLETE') + section('APP-2'));
  const first = runArchive(w);
  assert.ok(first.proof.ok);
  writeFileSync(w.roadmapPath, section('APP-2', 'COMPLETE'));
  const second = runArchive(w);
  assert.ok(second.proof.ok, second.proof.line);
  assert.deepEqual(
    JSON.parse(text(second.rec.path)).records.map((r) => r.code),
    ['APP-1', 'APP-2'],
  );
  const archive = text(second.summary.file),
    records = text(second.rec.path);
  const bad = section(
    'APP-3',
    'COMPLETE (2026-03-01). Full deep-dive moved to [archive](archive/ROADMAP_ARCHIVE_OLD.md#app-3).',
  );
  writeFileSync(w.roadmapPath, bad);
  assert.throws(() => runArchive(w), /stub-without-older=1/);
  assert.equal(text(w.roadmapPath), bad);
  assert.equal(text(second.summary.file), archive);
  assert.equal(text(second.rec.path), records);
});

test('a parent cannot write an integration into the child folder using an explicit absolute path', (t) => {
  const w = workspace(t, section('APP-1'));
  const child = join(w.root, 'engine');
  mkdirSync(join(child, '.compose'), { recursive: true });
  write(join(child, '.compose/compose.json'), {});
  assert.throws(
    () => writeFeature(w.root, { code: 'APP-1', status: 'PLANNED' }, join(child, 'docs/features')),
    /workspace/,
  );
  assert.equal(existsSync(join(child, 'docs/features')), false);
});

test('archive keeps handwritten additions and rejects a rerun over edited archive text', (t) => {
  const w = workspace(t, section('APP-1', 'COMPLETE'));
  const first = runArchive(w);
  const manual = text(first.summary.file) + '\nKeep this additional history.\n';
  writeFileSync(first.summary.file, manual);
  const source = section('APP-2', 'COMPLETE');
  writeFileSync(w.roadmapPath, source);
  assert.throws(() => runArchive(w), /unrecognized changes/);
  assert.equal(text(first.summary.file), manual);
  assert.equal(text(w.roadmapPath), source);
});

test('mismatched identities stop status and description changes before a partial sync', (t) => {
  const w = workspace(t, section('APP-1', 'IN_PROGRESS') + section('APP-2'));
  const first = w.record('APP-1'),
    other = w.record('APP-2');
  write(other, { code: 'CHILD-1', status: 'PLANNED' });
  const original = [first, other, w.roadmapPath].map(text);
  assert.throws(() => convertNarrative({ ...w, write: true, fillDescriptions: true }), /does not match/);
  assert.throws(() => setNarrativeStatus({ ...w, code: 'APP-2', status: 'COMPLETE' }), /does not match/);
  assert.deepEqual([first, other, w.roadmapPath].map(text), original);
});

test('a standalone record alias into a parent cannot edit a child via sync, filing or direct writes', (t) => {
  const w = workspace(t, section('CHILD-1', 'IN_PROGRESS'));
  rmSync(join(w.root, '.compose/roadmap.json'));
  const parent = workspace(t, section('CHILD-1'));
  const file = parent.record('CHILD-1');
  const before = text(file);
  symlinkSync(join(parent.featuresDir, 'CHILD-1'), join(w.featuresDir, 'CHILD-1'), 'dir');
  assert.throws(() => convertNarrative({ ...w, write: true }), /workspace/);
  assert.throws(() => fileNarrativeEntry({ ...w, code: 'CHILD-1', title: 'No copy' }), /workspace/);
  assert.throws(() => writeFeature(w.root, { code: 'CHILD-1', status: 'IN_PROGRESS' }), /workspace/);
  assert.equal(text(file), before);
});

test('retry after the archive commit finishes the source cut exactly once and checks for conflicts', (t) => {
  const start = section('APP-1', 'COMPLETE') + section('APP-2');
  const w = workspace(t, start);
  const first = runArchive(w);
  const archived = text(first.summary.file),
    records = text(first.rec.path);
  writeFileSync(w.roadmapPath, start.replace('Work on APP-1', 'Different evidence'));
  assert.throws(() => runArchive(w), /overlap=1/);
  writeFileSync(w.roadmapPath, start);
  const retry = runArchive(w);
  assert.equal(retry.proof.ok, true);
  assert.equal(text(w.roadmapPath), section('APP-2'));
  assert.equal(text(first.summary.file), archived);
  assert.equal(text(first.rec.path), records);
  assert.equal(runArchive(w).written, false);
});

test('standalone archive follows the original source without replacing a linked roadmap', (t) => {
  const w = workspace(t, section('APP-1', 'COMPLETE') + section('APP-2'));
  rmSync(join(w.root, '.compose/roadmap.json'));
  const link = join(w.root, 'ROADMAP.md');
  symlinkSync(w.roadmapPath, link);
  assert.equal(runArchive({ ...w, roadmapPath: link }).proof.ok, true);
  assert.equal(realpathSync(link), w.roadmapPath);
  assert.equal(text(w.roadmapPath), section('APP-2'));
});

test('conversion refuses to replace a changed record after it has prepared a status edit', async (t) => {
  const w = workspace(t, section('APP-1', 'IN_PROGRESS'));
  const file = w.record('APP-1');
  const { writeRecordIfUnchanged } = await import('../lib/roadmap-narrative-convert.js');
  const previous = text(file);
  write(file, { code: 'APP-1', status: 'PLANNED', description: 'Edited elsewhere' });
  const concurrent = text(file);
  assert.throws(
    () => writeRecordIfUnchanged(file, previous, { code: 'APP-1', status: 'IN_PROGRESS' }),
    /Feature record changed during conversion/,
  );
  assert.equal(text(file), concurrent);
});

test('CLI regeneration preserves a combined table even with --accept-loss', (t) => {
  const source = '# Plan\n\n## Child work\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | CHILD-1 | External work | PLANNED |\n';
  const w = workspace(t, source);
  w.record('APP-1');
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  const run = spawnSync(process.execPath, [cli, 'roadmap', 'generate', '--accept-loss'], {
    cwd: w.root, encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(text(w.roadmapPath), source);
  assert.match(run.stdout, /combined or enrolled/);
});
