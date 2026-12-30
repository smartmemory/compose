import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseRoadmap } from '../lib/roadmap-parser.js';
import { parseJournalIndex, writeJournalEntry } from '../lib/journal-writer.js';
import { lockStatus, withStatusLock } from '../lib/status-lock.js';
import { scanFeatures } from '../server/feature-scan.js';
import { documentState } from '../lib/document-state.js';
import { discoverWorkspaces } from '../lib/discover-workspaces.js';

function pair(t, keys) {
  // On a Mac the temp folder is reached through a link (/var is /private/var), and Compose answers with real paths.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'test_shared_writes_')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const first = join(home, 'first'), other = join(home, 'other');
  const journal = join(first, 'docs/journal');
  const roadmap = join(first, 'ROADMAP.md');
  const features = join(first, 'docs/features');
  mkdirSync(journal, { recursive: true });
  mkdirSync(features);
  writeFileSync(roadmap, '# Plan\n');
  mkdirSync(join(other, '.compose'), { recursive: true });
  const targets = { journal, roadmap, features };
  const paths = {};
  for (const key of keys) {
    paths[key] = join(other, 'linked-' + key);
    symlinkSync(targets[key], paths[key], key === 'roadmap' ? 'file' : 'dir');
  }
  writeFileSync(join(other, '.compose/compose.json'), JSON.stringify({ paths }));
  return { first, other, journal };
}

for (const key of ['roadmap', 'features']) {
  test('a second workspace waits for a shared ' + key + ' writer through an absolute link', async t => {
    const { first, other } = pair(t, [key]);
    const release = await lockStatus(first);
    const job = withStatusLock(other, () => 'entered');
    try {
      assert.equal(await Promise.race([job, wait(100, 'waiting')]), 'waiting');
    } finally { release(); }
    assert.equal(await job, 'entered');
  });
}

test('locking refuses a missing external document parent without creating it', async t => {
  const { first, other } = pair(t, []);
  const missing = join(first, '..', 'not-mounted', 'docs');
  writeFileSync(join(other, '.compose/compose.json'), JSON.stringify({ paths: {
    features: join(missing, 'features'), roadmap: join(missing, 'ROADMAP.md'),
  } }));
  await assert.rejects(withStatusLock(other, () => {}), /configured features path parent does not exist/);
  assert.equal(existsSync(missing), false);
});

test('concurrent feature commands across workspaces leave one row and record per code in a shared external folder', async t => {
  // Feature readers accept explicit external storage, never the inside of another enrolled workspace.
  const { first, other } = pair(t, []);
  const shared = join(first, '..', 'shared');
  const paths = { features: join(shared, 'features'), roadmap: join(shared, 'ROADMAP.md') };
  mkdirSync(paths.features, { recursive: true });
  writeFileSync(paths.roadmap, '# Plan\n');
  mkdirSync(join(first, '.compose'));
  for (const root of [first, other]) writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths }));
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  const codes = ['PAIR-1', 'PAIR-2', 'PAIR-3', 'PAIR-4'];
  const results = await Promise.allSettled(codes.map((code, i) =>
    promisify(execFile)(process.execPath, [cli, 'feature', code, 'Shared work'], {
      cwd: i % 2 ? other : first, env: { ...process.env, COMPOSE_NO_UPDATE_CHECK: '1', HOME: first }, timeout: 60_000,
    })));
  for (const result of results) assert.equal(result.status, 'fulfilled', result.reason?.message);
  const rows = parseRoadmap(readFileSync(paths.roadmap, 'utf8'));
  assert.deepEqual(rows.map(row => row.code).sort(), codes);
  for (const code of codes) assert.ok(existsSync(join(paths.features, code, 'feature.json')));
});

const note = {
  date: '2026-12-26', slug: 'first-note', summary_for_index: 'First note',
  sections: { what_happened: 'One', what_we_built: 'Two', what_we_learned: 'Three', open_threads: 'Four' },
};
const header = '# Notes\n\n## Entries\n\n| Date | Entry | Summary |\n|------|-------|---------|\n';

