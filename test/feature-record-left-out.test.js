import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { validateFeature, validateProject } from '../lib/feature-validator.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');
const KIND = 'FEATURE_JSON_LEFT_OUT';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'test-compose-left-out-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  const put = (folder, value) => {
    mkdirSync(join(root, 'docs/features', folder), { recursive: true });
    const file = join(root, 'docs/features', folder, 'feature.json');
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  put('GOOD-1', { code: 'GOOD-1', description: 'Good', status: 'PLANNED', phase: 'Phase 1' });
  put('RECEIPT-1', { code: 'RECEIPT-1', completions: [] });
  put('OLD-1', { code: 'OLD-1', description: 'No status' });
  put('MOVED-1', { code: 'ELSE-1', description: 'Moved', status: 'PLANNED' });
  put('CUT-1', '{ "code": "CUT-1", "secret');
  put('lower-case', { description: 'Hand made', status: 'PLANNED' });
  return { root, put };
}

const EXPECTED = {
  'CUT-1': /not valid JSON/,
  'MOVED-1': /field "code" does not match the folder name/,
  'OLD-1': /field "status" is missing/,
  'lower-case': /field "code" is missing/,
};

test('validate names each left-out record once, with the field that is wrong', async (t) => {
  const { root } = fixture(t);
  const found = (await validateProject(root)).findings.filter((f) => f.kind === KIND);
  assert.deepEqual(found.map((f) => f.feature_code).sort(), Object.keys(EXPECTED).sort());
  for (const f of found) {
    assert.equal(f.severity, 'warning');
    assert.match(f.detail, EXPECTED[f.feature_code]);
    assert.ok(!f.detail.includes('secret'));
  }
});

test('the feature scope reports the same finding, and nothing for a good record or a receipt', async (t) => {
  const { root } = fixture(t);
  const kinds = async (code) => (await validateFeature(root, code)).findings.filter((f) => f.kind === KIND);
  assert.match((await kinds('OLD-1'))[0].detail, EXPECTED['OLD-1']);
  assert.equal((await kinds('OLD-1')).length, 1);
  assert.deepEqual(await kinds('GOOD-1'), []);
  assert.deepEqual(await kinds('RECEIPT-1'), []);
});

test('the terminal names the folder and the field, and leaves the file alone', (t) => {
  const { root, put } = fixture(t);
  const file = put('OLD-1', { code: 'OLD-1', description: 'No status' });
  const before = readFileSync(file);
  const env = { PATH: process.env.PATH, HOME: root };
  const list = spawnSync(process.execPath, [BIN, 'roadmap', 'generate'], { cwd: root, encoding: 'utf8', env });
  assert.match(list.stderr, /OLD-1 is left out.*field "status" is missing/);
  assert.match(list.stderr, /MOVED-1 is left out.*field "code" does not match the folder name/);
  const check = spawnSync(process.execPath, [BIN, 'validate'], { cwd: root, encoding: 'utf8', env });
  assert.match(check.stdout + check.stderr, /FEATURE_JSON_LEFT_OUT.*OLD-1|OLD-1.*FEATURE_JSON_LEFT_OUT/);
  assert.deepEqual(readFileSync(file), before);
});
