import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

  // A copy that the sweep would build here is not finished there.
  own('BD-1', 'PLANNED');
  share('BD-1');
  assert.deepEqual(about(open).waitsFor, ['BD-1']);
  record(root, 'BD-1', { status: 'COMPLETE' });
  assert.match(openPrerequisites({ cwd: root, code: 'BD-4', built: new Map([['BD-1', 'PLANNED']]), resolveWorkspace: open }), /BD-1 \(not done yet in its own project desk\)/);
});