for (const nested of ['docs', 'project']) test('saving shared documents does not enroll the surrounding repository, nested=' + nested, async t => {
  const { first, journal } = pair(t, []);
  const docs = join(first, 'docs');
  const gitRoot = nested === 'docs' ? docs : join(first, '..');
  const roadmap = join(docs, 'ROADMAP.md');
  mkdirSync(join(first, '.compose'));
  writeFileSync(join(first, '.compose/compose.json'), JSON.stringify({ paths: { roadmap, features: join(docs, 'features') } }));
  writeFileSync(roadmap, '# Product roadmap\n');
  await promisify(execFile)('git', ['-C', gitRoot, 'init', '-q']);
  const roots = () => discoverWorkspaces(gitRoot).candidates.map(row => row.root).sort();
  const before = roots();
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], {
    cwd: first, env: { ...process.env, COMPOSE_NO_UPDATE_CHECK: '1', HOME: first }, timeout: 60_000,
  });
  await run('feature', 'NEST-1', 'First entry');
  await writeJournalEntry(first, note);
  assert.deepEqual(roots(), before, 'the documents repository is not another workspace');
  assert.equal(existsSync(join(gitRoot, '.compose')), false);
  for (const [path, kind] of [[roadmap, 'status.lock'], [join(docs, 'features'), 'feature-status.lock'],
    [join(journal, 'README.md'), 'journal.pending']]) {
    assert.ok(documentState(path, kind).startsWith(first + '/'), 'a nested project only writes inside its own tree');
  }
  await run('feature', 'NEST-2', 'Second entry');
  const shown = await run('roadmap', 'show');
  assert.match(shown.stdout, /NEST-2/);
  assert.deepEqual(parseRoadmap(readFileSync(roadmap, 'utf8')).map(row => row.code).sort(), ['NEST-1', 'NEST-2']);
  const { stdout } = await promisify(execFile)('git', ['-C', gitRoot, 'status', '--porcelain', '--untracked-files=all']);
  assert.doesNotMatch(stdout, /compose-documents|documents\/|\.lock|pending/);
});

test('the server and CLI share writable document locks with read-only Git metadata', async t => {
  const { first, other, journal } = pair(t, ['journal', 'roadmap', 'features']);
  mkdirSync(join(first, '.compose'));
  writeFileSync(join(first, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'ROADMAP.md' } }));
  const git = (...args) => promisify(execFile)('git', ['-C', first, ...args]);
  await git('init', '-q');
  const metadata = join(first, '.git');
  const index = join(journal, 'README.md');
  const before = documentState(index, 'journal.lock');
  chmodSync(metadata, 0o555);
  try {
    assert.equal(documentState(join(other, 'linked-journal/README.md'), 'journal.lock'), before);
    assert.ok(!before.startsWith(metadata + '/'));
    const release = await lockStatus(first);
    const waiting = withStatusLock(other, () => 'entered');
    try {
      assert.equal(await Promise.race([waiting, wait(100, 'waiting')]), 'waiting');
      const { stdout } = await git('status', '--porcelain', '--untracked-files=all');
      assert.doesNotMatch(stdout, /documents|\.lock|pending/);
    } finally { release(); }
    assert.equal(await waiting, 'entered');
    const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
    await promisify(execFile)(process.execPath, [cli, 'feature', 'LOCK-1', 'Try this'], {
      cwd: first, env: { ...process.env, COMPOSE_NO_UPDATE_CHECK: '1', HOME: first }, timeout: 60_000,
    });
    assert.equal(parseRoadmap(readFileSync(join(first, 'ROADMAP.md'), 'utf8'))[0].code, 'LOCK-1');
    await writeJournalEntry(other, note);
    assert.equal(parseJournalIndex(readFileSync(index, 'utf8')).rows.length, 1);
  } finally { chmodSync(metadata, 0o755); }
});

test('a shared journal waits for another host and recovers when its heartbeat gets old', async t => {
  const { other, journal } = pair(t, ['journal']);
  const index = join(journal, 'README.md');
  writeFileSync(index, header);
  const lock = documentState(index, 'journal.lock');
  mkdirSync(lock);
  writeFileSync(join(lock, 'other'), JSON.stringify({ host: 'test_other_host.invalid', pid: 42 }));
  const save = writeJournalEntry(other, note);
  assert.equal(await Promise.race([save, wait(120, 'waiting')]), 'waiting');
  assert.equal(readFileSync(index, 'utf8'), header);
  const expired = new Date(Date.now() - 25000);
  utimesSync(lock, expired, expired);
  assert.equal((await save).session_number, 0);
  assert.equal(existsSync(lock), false);
});

