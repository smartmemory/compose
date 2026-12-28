import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function project(root) {
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features/ONE-1'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  writeFileSync(
    join(root, 'docs/features/ONE-1/feature.json'),
    JSON.stringify({ code: 'ONE-1', description: 'First thing', status: 'PLANNED', phase: 'Phase 1', position: 1 }, null, 2),
  );
  const run = (args, cwd = root) =>
    spawnSync(process.execPath, [BIN, 'roadmap', ...args], {
      cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: join(root, '..'), COMPOSE_PORT: process.env.COMPOSE_PORT },
    });
  assert.equal(run(['generate']).status, 0);
  const status = () => JSON.parse(readFileSync(join(root, 'docs/features/ONE-1/feature.json'), 'utf8')).status;
  return { root, run, status, roadmap: () => readFileSync(join(root, 'ROADMAP.md'), 'utf8') };
}
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-set-status-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, ...project(join(dir, 'sample')) };
}
const NO_STACK = /^\s+at |node:internal|file:\/\//m;

test('set-status changes an ordinary project: record and ROADMAP.md', (t) => {
  const p = fixture(t);
  const r = p.run(['set-status', 'ONE-1', 'in_progress', '--note', 'started']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /set ONE-1 PLANNED -> IN_PROGRESS/);
  assert.equal(p.status(), 'IN_PROGRESS');
  assert.match(p.roadmap(), /ONE-1.*IN_PROGRESS/);
  const again = p.run(['set-status', 'ONE-1', 'IN_PROGRESS']);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already IN_PROGRESS/);
});

test('set-status refuses in plain words and writes nothing', (t) => {
  const p = fixture(t);
  const before = p.roadmap();
  for (const [args, pattern] of [
    [['ONE-1'], /usage: compose roadmap set-status/],
    [['NOPE-1', 'IN_PROGRESS'], /"NOPE-1" not found/],
    [['ONE-1', 'DONE'], /invalid status "DONE"/],
    [['ONE-1', 'PARTIAL'], /Allowed from PLANNED/],
    [['ONE-1', 'COMPLETE'], /compose record-completion/],
    [['ONE-1', 'IN_PROGRESS', '--dry-run'], /--dry-run is not available/],
    [['ONE-1', 'IN_PROGRESS', '--note'], /--note needs a value/],
  ]) {
    const r = p.run(['set-status', ...args]);
    assert.equal(r.status, 1, args.join(' ') + r.stdout);
    assert.match(r.stderr, pattern);
    assert.doesNotMatch(r.stderr, NO_STACK);
    assert.doesNotMatch(r.stderr, /feature-writer|force: true/);
  }
  assert.equal(p.status(), 'PLANNED');
  assert.equal(p.roadmap(), before);
});

test('inside an enrolled workspace set-status and file name that workspace, without a stack trace', (t) => {
  const p = fixture(t);
  mkdirSync(join(p.dir, '.compose'), { recursive: true });
  mkdirSync(join(p.dir, 'docs/features'), { recursive: true });
  writeFileSync(join(p.dir, 'ROADMAP.md'), '# Outer\n');
  writeFileSync(join(p.dir, '.compose/compose.json'), '{}');
  writeFileSync(join(p.dir, '.compose/roadmap-portfolio.json'), JSON.stringify({ enrollment: { workspace: 'outer' } }));
  const listing = readdirSync(join(p.root, 'docs/features'));
  for (const args of [['set-status', 'ONE-1', 'IN_PROGRESS'], ['file', 'TWO-1', '--title', 'Second']]) {
    const r = p.run(args);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, new RegExp('^Roadmap ' + args[0] + ' failed: ', 'm'));
    assert.ok(r.stderr.includes(p.dir + ' is an enrolled workspace'), r.stderr);
    assert.doesNotMatch(r.stderr, NO_STACK);
  }
  assert.equal(p.status(), 'PLANNED');
  assert.deepEqual(readdirSync(join(p.root, 'docs/features')), listing);
});

test('a damaged enrollment file is named, without a stack trace', (t) => {
  const p = fixture(t);
  writeFileSync(join(p.root, '.compose/roadmap-portfolio.json'), '{ "enrollment": ');
  const r = p.run(['set-status', 'ONE-1', 'IN_PROGRESS']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /roadmap-portfolio\.json/);
  assert.doesNotMatch(r.stderr, NO_STACK);
  assert.equal(p.status(), 'PLANNED');
});

test('a path option this command cannot honour is refused before anything is written', (t) => {
  const p = fixture(t);
  const other = join(p.root, 'other/ONE-1');
  mkdirSync(other, { recursive: true });
  const record = readFileSync(join(p.root, 'docs/features/ONE-1/feature.json'));
  writeFileSync(join(other, 'feature.json'), record);
  const before = p.roadmap();
  for (const [args, reason] of [
    [['--features', 'other'], /--features needs --roadmap/],
    [['--roadmap', 'ROADMAP.md'], /--roadmap needs --features/],
    [['--features'], /--features needs a value/],
    [['--features', '--roadmap', 'ROADMAP.md'], /--features needs a value/],
    [['--features=other'], /Write --features <path>/],
    [['--features=other', '--roadmap=ROADMAP.md'], /Write --features <path>/],
  ]) {
    const r = p.run(['set-status', 'ONE-1', 'IN_PROGRESS', ...args]);
    assert.equal(r.status, 1, args.join(' ') + r.stdout);
    assert.match(r.stderr, reason);
    assert.match(r.stderr, /Nothing was changed/);
    assert.deepEqual(readFileSync(join(p.root, 'docs/features/ONE-1/feature.json')), record);
    assert.deepEqual(readFileSync(join(other, 'feature.json')), record);
    assert.equal(p.roadmap(), before);
  }
});

test('the usage names both paths and the exemption for COMPLETE', (t) => {
  const r = fixture(t).run(['set-status']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--roadmap <ROADMAP\.md> --features <dir>/);
  assert.match(r.stderr, /COMPLETE.*record-completion/);
  assert.match(r.stderr, /narrative/);
});
