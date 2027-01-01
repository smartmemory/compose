import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cycleFaults } from '../lib/build-dag.js';
import { runBuildAll } from '../lib/build-all.js';
import { checkBuildStart, openPrerequisites, planBuildAll } from '../lib/build-all-plan.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';

function folder(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'build-all-plan-')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'sample');
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2, paths: { roadmap: 'docs/ROADMAP.md', features: 'docs/features' } }));
  return root;
}

function record(root, code, over = {}) {
  mkdirSync(join(root, 'docs/features', code), { recursive: true });
  writeFileSync(join(root, 'docs/features', code, 'feature.json'), JSON.stringify({ code, status: 'PLANNED', phase: 'Desk', description: 'Title of ' + code, ...over }));
}

/** What the dry run of the command line prints. */
async function dryRun(root) {
  const lines = [];
  const log = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try { await runBuildAll({ cwd: root, dryRun: true }); } finally { console.log = log; }
  return lines.join('\n');
}

const TABLE = `# Roadmap

## Phase 1: Desk

| # | Feature | Description | Status |
|---|---|---|---|
| 1 | BD-1 | First | PLANNED |
| 2 | BD-2 | Second | IN_PROGRESS |
| 3 | BD-3 | Third | COMPLETE |
| 4 | BD-4 | Fourth | PLANNED |
| 5 | BD-5 | Fifth | PARKED |
| 6 | BD-6 | Sixth | BLOCKED |
`;

test('a skipped plan is identified even if the blueprint can still be shown', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-1');
  const dir = join(cwd, 'docs/features/BD-1');
  const read = () => checkBuildStart({ cwd, code: 'BD-1' });
  assert.equal(read().planWarning, undefined);
  mkdirSync(join(dir, 'plan.md'));
  assert.equal(read().plan, null);
  assert.match(read().planWarning, /plan\.md/);
  writeFileSync(join(dir, 'blueprint.md'), '# Next step\n');
  const preview = read();
  assert.equal(preview.ok, true);
  assert.equal(preview.plan, 'Next step');
  assert.match(preview.planWarning, /plan\.md/);
});

test('the list names order and state, and every feature left out with its reason, an open prerequisite included', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE);
  const states = { 'BD-1': 'PLANNED', 'BD-2': 'IN_PROGRESS', 'BD-3': 'COMPLETE', 'BD-4': 'PLANNED', 'BD-5': 'PARKED', 'BD-6': 'BLOCKED' };
  for (const [code, status] of Object.entries(states)) record(root, code, { status, ...(code === 'BD-4' ? { depends_on: ['BD-1', 'BD-6'] } : {}) });
  const said = await dryRun(root);
  assert.match(said, /1\. BD-1.*PLANNED[\s\S]*2\. BD-2.*IN_PROGRESS[\s\S]*Left out/);
  assert.match(said, /BD-4: waits for BD-6 \(blocked\)/);
  assert.doesNotMatch(said, /\d\. BD-4/);
  assert.match(said, /BD-3: already done/);
  assert.match(said, /BD-5: parked/);
  assert.match(said, /BD-6: blocked/);
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => row.code), ['BD-1', 'BD-2']);
  assert.deepEqual(leftOut.map((row) => row.code), ['BD-3', 'BD-4', 'BD-5', 'BD-6']);
  assert.deepEqual(leftOut[1].waitsFor, ['BD-6'], 'BD-1 is built before it');
  assert.deepEqual(planBuildAll({ cwd: root, features: ['bd-2'] }).order.map((row) => row.code), ['BD-2']);
  assert.deepEqual(planBuildAll({ cwd: root, features: ['bd-4'] }).leftOut[0].waitsFor, ['BD-1', 'BD-6'], 'BD-1 is not in this list');
});

test('every confirmed feature is accounted for if it is parked, removed or unreadable at the start', async t => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE);
  record(root, 'BD-1');
  writeFileSync(join(root, 'docs/features/BD-1/feature.json'), '{');
  const result = await runBuildAll({ cwd: root, features: ['BD-1', 'BD-5', 'BD-10'] });
  assert.deepEqual(result.built, []);
  assert.deepEqual(result.skipped, ['BD-1', 'BD-5', 'BD-10']);
  assert.match(result.skippedReasons['BD-1'], /feature\.json|unreadable|not be read/i);
  assert.equal(result.skippedReasons['BD-5'], 'parked');
  assert.match(result.skippedReasons['BD-10'], /no longer on the roadmap/);
});

