/**
 * test/build-tool-results.test.js: what an agent reports about its tools is no proof of a write, and what it wrote needs no
 * report (COMP-V2-ACCEPTANCE-FIXES-1). Counted is what lies in the folder of the build when its steps are done.
 *
 * The person's drafts in the project are test/build-while-you-work.test.js, the Compose tools test/build-tool-records.test.js.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { OPTS, assertMerged, draftsOf, git, isRecord, project, put, read, sh } from './helpers/private-build.js';

const use = (id, tool, input, more = {}) => ({ type: 'tool_use', tool_use_id: id, tool, input, ...more });
const reply = (id, ok = true, output = '') => ({ type: 'tool_result', tool_use_id: id, ok, output });
const patch = (changes, ok = true) => {
  const paths = changes.flatMap((change) => (change.move_path ? [change.path, change.move_path] : [change.path]));
  return { type: 'tool_use', tool: 'edit', ok, input: { file_path: paths[0], file_paths: paths, file_changes: changes } };
};
const own = (p) => (p.commitOf('FE-1') ?? []).filter((file) => !isRecord(file));

async function commits(t, work, files) {
  const p = project(t);
  const run = await p.completed('FE-1', work);
  assertMerged(p, run);
  assert.deepEqual(own(p), files);
  assert.deepEqual(draftsOf(p.dir), {}, 'nothing stays uncommitted');
  return { p, run };
}

// 1. Every way of writing

const WAYS = {
  'an edit tool': [(dir, tell) => { tell('Edit', { file_path: join(dir, 'sum.js') }); put(dir, 'sum.js', 'x\n'); }, ['sum.js']],
  'a command that makes a file no manifest names': [(dir, tell) => { tell('Bash', { command: 'npx tsc --init' }); put(dir, 'tsconfig.json', '{}\n'); }, ['tsconfig.json']],
  'a command with a quoted destination': [(dir, tell) => { const command = 'echo hi > "my file.js"'; tell('Bash', { command }); sh(dir, command); }, ['my file.js']],
  'a script that writes the file it got as an argument': [(dir, tell) => { tell('Bash', { command: 'node scripts/check.js shared.js' }); put(dir, 'shared.js', 'x\n'); }, ['shared.js']],
  'a patch, and a formatter that made one file more': [function* (dir) {
    put(dir, 'mine.js', 'patch\n'); put(dir, 'extra.js', 'formatter\n');
    yield patch([{ path: 'mine.js', kind: 'add' }]);
  }, ['extra.js', 'mine.js']],
  'a tool and then a patch': [function* (dir) {
    yield use('1', 'Write', { file_path: join(dir, 'earlier.js') });
    put(dir, 'earlier.js', 'x\n');
    yield reply('1');
    put(dir, 'later.js', 'x\n');
    yield patch([{ path: 'later.js', kind: 'add' }]);
  }, ['earlier.js', 'later.js']],
  'edits with a search in between': [(dir, tell) => {
    put(dir, 'sum.js', 'one\n'); tell('Edit', { file_path: 'sum.js' });
    tell('Bash', { command: 'grep -rn sum .' });
    put(dir, 'sum.js', 'two\n'); tell('Edit', { file_path: 'sum.js' });
  }, ['sum.js']],
  'no report at all': [(dir) => put(dir, 'quiet.js', 'x\n'), ['quiet.js']],
};
for (const [what, [make, files]] of Object.entries(WAYS)) {
  test(`every way of writing reaches the commit: ${what}`, OPTS, async (t) => { await commits(t, { make }, files); });
}

test('edits of one file through two steps are one change', OPTS, async (t) => {
  const edit = (text) => (dir, tell) => { tell('Edit', { file_path: join(dir, 'sum.js') }); put(dir, 'sum.js', text); };
  const { p } = await commits(t, { make: edit('one\n'), check: edit('two\n') }, ['sum.js']);
  assert.equal(read(p.dir, 'sum.js'), 'two\n');
});

// 2. Reports that are not true

const UNTRUE = {
  refused: () => [reply('log', false)],
  'never answered': () => [],
  'answered as a repetition': () => [reply('log', true, '{"idempotent":true}')],
  'answered without its list of files': () => [reply('log', true, '{"ok":true}')],
  'answered with a damaged list': () => [reply('log', true, '{"_compose_writes":null}')],
  'answered with an empty list': () => [reply('log', true, '{"_compose_writes":[]}')],
  'answered as a success': () => [reply('log', true, '{"_compose_writes":["CHANGELOG.md"]}')],
};
for (const [what, answer] of Object.entries(UNTRUE)) {
  test(`a report of a write that did not happen is in no commit, and the person's draft stays: ${what}`, OPTS, async (t) => {
    const p = project(t, { files: { 'CHANGELOG.md': '# Changes\n' } });
    put(p.dir, 'CHANGELOG.md', 'my draft\n');
    const before = draftsOf(p.dir);
    const run = await p.completed('FE-1', { *make(dir) {
      yield use('log', 'mcp__compose__add_changelog_entry', { code: 'FE-1' });
      yield* answer();
      yield use('w', 'Write', { file_path: join(p.dir, 'CHANGELOG.md') });
      yield reply('w', false);
      put(dir, 'sum.js', 'work\n');
    } });
    assertMerged(p, run);
    assert.deepEqual(own(p), ['sum.js']);
    assert.deepEqual(draftsOf(p.dir), before);
    assert.equal(git(p.dir, 'show', 'HEAD:CHANGELOG.md'), '# Changes');
  });
}

test('reports out of order, late, doubled and from a lane: only what was written is committed', OPTS, async (t) => {
  await commits(t, {
    *make(dir) {
      for (const [id, file] of [['1', 'refused.js'], ['2', 'mine.js'], ['3', 'late.js']]) yield use(id, 'Write', { file_path: join(dir, file) });
      yield { ...reply('1'), lane: { itemIndex: 0 } };
      put(dir, 'mine.js', 'x\n');
      yield reply('2');
      yield reply('1', false);
      yield reply('2');
    },
    *check(dir) { put(dir, 'late.js', 'x\n'); yield reply('3'); yield reply('3', false); },
  }, ['late.js', 'mine.js']);
});

test('a failed patch that changed one of its files: the change is committed, the other file is not invented', OPTS, async (t) => {
  await commits(t, { *make(dir) {
    put(dir, 'sum.js', 'part of the patch\n');
    yield patch([{ path: 'sum.js', kind: 'update' }, { path: 'absent.md', kind: 'add' }], false);
  } }, ['sum.js']);
});

test('the reply text of a tool is not kept', OPTS, async (t) => {
  const { p } = await commits(t, { *make(dir) {
    yield use('1', 'Read', { file_path: join(dir, 'sum.js') });
    yield reply('1', false, 'private answer 4711');
    put(dir, 'sum.js', 'x\n');
  } }, ['sum.js']);
  assert.ok(existsSync(join(p.dir, '.compose/build-stream.jsonl')), 'the stream of the build is there');
  assert.equal(sh(p.dir, 'grep -rl "private answer 4711" . || true'), '', 'no file of the project has the text');
});

// 3. Moves and removals

const move = (dir) => renameSync(join(dir, 'old.txt'), join(dir, 'history.txt'));
const MOVES = {
  'a move that the patch names': [function* (dir) { move(dir); yield patch([{ path: 'old.txt', kind: 'update', move_path: 'history.txt' }]); }, ['history.txt', 'old.txt']],
  'a move that the patch calls a change': [function* (dir) { move(dir); put(dir, 'history.txt', 'edited\n'); yield patch([{ path: 'old.txt', kind: 'update' }]); }, ['history.txt', 'old.txt']],
  'a move by a command': [(dir, tell) => { tell('Bash', { command: 'mv old.txt history.txt' }); move(dir); }, ['history.txt', 'old.txt']],
  'a removal that the patch names': [function* (dir) { rmSync(join(dir, 'old.txt')); yield patch([{ path: 'old.txt', kind: 'delete' }]); }, ['old.txt']],
  'a removal beside new files': [function* (dir) {
    rmSync(join(dir, 'old.txt')); put(dir, 'second file.js', 'x\n');
    yield patch([{ path: 'second file.js', kind: 'add' }, { path: 'old.txt', kind: 'delete' }]);
  }, ['old.txt', 'second file.js']],
};
for (const [what, [make, files]] of Object.entries(MOVES)) {
  test(`moves and removals arrive whole: ${what}`, OPTS, async (t) => {
    const { p } = await commits(t, { make }, files);
    assert.equal(existsSync(join(p.dir, 'old.txt')), false);
    assert.equal(existsSync(join(p.dir, 'history.txt')), files.includes('history.txt'));
  });
}

// 4. Another name of the folder

test('a project opened through a link: the work is merged in the real folder, under its real name', OPTS, async (t) => {
  const p = project(t);
  const alias = `${p.dir}-alias`;
  symlinkSync(p.dir, alias, 'junction');
  t.after(() => rmSync(alias, { force: true }));
  const run = await p.completed('FE-1', { *make(dir) {
    put(dir, 'mine.js', 'saved\n');
    yield patch([{ path: join(alias, 'mine.js'), kind: 'add' }]);
  } }, { cwd: alias });
  assertMerged(p, run);
  assert.equal(realpathSync(run.receipt.project), p.dir);
  assert.deepEqual(own(p), ['mine.js']);
  assert.deepEqual(draftsOf(p.dir), {});
});
