/**
 * C9-G12-8: a stop between the two writes of a status edit leaves the record new and the row of the roadmap old.
 * The check says so, the page gets it, and the named repair changes the status words only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ROOT, killedWrite } from './helpers/killed-write.js';

const REPAIR = 'compose validate --fix --apply --fix-class=roadmap_status_rewrite';
const cli = (cwd, ...args) => {
  const run = spawnSync(process.execPath, [join(ROOT, 'bin/compose.js'), ...args], { cwd, encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', HOME: cwd, NODE_ENV: 'test' } });
  return { status: run.status, out: run.stdout + run.stderr };
};
const repair = (cwd) => cli(cwd, ...REPAIR.split(' ').slice(1));
const recordOf = (cwd, code) => join(cwd, 'docs/features', code, 'feature.json');
const record = (cwd, code, more) => {
  mkdirSync(join(cwd, 'docs/features', code), { recursive: true });
  const old = { code, description: 'About ' + code, status: 'PLANNED', phase: 'Phase 1', position: Number(code.split('-')[1]) };
  writeFileSync(recordOf(cwd, code), JSON.stringify({ ...old, ...more }, null, 2));
};
const roadmap = (cwd) => readFileSync(join(cwd, 'ROADMAP.md'), 'utf8');

/** A project with a generated roadmap, a paragraph of a person in it and a description changed by hand in one row. */
function project(t, codes = ['AX-1', 'AX-2', 'AX-3'], config = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'stale-rows-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose'), { recursive: true });
  writeFileSync(join(cwd, '.compose/compose.json'), JSON.stringify({ version: '0.1', paths: { features: 'docs/features' }, ...config }));
  for (const code of codes) record(cwd, code);
  const made = cli(cwd, 'roadmap', 'generate');
  assert.equal(made.status, 0, made.out);
  const last = codes.at(-1);
  const text = roadmap(cwd).replace(`About ${last}`, `My own words for ${last}`) + '\nA note of mine that stays.\n';
  writeFileSync(join(cwd, 'ROADMAP.md'), text);
  return cwd;
}

test('a heading naming the feature counts once, while examples and unrelated headings never count', t => {
  const cwd = project(t, ['FEAT-41']);
  record(cwd, 'FEAT-41', { status: 'PARTIAL' });
  const set = title => writeFileSync(join(cwd, 'ROADMAP.md'), '# Work\n\n' + title + '\n');
  const heading = '## Codex OAuth runtime (FEAT-41) — PARTIAL';
  set(heading);
  const good = cli(cwd, 'roadmap', 'check');
  assert.equal(good.status, 0, good.out);
  set(heading.replace('PARTIAL', 'PLANNED'));
  const differs = cli(cwd, 'roadmap', 'check');
  assert.equal(differs.status, 1);
  assert.match(differs.out, /FEAT-41.*heading.*PLANNED.*PARTIAL/i);
  assert.ok(!differs.out.includes(REPAIR));
  set(heading.replace('PARTIAL', 'PLANNED (keep the context)'));
  const regenerated = cli(cwd, 'roadmap', 'generate');
  assert.equal(regenerated.status, 0, regenerated.out);
  assert.ok(roadmap(cwd).includes(heading + ' (keep the context)'));
  assert.equal(cli(cwd, 'roadmap', 'check').status, 0);
  writeFileSync(join(cwd, 'ROADMAP.md'), roadmap(cwd).replace(heading, heading.replace('PARTIAL', 'PLANNED')));
  const both = cli(cwd, 'roadmap', 'check');
  assert.equal(both.status, 1, both.out);
  assert.match(both.out, /FEAT-41.*heading.*PLANNED.*PARTIAL/i);
  set('~~~\n' + heading + '\n~~~\n## Unrelated FEAT-41 — PARTIAL');
  const missing = cli(cwd, 'roadmap', 'check');
  assert.equal(missing.status, 1);
  assert.match(missing.out, /FEAT-41: missing/);
});

test('swapping statuses on sub-items does not pass, including when their names are identical', t => {
  const cwd = project(t, ['AX-1']);
  for (const second of ['Other', 'First']) {
    const items = [{ position: 1, description: 'First', status: 'COMPLETE' },
      { position: 2, description: second, status: 'PLANNED' }];
    record(cwd, 'AX-1', { items });
    const header = '# Work\n\n## Phase 1\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n';
    const rows = items.map(i => '| ' + i.position + ' | AX-1 | ' + i.description + ' | ' + i.status + ' |\n').join('');
    writeFileSync(join(cwd, 'ROADMAP.md'), header + rows);
    const good = cli(cwd, 'roadmap', 'check');
    assert.equal(good.status, 0, good.out);
    const reversed = rows.trimEnd().split('\n').reverse().join('\n') + '\n';
    writeFileSync(join(cwd, 'ROADMAP.md'), header + reversed);
    const moved = cli(cwd, 'roadmap', 'check');
    assert.equal(moved.status, 0, moved.out);
    writeFileSync(join(cwd, 'ROADMAP.md'), header + rows.replace(/COMPLETE|PLANNED/g, s => s === 'COMPLETE' ? 'PLANNED' : 'COMPLETE'));
    const swapped = cli(cwd, 'roadmap', 'check');
    assert.equal(swapped.status, 1, swapped.out);
    assert.match(swapped.out, /AX-1.*sub-item/);
  }
});