test('a feature parked during the sweep cannot start when its turn arrives', t => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE);
  const current = () => openPrerequisites({ cwd: root, code: 'BD-1', requireOpen: true });
  assert.equal(current(), null);
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE.replace('PLANNED', 'PARKED'));
  assert.equal(current(), 'parked');
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE.replace('BD-1', 'BD-10'));
  assert.equal(current(), 'no longer on the roadmap');
});

test('an enrolled roadmap is read through its own reader, in the order of its dependencies', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), ['FIX-1', 'FIX-2', 'FIX-3'].map((code) => `### ${code} — Item ${code}\n**Status:** ${code === 'FIX-3' ? 'PARKED' : 'PLANNED'}\n`).join('\n'));
  const review = { decisions: { sourceRevision: capture(root).data.revision, links: [{ from: 'FIX-2', to: 'FIX-1', disposition: 'propose', evidence: 'plan' }] }, work: [] };
  enroll(root, review, prepareEnrollment(root, review).receipt.digest);
  const said = await dryRun(root);
  assert.match(said, /1\. FIX-2[\s\S]*2\. FIX-1/);
  assert.match(said, /FIX-3: parked/);
});

const SECTIONS = `# Roadmap

## Desk

### SC-1 — First thing
**Status:** PLANNED

### SC-2 — Second thing
**Status:** COMPLETE

### SC-3 — Third thing
**Status:** PARKED

### Notes

Not a feature.
`;

test('a roadmap that has only sections and is not enrolled is read from its sections', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), SECTIONS);
  const said = await dryRun(root);
  assert.match(said, /Build order \(1 feature\)[\s\S]*1\. SC-1 — First thing \(PLANNED\)/);
  assert.match(said, /SC-2: already done/);
  assert.match(said, /SC-3: parked/);
  assert.doesNotMatch(said, /Notes/);
});

const MIXED = `# Roadmap

## Phase 1: Desk

| # | Feature | Description | Status |
|---|---|---|---|
| 1 | BD-1 | First | PLANNED |
| 2 | BD-2 | Second | PLANNED |
| 3 | BD-3 | Third | COMPLETE |

## Phase 2: More

### SC-1 — First section
**Status:** PLANNED

### SC-2 — Second section
**Status:** COMPLETE

### BD-1 — The detail of a row of the table
**Status:** COMPLETE

### Notes

Not a feature.
`;

test('a roadmap with a table and headings is read from both, no code twice', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), MIXED);
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => [row.code, row.title, row.status]),
    [['BD-1', 'First', 'PLANNED'], ['BD-2', 'Second', 'PLANNED'], ['SC-1', 'First section', 'PLANNED']], 'the table keeps its order and its own state');
  assert.deepEqual(leftOut.map((row) => [row.code, row.why]), [['BD-3', 'already done'], ['SC-2', 'already done']]);
  assert.deepEqual(planBuildAll({ cwd: root, features: ['SC-1'] }).order.map((row) => row.code), ['SC-1']);
});

test('in a roadmap with a table and headings both still name what they wait for', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), MIXED);
  record(root, 'BD-1', { depends_on: ['OUT-1'] });
  record(root, 'BD-2');
  record(root, 'BD-3', { status: 'COMPLETE' });
  record(root, 'SC-1', { links: ['BD-2', 'OUT-2'].map((to_code) => ({ kind: 'depends_on', to_code })) });
  record(root, 'SC-2', { status: 'COMPLETE' });
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => row.code), ['BD-2']);
  assert.deepEqual(leftOut.filter((row) => row.waitsFor).map((row) => [row.code, row.why]),
    [['BD-1', 'waits for OUT-1 (not on the roadmap)'], ['SC-1', 'waits for OUT-2 (not on the roadmap)']]);
});

/** A project as it is made by default: the roadmap beside the code, nothing about it in the settings. */
function plain(t, { features = true } = {}) {
  const root = folder(t);
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2 }));
  writeFileSync(join(root, 'ROADMAP.md'), MIXED);
  if (!features) rmSync(join(root, 'docs/features'), { recursive: true });
  return root;
}

