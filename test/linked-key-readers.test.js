/**
 * A project document that is a link to a file that holds keys by its name: nothing of that file is sent, stored or shown.
 * All values here are made up, and the only SmartMemory is a stand-in on this computer.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { runSync } from '../lib/smartmemory-sync.js';
import { lineageOf, stampFeatureLineage } from '../lib/lineage.js';
import { getJournalEntries, writeJournalEntry } from '../lib/journal-writer.js';
import { addChangelogEntry, getChangelogEntries } from '../lib/changelog-writer.js';
import { LocalFileProvider } from '../lib/tracker/local-provider.js';
import { loadAmbientContext } from '../lib/step-prompt.js';
import { readIdeabox, loadLens } from '../lib/ideabox.js';
import { emitSections, writeRollup } from '../lib/sections.js';
import { generateRoadmap } from '../lib/roadmap-gen.js';
import { planBuildAll } from '../lib/build-all-plan.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MADE_UP = 'made-up-value-0003';
const STANDIN = 'STANDIN_NAME';
const made = [];
const sent = [];
let standIn;

before(async () => {
  standIn = http.createServer((req, res) => {
    let body = '';
    req.on('data', (part) => { body += part; });
    req.on('end', () => { sent.push(body); res.end(JSON.stringify({ status: 'stored' })); });
  });
  await new Promise((done) => standIn.listen(0, '127.0.0.1', done));
  process.env[STANDIN] = 'invented';
});
after(() => {
  standIn.closeAllConnections();
  standIn.close();
  delete process.env[STANDIN];
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

/** A project with one feature, a made-up key file and a link to it at every name given. */
function project(text, ...names) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'linked-readers-')));
  made.push(root);
  const url = `http://127.0.0.1:${standIn.address().port}`;
  const smartmemory = { enabled: true, baseUrl: url };
  smartmemory['api' + 'KeyEnv'] = STANDIN;
  put(root, '.compose/compose.json', JSON.stringify({ smartmemory }));
  put(root, 'docs/features/RD-4/feature.json', JSON.stringify({ code: 'RD-4', description: 'Four', status: 'PLANNED' }));
  fs.mkdirSync(path.join(root, 'docs/journal'), { recursive: true });
  put(root, 'prod.env', text);
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.rmSync(path.join(root, name), { force: true });
    fs.symlinkSync(path.join(root, 'prod.env'), path.join(root, name));
  }
  return root;
}
function put(root, name, text) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
}
/** Every text file of the project apart from the key file, links not followed. */
function everythingWritten(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== 'prod.env')
    .map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
}
const NOTE = '2026-12-20-session-1-one-note.md';
const noteText = (words) => `---\ndate: 2026-12-20\nsession_number: 1\nslug: one-note\nsummary: ${words}\n---\n## What happened\n${words}\n`;
const sections = { what_happened: 'a', what_we_built: 'b', what_we_learned: 'c', open_threads: 'd' };
const clean = (value) => assert.ok(!(typeof value === 'string' ? value : JSON.stringify(value)).includes(MADE_UP));

test('the copy to SmartMemory sends no note and no document that leads to a key file, and counts them as left out', async () => {
  const root = project(noteText(MADE_UP), `docs/journal/${NOTE}`, 'docs/features/RD-4/design.md');
  put(root, 'docs/features/RD-4/report.md', '# An ordinary report\n');
  sent.length = 0;
  const result = await runSync({ cwd: root });
  assert.ok(sent.some((body) => body.includes('An ordinary report')), 'the stand-in receives the ordinary report');
  clean(sent);
  assert.equal(result.skipped, 2);
});

test('a log that leads to a key file is not sent either', async () => {
  const line = JSON.stringify({ ts: '2026-12-20T00:00:00Z', timestamp: '2026-12-20T00:00:00Z', tool: 'set_feature_status', code: 'RD-4', feature_code: 'RD-4', to: MADE_UP, comment: MADE_UP, decision: MADE_UP });
  const root = project(line + '\n', '.compose/data/feature-events.jsonl', '.compose/data/gate-log.jsonl');
  sent.length = 0;
  const result = await runSync({ cwd: root });
  clean(sent);
  assert.equal(result.skipped, 2);
});

test('where a document came from is not read from a key file, and no mark is written into it', () => {
  const text = `<!-- lineage:wasGeneratedBy=${MADE_UP} -->\nwasGeneratedBy: ${MADE_UP}\n`;
  const root = project(text, 'docs/features/RD-4/design.md');
  const folder = path.join(root, 'docs/features/RD-4');
  clean(lineageOf(folder, 'design.md'));
  stampFeatureLineage(folder);
  assert.equal(fs.readFileSync(path.join(root, 'prod.env'), 'utf8'), text);
});

test('the first index of a journal names a note that leads to a key file by its file name', async () => {
  const root = project(noteText(MADE_UP), `docs/journal/${NOTE}`);
  await writeJournalEntry(root, { date: '2026-12-21', slug: 'mine', sections, summary_for_index: 'Mine' });
  assert.match(fs.readFileSync(path.join(root, 'docs/journal/README.md'), 'utf8'), /Session 1: one-note/);
  clean(everythingWritten(root));
});