test('an unknown status recommends a repair that works without suggesting a no-op', t => {
  const cwd = project(t, ['AX-1']);
  writeFileSync(join(cwd, 'ROADMAP.md'), roadmap(cwd).replace(/(AX-1 .*)PLANNED/, '$1soon'));
  const wrong = cli(cwd, 'roadmap', 'check');
  assert.equal(wrong.status, 1);
  assert.match(wrong.out, /AX-1.*SOON/i);
  assert.ok(!wrong.out.includes(REPAIR));
  assert.match(wrong.out, /compose roadmap generate/);
  const generated = cli(cwd, 'roadmap', 'generate');
  assert.equal(generated.status, 0, generated.out);
  assert.match(roadmap(cwd), /AX-1 .*PLANNED soon \|/);
  assert.match(roadmap(cwd), /A note of mine that stays\./);
  assert.equal(cli(cwd, 'roadmap', 'check').status, 0);
});

test('explicit regeneration keeps a whole status note once, including Markdown and an escaped pipe', t => {
  const cwd = project(t, ['AX-1', 'AX-2']);
  const note = '**later** \\| ask Ann';
  const source = roadmap(cwd).replace(/(AX-1 .*)PLANNED/, '$1' + note).replace(/(AX-2 .*)PLANNED/, '$1PLANNED-ish');
  writeFileSync(join(cwd, 'ROADMAP.md'), source);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = cli(cwd, 'roadmap', 'generate');
    assert.equal(result.status, 0, result.out);
    const text = roadmap(cwd);
    assert.equal(text.split(note).length, 2);
    assert.ok(text.includes('PLANNED ' + note + ' |'));
    assert.match(text, /AX-2 .*PLANNED PLANNED-ish \|/);
    assert.equal(cli(cwd, 'roadmap', 'check').status, 0);
  }
});

test('a feature created just before a stopped render is missing from the file, never in sync', t => {
  const cwd = project(t, ['AX-1']);
  const before = roadmap(cwd);
  record(cwd, 'AX-2');
  const check = cli(cwd, 'roadmap', 'check');
  assert.equal(check.status, 1, check.out);
  assert.doesNotMatch(check.out, /in sync/);
  assert.match(check.out, /AX-2.*missing/);
  assert.match(check.out, /compose roadmap generate/);
  assert.equal(roadmap(cwd), before);
  assert.equal(cli(cwd, 'roadmap', 'generate').status, 0);
  assert.match(roadmap(cwd), /AX-2/);
  assert.equal(cli(cwd, 'roadmap', 'check').status, 0);
});

test('a duplicated feature cannot hide a conflicting status behind the last row', t => {
  const cwd = project(t, ['AX-1']);
  const text = roadmap(cwd);
  const line = text.split('\n').find(s => s.includes('| AX-1 |'));
  assert.ok(line);
  const before = text.replace(line, line.replace('PLANNED', 'PARKED') + '\n' + line);
  writeFileSync(join(cwd, 'ROADMAP.md'), before);
  const check = cli(cwd, 'roadmap', 'check');
  assert.equal(check.status, 1, check.out);
  assert.match(check.out, /AX-1.*more than once/);
  assert.equal(roadmap(cwd), before);
});

test('regenerating cannot silently drop an extra row with a distinct description', t => {
  const cwd = project(t, ['AX-1']);
  const text = roadmap(cwd);
  const line = text.split('\n').find(s => s.includes('| AX-1 |'));
  const duplicate = '| 2 | AX-1 | Keep my separate export note | PLANNED |';
  const before = text.replace(line, line + '\n' + duplicate);
  writeFileSync(join(cwd, 'ROADMAP.md'), before);
  const check = cli(cwd, 'roadmap', 'generate');
  assert.equal(check.status, 1, check.out);
  assert.match(check.out, /Keep my separate export note/);
  assert.equal(roadmap(cwd), before);
});

/** The text with only the status words of these codes changed. */
const withStatus = (text, codes, status) => text.split('\n')
  .map((line) => (codes.some((code) => line.includes(`| ${code} |`)) ? line.replace(/PLANNED/, status) : line)).join('\n');

