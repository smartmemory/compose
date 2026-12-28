import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { appendFeatureRow } from '../lib/roadmap-append.js';
import { collectAnonRowsFromText, promoteAnonRow, stripAnonLine } from '../lib/migrate-anon.js';
import { addMissingRow, addRoadmapEntry, setFeatureStatus, setRoadmapRowStatus } from '../lib/feature-writer.js';
import { proposeFollowup } from '../lib/followup-writer.js';
import { recordCompletion } from '../lib/completion-writer.js';
import { writeRoadmap } from '../lib/roadmap-gen.js';
import { writeItemRecord } from '../server/item-record-write.js';
import { createFaultWords, rowMissingWords } from '../lib/feature-fault-words.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function project(t, roadmap, items = []) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-own-writers-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  for (const item of items) {
    mkdirSync(join(root, 'docs/features', item.code), { recursive: true });
    writeFileSync(join(root, 'docs/features', item.code, 'feature.json'), JSON.stringify(item));
  }
  writeFileSync(join(root, 'ROADMAP.md'), roadmap);
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: join(root, '..'), COMPOSE_PORT: process.env.COMPOSE_PORT } });
  return { root, run, text: () => readFileSync(join(root, 'ROADMAP.md'), 'utf8') };
}

const missing = (before, after) => before.split('\n').filter((line) => line.trim() && !after.split('\n').includes(line));

test('compose feature: an example table in a code block and in a preserved section stays as it is', () => {
  const table = '| # | Item | Status |\n|---|------|--------|\n| 1 | An example | PLANNED |';
  const before = '# R\n\n~~~md\n' + table + '\n~~~\n\n<!-- preserved-section: own -->\n' + table + '\n<!-- /preserved-section -->\n';
  const { text } = appendFeatureRow(before, 'NEW-1', 'Thing');
  assert.ok(text.startsWith(before));
  assert.match(text, /\| NEW-1 \| Thing \| PLANNED \|/);
});

test('compose feature: a new column leaves the words and the escaped pipes of the old rows', () => {
  const { text } = appendFeatureRow('| # | Item | Status |\n|:--|------|-------:|\n| 1 | read a \\| b   twice | PLANNED |\n', 'NEW-1', 'Thing');
  assert.deepEqual(text.split('\n').slice(0, 4), [
    '| # | Feature | Item | Status |', '|:--|---|------|-------:|', '| 1 | — | read a \\| b   twice | PLANNED |', '| 2 | NEW-1 | Thing | PLANNED |']);
});

test('compose feature: a file with CRLF keeps CRLF in every line', () => {
  for (const before of ['# R\r\n\r\n| # | Item | Status |\r\n|---|---|---|\r\n| 1 | One | PLANNED |\r\n', '# R\r\n'])
    assert.doesNotMatch(appendFeatureRow(before, 'NEW-1', 'Thing').text, /(?<!\r)\n/);
});