for (const configured of [true, false]) {
  const kind = configured ? 'configured' : 'default';
  test(kind + ' roadmap keeps the hard prerequisites from both the heading and the record', t => {
    const cwd = configured ? folder(t) : plain(t);
    const file = join(cwd, configured ? 'docs/ROADMAP.md' : 'ROADMAP.md');
    writeFileSync(file, MIXED.replace('First section\n', 'First section\n**Depends On:** BD-2, BD-3\n'));
    const code = 'SC-1';
    record(cwd, code, { links: [{ kind: 'depends_on', to_code: 'BD-3' }, { kind: 'depends_on', to_code: 'BD-1', strength: 'soft' }] });
    const plan = planBuildAll({ cwd, features: [code] });
    assert.deepEqual(plan.dag.find(node => node.code === code).deps.sort(), ['BD-2', 'BD-3']);
    assert.deepEqual(plan.order, []);
    assert.deepEqual(plan.leftOut[0].waitsFor, ['BD-2']);
    assert.match(openPrerequisites({ cwd, code, requireOpen: true }), /waits for BD-2/);
    assert.match(checkBuildStart({ cwd, code }).error, /waits for BD-2/);
  });

  test(kind + ' heading resolves the local project without consuming a foreign prerequisite', t => {
    const cwd = configured ? folder(t) : plain(t);
    const file = join(cwd, configured ? 'docs/ROADMAP.md' : 'ROADMAP.md');
    const code = 'SC-1';
    const write = needs => writeFileSync(file, MIXED.replace('First section\n', 'First section\n**Depends On:** ' + needs + '\n'));
    write('sample:BD-3, [BD-3](docs/OUT-5), https://sample/OUT-6');
    assert.ok(checkBuildStart({ cwd, code }).ok);
    write('sample:BD-3, other-app:BD-3');
    const plan = planBuildAll({ cwd });
    assert.deepEqual(plan.held.get(code)?.waitsFor, ['other-app:BD-3']);
    assert.match(checkBuildStart({ cwd, code }).error, /other-app:BD-3 .*not confirmed by project other-app/);
  });
}

test('the preview, individual check and sweep respect closed records behind open table rows', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-2', { depends_on: ['BD-1'] });
  for (const [status, why] of [['COMPLETE', 'already done'], ['PARKED', 'parked'], ['KILLED', 'dropped']]) {
    record(cwd, 'BD-1', { status });
    const plan = planBuildAll({ cwd });
    assert.equal(plan.leftOut.find(row => row.code === 'BD-1')?.why, why);
    assert.equal(openPrerequisites({ cwd, code: 'BD-1', requireOpen: true }), why);
    assert.equal(checkBuildStart({ cwd, code: 'BD-1' }).status, 409);
    assert.equal(plan.order.some(row => row.code === 'BD-2'), status === 'COMPLETE');
    assert.equal(checkBuildStart({ cwd, code: 'BD-2' }).ok, status === 'COMPLETE');
  }
});

test('two finished rows agree, but a record cannot disguise a conflicting table duplicate', t => {
  const cwd = folder(t);
  const file = join(cwd, 'docs/ROADMAP.md');
  writeFileSync(file, TABLE + '| 7 | BD-3 | Also finished | COMPLETE |\n');
  record(cwd, 'BD-1', { depends_on: ['BD-3'] });
  record(cwd, 'BD-3', { status: 'COMPLETE' });
  assert.ok(checkBuildStart({ cwd, code: 'BD-1' }).ok);
  assert.equal(planBuildAll({ cwd }).held.size, 0);
  writeFileSync(file, TABLE + '| 7 | BD-3 | Still open | PLANNED |\n');
  assert.match(checkBuildStart({ cwd, code: 'BD-1' }).error, /duplicate.*BD-3/i);
});

test('an out-of-scope record holds only that item and consumers, including references off the table', t => {
  const cwd = folder(t);
  const file = join(cwd, 'docs/ROADMAP.md');
  writeFileSync(file, TABLE);
  record(cwd, 'BD-1', { depends_on: ['BD-3'] });
  const other = join(cwd, '..', 'other.json');
  writeFileSync(other, JSON.stringify({ code: 'BD-3', status: 'COMPLETE' }));
  mkdirSync(join(cwd, 'docs/features/BD-3'));
  symlinkSync(other, join(cwd, 'docs/features/BD-3/feature.json'));
  const plan = planBuildAll({ cwd });
  assert.deepEqual(plan.order.map(row => row.code), ['BD-2', 'BD-4']);
  assert.match(plan.held.get('BD-3').why, /feature\.json/);
  assert.equal(checkBuildStart({ cwd, code: 'BD-3' }).status, 409);
  assert.ok(checkBuildStart({ cwd, code: 'BD-2' }).ok);
  writeFileSync(file, TABLE.replace('| 3 | BD-3 | Third | COMPLETE |\n', ''));
  assert.deepEqual(planBuildAll({ cwd }).order.map(row => row.code), ['BD-2', 'BD-4']);
  assert.equal(checkBuildStart({ cwd, code: 'BD-1' }).status, 409);
});

