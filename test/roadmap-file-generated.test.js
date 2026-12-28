// TABLE-TEAPOT-WINDOW-CORNER-THIMBLE-KETTLE-PENCIL-1: `compose roadmap file` with explicit paths on a project whose ROADMAP.md is
// generated from its records. Each command must leave exactly the text the renderer makes, and keep every entry's prose.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { generateRoadmap } from '../lib/roadmap-gen.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function fixture(t, { config = {}, seed = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-roadmap-file-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'sample'), features = join(root, 'docs/features'), path = join(root, 'ROADMAP.md');
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(features, 'ONE-1'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify(config));
  writeFileSync(join(features, 'ONE-1/feature.json'),
    JSON.stringify({ code: 'ONE-1', description: 'First thing', status: 'PLANNED', phase: 'Phase 1', position: 1 }, null, 2));
  const run = (...args) => spawnSync(process.execPath, [BIN, 'roadmap', ...args], {
    cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, COMPOSE_PORT: process.env.COMPOSE_PORT },
  });
  const paths = ['--roadmap', path, '--features', features];
  const p = {
    dir, root, features, path, run, paths,
    text: () => readFileSync(path, 'utf8'),
    record: (code) => JSON.parse(readFileSync(join(features, code, 'feature.json'), 'utf8')),
    ok: (...args) => { const r = run(...args, ...paths); assert.equal(r.status, 0, r.stderr + r.stdout); return r; },
    refused: (pattern, ...args) => {
      const before = p.text();
      const r = run(...args, ...paths);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, pattern);
      assert.doesNotMatch(r.stderr, /^\s+at |node:internal/m);
      assert.equal(p.text(), before);
    },
    clean: (step) => assert.equal(generateRoadmap(root, { suppressDrift: true }), p.text(), step + ' leaves another text than the renderer makes'),
  };
  if (seed) writeFileSync(path, generateRoadmap(root));
  return p;
}
const count = (text, re) => (text.match(re) ?? []).length;

test('generating a roadmap refuses a missing or read-only target folder without creating it or printing a stack', t => {
  const { dir, root, path } = fixture(t, { seed: false });
  const missing = join(dir, 'missing');
  symlinkSync(join(missing, 'ROADMAP.md'), path);
  const generate = () => spawnSync(process.execPath, [BIN, 'roadmap', 'generate'], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, COMPOSE_PORT: process.env.COMPOSE_PORT },
  });
  const refused = result => {
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /roadmap/i);
    assert.doesNotMatch(result.stderr, /^\s+at |node:internal/m);
    assert.equal(existsSync(path), false);
  };
  refused(generate());
  assert.equal(existsSync(missing), false);
  if (process.getuid?.() === 0 || process.platform === 'win32') return;
  mkdirSync(missing);
  chmodSync(missing, 0o555);
  try { refused(generate()); } finally { chmodSync(missing, 0o755); }
});
const body = (p, text) => { const f = join(p.dir, 'body.md'); writeFileSync(f, text); return ['--body-file', f]; };

