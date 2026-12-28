/**
 * test/build-shared-documents.test.js: documents that all items share, changed by two builds and by a person
 * (COMP-V2-ACCEPTANCE-FIXES-1, fix27).
 *
 * Nearly every build adds a line to the change log, and always at the same place. That may neither lose a line nor hold a
 * build, wherever in the log both added. An old entry that both changed, and the same place in any other document, is a clash:
 * the second build is held and says where.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OPTS, assertKept, assertMerged, draftsOf, git, lost, project, put, read } from './helpers/private-build.js';
import { files, makes, sideBySide, source } from './helpers/private-pairs.js';

const LOG = 'CHANGELOG.md';
const BASE = '# Changelog\n\n## Unreleased\n\n- before\n\n## 1.0\n\n- first\n';
const line = (code) => `- ${code}: what it changed\n`;
const onTop = (text, code) => text.replace('## Unreleased\n\n', `## Unreleased\n\n${line(code)}`);
const count = (text, part) => text.split(part).length - 1;
const logs = (code, change = onTop) => (dir) => { makes(code)(dir); put(dir, LOG, change(read(dir, LOG), code)); };
const inHead = (p, file) => `${git(p.dir, 'show', `HEAD:${file}`)}\n`;
const setup = (t, options = {}) => project(t, { codes: ['FE-1', 'FE-2', 'BUG-1'], files: { [LOG]: BASE }, ...options });

// 1. The change log

for (const [first, second] of [['FE-1', 'FE-2'], ['FE-2', 'FE-1'], ['FE-1', 'BUG-1'], ['BUG-1', 'FE-1']]) {
  test(`both add a line at the top of CHANGELOG.md and ${first} ends before ${second}: both are merged, each line is there once`, OPTS, async (t) => {
    const p = setup(t);
    const { one, two } = await sideBySide(p, first, second, { works: { [first]: logs(first), [second]: logs(second) } });
    for (const run of [one, two]) { assert.equal(run.status, 'complete', run.why()); assertMerged(p, run); }
    const text = inHead(p, LOG);
    for (const code of [first, second]) assert.equal(count(text, line(code)), 1, text);
    assert.equal(text.replace(line(first), '').replace(line(second), ''), BASE, 'the rest of the log is as it was');
    const alone = git(p.dir, 'show', `${one.receipt.delivery.commit}:${LOG}`);
    assert.equal(count(alone, second + ':'), 0, 'the first commit holds no line of the other');
    assert.deepEqual(draftsOf(p.dir), {});
  });
}

test('both add a line at the end of the log: both are merged, each line is there once', OPTS, async (t) => {
  const p = setup(t);
  const atEnd = (text, code) => text + line(code);
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works: { 'FE-1': logs('FE-1', atEnd), 'FE-2': logs('FE-2', atEnd) } });
  for (const run of [one, two]) { assert.equal(run.status, 'complete', run.why()); assertMerged(p, run); }
  const text = inHead(p, LOG);
  assert.ok(text.startsWith(BASE), text);
  assert.deepEqual(text.slice(BASE.length).split('\n').filter(Boolean).sort(), ['FE-1', 'FE-2'].map((code) => line(code).trim()));
});

test('both change the same old entry of the log: the second is held with the log named, and no text is lost', OPTS, async (t) => {
  const p = setup(t);
  const corrects = (text, code) => text.replace('- first', `- first, as ${code} says`);
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works: { 'FE-1': logs('FE-1', corrects), 'FE-2': logs('FE-2', corrects) } });
  assertMerged(p, one);
  assertKept(p, two);
  assert.deepEqual(two.receipt.conflict.files, [LOG]);
  assert.equal(inHead(p, LOG), corrects(BASE, 'FE-1'));
  assert.equal(`${git(two.receipt.cwd, 'show', `${two.receipt.seal.commit}:${LOG}`)}\n`, corrects(BASE, 'FE-2'));
});

test('one adds a line at the top of the log and the other changes an old entry: both are merged', OPTS, async (t) => {
  const p = setup(t);
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works: { 'FE-1': logs('FE-1'), 'FE-2': logs('FE-2', (text) => text.replace('- first', '- first, corrected')) } });
  for (const run of [one, two]) assertMerged(p, run);
  assert.equal(inHead(p, LOG), onTop(BASE, 'FE-1').replace('- first', '- first, corrected'));
});

for (const [how, options] of [['is resumed', {}], ['is started anew', { fresh: true }]]) {
  test(`a build that wrote in the log and broke off holds nobody back, and its line is merged when it ${how}`, OPTS, async (t) => {
    const p = setup(t);
    await p.failed('FE-1', { make: logs('FE-1'), check: lost });
    const two = await p.completed('FE-2', { make: logs('FE-2') });
    assertMerged(p, two);
    assert.equal(count(inHead(p, LOG), 'FE-1'), 0);
    const one = await p.completed('FE-1', options.fresh ? { make: logs('FE-1') } : {}, options);
    assertMerged(p, one);
    for (const code of ['FE-1', 'FE-2']) assert.equal(count(inHead(p, LOG), line(code)), 1);
  });
}

const MINE = '- mine, not saved\n';
for (const when of ['before both began', 'while both were at work', 'between the two merges']) {
  test(`a person has a draft in the log since ${when}: it is never committed or lost, and the builds wait for it`, OPTS, async (t) => {
    const p = setup(t);
    const draft = () => put(p.dir, LOG, read(p.dir, LOG).replace('- first\n', `- first\n${MINE}`));
    if (when.startsWith('before')) draft();
    const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', {
      works: { 'FE-1': (dir) => { logs('FE-1')(dir); if (when.startsWith('while')) draft(); }, 'FE-2': logs('FE-2') },
      between: () => { if (when.startsWith('between')) draft(); },
    });
    const waits = when.startsWith('between') ? [two] : [one, two];
    if (waits.length === 1) assertMerged(p, one);
    for (const run of waits) assertKept(p, run, /CHANGELOG\.md/);
    assert.equal(count(read(p.dir, LOG), MINE), 1);
    assert.equal(git(p.dir, 'log', '--all', '-S', MINE.trim(), '--format=%h'), '');
    for (const run of waits) assert.equal(git(run.receipt.cwd, 'show', `${run.receipt.seal.commit}:${source(run.receipt.code)}`), run.receipt.code);
  });
}

// 2. The other documents

const DOCUMENTS = { 'docs/context/decisions.md': '# Decisions\n\n## One\n\nFirst.\n', 'docs/journal/README.md': '# Journal\n\n| Date | Entry |\n|---|---|\n| 1 | first |\n', 'docs/bugs/INDEX.md': '# Bugs\n\n- BUG-0 — first\n' };
for (const [file, text] of Object.entries(DOCUMENTS)) {
  const adds = (code) => (dir) => { makes(code)(dir); put(dir, file, `${read(dir, file)}${line(code)}`); };

  test(`one build alone adds a line to ${file}: it is in its commit`, OPTS, async (t) => {
    const p = setup(t, { files: DOCUMENTS });
    const run = await p.completed('FE-1', { make: adds('FE-1') });
    assertMerged(p, run);
    assert.deepEqual(p.commitOf('FE-1').filter((name) => !name.endsWith('.json')), [file, ...files('FE-1')].sort());
  });

  test(`both add a line at the end of ${file}: the second is held with that file named, and no line is lost`, OPTS, async (t) => {
    const p = setup(t, { files: DOCUMENTS });
    const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works: { 'FE-1': adds('FE-1'), 'FE-2': adds('FE-2') } });
    assertMerged(p, one);
    assertKept(p, two);
    assert.ok(two.receipt.reason.includes(file), two.receipt.reason);
    assert.deepEqual(two.receipt.conflict.files, [file]);
    assert.notEqual(p.status('FE-2'), 'COMPLETE');
    assert.equal(inHead(p, file), text + line('FE-1'));
    assert.equal(`${git(two.receipt.cwd, 'show', `${two.receipt.seal.commit}:${file}`)}\n`, text + line('FE-2'));
  });
}

test('the roadmap belongs to Compose: a build that rewrites it is held with the file named, and the project keeps its own', OPTS, async (t) => {
  const p = setup(t, { files: { 'ROADMAP.md': '# Roadmap\n' } });
  const run = await p.failed('FE-1', { make: (dir) => { makes('FE-1')(dir); put(dir, 'ROADMAP.md', '# Mine now\n'); } });
  assertKept(p, run);
  assert.match(run.why(), /ROADMAP\.md/);
  assert.doesNotMatch(read(p.dir, 'ROADMAP.md'), /Mine now/);
  assert.equal(read(run.receipt.cwd, source('FE-1')), 'FE-1\n');
});
