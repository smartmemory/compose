/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C9-G12-9): the one helper that puts a whole file in place, killed at the worst moment.
 */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isUnfinishedName, realTarget, removeUnfinished, replaceFile, withReplacementReceipts } from '../lib/replace-file.js';
import { killedWrite, unfinishedIn } from './helpers/killed-write.js';

function folder(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-replace-file-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const SAVE = `const { replaceFile } = await load('lib/replace-file.js'); replaceFile(args.file, args.text, args.opts);`;
/** A pid that belongs to no process any more. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

test('a kill in the middle leaves the old text, and the next save takes the rest away', async (t) => {
  const dir = folder(t);
  const file = join(dir, 'a.md');
  writeFileSync(file, 'old text');
  await killedWrite(file, SAVE, { args: { file, text: 'new text, longer' } });
  assert.equal(readFileSync(file, 'utf8'), 'old text');
  assert.equal(unfinishedIn(dir).length, 1);
  replaceFile(file, 'third text');
  assert.equal(readFileSync(file, 'utf8'), 'third text');
  assert.deepEqual(readdirSync(dir), ['a.md']);
});

test('a file behind a linked folder has one name, before and after it exists', (t) => {
  const dir = folder(t);
  symlinkSync(dir, join(dir, 'project'));
  const file = join(dir, 'project', 'new', 'ROADMAP.md');
  const before = realTarget(file);
  assert.equal(before, join(dir, 'new', 'ROADMAP.md'));
  mkdirSync(join(dir, 'new'));
  replaceFile(file, 'text');
  assert.equal(realTarget(file), before);
});

test('a new file is there whole or not at all, and never takes the place of another', async (t) => {
  const dir = folder(t);
  const file = join(dir, 'new.md');
  await killedWrite(file, SAVE, { args: { file, text: 'new text', opts: { create: true } } });
  assert.equal(existsSync(file), false);
  replaceFile(file, 'new text', { create: true, mode: 0o600, flush: true });
  assert.equal(readFileSync(file, 'utf8'), 'new text');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(file).nlink, 1);
  assert.throws(() => replaceFile(file, 'other', { create: true }), { code: 'EEXIST' });
  const link = join(dir, 'link.md');
  symlinkSync('nowhere.md', link);
  assert.throws(() => replaceFile(link, 'other', { create: true }), { code: 'EEXIST' });
  assert.equal(readFileSync(file, 'utf8'), 'new text');
  assert.deepEqual(readdirSync(dir).sort(), ['link.md', 'new.md']);
});

test('a link stays a link, the file keeps its mode, and a private text is private from the start', (t) => {
  const dir = folder(t);
  const file = join(dir, 'real.json');
  const link = join(dir, 'link.json');
  writeFileSync(file, 'old');
  chmodSync(file, 0o600);
  symlinkSync('real.json', link);
  let during;
  replaceFile(link, 'new', { check: () => { during = statSync(join(dir, unfinishedIn(dir)[0])).mode & 0o777; } });
  assert.equal(during, 0o600);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readFileSync(file, 'utf8'), 'new');
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a last look that refuses leaves the old text and nothing beside it', (t) => {
  const dir = folder(t);
  const file = join(dir, 'a.md');
  writeFileSync(file, 'old');
  assert.throws(() => replaceFile(file, 'new', { check: () => { throw new Error('moved'); } }), /moved/);
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['a.md']);
});

test('only what a stopped process left is taken away', (t) => {
  const dir = folder(t);
  const dead = `a.md.tmp.${deadPid()}.${randomUUID()}`;
  const other = `b.md.tmp.${deadPid()}.${randomUUID()}`;
  const busy = `a.md.tmp.${process.pid}.${randomUUID()}`;
  const own = ['a.md.tmp', 'a.md.tmp.1', 'notes.tmp.md'];
  for (const name of [dead, other, busy, ...own]) writeFileSync(join(dir, name), 'x');
  removeUnfinished(dir, 'a.md');
  assert.deepEqual(readdirSync(dir).sort(), [busy, other, ...own].sort());
  removeUnfinished(dir);
  assert.deepEqual(readdirSync(dir).sort(), [busy, ...own].sort());
  assert.ok(isUnfinishedName(busy));
  assert.ok(!own.some(isUnfinishedName));
  removeUnfinished(join(dir, 'not-there'));
});

test('two guarded saves at the same time keep their own receipts, and a refused one leaves no file', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_guarded_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = async (name) => {
    const path = join(root, name);
    const allowed = { check() {} };
    const blocked = { check() { throw new Error('another edit won'); } };
    await withReplacementReceipts(new Map([[path, allowed], [path + '.other', blocked]]), async () => {
      await Promise.resolve();
      replaceFile(path, name);
      assert.throws(() => replaceFile(path + '.other', 'rejected'), /another edit won/);
    });
    assert.equal(allowed.saved.toString(), name);
    assert.equal(blocked.saved, undefined);
    assert.equal(existsSync(path + '.other'), false);
  };
  await Promise.all([save('first.md'), save('second.md')]);
});
