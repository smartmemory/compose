#!/usr/bin/env node
/**
 * roadmap-test-slice-build.mjs — COMP-ROADMAP-TEST-SLICE-1.
 *
 * Builds the test roadmap (record shape, contracts/roadmap-record.schema.json)
 * from the latest slice of the SmartMemory text roadmap. Read-only on every
 * input: ROADMAP.md is read from a pinned docs commit with `git show`, the
 * work map, lane stamp files and unit folders are read in place. Writes only
 * the fixture file given by --out.
 *
 * Slice rule: every entry whose id starts with a roadmap prefix of work-map
 * blocks 1, 2, 3 (status/work-map.blocks.json), plus every entry whose id (or,
 * for an entry with no id, heading text) is not in ROADMAP.md as it stood on
 * the last docs commit before --since.
 *
 * The records themselves are built by lib/roadmap-records-build.js, the same producer the live loader
 * (lib/roadmap-live-records.js, COMP-ROADMAP-RECORDS-LOADER-1) uses; this script only adds the slice and the pin.
 *
 *   node scripts/roadmap-test-slice-build.mjs --root ~/work/SmartMemory \
 *     --docs-sha e030264e --since 2026-11-15 --out test/fixtures/roadmap-test-slice/roadmap.json
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildRoadmapRecords, readBlocks, idSet, DEFAULT_PATHS } from '../lib/roadmap-records-build.js';
import { opsRootOf, roadmapPathsUnder } from '../lib/ops-settings.js';
import { validateRecords, checkTree } from '../lib/roadmap-records.js';
import { assertSafeRecordsDest, RecordsWriteRefused } from '../lib/roadmap-safe-write.js';

// 1. Settings
const SLICE_BLOCKS = ['1', '2', '3'];
const ROADMAP_FILE = 'smart-memory-docs/docs/ROADMAP.md';
// Block field overlay (COMP-ROADMAP-MAP-READ-1): stands in for a `**Block:**` line on the entry until the text carries one.
const BLOCK_ASSIGNMENT_FILE = 'test/fixtures/roadmap-test-slice/block-assignment.json';

// 2. Helpers
function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
}
function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout;
}

/** line (1-based) -> author time (epoch sec) from `git blame --line-porcelain`. */
function blameTimes(repo, sha, path) {
  const out = git(repo, ['blame', '--line-porcelain', ...(sha ? [sha] : []), '--', path]);
  const times = [null];
  let t = null;
  for (const ln of out.split('\n')) {
    if (ln.startsWith('author-time ')) t = Number(ln.slice(12));
    else if (ln.startsWith('\t')) times.push(t);
  }
  return times;
}

/** Fix r1 HIGH 1: --out may be no input under any spelling, and an existing file there must be an earlier test slice. */
function guardOut(out, root, paths, overlayPath) {
  const qdir = join(root, paths.queues);
  const stamps = existsSync(qdir) ? readdirSync(qdir).filter((n) => n.endsWith('-units.json')).map((n) => join(qdir, n)) : [];
  assertSafeRecordsDest(out, {
    label: 'roadmap test slice',
    inputs: [join(root, ROADMAP_FILE), join(root, paths.workMap), join(root, paths.blockRules), overlayPath, ...stamps],
    inputDirs: [join(root, paths.units), qdir],
    isOwnOutput: (t) => { try { return String(JSON.parse(t)?._method ?? '').startsWith('COMP-ROADMAP-TEST-SLICE-1'); } catch { return false; } },
  });
}

// 3. Build
function main() {
  const root = arg('root', join(process.env.HOME, 'work/SmartMemory'));
  const docsRepo = join(root, 'smart-memory-docs');
  const named = opsRootOf(root); // `ops_root` in the settings of the workspace, else its `ops` folder
  const opsRepo = named ?? join(root, 'ops');
  const paths = named ? roadmapPathsUnder(named, root) : DEFAULT_PATHS;
  const out = arg('out', 'test/fixtures/roadmap-test-slice/roadmap.json');
  const overlayPath = arg('block-assignment', BLOCK_ASSIGNMENT_FILE);
  guardOut(out, root, paths, overlayPath); // before any input is read or anything is built or staged
  const docsSha = git(docsRepo, ['rev-parse', arg('docs-sha', 'HEAD')]).trim();
  const since = arg('since', '2026-11-15');
  const baseSha = git(docsRepo, ['rev-list', '-1', `--before=${since} 00:00`, docsSha, '--', 'docs/ROADMAP.md']).trim();
  const text = git(docsRepo, ['show', `${docsSha}:docs/ROADMAP.md`]);
  const base = idSet(git(docsRepo, ['show', `${baseSha}:docs/ROADMAP.md`]));
  const { spec } = readBlocks(root, paths);
  const prefixes = SLICE_BLOCKS.flatMap((b) => spec[b]?.roadmap ?? []);
  const inSlice = (code, headText) => (code ? (prefixes.some((p) => code.startsWith(p)) || !base.ids.has(code)) : !base.headTexts.has(headText));
  const overlay = existsSync(overlayPath) ? JSON.parse(readFileSync(overlayPath, 'utf8')) : null;
  if (!overlay) console.warn(`WARNING: no block assignment at ${overlayPath}; features fall back to the block rules`);
  const built = buildRoadmapRecords({
    text, root, paths, roadmapFile: ROADMAP_FILE, inSlice, overlay, knownDep: (c) => base.ids.has(c),
    keepBlock: (id, used) => SLICE_BLOCKS.includes(id) || used.has(id),
    times: blameTimes(docsRepo, docsSha, 'docs/ROADMAP.md'),
    mapTimes: blameTimes(opsRepo, null, 'status/work-map.md'), // working file, as read
    rulesTime: Number(git(opsRepo, ['log', '-1', '--format=%at', '--', 'status/work-map.blocks.json']).trim()),
  });
  const errors = [...validateRecords(built.records), ...checkTree(built.records)];
  const doc = {
    _method: 'COMP-ROADMAP-TEST-SLICE-1 test roadmap, built by scripts/roadmap-test-slice-build.mjs; a snapshot for building against, never the live roadmap. The text roadmap stays the source.',
    source: { roadmap: ROADMAP_FILE, docs_sha: docsSha, baseline_sha: baseSha, since, ops_sha: git(opsRepo, ['rev-parse', 'HEAD']).trim(), built: new Date().toISOString() },
    slice_rule: `ids starting with ${prefixes.join(', ')} (roadmap prefixes of work-map blocks ${SLICE_BLOCKS.join(', ')}), plus ids not in ROADMAP.md at ${baseSha.slice(0, 8)} (last docs commit before ${since})`,
    counts: built.counts, not_parsed: built.not_parsed, hand_fixes: built.hand_fixes, records: built.records,
  };
  guardOut(out, root, paths, overlayPath); // again just before the write
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
  console.log(JSON.stringify({ out, ...built.counts, errors: errors.length }));
  for (const r of built.not_parsed) console.log(`NOT-PARSED ${r.line} ${r.reason} ${r.id} ${r.text}`);
  for (const e of errors.slice(0, 20)) console.log(`ERROR ${e}`);
  process.exitCode = errors.length ? 1 : 0;
}

try { main(); } catch (e) {
  if (e instanceof RecordsWriteRefused) { console.error(e.message); process.exitCode = 2; } else throw e;
}
