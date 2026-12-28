/** Two builds side by side that each wrote into CHANGELOG.md: both entries stay, and anything unclear waits for a person. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { mergeChangelog } from '../lib/build-work/changelog.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { sealWork } from '../lib/build-work/seal.js';
import { spliceChangelog } from '../lib/changelog-writer.js';

const FLAT = '# Changelog\n\n## [Unreleased]\n\n- Old one.\n\n- Old two.\n\n## 1.0\n\n### Added\n\n- First.\n';
const top = line => text => text.replace('## [Unreleased]\n\n', '## [Unreleased]\n\n- ' + line + '\n\n');
const end = line => text => text + '- ' + line + '\n';
const entry = (code, day = '2026-12-27') => text =>
  spliceChangelog(text, { date_or_version: day, code, summary: 'did ' + code, sections: { added: ['thing ' + code], fixed: ['bug ' + code] } }).content;
const count = (text, part) => text.split(part).length - 1;
const crlf = text => text.replace(/\n/g, '\r\n');

test('the entries of both builds stay whole, whichever comes first, wherever they stand', () => {
  const dated = entry('OLD-1')('# Changelog\n');
  for (const [name, base, a, b, both] of [
    ['same place', FLAT, top('A'), top('B'), ['- A\n', '- B\n']],
    ['two places in one build', FLAT, text => end('A2')(top('A')(text)), top('B'), ['- A\n', '- A2\n', '- B\n']],
    ['at the end', FLAT, end('A'), end('B'), ['- A\n', '- B\n']],
    ['tool, new day', '# Changelog\n', entry('A-1'), entry('B-1'), ['### A-1', '### B-1', '- bug A-1\n', '- bug B-1\n']],
    ['tool, new day above older text', FLAT, entry('A-1'), entry('B-1'), ['### A-1', '### B-1']],
    ['tool, day exists', dated, entry('A-1'), entry('B-1'), ['### OLD-1', '### A-1', '### B-1']],
    ['tool, two days', dated, entry('A-1', '2026-12-28'), entry('B-1', '2026-12-29'), ['## 2026-12-28', '## 2026-12-29']],
  ]) {
    for (const [mine, theirs] of [[a, b], [b, a]]) {
      const merged = mergeChangelog(base, mine(base), theirs(base));
      assert.ok(merged, name);
      for (const part of both) assert.equal(count(merged, part), 1, name + ' ' + part + '\n' + merged);
      for (const row of base.split('\n').filter(Boolean)) assert.ok(merged.includes(row), name + ' ' + row);
      assert.ok(count(merged, '## 2026-12-27') <= 1, name + ': one heading for the day');
      assert.doesNotMatch(merged, /\n\n\n|[^\n]\n#/, name + ': blank lines\n' + merged);
    }
  }
  const merged = mergeChangelog('# Changelog\n', entry('A-1')('# Changelog\n'), entry('B-1')('# Changelog\n'));
  assert.match(merged, /### A-1[^#]*thing A-1[^#]*bug A-1[^#]*### B-1[^#]*thing B-1[^#]*bug B-1/, 'no entry is torn');
});

test('the merge puts no blank line where neither build has one, and joins no paragraph to an item', () => {
  const tight = '# Changelog\n\n## Unreleased\n\n- before\n\n## 1.0\n\n- first\n';
  const add = (lines, base = tight) => base.replace('## Unreleased\n\n', '## Unreleased\n\n' + lines);
  assert.equal(mergeChangelog(tight, add('- A\n'), add('- B\n')), add('- A\n- B\n'));
  assert.equal(mergeChangelog(tight, add('- A\n- A2\n'), add('- B\n  more\n')), add('- A\n- A2\n- B\n  more\n'));
  assert.equal(mergeChangelog(FLAT, top('A')(FLAT), top('B')(FLAT)), top('A')(top('B')(FLAT)));
  assert.equal(mergeChangelog(tight, add('- A\n'), add('A paragraph.\n\n')), add('- A\n\nA paragraph.\n\n'));
});

test('the same text from both builds stands once', () => {
  assert.equal(count(mergeChangelog(FLAT, end('X')(top('Same')(FLAT)), top('Same')(FLAT)), '- Same\n'), 1);
  assert.equal(count(mergeChangelog(FLAT, top('Same')(top('A')(FLAT)), top('Same')(top('B')(FLAT))), '- Same\n'), 1);
});

test('a changed, moved or removed old line is for a person', () => {
  for (const [name, change] of [
    ['changed', text => text.replace('Old one.', 'Old one, corrected.')],
    ['removed', text => text.replace('- Old two.\n\n', '')],
    ['continued', text => text.replace('- Old one.\n', '- Old one.\n  More of it.\n')],
    ['released', text => text.replace('## [Unreleased]\n', '## [Unreleased]\n\n## 1.1\n')],
    ['swapped', text => text.replace('- Old one.\n\n- Old two.', '- Old two.\n\n- Old one.')],
    ['broken by two spaces at the end of a line, which Markdown reads', text => text.replace('- Old one.\n', '- Old one.  \n')],
  ]) {
    assert.equal(mergeChangelog(FLAT, change(top('A')(FLAT)), top('B')(FLAT)), null, name);
    assert.equal(mergeChangelog(FLAT, top('B')(FLAT), change(top('A')(FLAT))), null, name + ', other order');
  }
});

test('the line ending of the project is kept, also when a build wrote another one', () => {
  const windows = crlf(FLAT);
  for (const [base, mine, theirs] of [
    [windows, windows.replace('- Old one.', '- A\n\n- Old one.'), crlf(top('B')(FLAT))],
    [windows, top('A')(FLAT), crlf(top('B')(FLAT))],
  ]) {
    const merged = mergeChangelog(base, mine, theirs);
    assert.deepEqual([count(merged, '- A\r\n'), count(merged, '- B\r\n')], [1, 1]);
    assert.doesNotMatch(merged, /[^\r]\n/);
  }
  assert.doesNotMatch(mergeChangelog(FLAT, crlf(top('A')(FLAT)), top('B')(FLAT)), /\r/);
});

test('a heading in a code block is text of its entry', () => {
  const code = text => text.replace('- Old one.', '- A\n  ```\n## not a heading\n\n- not an item\n  ```\n\n- Old one.');
  const merged = mergeChangelog(FLAT, code(FLAT), top('B')(FLAT));
  assert.ok(merged.includes('- A\n  ```\n## not a heading\n\n- not an item\n  ```\n'));
  assert.ok(merged.includes('- B\n'));
});

/** Two finished builds of one project, each with its own change to one file. */
function pair(t, file, base, changes) {
  const root = project(t);
  put(root, file, base);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'log');
  const works = changes.map((change, i) => {
    const work = fixtureWork(t, root, 'AB'[i]);
    put(work.root, file, change(base));
    sealWork(work, { message: 'build(' + work.code + '): work' });
    return work;
  });
  return { root, works };
}

