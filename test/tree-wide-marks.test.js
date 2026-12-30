// tree-wide: reads every test file, helper and script of the repository
/**
 * The quick push check picks tests by what they import and name. A test that depends on other repository files says so in one
 * comment line at the top of the file, above the first statement, and then runs on every push (bin/prepush-select.js):
 *   - `tree-wide: <what it reads>`: runs on every push that is not only documents
 *   - `tree-wide, full run only: <what, and why>`: too slow for a push. The push names it as left out
 *   - `not tree-wide: <why the finding is wrong>`: read by a person, scripts/tree-wide-tests.mjs is mistaken
 * Here every test file is read, so that a new one without its mark is red and not silently missing from the push check.
 *
 * What this does NOT find. If you write a test like one of these, put the mark there yourself:
 *   - The program picks a folder by itself and lists it. Only tests, helpers and scripts are read here, not the functions in
 *     lib, server, bin and src. A folder that the test hands to the program is found. Example, marked by hand:
 *     test/experiment-stage-debug-integration.test.js.
 *   - The test starts our server or command as a program of its own. It then depends on all code behind it, and that is not
 *     told, unless it also asks every route or runs in a copy of the repository. Code inside a text that such a program runs
 *     is not read either.
 *   - One file whose name is put together while the test runs, read or copied alone. Write its path in the test, then a change
 *     of that file picks the test.
 *   - A helper that is loaded with `await import(..)` or `require(..)`, and a file function that is kept in an object
 *     (`tools.list = readdirSync`) or handed to another function by its name (`folders.map(readdirSync)`).
 *   - A finding is only asked for once: when a marked test gets a second reason, or a `not tree-wide` reason stops being true,
 *     nothing here says so.
 * The full run before a release runs every test, also these.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marks, select } from '../bin/prepush-select.js';
import { everyTest, treeWide } from '../scripts/tree-wide-tests.mjs';

/** The tests that need a mark and have none, each with what was found, and those with two. One that cannot be worked out needs a mark as well. */
function unmarked({ tests, readText, reasons }) {
  const out = [];
  for (const file of tests) {
    const has = marks(readText(file));
    if (has.length > 1) out.push(file + ': has ' + has.length + ' marks, keep one: ' + has.join('; '));
    if (has.length) continue;
    let why;
    try { why = reasons(file); } catch (err) { why = ['could not be read: ' + err.message.split('\n')[0]]; }
    if (why.length) out.push(file + ': ' + why.join('; '));
  }
  return out;
}

test('every test that depends on repository files it neither imports nor names has its mark', () => {
  const all = everyTest();
  assert.ok(all.tests.length > 500, 'the whole checkout was read: ' + all.tests.length);
  assert.deepEqual(unmarked(all), [], 'put "// tree-wide: <what it reads>" at the top of the file, or "// not tree-wide: <why>" when the finding is wrong');
});

const found = (body, more = {}) => {
  const src = { 'test/a.test.js': body, ...more };
  return treeWide('test/a.test.js', new Set([...Object.keys(src), 'lib/x.js']), (f) => src[f]);
};
const FS = "import { readdirSync, cpSync, mkdtempSync } from 'node:fs'; import { join, resolve } from 'node:path'; import { tmpdir } from 'node:os';\n";
const HERE = FS + "import { fileURLToPath } from 'node:url'; const ROOT = fileURLToPath(new URL('..', import.meta.url));\n";

test('what counts: a folder, a copy, Git, npm, a helper that lists, a helper that is handed the folder, every route', () => {
  assert.deepEqual(found(HERE + "readdirSync(join(ROOT, 'lib'));"), ['lists lib']);
  assert.deepEqual(found(HERE + "const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) walk(join(dir, e.name)); }; for (const d of ['lib']) walk(resolve(ROOT, d));").length, 1);
  assert.deepEqual(found(HERE + "cpSync(join(ROOT, 'test/fixtures/made-up'), tmpdir(), { recursive: true });"), ['copies test/fixtures/made-up']);
  assert.deepEqual(found("import { execFileSync } from 'node:child_process'; execFileSync('git', ['ls-files']);"), ['git ls-files in .']);
  assert.deepEqual(found("import { spawnSync } from 'node:child_process'; spawnSync('npm', ['pack', '--dry-run']);"), ['npm pack --dry-run in .']);
  const lists = { 'test/helpers/all.js': HERE.replace("'..'", "'../..'") + "export const all = () => readdirSync(join(ROOT, 'lib')); export const under = (dir) => readdirSync(dir);" };
  assert.deepEqual(found("import { all } from './helpers/all.js'; all();", lists), ['lists lib']);
  assert.deepEqual(found("import { under } from './helpers/all.js'; under('server');", lists), ['lists server']);
  assert.deepEqual(found("import { spawn } from 'node:child_process'; spawn('node', ['server/index.js']); for (const r of app._router.stack) ask(r);"), ['starts the server and walks every mounted route']);
});