test('a project whose settings do not name the roadmap has its headings read too', async (t) => {
  const root = plain(t);
  assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['BD-1', 'BD-2', 'SC-1']);
  record(root, 'BD-1');
  record(root, 'SC-1', { depends_on: ['OUT-1'] });
  assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['BD-1', 'BD-2']);
  assert.deepEqual(planBuildAll({ cwd: root }).leftOut.find((row) => row.code === 'SC-1').waitsFor, ['OUT-1']);
  record(root, 'SC-1', { status: 'COMPLETE' });
  assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['BD-1', 'BD-2'], 'a heading that was built is not built again');
  writeFileSync(join(root, 'ROADMAP.md'), '# Roadmap\n\n### SC-9 — Only a heading\n**Status:** PLANNED\n');
  assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['SC-9']);
});

test('a project without a folder for features still has its roadmap read', async (t) => {
  const root = plain(t, { features: false });
  assert.deepEqual(planBuildAll({ cwd: root }).order.map((row) => row.code), ['BD-1', 'BD-2', 'SC-1']);
});

test('a feature record that no heading and no row names is not built', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE);
  record(root, 'LOOSE-1');
  assert.ok(!planBuildAll({ cwd: root }).order.some((row) => row.code === 'LOOSE-1'));
});

test('a roadmap without any feature says why there is nothing', async (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'docs/ROADMAP.md'), '# Roadmap\n\nIdeas for later.\n');
  assert.match(await dryRun(root), /No feature was found on the roadmap\. Give each one a row/);
});

test('one sentence for an empty roadmap, on the page and on the command line', async () => {
  const { NO_FEATURES } = await import('../lib/build-all-plan.js');
  const { nothingToBuild } = await import('../src/components/cockpit/buildAllGsdControlState.js');
  assert.ok(nothingToBuild({ leftOut: [] }).endsWith(NO_FEATURES));
});

test('what waits for a held feature is held too, and a finished prerequisite that left the roadmap holds nothing', (t) => {
  const root = folder(t);
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2 }));
  writeFileSync(join(root, 'ROADMAP.md'), ['BLOCKED', 'PLANNED', 'PLANNED', 'PLANNED'].map((status, i) => `### CH-${i + 1} — Item\n**Status:** ${status}\n`).join('\n'));
  record(root, 'CH-1', { status: 'BLOCKED' });
  record(root, 'CH-2', { depends_on: ['CH-1'] });
  record(root, 'CH-3', { depends_on: ['CH-2'] });
  record(root, 'CH-4', { depends_on: ['GONE-1'] });
  record(root, 'GONE-1', { status: 'COMPLETE' });
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => row.code), ['CH-4']);
  assert.deepEqual(leftOut.map((row) => [row.code, row.why]),
    [['CH-1', 'blocked'], ['CH-2', 'waits for CH-1 (blocked)'], ['CH-3', 'waits for CH-2 (waits itself)']]);
});

