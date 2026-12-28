/**
 * COMP-V2-ACCEPTANCE-FIXES-1, A12 F2: damaged, contradictory and undated journal and changelog entries are named as such.
 * Never dated by guess, never left out silently, never swallowed by the entry before.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getJournalEntries, writeJournalEntry } from '../lib/journal-writer.js';
import { addChangelogEntry, getChangelogEntries, spliceChangelog } from '../lib/changelog-writer.js';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const project = () => { const dir = mkdtempSync(join(tmpdir(), 'damaged-')); made.push(dir); return dir; };
const TEXT = '# Session 1 — Note\n\n## What happened\n\nWork.\n\n## What we built\n\nA.\n\n## What we learned\n\nB.\n\n## Open threads\n\nC.\n';
const head = (fields) => '---\n' + Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n\n';
function journal(files) {
  const cwd = project(), dir = join(cwd, 'docs', 'journal');
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) text === null ? mkdirSync(join(dir, name)) : writeFileSync(join(dir, name), text);
  return cwd;
}
const one = (name, text) => { const r = getJournalEntries(journal({ [name]: text })); assert.equal(r.count, 1); return r.entries[0]; };

describe('journal', () => {
  test('a good note has its date and no problem, also with line ends of another system', () => {
    const text = head({ date: '2026-12-20', session_number: 3, slug: 'ok', summary: 'Fine' }) + TEXT;
    for (const t of [text, text.replaceAll('\n', '\r\n')]) {
      const e = one('2026-12-20-session-3-ok.md', t);
      assert.equal(e.date, '2026-12-20');
      assert.equal(e.summary, 'Fine');
      assert.equal(e.sections.what_happened, 'Work.');
      assert.deepEqual(e.problems, []);
    }
  });
  test('a note without a head keeps the date of its file name, the way old notes are written', () => {
    const e = one('2026-05-01-session-1-old.md', TEXT);
    assert.equal(e.date, '2026-05-01');
    assert.deepEqual(e.problems, []);
  });
  test('a broken head: no date from the file name, the damage is said', () => {
    for (const text of ['---\ndate: 2026-12-24\nsummary: x\n' + TEXT, '---\n<<<<<<< HEAD\ndate: 2026-12-24\n---\n' + TEXT, 'date: 2026-12-24\n---\n' + TEXT]) {
      const e = one('2026-12-24-session-7-broken.md', text);
      assert.equal(e.date, null);
      assert.match(e.problems[0], /head of this note is damaged/);
      assert.equal(e.file, '2026-12-24-session-7-broken.md');
    }
  });
  test('file name and text name different days or sessions: neither is taken', () => {
    const e = one('2026-12-20-session-4-two.md', head({ date: '2026-12-02', session_number: 5 }) + TEXT);
    assert.equal(e.date, null);
    assert.equal(e.session_number, null);
    assert.match(e.problems[0], /2026-12-20.*2026-12-02/);
    assert.match(e.problems[1], /session 4.*session 5/);
  });
  test('a day that does not exist is not a date', () => {
    assert.equal(one('2026-13-45-session-1-odd.md', TEXT).date, null);
    const e = one('2026-12-20-session-1-odd.md', head({ date: '2026-02-30' }) + TEXT);
    assert.equal(e.date, null);
    assert.match(e.problems[0], /2026-02-30.*not a real date/);
  });
  test('a note without a date is in the list; one whose text has a date has that date', () => {
    const e = one('Thoughts.md', head({ summary: 'Loose' }) + TEXT);
    assert.equal(e.date, null);
    assert.match(e.problems[0], /no date/);
    assert.equal(one('Thoughts.md', head({ date: '2026-12-03' }) + TEXT).date, '2026-12-03');
  });
  test('a note that cannot be read or has no text is in the list', () => {
    assert.match(one('2026-12-20-session-1-folder.md', null).problems[0], /could not be read/);
    assert.match(one('2026-12-20-session-1-empty.md', '').problems[0], /no text/);
  });
  test('damaged ones stand first, so a limit does not hide them; a filter says how many it cannot place', () => {
    const cwd = journal({
      'README.md': '# Developer Journal\n',
      '2026-12-20-session-1-a.md': head({ date: '2026-12-20', feature_code: 'RD-4' }) + TEXT,
      '2026-12-21-session-2-b.md': '---\ndate: 2026-12-21\n' + TEXT,
    });
    assert.equal(getJournalEntries(cwd, { limit: 1 }).entries[0].date, null);
    const filtered = getJournalEntries(cwd, { feature_code: 'RD-4' });
    assert.equal(filtered.count, 1);
    assert.equal(filtered.unplaced, 1);
    assert.equal(getJournalEntries(cwd, { since: '2026-12-01' }).count, 2);
  });
  test('the writer takes no day that does not exist', async () => {
    const sections = { what_happened: 'a', what_we_built: 'b', what_we_learned: 'c', open_threads: 'd' };
    await assert.rejects(writeJournalEntry(journal({}), { date: '2026-13-45', slug: 'odd', sections, summary_for_index: 's' }), { code: 'INVALID_INPUT' });
  });
});

const LOG = `# Changelog

## [Unreleased]

### RD-1 — waiting

## 2026-13-45

### RD-2 — odd day

## [1.2.0] - 2026-12-20

### RD-4 — good

Text of four.

### RD-5 broken heading

Text of five.

### RD-6 — after

\`\`\`
### not a heading
\`\`\`

## 2026-12-01

A change nobody gave a heading.

## v1.1.0

### RD-7 — version only
`;
const changelog = (text = LOG) => { const cwd = project(); writeFileSync(join(cwd, 'CHANGELOG.md'), text); return cwd; };

describe('changelog', () => {
  test('every entry has its own place and says what is wrong with it', () => {
    const { entries } = getChangelogEntries(changelog());
    const by = (s) => entries.find((e) => e.summary === s);
    assert.deepEqual(entries.map((e) => e.code), ['RD-1', 'RD-2', 'RD-4', null, 'RD-6', null, 'RD-7']);
    assert.equal(by('waiting').date, null);
    assert.deepEqual(by('waiting').problems, []);
    assert.equal(by('odd day').date, null);
    assert.equal(by('odd day').date_unknown, true);
    assert.equal(by('waiting').date_unknown, undefined);
    assert.match(by('odd day').problems[0], /2026-13-45.*not a real date/);
    assert.equal(by('good').date, '2026-12-20');
    assert.equal(by('good').body, 'Text of four.');
    assert.deepEqual(by('good').problems, []);
    assert.equal(by('RD-5 broken heading').body, 'Text of five.');
    assert.match(by('RD-5 broken heading').problems[0], /names no feature/);
    assert.match(by('after').body, /### not a heading/);
    assert.equal(entries[5].body, 'A change nobody gave a heading.');
    assert.equal(entries[5].date, '2026-12-01');
    assert.equal(by('version only').date, null);
    assert.deepEqual(by('version only').problems, []);
  });
  test('entries before the first heading of a day, and headings without a space, are not lost', () => {
    const { entries } = getChangelogEntries(changelog('# Changelog\n\nAll changes.\n\n### RD-1 — early\n\n##2026-12-05\n\n###RD-2 — tight\n'));
    assert.deepEqual(entries.map((e) => e.summary), ['early', 'RD-2 — tight']);
    assert.match(entries[0].problems[0], /no date and no version/);
    assert.equal(entries[1].date, '2026-12-05');
  });
  test('a filter says how many entries it cannot place, and "since" keeps what has no readable day', () => {
    const cwd = changelog();
    const filtered = getChangelogEntries(cwd, { code: 'RD-4' });
    assert.equal(filtered.count, 1);
    assert.equal(filtered.unplaced, 2);
    assert.deepEqual(getChangelogEntries(cwd, { since: '2026-12-10' }).entries.map((e) => e.code), ['RD-1', 'RD-2', 'RD-4', null, 'RD-6', 'RD-7']);
  });
  test('replacing an entry leaves the one with the broken heading behind it alone', () => {
    const text = LOG.replace('## [1.2.0] - 2026-12-20', '## 2026-12-20');
    const { content } = spliceChangelog(text, { date_or_version: '2026-12-20', code: 'RD-4', summary: 'new', force: true });
    assert.match(content, /### RD-4 — new/);
    assert.match(content, /### RD-5 broken heading\n\nText of five\./);
  });
  test('the writer takes no day that does not exist', async () => {
    const cwd = changelog();
    await assert.rejects(addChangelogEntry(cwd, { date_or_version: '2026-13-45', code: 'RD-9', summary: 's' }), { code: 'INVALID_INPUT' });
    assert.equal(readFileSync(join(cwd, 'CHANGELOG.md'), 'utf-8'), LOG);
  });
});