test('a journal index that leads to a key file is not copied into a new one', async () => {
  const index = `# Journal\n\n## Entries\n\n| Date | Entry | Summary |\n|------|-------|---------|\n| 2026-12-20 | [Session 1: ${MADE_UP}](${NOTE}) | ${MADE_UP} |\n`;
  const root = project(index, 'docs/journal/README.md');
  await assert.rejects(writeJournalEntry(root, { date: '2026-12-21', slug: 'mine', sections, summary_for_index: 'Mine' }), /may hold keys/);
  clean(everythingWritten(root));
  assert.deepEqual(fs.readdirSync(path.join(root, 'docs/journal')), ['README.md']);
});

test('the journal hides such a note from every reader, also one that asks for nothing', async () => {
  const root = project(noteText(MADE_UP), `docs/journal/${NOTE}`);
  const { entries } = getJournalEntries(root);
  assert.equal(entries.length, 1);
  assert.match(entries[0].problems.join(' '), /may hold keys, so it is not shown/);
  clean(entries);
  clean(await new LocalFileProvider().init(root, {}).then((p) => p?.readJournal?.() ?? {}, () => ({})));
});

test('a changelog that leads to a key file is neither shown nor written on', async () => {
  const root = project(`# Changelog\n\n## 2026-12-20\n\n### RD-4 — ${MADE_UP}\n`, 'CHANGELOG.md');
  assert.throws(() => getChangelogEntries(root), /CHANGELOG\.md leads to a file that may hold keys/);
  await assert.rejects(addChangelogEntry(root, { code: 'RD-4', date_or_version: '2026-12-21', summary: 'Mine' }), /may hold keys/);
  clean(everythingWritten(root));
});

test('the tools of an agent give out neither such a note nor such a changelog', () => {
  const root = project(noteText(MADE_UP), `docs/journal/${NOTE}`, 'CHANGELOG.md');
  const code = `const t = await import(${JSON.stringify(path.join(REPO, 'server/compose-mcp-tools.js'))});
    const say = async (f) => { try { console.log(JSON.stringify(await f({}))); } catch (e) { console.log(e.message); } };
    await say(t.toolGetJournalEntries); await say(t.toolGetChangelogEntries); process.exit(0);`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, COMPOSE_TARGET: root } });
  assert.match(run.stdout, /This note leads to a file that may hold keys/);
  assert.match(run.stdout, /CHANGELOG\.md leads to a file that may hold keys/);
  clean(run.stdout + run.stderr);
});

test('what is handed to an agent with every step leaves such a file out', () => {
  const root = project(MADE_UP, 'docs/context/keys.md');
  put(root, 'docs/context/ours.md', 'Our own words.');
  assert.equal(loadAmbientContext(path.join(root, 'docs/context')), 'Our own words.');
});

test('the ideas and a lens are not read from a key file', () => {
  const root = project(MADE_UP, 'docs/product/ideabox-priority-now.md');
  assert.throws(() => loadLens(root, 'now'), /may hold keys/);
  assert.throws(() => readIdeabox(root, 'docs/product/ideabox-priority-now.md'), /may hold keys/);
});

test('the sections of a plan and the report are not made from a key file', () => {
  const tasks = Array.from({ length: 8 }, (_, i) => `### Task ${i + 1}: ${MADE_UP}\n\n${MADE_UP}\n`).join('\n');
  const root = project(`# Plan\n\n${tasks}`, 'docs/features/RD-4/plan.md', 'docs/features/RD-4/report.md');
  const folder = path.join(root, 'docs/features/RD-4');
  emitSections(folder);
  writeRollup({ featureDir: folder, analysis: { sectionCount: 1, sections: [], sectionsWithChanges: 0, sectionsAllUnchanged: 1, declaredUnion: [], unattributed: [] }, commit: 'abc', date: '2026-12-20' });
  clean(everythingWritten(root));
});

test('a roadmap that leads to a key file is refused by name, by the module and on the command line', () => {
  const root = project(`# ${MADE_UP} Roadmap\n\n${MADE_UP}\n`, 'ROADMAP.md', 'docs/context/decisions.md');
  assert.throws(() => generateRoadmap(root), /ROADMAP\.md leads to a file that may hold keys/);
  for (const words of [['roadmap'], ['context', 'decisions']]) {
    const run = spawnSync(process.execPath, [path.join(REPO, 'bin/compose.js'), ...words], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root } });
    clean(run.stdout + run.stderr);
    assert.match(run.stdout + run.stderr, /may hold keys/, words.join(' '));
    assert.doesNotMatch(run.stderr, /\n\s+at /, 'a sentence, not a stack trace');
  }
});

test('"Build all" does not take its list from a key file', () => {
  const root = project(`| Feature | Status |\n|---|---|\n| ${MADE_UP} | PLANNED |\n`, 'ROADMAP.md');
  assert.throws(() => planBuildAll({ cwd: root }), (error) => /may hold keys/.test(error.message) && !error.message.includes(MADE_UP));
});

test('documents linked to an ordinary file are read as before', async () => {
  const root = project('x');
  put(root, 'shared.md', noteText('An ordinary line'));
  fs.symlinkSync(path.join(root, 'shared.md'), path.join(root, 'docs/journal', NOTE));
  sent.length = 0;
  assert.equal(getJournalEntries(root).entries[0].summary, 'An ordinary line');
  await runSync({ cwd: root });
  assert.ok(sent.some((body) => body.includes('An ordinary line')));
});