test('the files that package.json lists are the repository', () => {
  const copy = (options) => HERE + "import { readFileSync } from 'node:fs'; const { files } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')); const to = mkdtempSync('/tmp/x');"
    + "for (const name of ['package.json', ...files.map((f) => f.replace('/**', ''))]) cpSync(join(ROOT, name), join(to, name)" + options + ");";
  const said = ['copies what it picks from the checkout while it runs'], files = { 'package.json': '{}' };
  assert.deepEqual(found(copy(', { recursive: true }'), files), said);
  const helper = { ...files, 'test/helpers/install.js': copy(', { recursive: true }').replace("'..'", "'../..'").replace('const to', 'export function installation() { const to') + '}' };
  assert.deepEqual(found("import { installation } from './helpers/install.js'; installation();", helper), said);
  assert.deepEqual(found(copy(''), files), [], 'one file each, no folder');
  assert.deepEqual(found(HERE + "const to = mkdtempSync('/tmp/x'); for (const from of [join(ROOT, 'lib/x.js'), to]) cpSync(from, to, { recursive: true });"), [], 'one named file, or a folder of its own');
});

test('git -C says where Git looks', () => {
  const git = (folder) => found(HERE + "import { execFileSync } from 'node:child_process'; const own = mkdtempSync('/tmp/x'); execFileSync('git', ['-C', " + folder + ", 'status']);");
  assert.deepEqual(git('own'), []);
  assert.equal(git('ROOT').length, 1);
  assert.equal(git("join(ROOT, 'lib')").length, 1);
});

test('a file function under another name is the same function', () => {
  const lists = ['lists grove'];
  for (const start of [
    "import { readdirSync as list } from 'node:fs';",
    "import { readdirSync } from 'node:fs'; const list = readdirSync;",
    "import fs from 'node:fs'; const list = fs.readdirSync;",
    "import * as fs from 'node:fs'; const { readdirSync: list } = fs;",
    "import fs from 'node:fs'; const { promises: { readdir: list } } = fs;",
    "const { readdirSync: list } = await import('node:fs');",
    "import { readdirSync } from 'node:fs'; let list; list = readdirSync;",
    "import { readdirSync } from 'node:fs'; const one = readdirSync, list = one;",
    "import { readdir } from 'node:fs'; import { promisify } from 'node:util'; const list = promisify(readdir);",
  ]) assert.deepEqual(found(start + " list('grove');"), lists, start);
  assert.deepEqual(found("import fs from 'node:fs'; fs.readdirSync('grove'); fs['readdirSync']('grove');"), lists);
  assert.deepEqual(found("import { list } from './helpers/names.js'; list('grove');", { 'test/helpers/names.js': "import { readdirSync } from 'node:fs'; export const list = readdirSync;" }), lists);
  assert.deepEqual(found("import { execFile } from 'node:child_process'; import { promisify } from 'node:util'; const run = promisify(execFile); await run('git', ['ls-files']);"), ['git ls-files in .']);
  assert.deepEqual(found("const readdirSync = (name) => [name], list = readdirSync; list('grove');"), [], 'a function of the test itself');
});

test('a helper counts when it is only imported, also through another helper', () => {
  const check = { 'test/helpers/check.js': "import { readdirSync } from 'node:fs'; import { test } from 'node:test'; for (const name of readdirSync('grove')) test(name, () => {});" };
  assert.deepEqual(found("import './helpers/check.js';", check), ['lists grove']);
  assert.deepEqual(found("import './helpers/first.js';", { ...check, 'test/helpers/first.js': "import './check.js';" }), ['lists grove']);
  assert.deepEqual(found("import './helpers/first.js';", { ...check, 'test/helpers/first.js': "export * from './check.js';" }), ['lists grove']);
  assert.deepEqual(found("import './helpers/all.js';", { 'test/helpers/all.js': "import { readdirSync } from 'node:fs'; import { more } from './more.js'; export const all = () => readdirSync('grove');",
    'test/helpers/more.js': "import { readdirSync } from 'node:fs'; export const more = () => readdirSync('grove');" }), [], 'nobody calls what it offers');
});