test('compose feature: only the placeholder of the project line is filled, with the words as they were typed', (t) => {
  const p = project(t, '# R\n\nAsk people to describe your project here.\n\n**Project:** R — describe your project here\n');
  const r = p.run('feature', 'NEW-1', "Costs $& and $'x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(p.text(), /^Ask people to describe your project here\.$/m);
  assert.ok(p.text().includes("**Project:** R — Costs $& and $'x\n"), p.text());
});

test('compose feature: with every item finished, the new row goes into the Features group that is there', (t) => {
  const code = ['~~~md', '| 9 | ZZ-9 | in a code block | PLANNED |', '~~~', ''];
  const table = ['| # | Feature | Description | Status |', '|---|---------|-------------|--------|', '| 1 | AA-1 | First text | COMPLETE |', ''];
  for (const rows of [table, []]) {
    const lines = ['# R', '', ...code, '## Features — COMPLETE', '', 'Lead words.', '', ...rows, 'Under the table.', '', '---', '', '## Later', '', 'Own words after.', ''];
    const p = project(t, lines.join('\n'), rows.length ? [{ ...ITEMS[0], status: 'COMPLETE' }] : []);
    cli(p, 'feature', 'NEW-1', 'New text');
    assert.equal(p.text().match(/^## Features/gm).length, 1, p.text());
    assert.ok(p.text().includes(`| ${rows.length ? 2 : 1} | NEW-1 | New text | PLANNED |`), p.text());
    cli(p, 'roadmap', 'generate');
    cli(p, 'roadmap', 'check');
    assert.deepEqual(missing(['Lead words.', 'Under the table.', '## Later', 'Own words after.', ...code].join('\n'), p.text()), []);
    assert.equal(p.text().match(/NEW-1/g).length, 1, p.text());
  }
});

const ANON = (row, head = '| # | Item | Status |\n|---|------|--------|') => '# R\n\n## Phase 1\n\n~~~md\n' + '\x60\x60\x60\n~~~\n\n' + head + '\n' + row + '\n\nMy own words.\n';

test('migrate-anon reads the same rows as the generator beside a code block', () => {
  const text = ANON('| 1 | First thing | PLANNED |');
  const [row] = collectAnonRowsFromText(text);
  assert.equal(row?.title, 'First thing');
  assert.equal(stripAnonLine(text, 'Phase 1', 0).includes('First thing'), false);
});

test('migrate-anon refuses a row that says more than an item can hold, and leaves the file', async (t) => {
  for (const [row, head] of [
    ['| 1 | First thing | COMPLETE (sent to Ann in May) |'],
    ['| 1 | the login page | First thing | ask Ann | PLANNED |', '| # | Feature | Item | Note | Status |\n|---|---|---|---|---|'],
  ]) {
    const p = project(t, ANON(row, head));
    const before = p.text();
    const [found] = collectAnonRowsFromText(before);
    await assert.rejects(promoteAnonRow(p.root, found, { code: 'NEW-1', status: found.status }), /says more than an item can hold/);
    assert.equal(p.text(), before);
    assert.equal(existsSync(join(p.root, 'docs/features/NEW-1')), false);
  }
});

test('migrate-anon: a refused write puts the row back', async (t) => {
  const p = project(t, ANON('| 1 | First thing | PLANNED |') + '\n<!-- preserved-section: own -->\nNo end here.\n');
  const before = p.text();
  const [found] = collectAnonRowsFromText(before);
  await assert.rejects(promoteAnonRow(p.root, found, { code: 'NEW-1', status: 'PLANNED' }));
  assert.equal(p.text(), before);
  assert.equal(existsSync(join(p.root, 'docs/features/NEW-1')), false);
});

test('the words on the screen say that text of the roadmap would be lost, and where', () => {
  for (const code of ['ROADMAP_PROSE_LOSS', 'ROADMAP_UNBALANCED_MARKER']) {
    const err = Object.assign(new Error('raw'), { code, lines: [{ lineNo: 12 }] });
    for (const words of [createFaultWords(err), rowMissingWords(err)]) {
      assert.match(words, /near line 12/);
      assert.match(words, /would be lost/);
      assert.doesNotMatch(words, /ROADMAP_|raw/);
    }
  }
});

// ---- Every writer of ROADMAP.md on one file ----------------------------------------------------------------------------------------
const ITEMS = [
  { code: 'AA-1', description: 'First text', status: 'PLANNED', phase: 'Features', position: 1 },
  { code: 'BB-2', description: 'Second text', status: 'PLANNED', phase: 'Features', position: 2 },
];
const RICH = [
  '# My plan', '', 'Use ## for a group and #### for a note.', '', '### AA-1 — what I think', '', 'Own words before.', '',
  '~~~sh', '## no group', '| # | Item | Status |', '|---|---|---|', '| 1 | example | PLANNED |', '~~~', '',
  '## Features — PLANNED', '', 'Lead words.', '', '### BB-2 — between', '', 'Own words between.', '',
  '| # | Feature | Item | Owner | Status |', '|---|---|---|---|---|', '| 1 | AA-1 | First text | Ann | PLANNED |', '| 2 | BB-2 | Second text | Bo | PLANNED (wait for May) |',
  'Text right under the table.', '', '<!-- preserved-section: own -->', '## kept', 'Kept words.', '<!-- /preserved-section -->', '', '## Later', '', '### CC-3 — after', '', 'Own words after.', '',
].join('\n');
const LOSSY = RICH + '<!-- preserved-section: open -->\nNo end here.\n';
const ownLines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('## Features') && !/^\|[-|\s]+\|$/.test(line) && !/\| (AA-1|BB-2) \|/.test(line));
const cli = (p, ...args) => { const r = p.run(...args); if (r.status) throw new Error(r.stderr + r.stdout); };
const item = { id: 'i1', type: 'feature', mode: 'build', title: 'AA-1', description: 'First text', status: 'planned', lifecycle: { featureCode: 'AA-1' }, featureCode: 'feature:AA-1' };

// [writer, call, the text it must leave behind, whether it writes the whole file from the records]
const WRITERS = [
  ['compose roadmap generate', (p) => cli(p, 'roadmap', 'generate'), /AA-1/, true],
  ['writeRoadmap', (p) => writeRoadmap(p.root), /AA-1/, true],
  ['compose roadmap set-status', (p) => cli(p, 'roadmap', 'set-status', 'AA-1', 'IN_PROGRESS'), /AA-1.*IN_PROGRESS/, true],
  ['setFeatureStatus', (p) => setFeatureStatus(p.root, { code: 'AA-1', status: 'IN_PROGRESS' }), /AA-1.*IN_PROGRESS/, true],
  ['a new item', (p) => addRoadmapEntry(p.root, { code: 'NEW-1', description: 'New text', phase: 'Features' }), /NEW-1/, true],
  ['a missing row', (p) => addMissingRow(p.root, 'AA-1'), /AA-1/, false],
  ['a follow-up', (p) => proposeFollowup(p.root, { parent_code: 'AA-1', description: 'More text', rationale: 'because' }), /AA-1-1/, true],
  ['a status on the item page', (p) => writeItemRecord(p.root, item, { status: 'in_progress' }), /AA-1.*IN_PROGRESS/, true],
  ['a description on the item page', (p) => writeItemRecord(p.root, item, { description: 'Changed text' }), /Changed text/, false],
  ['a completion', (p) => recordCompletion(p.root, { feature_code: 'AA-1', commit_sha: 'a'.repeat(40), tests_pass: true, files_changed: ['a.js'], notes: 'done' }), /AA-1.*COMPLETE/, false],
  ['the row repair of validate', (p) => setRoadmapRowStatus(p.root, { code: 'AA-1', status: 'IN_PROGRESS' }), /AA-1.*IN_PROGRESS/, false],
  ['compose feature', (p) => cli(p, 'feature', 'NEW-1', 'New text'), /NEW-1/, false],
  ['compose roadmap file', (p) => cli(p, 'roadmap', 'file', 'NEW-1', '--title', 'New text', '--phase', 'Features', '--roadmap', join(p.root, 'ROADMAP.md'), '--features', join(p.root, 'docs/features')), /NEW-1/, true],
];
for (const [name, write, shows, whole] of WRITERS) {
  test('own text stays: ' + name, async (t) => {
    t.mock.method(console, 'warn', () => {});
    for (const text of [RICH, RICH.replaceAll('\n', '\r\n')]) {
      const p = project(t, text, ITEMS);
      await write(p);
      const after = ownLines(p.text());
      for (const line of ownLines(text)) {
        assert.notEqual(after.indexOf(line), -1, 'lost: ' + line);
        after.splice(after.indexOf(line), 1);
      }
      assert.match(p.text(), /BB-2 \| Second text \| Bo \| PLANNED \(wait for May\)/);
      assert.match(p.text(), shows);
      if (text !== RICH) assert.doesNotMatch(p.text(), /(?<!\r)\n/);
    }
    const p = project(t, LOSSY, ITEMS);
    if (whole) {
      await assert.rejects(async () => write(p), /left as it is|would be lost|no end|Refusing to write/);
      assert.equal(p.text(), LOSSY);
      assert.deepEqual(ITEMS.map(({ code }) => JSON.parse(readFileSync(join(p.root, 'docs/features', code, 'feature.json'), 'utf8')).status), ['PLANNED', 'PLANNED']);
    } else {
      try { await write(p); } catch { /* refused is fine, lost is not */ }
      const after = ownLines(p.text());
      for (const line of ownLines(LOSSY)) assert.ok(after.includes(line), 'lost: ' + line);
    }
  });
}
