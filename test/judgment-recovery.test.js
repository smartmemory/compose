/** Derived judgment pages can be regenerated without losing a person's edits. */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { RecordsStore } from '../lib/judgment/store/records.js';
import { regenerateProjections } from '../lib/judgment-gen.js';

function revise(cwd, text) {
  new RecordsStore(cwd).writePositionRevision({
    slug: 'old-take',
    claims: [{ id: 'c1', text, grounding: 'AGENT', supports: [] }],
    conviction: { level: 'low', source: 'inferred' },
    provenance: { actor: 'agent', session: null, written_at: '2026-07-22T12:00:00Z' },
  });
}

function seededCwd(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'test_judgment_recovery_'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  revise(cwd, 'First decision.');
  return cwd;
}

describe('judgment page recovery', () => {
  test('keeps exact edits and orphaned notes before regenerating pages, once per version', t => {
    const cwd = seededCwd(t);
    const rel = 'docs/judgment/positions/old-take.md';
    const orphan = 'docs/judgment/positions/unfiled.md';
    regenerateProjections(cwd);
    const original = readFileSync(join(cwd, rel));
    const draft = Buffer.from('Unfiled decision\r\nwith my changes\n');
    writeFileSync(join(cwd, rel), draft);
    writeFileSync(join(cwd, orphan), 'unfiled reasoning');
    const { recovered } = regenerateProjections(cwd);
    assert.deepEqual(readFileSync(join(cwd, rel)), original);
    assert.equal(existsSync(join(cwd, orphan)), false);
    assert.equal(recovered.length, 2);
    for (const [path, bytes] of [[rel, draft], [orphan, Buffer.from('unfiled reasoning')]]) {
      const backup = join(cwd, recovered.find(name => name.endsWith(path)));
      assert.deepEqual(readFileSync(backup), bytes);
      if (process.platform !== 'win32') assert.equal(statSync(backup).mode & 0o077, 0);
    }
    assert.deepEqual(regenerateProjections(cwd).recovered, []);
    writeFileSync(join(cwd, rel), draft);
    assert.deepEqual(regenerateProjections(cwd).recovered, [recovered.find(name => name.endsWith(rel))]);
  });

  test('failed recovery leaves an edited page untouched', t => {
    const cwd = seededCwd(t);
    const rel = 'docs/judgment/positions/old-take.md';
    regenerateProjections(cwd);
    writeFileSync(join(cwd, rel), 'my edits');
    writeFileSync(join(cwd, '.compose/data/judgment-recovery'), 'blocked');
    assert.throws(() => regenerateProjections(cwd), /recovery|recover/i);
    assert.equal(readFileSync(join(cwd, rel), 'utf8'), 'my edits');
  });

  test('a changed decision updates generated text without treating it as a draft', t => {
    const cwd = seededCwd(t);
    regenerateProjections(cwd);
    revise(cwd, 'Approved replacement.');
    assert.deepEqual(regenerateProjections(cwd).recovered, []);
    assert.match(readFileSync(join(cwd, 'docs/judgment/positions/old-take.md'), 'utf8'), /Approved replacement/);
  });

  test('an unusable digest cache does not hide edits or fail a successful save', t => {
    const cwd = seededCwd(t);
    const cache = join(cwd, '.compose/data/judgment-pages.json');
    const rel = 'docs/judgment/positions/old-take.md';
    regenerateProjections(cwd);
    rmSync(cache);
    mkdirSync(cache);
    writeFileSync(join(cwd, rel), 'retain this draft');
    const { recovered } = regenerateProjections(cwd);
    assert.equal(recovered.length, 1);
    assert.equal(readFileSync(join(cwd, recovered[0]), 'utf8'), 'retain this draft');
    assert.match(readFileSync(join(cwd, rel), 'utf8'), /First decision/);
    writeFileSync(join(cwd, recovered[0]), 'edited copy');
    writeFileSync(join(cwd, rel), 'retain this draft');
    assert.throws(() => regenerateProjections(cwd), /Recovery copy differs/);
    assert.equal(readFileSync(join(cwd, rel), 'utf8'), 'retain this draft');
    assert.equal(readFileSync(join(cwd, recovered[0]), 'utf8'), 'edited copy');
  });
});
