import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');
const END = 'THE LAST HAND-WRITTEN LINE';

function fixture(t, status = 'IN_PROGRESS') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-roadmap-whole-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features/ONE-1'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  const record = join(root, 'docs/features/ONE-1/feature.json');
  writeFileSync(record, JSON.stringify({ code: 'ONE-1', description: 'First thing', status, phase: 'Phase 1', position: 1 }, null, 2));
  // The preamble is hand-written text the generator carries over.
  const roadmap = join(root, 'ROADMAP.md');
  writeFileSync(roadmap, `# Sample\n\n${'Hand-written words about the plan.\n'.repeat(140)}\n${END}\n`);
  const env = { PATH: process.env.PATH, HOME: join(root, '..') };
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env });
  // Every file the child writes is cut at 2,048 bytes: a disk that fills up in the middle of the roadmap.
  const cut = (...args) => spawnSync('/bin/bash', ['-c', 'trap "" XFSZ; ulimit -f 2; exec "$@"', 'cut', process.execPath, BIN, ...args],
    { cwd: root, encoding: 'utf8', env });
  const made = run('roadmap', 'generate');
  assert.equal(made.status, 0, made.stderr);
  return { root, roadmap, run, cut, text: () => readFileSync(roadmap, 'utf8'), status: () => JSON.parse(readFileSync(record, 'utf8')).status };
}
const leftBeside = (root) => readdirSync(root).filter((name) => /tmp/i.test(name));

test('a status change whose roadmap write is cut short keeps the old roadmap whole and says what changed', (t) => {
  const p = fixture(t);
  const before = p.text();
  assert.ok(before.length > 4000 && before.includes(END));
  const r = p.cut('roadmap', 'set-status', 'ONE-1', 'BLOCKED');
  assert.equal(r.status, 1, r.stdout);
  assert.equal(p.text(), before);
  assert.deepEqual(leftBeside(p.root), []);
  assert.equal(p.status(), 'BLOCKED');
  assert.match(r.stderr, /feature\.json for "ONE-1" was changed \(IN_PROGRESS → BLOCKED\)/);
  assert.match(r.stderr, /ROADMAP\.md was not changed/);
  assert.match(r.stderr, /compose roadmap generate/);
  const again = p.run('roadmap', 'generate');
  assert.equal(again.status, 0, again.stderr);
  assert.match(p.text(), /ONE-1.*BLOCKED/);
  assert.ok(p.text().includes(END));
});

test('generate and feature leave the old roadmap whole when the write is cut short', (t) => {
  const p = fixture(t);
  const old = p.text().replace('IN_PROGRESS', 'PLANNED');
  for (const args of [['roadmap', 'generate'], ['feature', 'TWO-2', 'Second thing']]) {
    writeFileSync(p.roadmap, old);
    const r = p.cut(...args);
    assert.notEqual(r.status, 0, args.join(' ') + r.stdout);
    assert.match(r.stderr, /ROADMAP\.md was not changed/, args.join(' '));
    assert.equal(p.text(), old, args.join(' '));
    assert.deepEqual(leftBeside(p.root), []);
  }
});

test('a roadmap that is a link stays a link, and its file keeps its mode', (t) => {
  const p = fixture(t);
  const real = join(p.root, 'docs/PLAN.md');
  renameSync(p.roadmap, real);
  chmodSync(real, 0o664);
  symlinkSync('docs/PLAN.md', p.roadmap);
  const r = p.run('roadmap', 'set-status', 'ONE-1', 'BLOCKED');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(lstatSync(p.roadmap).isSymbolicLink());
  assert.match(readFileSync(real, 'utf8'), /ONE-1.*BLOCKED/);
  assert.equal(statSync(real).mode & 0o777, 0o664);
});