test('a prerequisite that belongs to another project counts only by the word of that project', async (t) => {
  const root = folder(t), desk = join(root, '..', 'desk');
  writeFileSync(join(root, 'docs/ROADMAP.md'), TABLE);
  const states = { 'BD-1': 'PLANNED', 'BD-2': 'IN_PROGRESS', 'BD-3': 'COMPLETE', 'BD-4': 'PLANNED', 'BD-5': 'PARKED', 'BD-6': 'BLOCKED' };
  for (const [code, status] of Object.entries(states)) record(root, code, { status, ...(code === 'BD-4' && { depends_on: ['BD-3', 'BD-1'] }) });
  const own = (code, status) => {
    mkdirSync(join(desk, '.compose'), { recursive: true });
    writeFileSync(join(desk, '.compose/compose.json'), JSON.stringify({ workspaceId: 'desk', paths: { roadmap: 'ROADMAP.md' }, roadmap: { narrative: true } }));
    writeFileSync(join(desk, 'ROADMAP.md'), `## Phase 1: Desk\n\n| ID | Item | Status |\n|---|---|---|\n| ${code} | Copy | ${status} |\n`);
    record(desk, code, { status });
  };
  const share = (code) => writeFileSync(join(root, '.compose/roadmap.json'), JSON.stringify({ workspaces: [{ id: 'desk', links: [code] }] }));
  const about = (resolveWorkspace) => planBuildAll({ cwd: root, resolveWorkspace }).leftOut.find((row) => row.code === 'BD-4');
  const open = (id) => (id === 'desk' ? { root: realpathSync(desk) } : null);
  own('BD-3', 'PLANNED');
  assert.equal(about(open), undefined, 'without a link BD-3 is an item of this project');

  share('BD-3');
  // After a restart only this project is open: the copy says COMPLETE, nobody confirms it.
  assert.deepEqual(about().waitsFor, ['BD-3']);
  assert.match(about().why, /BD-3 \(not confirmed by its own project desk: open that project once/);
  assert.match(openPrerequisites({ cwd: root, code: 'BD-4', built: new Map([['BD-1', 'PLANNED']]) }), /^waits for BD-3 \(not confirmed/);
  // The project is open and says something else, then the same.
  assert.match(about(open).why, /BD-3 \(not done yet in its own project desk\)/);
  own('BD-3', 'COMPLETE');
  assert.equal(about(open), undefined);

  record(root, 'BD-4', { links: [{ kind: 'depends_on', to_project: 'desk', to_code: 'BD-3' }] });
  assert.match(about().why, /desk:BD-3.*not confirmed/);
  assert.equal(about(open), undefined, 'a verified qualified member can release the item');
  record(root, 'BD-4', { links: [{ kind: 'depends_on', to_project: 'other', to_code: 'BD-3' }] });
  assert.match(about(open).why, /other:BD-3.*not confirmed/);
  record(root, 'BD-4', { depends_on: ['BD-3', 'BD-1'] });

  // A copy that the sweep would build here is not finished there.
  own('BD-1', 'PLANNED');
  share('BD-1');
  assert.deepEqual(about(open).waitsFor, ['BD-1']);
  record(root, 'BD-1', { status: 'COMPLETE' });
  assert.match(openPrerequisites({ cwd: root, code: 'BD-4', built: new Map([['BD-1', 'PLANNED']]), resolveWorkspace: open }), /BD-1 \(not done yet in its own project desk\)/);
});

test('a section can precede a table feature even when the table is rendered first', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), MIXED);
  record(cwd, 'BD-1', { links: [{ kind: 'depends_on', to_code: 'SC-1' }] });
  record(cwd, 'SC-1', { links: [{ kind: 'depends_on', strength: 'soft', to_code: 'BD-1' }] });
  const preview = planBuildAll({ cwd });
  assert.equal(preview.policy, 'declared');
  assert.deepEqual(preview.order.map(row => row.code), ['BD-2', 'SC-1', 'BD-1']);
  assert.deepEqual(preview.dag.find(row => row.code === 'BD-1').deps, ['SC-1']);
  assert.deepEqual(planBuildAll({ cwd, features: ['BD-1'] }).held.get('BD-1').waitsFor, ['SC-1']);
  assert.match(checkBuildStart({ cwd, code: 'BD-1' }).error, /SC-1/);
  record(cwd, 'SC-1', { depends_on: ['BD-1'] });
  const cycle = planBuildAll({ cwd });
  assert.deepEqual(cycle.order.map(row => row.code), ['BD-2']);
  for (const code of ['BD-1', 'SC-1']) {
    assert.match(cycle.held.get(code).why, /BD-1 -> SC-1 -> BD-1|SC-1 -> BD-1 -> SC-1/);
    assert.equal(checkBuildStart({ cwd, code }).status, 409);
  }
  assert.ok(checkBuildStart({ cwd, code: 'BD-2' }).ok);
});