test('two projects saving to a shared journal keep both rows and allocate different session numbers', async t => {
  const { first, other, journal } = pair(t, ['journal']);
  const index = join(journal, 'README.md');
  writeFileSync(index, header);
  writeFileSync(index + '.tmp', 'unrelated draft');
  // Pause the first process just before its note gets its name, with its counter and list already read.
  const child = promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { existsSync, writeFileSync } from 'node:fs';
    import { writeJournalEntry, _fsHooks } from ${JSON.stringify(new URL('../lib/journal-writer.js', import.meta.url).href)};
    const rename = _fsHooks.renameSync;
    _fsHooks.renameSync = (src, dest) => {
      if (dest.endsWith('first-note.md')) {
        writeFileSync('paused', '');
        const clock = new Int32Array(new SharedArrayBuffer(4));
        const end = Date.now() + 7000;
        while (!existsSync('resume') && Date.now() < end) Atomics.wait(clock, 0, 0, 10);
      }
      rename(src, dest);
    };
    await writeJournalEntry(process.cwd(), ${JSON.stringify(note)});
  `], { cwd: first, timeout: 60_000 });
  const finished = child.then(() => null, error => error);
  const end = Date.now() + 6000;
  while (!existsSync(join(first, 'paused')) && Date.now() < end) await wait(10);
  let second;
  try {
    assert.ok(existsSync(join(first, 'paused')));
    second = writeJournalEntry(other, { ...note, slug: 'next-note', summary_for_index: 'Next note' });
    await Promise.race([second, wait(150)]);
  } finally {
    writeFileSync(join(first, 'resume'), '');
    assert.ifError(await finished);
  }
  await second;
  const { rows } = parseJournalIndex(readFileSync(index, 'utf8'));
  assert.deepEqual(rows.map(row => row.session_number), [1, 0]);
  assert.deepEqual(rows.map(row => row.summary), ['Next note', 'First note']);
  for (const row of rows) assert.ok(existsSync(join(journal, row.link_path)));
  assert.equal(readFileSync(index + '.tmp', 'utf8'), 'unrelated draft');
  assert.equal(readdirSync(journal).length, 4);
});

function interruptNote(first) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { writeJournalEntry, _fsHooks } from ${JSON.stringify(new URL('../lib/journal-writer.js', import.meta.url).href)};
    const rename = _fsHooks.renameSync;
    _fsHooks.renameSync = (...args) => { rename(...args); process.kill(process.pid, 'SIGKILL'); };
    await writeJournalEntry(process.argv[1], JSON.parse(process.argv[2]));
  `, first, JSON.stringify(note)], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
}

for (const git of [true, false]) test('the next journal save recovers a missing row without replacing handwritten lines, git=' + git, async t => {
  const { first, other, journal } = pair(t, ['journal']);
  if (git) await promisify(execFile)('git', ['-C', first, 'init', '-q']);
  const index = join(journal, 'README.md');
  const words = '| A handwritten row |\n\n## Postscript\n\nKeep this text.\n';
  writeFileSync(index, header + words);
  // Interrupt the real writer after the note, before the index. Removing a
  // row from a successful save is a person's edit and must stay removed.
  interruptNote(first);
  if (git) {
    const { stdout } = await promisify(execFile)('git', ['-C', first, 'status', '--porcelain', '--untracked-files=all', '--', 'docs']);
    assert.doesNotMatch(stdout, /pending|\.lock/);
  }
  const saved = { path: join(journal, '2026-12-26-session-0-first-note.md') };
  const text = readFileSync(saved.path, 'utf8');
  assert.equal(readFileSync(index, 'utf8'), header + words);
  await writeJournalEntry(other, { ...note, slug: 'next-note', summary_for_index: 'Next note' });
  const after = readFileSync(index, 'utf8');
  assert.deepEqual(parseJournalIndex(after).rows.map(row => row.session_number), [1, 0, null]);
  assert.ok(after.endsWith(words));
  assert.equal(readFileSync(saved.path, 'utf8'), text);
  assert.equal((await writeJournalEntry(first, note)).index_line, 8);
  assert.equal(readFileSync(index, 'utf8'), after);
  writeFileSync(index, header + words);
  await writeJournalEntry(first, { ...note, slug: 'last-note', summary_for_index: 'Last note' });
  const trimmed = readFileSync(index, 'utf8');
  assert.deepEqual(parseJournalIndex(trimmed).rows.map(row => row.session_number), [2, null]);
  assert.ok(trimmed.endsWith(words));
  assert.equal(readFileSync(saved.path, 'utf8'), text);
});