test('a kill between the record and the roadmap: the check names the item, the repair changes one word', async (t) => {
  const cwd = project(t);
  assert.equal(cli(cwd, 'roadmap', 'check').status, 0);
  const before = roadmap(cwd);
  await killedWrite(join(cwd, 'ROADMAP.md'), `const { setFeatureStatus } = await load('lib/feature-writer.js');
    await setFeatureStatus(process.cwd(), { code: 'AX-1', status: 'IN_PROGRESS' });`, { cwd });
  assert.equal(JSON.parse(readFileSync(recordOf(cwd, 'AX-1'))).status, 'IN_PROGRESS');
  assert.equal(roadmap(cwd), before);

  const check = cli(cwd, 'roadmap', 'check');
  assert.equal(check.status, 1, check.out);
  assert.match(check.out, /AX-1: ROADMAP\.md says PLANNED, its record says IN_PROGRESS/);
  assert.ok(check.out.includes(REPAIR), check.out);
  assert.doesNotMatch(check.out, /AX-2|in sync|roadmap generate/);
  assert.equal(roadmap(cwd), before);

  const fixed = repair(cwd);
  assert.equal(roadmap(cwd), withStatus(before, ['AX-1'], 'IN_PROGRESS'), fixed.out);
  const after = cli(cwd, 'roadmap', 'check');
  assert.equal(after.status, 0, after.out);
});

test('30 items at once, a description with a | among them', (t) => {
  const codes = Array.from({ length: 30 }, (_, i) => `AX-${i + 1}`);
  const cwd = project(t, codes);
  record(cwd, 'AX-7', { description: 'Export as a | b' });
  assert.equal(cli(cwd, 'roadmap', 'generate').status, 0);
  writeFileSync(join(cwd, 'ROADMAP.md'), roadmap(cwd).replace('About AX-30', 'My own words for AX-30'));
  const before = roadmap(cwd);
  assert.match(before, /a \\\| b/);
  assert.match(before, /A note of mine that stays/);
  for (const code of codes) record(cwd, code, { status: 'PARKED', ...(code === 'AX-7' && { description: 'Export as a | b' }) });

  const check = cli(cwd, 'roadmap', 'check');
  assert.equal(check.status, 1, check.out);
  for (const code of codes) assert.ok(check.out.includes(`${code}: ROADMAP.md says PLANNED, its record says PARKED`), code + '\n' + check.out);
  const fixed = repair(cwd);
  assert.equal(roadmap(cwd), withStatus(before, codes, 'PARKED'), fixed.out);
  const after = cli(cwd, 'roadmap', 'check');
  assert.equal(after.status, 0, after.out);
});

test('words beside the status stay, a cell without a status word is not touched', (t) => {
  const cwd = project(t);
  writeFileSync(join(cwd, 'ROADMAP.md'), roadmap(cwd).replace(/(AX-1 .*)PLANNED/, '$1PLANNED (waits for Ann)').replace(/(AX-2 .*)PLANNED/, '$1soon'));
  const before = roadmap(cwd);
  record(cwd, 'AX-1', { status: 'PARKED' });
  const check = cli(cwd, 'roadmap', 'check');
  assert.equal(check.status, 1, check.out);
  assert.match(check.out, /AX-1: ROADMAP\.md says PLANNED, its record says PARKED/);
  repair(cwd);
  assert.equal(roadmap(cwd), withStatus(before, ['AX-1'], 'PARKED'));
});

test('a hand-written roadmap, items of other projects and equal rows are left alone', async (t) => {
  const { staleRoadmapRows } = await import('../lib/roadmap-stale.js');
  const own = project(t, ['AX-1'], { roadmap: { narrative: false } });
  record(own, 'AX-1', { status: 'PARTIAL' });
  writeFileSync(join(own, 'ROADMAP.md'), withStatus(roadmap(own), ['AX-1'], 'PARTIAL'));
  assert.deepEqual(staleRoadmapRows(own), []); // PARTIAL in both; that the page shows it as in progress is no difference
  record(own, 'AX-1', { status: 'COMPLETE' });
  assert.deepEqual(staleRoadmapRows(own), [{ code: 'AX-1', row: 'PARTIAL', record: 'COMPLETE' }]);

  writeFileSync(join(own, '.compose/compose.json'), JSON.stringify({ version: '0.1', roadmap: { narrative: true } }));
  assert.deepEqual(staleRoadmapRows(own), []);
  assert.equal(cli(own, 'roadmap', 'check').status, 0);
  writeFileSync(join(own, '.compose/compose.json'), JSON.stringify({ version: '0.1', externalPrefixes: ['AX-'] }));
  assert.deepEqual(staleRoadmapRows(own), []);
});
