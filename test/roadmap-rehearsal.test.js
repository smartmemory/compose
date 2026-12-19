import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { rehearse } from '../lib/roadmap-rehearsal.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'compose-rehearse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'));
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  const section = (code, deps = '') =>
    '### ' + code + ' — Roadmap entry\n**Status:** PLANNED\n' + (deps ? '**Depends On:** ' + deps + '\n' : '') + '\n';
  const path = join(root, 'docs/ROADMAP.md');
  writeFileSync(path, section('BASE-1') + section('BASE-1b') + section('END-1', 'BASE-1, UNKNOWN-1'));
  return { root, path, data: capture(root).data };
}

test('rehearsal validates all records and reads a throwaway tree twice without writing to the source', (t) => {
  const { root, path, data } = fixture(t);
  const text = readFileSync(path, 'utf8');
  const decisions = {
    sourceRevision: data.revision,
    links: [{ from: 'BASE-1b', to: 'END-1', disposition: 'propose', evidence: 'unit design section 2' }],
  };
  const file = join(root, 'choices.json');
  writeFileSync(file, JSON.stringify(decisions));
  const result = JSON.parse(
    execFileSync(process.execPath, ['scripts/roadmap-rehearsal.mjs', root, file], {
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: root },
    }),
  );
  assert.equal(result.digest, rehearse(data, decisions).digest);
  assert.deepEqual(result.verified, { records: 3, links: 2, stable: true, applied: false });
  assert.deepEqual(result.plan.items.find((i) => i.code === 'BASE-1-B').aliases, ['BASE-1b']);
  assert.equal(result.claims.find((c) => c.from === 'UNKNOWN-1').disposition, 'hold');
  assert.equal(readFileSync(path, 'utf8'), text);
  assert.deepEqual(readdirSync(join(root, 'docs/features')), []);
  assert.deepEqual(
    readdirSync(root).filter((name) => name.startsWith('compose-roadmap-rehearsal-')),
    [],
  );
});

test('a changed source, missing target, alias collision, unverified proposal and hard cycle cannot pass', (t) => {
  const { data } = fixture(t);
  const link = { from: 'END-1', to: 'BASE-1', disposition: 'propose', evidence: 'design' };
  const apply = (changes) => rehearse(data, { sourceRevision: data.revision, ...changes });
  assert.throws(() => apply({ sourceRevision: 'stale' }), /source changed/);
  assert.throws(() => apply({ links: [link] }), /cycle/);
  assert.throws(() => apply({ links: [{ ...link, from: 'UNKNOWN-1' }] }), /Invalid proposed/);
  assert.throws(() => apply({ links: [{ ...link, evidence: '' }] }), /Invalid link/);
  assert.throws(() => apply({ records: [{ id: 'BASE-1b', code: 'BASE-1', evidence: 'design' }] }), /Ambiguous/);
  assert.throws(
    () => apply({ records: [{ id: 'BASE-1b', parent: 'MISSING-1', evidence: 'design' }] }),
    /Missing proposed parent/,
  );
});
