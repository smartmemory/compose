/**
 * What a person wrote in ROADMAP.md is still there after every write, or the write is refused and the file stays (C5-A12-1).
 * before.md and after.md are the tester's file before and after a build that removed the hand-written sections.
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateRoadmapFromBase, writeRoadmap } from '../lib/roadmap-gen.js';
import { checkRoundtrip } from '../lib/roadmap-roundtrip.js';
import { computeResidue } from '../lib/roadmap-residue.js';

const fixture = (name) => readFileSync(new URL('./fixtures/roadmap-own-text/' + name, import.meta.url), 'utf8');
const CLI = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
const feature = (code, status = 'PLANNED', more = {}) => ({ code, description: code + ' text', status, phase: 'Features', position: 1, ...more });
const TABLE = '| # | Feature | Description | Status |\n|---|---------|-------------|--------|\n| 1 | AA-1 | AA-1 text | PLANNED |';
const made = [];
afterEach(() => { while (made.length) rmSync(made.pop(), { recursive: true, force: true }); });

function project(text, features = [feature('AA-1')]) {
  const root = mkdtempSync(join(tmpdir(), 'own-text-'));
  made.push(root);
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose', 'compose.json'), '{"version":2}');
  for (const f of features) {
    mkdirSync(join(root, 'docs', 'features', f.code), { recursive: true });
    writeFileSync(join(root, 'docs', 'features', f.code, 'feature.json'), JSON.stringify(f));
  }
  writeFileSync(join(root, 'ROADMAP.md'), text);
  return { root, read: () => readFileSync(join(root, 'ROADMAP.md'), 'utf8') };
}
/** Every line a person wrote, in order. Only the status words of the record may differ, and the plain head of its table. */
const words = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && line !== '---' && !/^\|.*\bAA-1\b.*\|$/.test(line) && line !== '| # | Feature | Item | Status |' && !/^\|[-|]+\|$/.test(line));
function assertKept(base, features, name) {
  let text = base;
  for (let pass = 1; pass <= 3; pass++) {
    text = generateRoadmapFromBase(text, features, { now: '2026-01-01' });
    const left = words(text);
    for (const line of words(base)) {
      const plain = line.replace(/^(## .*?)( — [A-Z_]+)?$/, '$1');
      const at = left.findIndex((other) => other === line || (line.startsWith('## ') && other.startsWith(plain)));
      assert.notEqual(at, -1, name + ', write ' + pass + ': lost "' + line + '"');
      left.splice(at, 1);
    }
  }
  return text;
}

const SHAPES = {
  'sections before the first group': '# R\n\nIntro\n\n### AA-1 — One\n\nOwn words\n\n### BB-2 — Two\n\nMore\n\n## Features — PLANNED\n\n' + TABLE + '\n',
  'sections between and after the groups': '# R\n\n## Features — PLANNED\n\n' + TABLE + '\n\n### BB-2 — Two\n\nBetween\n\n---\n\n## Later\n\nA plan\n\n### CC-3 — Three\n\nAfter\n',
  'text under the table': '# R\n\n## Features — PLANNED\n\n' + TABLE + '\nDirectly under it\n\nAnd a line further\n',
  'headings inside a code block': '# R\n\n~~~sh\n## not a group\n~~~\n\n- item\n\n  ```\n## none either\n  ```\n\n## Features — PLANNED\n\n```\n| # | Feature | Description | Status |\n```\n\n' + TABLE + '\n',
  'no group at all': '# R\n\nIntro\n\n### AA-1 — One\n\nOwn words\n',
  'marks as words in a sentence': '# R\n\nUse ## for a group and #### for a note, and #### again.\n\n#### Deep ## inside\n\nText\n\n## Features — PLANNED\n\n' + TABLE + '\n',
  'preserved sections and the text around them': '# R\n\n<!-- preserved-section: top -->\nkept top\n<!-- /preserved-section -->\n\nLoose at the top\n\n## Features — PLANNED\n\nLead\n\n<!-- preserved-section: mid -->\n## kept heading\n<!-- /preserved-section -->\n\nLoose in the group\n\n' + TABLE + '\n\n## Later\n\n<!-- preserved-section: low -->\nkept low\n<!-- /preserved-section -->\n\nLast words\n',
  'own table before and after the table of the records': '# R\n\n## Features — PLANNED\n\n| Who | Since |\n|---|---|\n| Ann | May |\n\n' + TABLE + '\n\n| Owner | Area | Since | Note |\n|---|---|---|---|\n| Bo | Core | June | hello |\n',
  'a row without a record': '# R\n\n## Features — PLANNED\n\n' + TABLE + '\n| 2 | ZZ-9 | An idea of mine | PLANNED |\n| 3 | — | No code yet | PLANNED |\n',
  'an own column': '# R\n\n## Features — PLANNED\n\n| # | Feature | Description | Owner | Status |\n|---|---|---|---|---|\n| 1 | AA-1 | AA-1 text | Ann | PLANNED |\n| 2 | — | No code | Bo | PLANNED |\n',
};
for (const [name, text] of Object.entries(SHAPES)) {
  test('kept: ' + name, () => {
    assertKept(text, [feature('AA-1', 'COMPLETE')], name);
    const dos = assertKept(text.replaceAll('\n', '\r\n'), [feature('AA-1', 'COMPLETE')], name + ' with CRLF');
    assert.equal(dos.replaceAll('\r\n', '').includes('\n'), false, 'the line ends stay as they were');
  });
}

test('of a group that is there twice the preserved sections of both stay', () => {
  const base = '# R\n\n## Features\n\n<!-- preserved-section: own -->\nOwn words\n<!-- /preserved-section -->\n\n## Features — PLANNED\n\n' + TABLE + '\n';
  const { root, read } = project(base);
  for (let pass = 0; pass < 3; pass++) writeRoadmap(root);
  assert.equal(read().match(/<!-- preserved-section: own -->\nOwn words\n<!-- \/preserved-section -->/g).length, 1);
  assert.equal(read().match(/^## Features/gm).length, 1);
});

test('the words beside a status and in an own column stay in their row', () => {
  const base = '# R\n\n## Features — PLANNED\n\n| # | Feature | Description | Owner | Status |\n|---|---|---|---|---|\n| 1 | AA-1 | AA-1 text | Ann | PLANNED (after May) |\n';
  const row = generateRoadmapFromBase(base, [feature('AA-1', 'COMPLETE'), feature('BB-2', 'PLANNED', { position: 2 })]).split('\n').filter((line) => /AA-1|BB-2/.test(line));
  assert.deepEqual(row, ['| 1 | AA-1 | AA-1 text | Ann | COMPLETE (after May) |', '| 2 | BB-2 | BB-2 text |  | PLANNED |']);
});

test('the tester’s file keeps its sections, and the check tells the broken file from the right one', () => {
  const features = [feature('AA-1', 'COMPLETE')];
  assertKept(fixture('before.md'), features, 'the tester’s file');
  assert.ok(computeResidue(fixture('before.md'), fixture('after.md')).length > 0);
  const check = (root) => spawnSync(process.execPath, [CLI, 'roadmap', 'check', '--cwd', root], { cwd: root, encoding: 'utf8' });
  // The status of the record changes the written entry with its row, as a real change of status does. Nothing else moves.
  const kept = project(fixture('before.md'), features);
  writeRoadmap(kept.root, { transition: { code: 'AA-1', from: 'PLANNED', to: 'COMPLETE' } });
  assert.equal(kept.read(), fixture('before.md').replaceAll('PLANNED', 'COMPLETE'));
  const right = check(kept.root), broken = check(project(generateRoadmapFromBase(fixture('after.md'), features), features).root);
  assert.equal(right.status, 0, right.stdout + right.stderr);
  assert.equal(broken.status, 1, broken.stdout);
  assert.match(broken.stdout, /heading .*without its text/);
});

const LOSES = {
  'a whole note instead of a status': '# R\n\n## Features — PLANNED\n\n' + TABLE.replace('PLANNED', 'private comment') + '\n',
  'a status-like note without a recognized status': '# R\n\n## Features — PLANNED\n\n' + TABLE.replace('PLANNED', 'PLANNED-ish') + '\n',
  'the same group twice with different text': '# R\n\n## Features — PLANNED\n\nFirst words\n\n## Features — PLANNED\n\n' + TABLE + '\n',
  'a preserved section without an end': '# R\n\n<!-- preserved-section: own -->\nOwn words\n\n## Features — PLANNED\n\n' + TABLE + '\n',
};
for (const [name, text] of Object.entries(LOSES)) {
  test('refused, the file stays: ' + name, () => {
    const { root, read } = project(text);
    assert.throws(() => writeRoadmap(root), (err) => /ROADMAP\.md was left as it is/.test(err.message) && /line \d+/.test(err.message));
    assert.equal(read(), text);
    const rt = checkRoundtrip(text, [feature('AA-1')]);
    assert.equal(rt.lossless, false);
  });
}
