import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { addRoadmapEntry } from '../lib/feature-writer.js';
import { writeRoadmap } from '../lib/roadmap-gen.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-row-kept-')));
  const file = (code) => join(root, 'docs/features', code, 'feature.json');
  t.after(() => { if (existsSync(file('TWO-2'))) chmodSync(file('TWO-2'), 0o644); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  for (const [position, code] of [[1, 'ONE-1'], [2, 'TWO-2']]) {
    mkdirSync(dirname(file(code)), { recursive: true });
    writeFileSync(file(code), JSON.stringify({ code, description: `Thing ${position}`, status: 'PLANNED', phase: 'Phase 1', position }));
  }
  writeRoadmap(root);
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: join(root, '..'), COMPOSE_PORT: process.env.COMPOSE_PORT } });
  return { root, file, run, read: () => [readFileSync(join(root, 'ROADMAP.md'), 'utf8'), readFileSync(file('ONE-1'), 'utf8')] };
}

const DAMAGE = {
  'not JSON': (file) => writeFileSync(file, '{'),
  'no permission': (file) => chmodSync(file, 0),
  'no status': (file) => writeFileSync(file, '{"code":"TWO-2","description":"Thing 2"}'),
};
for (const [name, damage] of Object.entries(DAMAGE)) {
  test(`a status change is refused before writing while a neighbour record is unreadable: ${name}`, (t) => {
    const p = fixture(t);
    damage(p.file('TWO-2'));
    const before = p.read();
    assert.match(before[0], /TWO-2/);
    for (const args of [['set-status', 'ONE-1', 'IN_PROGRESS'], ['generate'], ['generate', '--accept-loss']]) {
      const r = p.run('roadmap', ...args);
      assert.equal(r.status, 1, args.join(' ') + r.stdout);
      assert.match(r.stderr, /docs\/features\/TWO-2\/feature\.json/);
      assert.match(r.stderr, /Nothing was changed/);
      assert.deepEqual(p.read(), before);
    }
  });
}

test('a new entry and a direct render are refused too', async (t) => {
  const p = fixture(t);
  writeFileSync(p.file('TWO-2'), '{');
  const before = p.read();
  t.mock.method(console, 'warn', () => {});
  await assert.rejects(addRoadmapEntry(p.root, { code: 'NEW-3', description: 'Third', phase: 'Phase 1' }), /TWO-2\/feature\.json/);
  assert.equal(existsSync(p.file('NEW-3')), false);
  assert.throws(() => writeRoadmap(p.root), /TWO-2\/feature\.json/);
  assert.deepEqual(p.read(), before);
});

test('reading goes on with a warning, and a record without a row holds nothing up', (t) => {
  const p = fixture(t);
  mkdirSync(join(p.root, 'docs/features/notes'));
  writeFileSync(p.file('notes'), '{"description":"Hand made"}');
  assert.equal(p.run('roadmap', 'set-status', 'ONE-1', 'IN_PROGRESS').status, 0);
  writeFileSync(p.file('TWO-2'), '{');
  const r = p.run('roadmap', 'check');
  assert.match(r.stderr, /TWO-2 is left out/);
});