test('a folder named by the program or handed to it counts; what the program lists by itself does not', () => {
  const program = { 'lib/folders.js': FS + "export const PRESETS = 'presets'; export const lists = () => readdirSync('lib'); if (process.argv[2]) readdirSync('server');" };
  assert.deepEqual(found(FS + "import { PRESETS } from '../lib/folders.js'; readdirSync(PRESETS);", program), ['lists presets']);
  assert.deepEqual(found(FS + "import * as folders from '../lib/folders.js'; readdirSync(join(folders.PRESETS, 'one'));", program), ['lists presets/one']);
  const at = (folder) => "import { lists } from '../lib/folders.js'; import { fileURLToPath } from 'node:url'; lists(fileURLToPath(new URL('../" + folder + "', import.meta.url)));";
  assert.deepEqual(found(at('presets'), { ...program, 'presets/one.json': '{}' }), ['hands the program presets']);
  assert.deepEqual(found(at('presets/one.json'), { ...program, 'presets/one.json': '{}' }), [], 'one file is named, no folder');
  assert.deepEqual(found(at(''), program), [], 'the whole checkout is only where it works');
  assert.deepEqual(found("import { lists, PRESETS } from '../lib/folders.js'; lists(PRESETS);", program), []);
});

test('what does not count: a folder the test made, one named file, an unused helper', () => {
  assert.deepEqual(found(FS + "const dir = mkdtempSync(join(tmpdir(), 'x-')); readdirSync(join(dir, 'docs')); cpSync(dir, dir + '-copy', { recursive: true });"), []);
  assert.deepEqual(found(HERE + "import { readFileSync } from 'node:fs'; readFileSync(join(ROOT, 'lib/x.js'));"), []);
  assert.deepEqual(found("import { execFileSync } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; const cwd = mkdtempSync('/tmp/x'); execFileSync('git', ['ls-files'], { cwd });"), []);
  assert.deepEqual(found("import { other } from './helpers/all.js'; other();", { 'test/helpers/all.js': FS + "export const all = () => readdirSync('lib'); export const other = () => 1;" }), []);
});

test('a missing mark, and a test that cannot be read, are told; a marked one is not', () => {
  const src = { 'test/a.test.js': "import { readdirSync } from 'node:fs'; readdirSync('lib');", 'test/b.test.js': '// tree-wide: lists lib\nreaddirSync("lib")', 'test/c.test.js': 'const = ;' };
  const files = new Set(Object.keys(src)), readText = (f) => src[f];
  const out = unmarked({ tests: Object.keys(src), readText, reasons: (f) => treeWide(f, files, readText) });
  assert.equal(out.length, 2, out.join('\n'));
  assert.equal(out[0], 'test/a.test.js: lists lib');
  assert.match(out[1], /^test\/c\.test\.js: could not be read: /);
});

test('only a comment above the first statement is a mark, and one is enough', () => {
  for (const head of ['// tree-wide: a', '#!/usr/bin/env node\n\n// what it is for\n// tree-wide: a\nconst x = 1;', '/* made up */ /**\n * What it is for.\n * tree-wide: a\n */\nconst x = 1;']) assert.deepEqual(marks(head), ['tree-wide'], head);
  assert.deepEqual(marks('// not tree-wide: a\n// tree-wide, full run only: b'), ['not tree-wide', 'tree-wide, full run only']);
  const lists = "import { readdirSync } from 'node:fs'; ";
  const src = {
    'test/text.test.js': lists + "const sample = `\n// not tree-wide: demo\n`; readdirSync('grove');",
    'test/later.test.js': lists + "readdirSync('grove');\n// not tree-wide: demo",
    'test/said.test.js': '// The mark is `tree-wide: <why>`, or:\n//   - not tree-wide: <why>\n//tree-wide:\n' + lists + "readdirSync('grove');",
    'test/two.test.js': "// tree-wide: demo\n// not tree-wide: demo\n" + lists + "readdirSync('grove');",
    'test/template.test.js': 'const sample = `\n// tree-wide: demo\n`;',
  };
  const files = new Set([...Object.keys(src), 'grove/new.js']), readText = (f) => src[f];
  assert.deepEqual(unmarked({ tests: Object.keys(src), readText, reasons: (f) => treeWide(f, files, readText) }), [
    'test/text.test.js: lists grove', 'test/later.test.js: lists grove', 'test/said.test.js: lists grove', 'test/two.test.js: has 2 marks, keep one: tree-wide; not tree-wide',
  ]);
  assert.deepEqual(select(['grove/new.js'], files, readText).node, ['test/two.test.js'], 'the push check reads the same marks');
});
