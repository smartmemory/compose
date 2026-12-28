// The server dies while it saves a note: the second try of the same note gives that note back, never a second one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
// A server process of its own that saves one note. With `dieAfter` it is killed right after that many files were put in place.
const SAVE = `
  import http from 'node:http';
  import express from 'express';
  const [root, body, dieAfter] = process.argv.slice(1);
  const { attachJournalRoutes } = await import(process.cwd() + '/server/journal-routes.js');
  const { _fsHooks } = await import(process.cwd() + '/lib/journal-writer.js');
  const rename = _fsHooks.renameSync;
  let left = Number(dieAfter);
  _fsHooks.renameSync = (...args) => { rename(...args); if (left && --left === 0) process.kill(process.pid, 'SIGKILL'); };
  const app = express();
  app.use(express.json());
  attachJournalRoutes(app, { projectRoot: root, requireSensitiveToken: (req, res, next) => next() });
  const server = http.createServer(app).listen(0, '127.0.0.1', async () => {
    const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/journal',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    console.log(JSON.stringify({ status: answer.status, body: await answer.json() }));
    process.exit(0);
  });`;
const NOTE = {
  summary: 'Same title', mark: 'note-1',
  sections: { what_happened: 'One.', what_we_built: 'Two.', what_we_learned: 'Three.', open_threads: 'Four.' },
};

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'journal-crash-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/journal'), { recursive: true });
  writeFileSync(join(root, 'docs/journal/README.md'), '# Developer Journal\n\n## Entries\n\n| Date | Entry | Summary |\n|------|-------|---------|\n');
  const save = (note, dieAfter = 0) => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', SAVE, root, JSON.stringify(note), String(dieAfter)],
      { cwd: REPO, encoding: 'utf8', timeout: 60000 });
    if (dieAfter) {
      assert.equal(run.signal, 'SIGKILL', run.stderr);
      // It left its locks. The next try takes them over at once, because their holder is gone.
      return null;
    }
    assert.ok(run.stdout, run.stderr);
    return JSON.parse(run.stdout);
  };
  const notes = () => readdirSync(join(root, 'docs/journal')).filter((name) => name.includes('same-title'));
  const rows = () => readFileSync(join(root, 'docs/journal/README.md'), 'utf8').split('\n').filter((line) => line.includes('Same title'));
  return { root, save, notes, rows };
}

test('a row removed by hand after the list swap stays removed even when the same save is retried', t => {
  const { save, notes, rows, root } = project(t);
  const index = join(root, 'docs/journal/README.md');
  const before = readFileSync(index, 'utf8');
  save(NOTE, 2);
  assert.equal(rows().length, 1);
  writeFileSync(index, before);
  assert.equal(save(NOTE).status, 200);
  assert.equal(notes().length, 1);
  assert.equal(readFileSync(index, 'utf8'), before);
});

test('a hand-written link to the saved note counts, even after a crash', t => {
  for (const kind of ['encoded', 'reference', 'html', 'unrelated']) {
    const { root, save, notes } = project(t);
    save(NOTE, 1);
    const path = join(root, 'docs/journal/README.md');
    const [note] = notes();
    const links = {
      encoded: `[mine](./${note.replaceAll('-', '%2D')}#details)`,
      reference: `[my note][A]\n\n[a]: <./${note}>`,
      html: `<a href="${note}">mine</a>`,
      unrelated: `[other](other/${note}) [bad](%xy)\n\n[unused]: ${note}`,
    };
    const index = readFileSync(path, 'utf8') + '\n' + links[kind] + '\n';
    writeFileSync(path, index);
    const answer = save(NOTE);
    assert.equal(answer.status, 200, kind);
    if (kind === 'unrelated') assert.match(answer.body.warning, /missing from README/);
    else assert.equal(answer.body.warning, undefined, kind);
    assert.equal(readFileSync(path, 'utf8'), index);
    assert.equal(notes().length, 1);
  }
});

test('editing the interrupted note keeps the edit and recovers its missing row on the next save', t => {
  const { save, notes, rows, root } = project(t);
  save(NOTE, 1);
  const path = join(root, 'docs/journal', notes()[0]);
  const edit = readFileSync(path, 'utf8') + '\nEdited after interruption.\n';
  writeFileSync(path, edit);
  assert.equal(save({ ...NOTE, summary: 'Other note', mark: 'another' }).status, 200);
  assert.equal(rows().length, 1);
  assert.equal(readFileSync(path, 'utf8'), edit);
});

test('after interruption a different note also repairs the first index row', t => {
  const { save, notes, rows, root } = project(t);
  save(NOTE, 1);
  assert.equal(rows().length, 0);
  const first = notes()[0];
  const file = join(root, 'docs/journal', first);
  const original = readFileSync(file, 'utf8');
  assert.equal(save({ ...NOTE, summary: 'Different title', mark: 'unrelated' }).status, 200);
  assert.equal(rows().length, 1);
  assert.ok(rows()[0].includes(first));
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(save(NOTE).body.path, file);
  assert.equal(notes().length, 1);
  assert.equal(rows().length, 1);
});

for (const [dieAfter, when] of [[1, 'before the list names the note'], [2, 'after the list names the note']]) {
  test(`killed ${when}: the second try gives the first note back`, { timeout: 180000 }, (t) => {
    const { save, notes, rows, root } = project(t);
    save(NOTE, dieAfter);
    assert.equal(notes().length, 1);
    const again = save(NOTE);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(notes().length, 1, notes().join(', '));
    assert.equal(rows().length, 1);
    assert.ok(existsSync(again.body.path));
    assert.deepEqual(save(NOTE).body, again.body);
    // A new note with the same title and the same words is still a note of its own.
    assert.match(save({ ...NOTE, mark: 'note-2' }).body.path, /same-title-2\.md$/);
    assert.equal(notes().length, 2);
    assert.doesNotMatch(readFileSync(join(root, '.compose/data/idempotency-keys.jsonl'), 'utf8'), /"begun"/);
  });
}

test('killed while the note got its second name: the note of somebody else with that title is not taken for it', { timeout: 180000 }, (t) => {
  const { save, notes } = project(t);
  const first = save({ ...NOTE, mark: 'other', sections: { ...NOTE.sections, what_happened: 'Not mine.' } });
  save(NOTE, 1);
  assert.equal(notes().length, 2);
  const again = save(NOTE);
  assert.match(again.body.path, /same-title-2\.md$/);
  assert.notEqual(again.body.path, first.body.path);
  assert.equal(notes().length, 2);
});