test('two real builds: both orders keep both entries, a changed line and another file wait in the copy', async t => {
  for (const order of [[0, 1], [1, 0]]) {
    const { root, works } = pair(t, 'CHANGELOG.md', FLAT, [entry('A-1'), entry('B-1')]);
    for (const i of order) await deliverWork(works[i], { verify: () => true });
    const text = read(root, 'CHANGELOG.md');
    assert.deepEqual([count(text, '### A-1'), count(text, '### B-1'), count(text, '## 2026-12-27')], [1, 1, 1]);
  }
  for (const [file, second] of [['CHANGELOG.md', text => text.replace('Old one.', 'Changed.')], ['NOTES.md', top('B')]]) {
    const { root, works } = pair(t, file, FLAT, [text => top('A')(text).replace('Old one.', file === 'NOTES.md' ? 'Old one.' : 'Mine.'), second]);
    await deliverWork(works[0]);
    const before = read(root, file);
    await assert.rejects(deliverWork(works[1], { verify: () => true }), error => error.message.includes(file) && error.conflict.files.length === 1);
    assert.equal(read(root, file), before);
  }
});

test('a draft of the person in the changelog is never merged into', async t => {
  const { root, works } = pair(t, 'CHANGELOG.md', FLAT, [top('A'), top('B')]);
  await deliverWork(works[0]);
  const draft = top('My draft')(read(root, 'CHANGELOG.md'));
  put(root, 'CHANGELOG.md', draft);
  const tip = git(root, 'rev-parse', 'HEAD');
  await assert.rejects(deliverWork(works[1], { verify: () => true }), /CHANGELOG\.md/);
  assert.equal(read(root, 'CHANGELOG.md'), draft);
  assert.equal(git(root, 'rev-parse', 'HEAD'), tip);
});