test('only undeclared tables use legacy order, including with a supplied path', t => {
  const cwd = folder(t);
  const roadmapPath = join(cwd, 'docs/ROADMAP.md');
  writeFileSync(roadmapPath, TABLE);
  assert.equal(planBuildAll({ cwd }).policy, 'legacy-order');
  record(cwd, 'BD-1', { links: [] });
  assert.ok(planBuildAll({ cwd }).dag.every(node => !node.deps.length));
  record(cwd, 'BD-1', { depends_on: ['BD-2', 'BD-2'] });
  assert.deepEqual(planBuildAll({ cwd, roadmapPath }).order.map(row => row.code), ['BD-2', 'BD-4', 'BD-1']);
  record(cwd, 'BD-1', { depends_on: ['BD-1'] });
  const self = planBuildAll({ cwd });
  assert.match(self.held.get('BD-1').why, /BD-1 -> BD-1/);
  assert.deepEqual(self.order.map(row => row.code), ['BD-2', 'BD-4']);
});

test('unresolved dependencies remain visible and cannot be satisfied by a same-named local record', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-1', { links: [{ kind: 'depends_on', to_project: 'other', to_code: 'BD-3' }] });
  record(cwd, 'BD-2', { depends_on: ['MISSING'] });
  const preview = planBuildAll({ cwd });
  assert.deepEqual(preview.order.map(row => row.code), ['BD-4']);
  assert.deepEqual(preview.held.get('BD-1').waitsFor, ['other:BD-3']);
  assert.deepEqual(preview.dag.find(row => row.code === 'BD-2').deps, ['MISSING']);
  assert.match(openPrerequisites({ cwd, code: 'BD-1' }), /other:BD-3/);
});

test('a duplicate feature row is ambiguous even with different status', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE + '| 7 | BD-1 | Another | COMPLETE |\n');
  record(cwd, 'BD-2', { depends_on: ['BD-1'] });
  const plan = planBuildAll({ cwd });
  assert.match(plan.held.get('BD-1').why, /duplicate.*BD-1/i);
  assert.deepEqual(plan.held.get('BD-2').waitsFor, ['BD-1']);
  assert.deepEqual(plan.order.map(row => row.code), ['BD-4']);
  assert.match(checkBuildStart({ cwd, code: 'BD-1' }).error, /duplicate.*BD-1/i);
  assert.match(openPrerequisites({ cwd, code: 'BD-2', built: new Map([['BD-1', 'PLANNED']]) }), /duplicate.*BD-1/i);
  assert.ok(checkBuildStart({ cwd, code: 'BD-4' }).ok);
});

test('all 36 hard links survive all three display orders in the full planning example', async () => {
  await import('../docs/features/COMP-V21-GRAPH/check-order.mjs');
});

test('a finished loop is history, but an open loop, its consumers and a parked self-link have explanations', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE + '| 7 | BD-7 | Prior | COMPLETE |\n| 8 | BD-8 | Free | PLANNED |\n| 9 | BD-9 | Last | PLANNED |\n');
  for (const [code, need, status] of [['BD-3', 'BD-7', 'COMPLETE'], ['BD-7', 'BD-3', 'COMPLETE'],
    ['BD-1', 'BD-2'], ['BD-2', 'BD-1'], ['BD-4', 'BD-1'], ['BD-9', 'BD-4'], ['BD-8', 'BD-3'], ['BD-5', 'BD-5', 'PARKED']]) {
    record(cwd, code, { depends_on: [need], status: status ?? 'PLANNED' });
  }
  const plan = planBuildAll({ cwd });
  assert.deepEqual(plan.order.map(row => row.code), ['BD-8']);
  const reason = code => plan.leftOut.find(row => row.code === code).why;
  assert.equal(reason('BD-3'), 'already done');
  assert.match(reason('BD-5'), /BD-5 -> BD-5/);
  assert.match(reason('BD-4'), /BD-1 -> BD-2 -> BD-1/);
  assert.match(reason('BD-9'), /BD-4/);
  assert.match(openPrerequisites({ cwd, code: 'BD-2', requireOpen: true }), /BD-1 -> BD-2 -> BD-1/);
  assert.ok(checkBuildStart({ cwd, code: 'BD-8' }).ok);
});

