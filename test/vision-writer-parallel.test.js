/**
 * Two command-line writers on one project without a server (C11): neither may put back an older copy of the saved state
 * over what the other one saved meanwhile.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { VisionWriter } from '../lib/vision-writer.js';

const REPO = resolve(import.meta.dirname, '..');
const N = 40;
/** Nothing listens here, so every write goes straight to the file. */
const PORT = 19987;

function writer(body, dataDir) {
  const script = `import { VisionWriter } from ${JSON.stringify(join(REPO, 'lib', 'vision-writer.js'))};
    const w = new VisionWriter(process.argv[1], { port: ${PORT} });
    for (let i = 0; i < ${N}; i++) { ${body} }`;
  return new Promise((done, failed) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, dataDir], { cwd: REPO, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('exit', (code) => (code === 0 ? done() : failed(new Error(`writer exited ${code}: ${err}`))));
  });
}

test('answers, new gates and item changes written at the same time are all kept', { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vision-parallel-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, '.compose', 'data');
  const w = new VisionWriter(dataDir, { port: PORT });
  const itemId = await w.ensureFeatureItem('PAR-1', 'Parallel');
  for (let i = 0; i < N; i++) await w.createGate('old', 'step-' + i, itemId);

  await Promise.all([
    writer(`await w.resolveGate('old:step-' + i + ':1', 'approve', 'yes', 'human');`, dataDir),
    writer(`await w.createGate('new', 'step-' + i, ${JSON.stringify(itemId)});`, dataDir),
    writer(`await w.ensureFeatureItem('PAR-' + (i + 2), 'Item ' + i);`, dataDir),
  ]);

  const state = JSON.parse(readFileSync(join(dataDir, 'vision-state.json'), 'utf8'));
  const old = state.gates.filter((g) => g.flowId === 'old');
  assert.deepEqual({
    answered: old.filter((g) => g.status === 'resolved').length,
    opened: state.gates.filter((g) => g.flowId === 'new').length,
    items: state.items.length,
  }, { answered: N, opened: N, items: N + 1 });
  assert.deepEqual(readdirSync(dataDir).filter((name) => name !== 'vision-state.json'), [], 'no lock or half file is left');
});
