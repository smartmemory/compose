// tree-wide: reads every source file under bin, lib, server and scripts
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { writerInventory, writerSites } from './helpers/roadmap-writers.js';

// The sweep matrix uses the front doors of the shared renderer. Failure
// recovery and the other record writers reach the same generator. Separate
// commands that edit text directly must never acquire an automatic exemption.
const throughRenderer = [
  'lib/completion-gate.js / completionGate / renderRoadmap',
  'lib/completion-gate.js / backfillWriteSequence / renderRoadmap',
  'lib/feature-writer.js / addRoadmapEntry / renderRoadmap',
  'lib/feature-writer.js / addMissingRow / renderRoadmap',
  'lib/feature-writer.js / changeStatus / renderRoadmap',
  'lib/followup-writer.js / orchestrate / writeRoadmap', // duplicate recovery
  'lib/followup-writer.js / orchestrate / writeRoadmap', // interrupted generation
  'lib/xref-promote.js / promoteIssue / renderRoadmap',
  'server/item-record-write.js / renderText / renderRoadmap',
  'lib/tracker/local-provider.js / renderRoadmap / writeRoadmap',
  'lib/roadmap-gen.js / writeRoadmap / replaceRoadmap',
];
const independentCommands = [
  'bin/compose.js / saveRoadmap / replaceRoadmap',
  'lib/feature-writer.js / setRoadmapRowStatus / replaceRoadmap',
  'lib/migrate-anon.js / promoteAnonRow / replaceRoadmap',
  'lib/migrate-anon.js / promoteAnonRow / replaceRoadmap', // restoration
  'lib/roadmap-archive.js / runArchive / atomicWrite',
  'lib/roadmap-narrative-write.js / fileNarrativeEntry / writeRoadmapIfUnchanged',
  'lib/roadmap-narrative-write.js / setNarrativeStatus / writeRoadmapIfUnchanged',
  'lib/roadmap-narrative-write.js / writeRoadmapIfUnchanged / atomicWrite',
  'lib/roadmap-rephase.js / rephaseEntries / writeRoadmapIfUnchanged',
];

test('a new roadmap writer requires an explicit review of the Build all writer matrix', () => {
  assert.deepEqual(writerInventory(fileURLToPath(new URL('../', import.meta.url))),
    [...throughRenderer, ...independentCommands].sort(),
    'Exercise any new writer in build-sweep-writers.test.js before accepting a new call site.');
});

test('the census detects local aliases, duplicate calls and direct writes to a roadmap path', () => {
  const sites = writerSites('lib/extra.js', [
    "import { replaceRoadmap as save } from './replace-file.js';",
    "import { writeFileSync as put } from 'node:fs';",
    'function edit(root, provider) {',
    '  const dest = resolveRoadmapPath(root);',
    '  const next = dest;',
    '  const flush = () => put(next, body);',
    '  fs.renameSync(tmp, realpathSync(dest));',
    "  fs.writeFile(join(root, 'docs', 'ROADMAP.md'), text);",
    "  fs.appendFileSync('ROADMAP.md', text);",
    '  save(dest, text);',
    '  provider.renderRoadmap(); provider.renderRoadmap();',
    "  fs.copyFileSync(dest, 'archive.md');",
    '  // writeRoadmap(root)',
    "  return 'replaceRoadmap(root)';",
    '}',
    'function other(dest) { fs.writeFile(dest, body); }',
  ].join('\n'));
  assert.deepEqual(sites, ['flush / writeFileSync', 'edit / renameSync', 'edit / writeFile', 'edit / appendFileSync',
    'edit / replaceRoadmap', 'edit / renderRoadmap', 'edit / renderRoadmap'].map(entry => 'lib/extra.js / ' + entry));
});