for (const git of [true, false]) test('an interrupted note and a changed list give a warning without restoring removed rows, git=' + git, async t => {
  const { first, journal } = pair(t, []);
  if (git) await promisify(execFile)('git', ['-C', first, 'init', '-q']);
  const index = join(journal, 'README.md');
  writeFileSync(index, header);
  interruptNote(first);
  const edited = header + '\nAn edit to preserve.\n';
  writeFileSync(index, edited);
  const replay = await writeJournalEntry(first, note);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.index_line, -1);
  assert.match(replay.warning, /first-note\.md.*README\.md/);
  assert.equal(readFileSync(index, 'utf8'), edited);
  const next = await writeJournalEntry(first, { ...note, slug: 'next', summary_for_index: 'Next' });
  assert.equal(next.warning, undefined);
  assert.deepEqual(parseJournalIndex(readFileSync(index, 'utf8')).rows.map(row => row.summary), ['Next']);
});

test('a pending note is recovered even if the journal joined Git in the meantime', async t => {
  const { first, journal } = pair(t, []);
  const index = join(journal, 'README.md');
  writeFileSync(index, header);
  interruptNote(first);
  await promisify(execFile)('git', ['-C', first, 'init', '-q']);
  await writeJournalEntry(first, { ...note, slug: 'next', summary_for_index: 'Next' });
  assert.deepEqual(parseJournalIndex(readFileSync(index, 'utf8')).rows.map(row => row.summary), ['Next', 'First note']);
});

test('a damaged recovery marker is preserved for inspection and does not block the next save', async t => {
  for (const raw of ['', '{', 'x'.repeat(4100)]) {
    const { first, journal } = pair(t, []);
    const index = join(journal, 'README.md');
    writeFileSync(index, header);
    const pending = documentState(index, 'journal.pending');
    writeFileSync(pending, raw);
    await assert.rejects(writeJournalEntry(first, note), err => err.code === 'JOURNAL_RECOVERY' && /retry|try again/i.test(err.message));
    assert.equal(readFileSync(index, 'utf8'), header);
    const found = readdirSync(journal).find(name => name.includes('pending.invalid-'));
    assert.ok(found);
    assert.equal(readFileSync(join(journal, found), 'utf8'), raw);
    assert.equal((await writeJournalEntry(first, note)).session_number, 0);
  }
});

test('a forced note update respects a hand-labeled link or an intentionally removed row', async t => {
  const { first, journal } = pair(t, []);
  const index = join(journal, 'README.md');
  const { path } = await writeJournalEntry(first, note);
  for (const line of ['| Date | [My label](../journal/2026-12-26-session-0-first-note.md#details) | Edited |\n', '']) {
    writeFileSync(index, header + line);
    const edited = { ...note, summary_for_index: 'New words', force: true };
    const result = await writeJournalEntry(first, edited);
    assert.equal(result.index_line, line ? 7 : -1);
    assert.equal(readFileSync(index, 'utf8'), header + line);
    assert.match(readFileSync(path, 'utf8'), /New words/);
  }
});

test('a tracker scan skips internal directories even if a writer stopped mid-save', t => {
  const { first } = pair(t, []);
  const dir = join(first, 'docs/features');
  for (const name of ['.compose-feature-status.lock', '.compose-feature-status.lock.1234', 'REAL-1']) mkdirSync(join(dir, name));
  assert.deepEqual(scanFeatures(dir).map(feature => feature.name), ['REAL-1']);
});

test('shared status locks stay outside the tracked files even in a linked checkout', async t => {
  const { first } = pair(t, []);
  const git = async (...args) => (await promisify(execFile)('git', ['-C', first, ...args])).stdout.trim();
  await git('init', '-q');
  await git('add', 'ROADMAP.md');
  await git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', 'commit', '-qm', 'test project');
  const linked = join(first, '..', 'checkout');
  await git('worktree', 'add', '-q', '--detach', linked);
  for (const root of [first, linked]) {
    const status = () => git('-C', root, 'status', '--porcelain', '--untracked-files=all', '--', 'ROADMAP*', 'docs');
    await withStatusLock(root, async () => assert.equal(await status(), ''));
  }
  assert.equal(existsSync(join(linked, 'docs/features')), false);
});

test('a journal with a different layout names the file and the repair without exposing a project path', async t => {
  const { first, journal } = pair(t, []);
  const index = join(journal, 'README.md');
  writeFileSync(index, '# Notes\n');
  await assert.rejects(writeJournalEntry(first, note), err => {
    assert.equal(err.code, 'JOURNAL_INDEX_FORMAT');
    assert.match(err.message, /README\.md/);
    assert.match(err.message, /## Entries/);
    assert.match(err.message, /Date.*Entry.*Summary/);
    assert.equal(err.message.includes(first), false);
    return true;
  });
  assert.equal(readFileSync(index, 'utf8'), '# Notes\n');
});
