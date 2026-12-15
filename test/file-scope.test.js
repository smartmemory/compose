/** file-scope.test.js (COMP-INITIATIVE-PATHS): a brief's file list, and when two lists name the same file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefFiles, globToRegExp, overlaps, patternsOverlap } from '../lib/file-scope.js';

test('only the "## Files" heading is read, backticked paths only, stopping at the next heading', () => {
  assert.deepEqual(briefFiles('# A\n\n## Files\n- `compose/a.js` · one\n- `compose/b/`\n\n## Notes\n- `compose/c.js`\n'), ['compose/a.js', 'compose/b/']);
  assert.deepEqual(briefFiles('# A\n\n## File list\n- `compose/a.js`\n'), []);
});

const same = [
  ['a literal path', 'compose/src/a.js', 'compose/src/a.js', true],
  ['two literal paths', 'compose/src/a.js', 'compose/src/b.js', false],
  ['a folder and a file in it', 'compose/src/', 'compose/src/deep/a.js', true],
  ['a folder and a file beside it', 'compose/src/', 'compose/srcs/a.js', false],
  ['a glob and a file it matches', 'compose/src/*.js', 'compose/src/a.js', true],
  ['one star crosses folders, as in the ops reader', 'compose/src/*.js', 'compose/src/deep/a.js', true],
  ['two stars too', 'compose/**/a.js', 'compose/src/deep/a.js', true],
  ['two globs that can meet', 'compose/src/*.js', 'compose/src/a*', true],
  ['two globs that cannot meet', 'compose/src/*.js', 'compose/lib/*.js', false],
];
for (const [name, a, b, want] of same) {
  test('overlap: ' + name, () => {
    assert.equal(Boolean(patternsOverlap(a, b)), want);
    assert.equal(Boolean(patternsOverlap(b, a)), want, 'the same answer the other way round');
  });
}

test('a shared CHANGELOG.md is not an overlap, and a real clash beside it still is', () => {
  assert.deepEqual([...overlaps(['compose/CHANGELOG.md'], ['compose/CHANGELOG.md'])], []);
  assert.equal([...overlaps(['compose/CHANGELOG.md', 'compose/a.js'], ['compose/CHANGELOG.md', 'compose/a.js'])].length, 1);
});

test('a glob is matched whole and its dots are literal', () => {
  const re = globToRegExp('compose/*.js');
  assert.ok(re.test('compose/a.js'));
  assert.ok(!re.test('compose/axjs') && !re.test('x/compose/a.js'));
});