test('a broken declaration holds only that record and its consumers, even if the table calls it finished', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-1', { depends_on: ['BD-3'] });
  record(cwd, 'BD-4', { depends_on: ['BD-1'] });
  for (const malformed of [{ links: null }, { depends_on: 'BD-2' }, { links: [null] },
    { links: [{ kind: 'depends_on', strength: 'maybe', to_code: 'BD-2' }] }]) {
    record(cwd, 'BD-3', { status: 'COMPLETE', ...malformed });
    const plan = planBuildAll({ cwd });
    assert.deepEqual(plan.order.map(row => row.code), ['BD-2']);
    assert.match(plan.held.get('BD-1').why, /BD-3.*invalid/i);
    assert.match(plan.held.get('BD-4').why, /BD-1/);
    assert.match(checkBuildStart({ cwd, code: 'BD-1' }).error, /BD-3.*invalid/i);
    assert.equal(openPrerequisites({ cwd, code: 'BD-2', requireOpen: true }), null);
  }
});

test('only a readable declaration or a section changes the positional failure policy', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-2');
  writeFileSync(join(cwd, 'docs/features/BD-2/feature.json'), '{');
  const plan = planBuildAll({ cwd });
  assert.equal(plan.policy, 'legacy-order');
  assert.match(plan.held.get('BD-2').why, /BD-2.*feature.json/);
  assert.deepEqual(plan.order.map(row => row.code), ['BD-1', 'BD-4']);
  assert.deepEqual(plan.dag.find(row => row.code === 'BD-4').deps, ['BD-1']);
  for (const links of [[], [{ kind: 'depends_on', strength: 'soft', to_code: 'BD-4' }]]) {
    record(cwd, 'BD-1', { links });
    assert.equal(planBuildAll({ cwd }).policy, 'declared');
    assert.ok(planBuildAll({ cwd }).dag.every(node => !node.deps.length));
  }
});

test('local project qualification resolves precisely, unrelated projects need their own evidence', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  const need = (to_project, to_code) => ({ links: [{ kind: 'depends_on', to_project, to_code }] });
  record(cwd, 'BD-1', need('sample', 'BD-2'));
  record(cwd, 'BD-2', need('sample', 'BD-3'));
  record(cwd, 'BD-4', need('other', 'BD-3'));
  const plan = planBuildAll({ cwd });
  assert.deepEqual(plan.order.map(row => row.code), ['BD-2', 'BD-1']);
  assert.deepEqual(plan.dag.find(row => row.code === 'BD-1').deps, ['BD-2']);
  assert.ok(checkBuildStart({ cwd, code: 'BD-2' }).ok);
  assert.match(plan.held.get('BD-4').why, /other:BD-3.*not confirmed/);
  assert.match(openPrerequisites({ cwd, code: 'BD-4' }), /not confirmed/);
});

test('a deep chain into a cycle identifies the loop without recursion or blaming consumers', () => {
  const nodes = Array.from({ length: 12000 }, (_, i) => ({ code: String(i), deps: [String(i + 1)] }));
  nodes.at(-1).deps = ['11998'];
  const faults = cycleFaults(nodes);
  assert.deepEqual([...faults.keys()], ['11998', '11999']);
  assert.match(faults.get('11998'), /11998 -> 11999 -> 11998/);
});

test('ineligible rows between ordinary rows never reorder a positional list', t => {
  const cwd = folder(t);
  const text = TABLE + '| 7 | BD-7 | End | PLANNED |\n';
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), text);
  assert.deepEqual(planBuildAll({ cwd }).order.map(row => row.code), ['BD-1', 'BD-2', 'BD-4', 'BD-7']);
  assert.deepEqual(planBuildAll({ cwd, features: ['BD-2','BD-7'] }).dag, [{ code: 'BD-2', deps: [] }, { code: 'BD-7', deps: ['BD-2'] }]);
});

test('a configured section reconciles its record before preview, individual start and sweep', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), SECTIONS +
    '\n### SC-4 — Consumer\n**Status:** PLANNED\n**Depends On:** SC-1\n');
  const sweep = code => openPrerequisites({ cwd, code, requireOpen: true });
  for (const [status, why] of [['COMPLETE', 'already done'], ['PARKED', 'parked'], ['KILLED', 'dropped']]) {
    record(cwd, 'SC-1', { status });
    const plan = planBuildAll({ cwd });
    assert.equal(plan.leftOut.find(row => row.code === 'SC-1')?.why, why);
    assert.equal(sweep('SC-1'), why);
    assert.equal(checkBuildStart({ cwd, code: 'SC-1' }).status, 409);
    assert.deepEqual(plan.order.map(row => row.code), status === 'COMPLETE' ? ['SC-4'] : []);
    assert.equal(checkBuildStart({ cwd, code: 'SC-4' }).ok, status === 'COMPLETE');
    assert.equal(sweep('SC-4') === null, status === 'COMPLETE');
  }
  record(cwd, 'SC-3', { status: 'PLANNED' });
  assert.equal(sweep('SC-3'), 'parked', 'an open record cannot lift an explicit hold');
});