test('file, set-status, then file again each leave a clean render', (t) => {
  const p = fixture(t);
  p.clean('the start');
  p.ok('file', 'NEW-1', '--title', 'A | piped title', ...body(p, 'Why it matters.\n\n- one\n- two\n'));
  p.clean('file');
  assert.match(p.text(), /\| NEW-1 \| A \\\| piped title \| PLANNED \|/);
  p.ok('set-status', 'NEW-1', 'IN_PROGRESS');
  p.clean('set-status');
  assert.equal(p.record('NEW-1').status, 'IN_PROGRESS');
  assert.match(p.text(), /\| NEW-1 \|.*\| IN_PROGRESS \|/);
  assert.match(p.text(), /### NEW-1 — .*\n\n\*\*Status:\*\* `IN_PROGRESS`/);
  p.ok('file', 'NEW-2', '--title', 'Second');
  p.clean('the second file');
  assert.equal(count(p.text(), /^## Unsorted \/ filed/gm), 1);
  assert.equal(count(p.text(), /^### NEW-[12] — /gm), 2);
  assert.ok(p.text().includes('Why it matters.\n\n- one\n- two\n'));
  assert.equal(p.record('NEW-2').phase, 'Unsorted / filed');
});

test('filing under an existing phase keeps its prose, table and preserved section', (t) => {
  const p = fixture(t);
  const text = p.text().replace(/(## Phase 1 — PLANNED\n\n)/, '$1Intro words.\n\n').trimEnd()
    + '\n\nExit words.\n\n---\n\n<!-- preserved-section: notes -->\n## Notes\n\nKept.\n<!-- /preserved-section -->\n\n---\n\n## Later\n\nHand-written plan.\n';
  writeFileSync(p.path, text);
  p.clean('the start');
  p.ok('file', 'NEW-1', '--title', 'Third', '--phase', 'Phase 1');
  p.clean('file');
  const at = (s) => { const i = p.text().indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('Intro words.') < at('| NEW-1 |') && at('| NEW-1 |') < at('Exit words.'));
  assert.ok(at('Exit words.') < at('### NEW-1 — Third') && at('### NEW-1 — Third') < at('preserved-section: notes'));
  assert.ok(at('Kept.') < at('Hand-written plan.'));
  assert.equal(p.record('NEW-1').phase, 'Phase 1');
});

test('an entry filed by an older version, without a row, is repaired by the next filing', (t) => {
  const p = fixture(t);
  p.ok('file', 'NEW-1', '--title', 'Older');
  const section = p.text().match(/### NEW-1 — [\s\S]*$/)[0].trimEnd();
  const head = p.text().slice(0, p.text().indexOf('\n\n---\n\n## Unsorted / filed'));
  writeFileSync(p.path, head + '\n\n## Unsorted / filed\n\n' + section + '\n');
  p.ok('file', 'NEW-2', '--title', 'Newer');
  p.clean('file');
  for (const re of [/^\| — \| NEW-1 \|/gm, /^\| — \| NEW-2 \|/gm, /^### NEW-1 — /gm, /^## Unsorted \/ filed/gm]) assert.equal(count(p.text(), re), 1, String(re));
});

test('what cannot be kept in step is refused and nothing is written', (t) => {
  const p = fixture(t);
  p.refused(/table/, 'file', 'NEW-1', '--title', 'T', ...body(p, 'Text\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'));
  p.refused(/does not keep/, 'file', 'NEW-1', '--title', 'T', ...body(p, 'Text\n\n<!-- preserved-section: x -->\n'));
  p.refused(/unknown-phase/, 'file', 'NEW-1', '--title', 'T', '--phase', 'No such phase');
  p.refused(/compose record-completion/, 'set-status', 'ONE-1', 'COMPLETE');
  p.refused(/compose roadmap add/, 'rephase', '--from', 'Phase 1', '--write');
  const other = join(p.root, 'other');
  mkdirSync(other);
  const before = p.text();
  for (const args of [['file', 'NEW-1', '--title', 'T'], ['set-status', 'ONE-1', 'IN_PROGRESS']]) {
    const r = p.run(...args, '--roadmap', p.path, '--features', other);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /belong together/);
  }
  mkdirSync(join(p.features, 'BAD-1'));
  writeFileSync(join(p.features, 'BAD-1/feature.json'), '{ "code": ');
  p.refused(/BAD-1.*feature\.json/, 'file', 'NEW-1', '--title', 'T');
  assert.equal(p.text(), before);
  assert.equal(existsSync(join(p.features, 'NEW-1')), false);
  assert.equal(p.record('ONE-1').status, 'PLANNED');
});

test('a dry run writes nothing', (t) => {
  const p = fixture(t);
  const before = p.text();
  assert.match(p.ok('file', 'NEW-1', '--title', 'T', '--dry-run').stdout, /would file NEW-1/);
  assert.equal(p.text(), before);
  assert.equal(existsSync(join(p.features, 'NEW-1')), false);
});

test('a hand-written roadmap in another folder than its settings only gains the section', (t) => {
  // The shape of a product whose settings sit above the docs repository that holds the roadmap.
  const p = fixture(t, { seed: false, config: { paths: { roadmap: 'docs-repo/docs/ROADMAP.md', features: 'docs-repo/docs/features' }, roadmap: { narrative: true, status_source: 'record' } } });
  const features = join(p.root, 'docs-repo/docs/features'), path = join(p.root, 'docs-repo/docs/ROADMAP.md');
  mkdirSync(features, { recursive: true });
  const start = '# Product Roadmap\n\nIntro.\n\n## Next\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | OLD-9 | Hand row | PLANNED |\n\n### OLD-1 — Written by hand\n\n**Status:** `PLANNED`\n\n## History\n\nOld notes.\n';
  writeFileSync(path, start);
  const run = (...args) => { const r = p.run(...args, '--roadmap', path, '--features', features); assert.equal(r.status, 0, r.stderr); return readFileSync(path, 'utf8'); };
  const one = run('file', 'NEW-1', '--title', 'First', ...body(p, 'A table is fine here.\n\n| a | b |\n|---|---|\n'));
  assert.ok(one.startsWith(start + '\n## Unsorted / filed\n\n### NEW-1 — First\n'), one);
  const two = run('set-status', 'NEW-1', 'IN_PROGRESS');
  assert.equal(two, one.replace('**Status:** `PLANNED` (filed', '**Status:** `IN_PROGRESS` (filed'));
  const three = run('file', 'NEW-2', '--title', 'Second');
  assert.ok(three.startsWith(two + '\n### NEW-2 — Second\n'), three);
  assert.match(run('set-status', 'NEW-2', 'COMPLETE'), /NEW-2 — Second\n\n\*\*Status:\*\* `COMPLETE`/);
});
