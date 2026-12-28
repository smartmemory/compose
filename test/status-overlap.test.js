import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setOrdinaryStatus } from '../lib/roadmap-status-cli.js';
import { recordCompletion } from '../lib/completion-writer.js';
import { setFeatureStatus } from '../lib/feature-writer.js';
import { writeRoadmap } from '../lib/roadmap-gen.js';
import { syncExternalRefs } from '../lib/xref-sync.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function fixture(t, status = 'PLANNED', extra = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-status-overlap-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features/ONE-1'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  const record = join(root, 'docs/features/ONE-1/feature.json');
  writeFileSync(record, JSON.stringify({ code: 'ONE-1', description: 'First thing', status, phase: 'Phase 1', position: 1, ...extra }, null, 2));
  return { root, record: () => JSON.parse(readFileSync(record, 'utf8')), roadmap: () => readFileSync(join(root, 'ROADMAP.md'), 'utf8') };
}
function quiet(t) {
  const said = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', (line) => said.push(line));
  return said;
}

test('two overlapping status changes: the second sees the first, and killed stays killed', async (t) => {
  const p = fixture(t);
  const said = quiet(t);
  const results = await Promise.all([
    setOrdinaryStatus(p.root, ['ONE-1', 'KILLED']),
    setOrdinaryStatus(p.root, ['ONE-1', 'IN_PROGRESS']),
  ]);
  assert.deepEqual(results, [0, 1]);
  assert.match(said.join('\n'), /KILLED → IN_PROGRESS/);
  assert.equal(p.record().status, 'KILLED');
  assert.match(p.roadmap(), /ONE-1.*KILLED/);
  const locks = join(p.root, '.compose/data/locks');
  assert.deepEqual(existsSync(locks) ? readdirSync(locks) : [], []);
});

test('the same holds for two commands started together', async (t) => {
  const p = fixture(t);
  writeRoadmap(p.root); // the command needs a roadmap to start from
  const run = (status) => new Promise((done) => {
    const child = spawn(process.execPath, [BIN, 'roadmap', 'set-status', 'ONE-1', status],
      { cwd: p.root, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: join(p.root, '..'), COMPOSE_PORT: process.env.COMPOSE_PORT } });
    let said = '';
    child.stdout.on('data', (text) => { said += text; });
    child.stderr.on('data', (text) => { said += text; });
    child.on('close', (code) => done({ code, said }));
  });
  // PLANNED allows both. After KILLED nothing is allowed, after IN_PROGRESS killing still is.
  const [killed] = await Promise.all([run('KILLED'), run('IN_PROGRESS')]);
  assert.equal(killed.code, 0, killed.said);
  assert.equal(p.record().status, 'KILLED');
  assert.match(p.roadmap(), /ONE-1.*KILLED/);
});

test('a completion record written during a kill neither revives the feature nor gets lost', async (t) => {
  const p = fixture(t, 'IN_PROGRESS');
  await Promise.all([
    recordCompletion(p.root, { feature_code: 'ONE-1', commit_sha: 'a'.repeat(40), tests_pass: true, files_changed: ['a.js'], set_status: false }),
    setFeatureStatus(p.root, { code: 'ONE-1', status: 'KILLED' }),
  ]);
  assert.equal(p.record().status, 'KILLED');
  assert.equal(p.record().completions.length, 1);
});

test('a link sync that was waiting on the network keeps a kill made meanwhile', async (t) => {
  const p = fixture(t, 'IN_PROGRESS', { links: [{ kind: 'external', provider: 'github', repo: 'a/b', issue: 1, expect: 'open' }] });
  await syncExternalRefs(p.root, {
    resolve: async () => {
      await setFeatureStatus(p.root, { code: 'ONE-1', status: 'KILLED' });
      return { state: 'closed' };
    },
  });
  assert.equal(p.record().status, 'KILLED');
  assert.equal(p.record().links[0].expect, 'closed');
});