test('settings identify a renamed project in headings, records and qualified links', t => {
  const cwd = folder(t), code = 'SC-1';
  writeFileSync(join(cwd, '.compose/compose.json'), JSON.stringify({ workspaceId: 'myproj', paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), SECTIONS.replace('First thing\n', 'First thing\n**Depends On:** myproj:SC-2\n'));
  record(cwd, code, { depends_on: ['myproj:SC-2'], links: [{ kind: 'depends_on', to_project: 'myproj', to_code: 'SC-2' }] });
  const preview = planBuildAll({ cwd });
  assert.deepEqual(preview.dag.find(row => row.code === code).deps, ['SC-2']);
  assert.ok(checkBuildStart({ cwd, code }).ok);
  assert.equal(openPrerequisites({ cwd, code, requireOpen: true }), null);
  record(cwd, code, { depends_on: ['sample:SC-2'] });
  assert.deepEqual(planBuildAll({ cwd }).held.get(code).waitsFor, ['sample:SC-2'], 'a folder cannot claim the configured identity');
  assert.match(checkBuildStart({ cwd, code }).error, /configured workspace ID myproj:SC-2/);
});

test('a possible prose label explains how to distinguish it from a project, without dropping unknown links', t => {
  const cwd = plain(t), code = 'SC-1';
  const write = needs => writeFileSync(join(cwd, 'ROADMAP.md'), SECTIONS.replace('First thing\n', 'First thing\n**Depends On:** ' + needs + '\n'));
  write('note:SC-2');
  const hold = planBuildAll({ cwd }).held.get(code);
  assert.deepEqual(hold.waitsFor, ['note:SC-2']);
  for (const message of [hold.why, checkBuildStart({ cwd, code }).error, openPrerequisites({ cwd, code })]) {
    assert.match(message, /read .*note:.* as a project/i);
    assert.match(message, /note: SC-2/);
  }
  write('note: SC-2');
  assert.ok(checkBuildStart({ cwd, code }).ok);
});

test('structured project links never suggest rewriting a prose label', t => {
  const cwd = plain(t), code = 'SC-1';
  record(cwd, code, { links: [{ kind: 'depends_on', to_project: 'desk', to_code: 'SC-2' }] });
  const hold = planBuildAll({ cwd }).held.get(code);
  assert.match(hold.why, /not confirmed by project desk/);
  assert.doesNotMatch(hold.why, /text label|desk: SC-2/);
});

test('only a reviewed start quotes introductory prose from the same checked plan', t => {
  const cwd = folder(t);
  writeFileSync(join(cwd, 'docs/ROADMAP.md'), TABLE);
  record(cwd, 'BD-1');
  const dir = join(cwd, 'docs/features/BD-1');
  const read = (evidence = true) => checkBuildStart({ cwd, code: 'BD-1', evidence });
  const plan = text => writeFileSync(join(dir, 'plan.md'), '# Checkout\n\n' + text);
  writeFileSync(join(dir, 'blueprint.md'), '# Older design\n\nDifferent steps.');
  plan('Show the price\nbefore payment.\n\n## Later\nReceipt.');
  const preview = read();
  assert.equal(preview.plan, 'Checkout');
  assert.equal(preview.planExcerpt, 'Show the price before payment.');
  assert.equal(read(false).planExcerpt, undefined);
  plan('Now ask for confirmation.\n\n## Later\nReceipt.');
  assert.notEqual(read().sourceRevision, preview.sourceRevision);
  assert.equal(read().planExcerpt, 'Now ask for confirmation.');
  for (const body of ['## Checklist', '    example', '[Home](./)', '<!-- notes -->', '| title |', '- [ ] Task']) {
    plan(body + '\nAnother section.');
    assert.equal(read().planExcerpt, undefined);
  }
  plan('Do this. '.repeat(1024));
  assert.ok(read().planExcerpt.length <= 200);
  assert.ok(read().planExcerpt.endsWith('…'));
});
