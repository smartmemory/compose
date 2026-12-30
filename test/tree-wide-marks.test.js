// tree-wide: reads every test file, helper and script of the repository
/**
 * The quick push check picks tests by what they import and name. A test that depends on other repository files says so in a
 * comment line, and then runs on every push (bin/prepush-select.js):
 *   tree-wide: <what it reads>                  runs on every push that is not only documents
 *   tree-wide, full run only: <what, and why>   too slow for a push; the push names it as left out
 *   not tree-wide: <why the finding is wrong>   read by a person, scripts/tree-wide-tests.mjs is mistaken
 * Here every test file is read, so that a new one without its mark is red and not silently missing from the push check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { everyTest, treeWide } from '../scripts/tree-wide-tests.mjs';

const MARK = /^\s*(?:\/\/|\/?\*+)\s*(?:not tree-wide|tree-wide|tree-wide, full run only): \S/m;

/** The tests that need a mark and have none, each with what was found. One that cannot be worked out needs a mark as well. */
function unmarked({ tests, readText, reasons }) {
  const out = [];
  for (const file of tests) {
    if (MARK.test(readText(file))) continue;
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
