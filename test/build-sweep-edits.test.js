// These edits follow a real render. A matching, generated table alone can
// never stand in for review of the changed work.
import './helpers/own-port.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { put, read } from './helpers/build-work.js';
import { folder, load, save, writerProject } from './helpers/sweep-writers.js';
import { completionGate } from '../lib/completion-gate.js';
import { openPrerequisites, planBuildAll } from '../lib/build-all-plan.js';
import { buildSections } from '../lib/build-all-sections.js';

const change = (cwd, code, fields) => save(cwd, code, { ...load(cwd, code), ...fields });
const edit = (cwd, from, to) => {
  const old = read(cwd, 'ROADMAP.md');
  const next = old.replace(from, to);
  assert.notEqual(next, old, 'the control must actually change the input');
  put(cwd, 'ROADMAP.md', next);
};

const editStatus = (cwd, to) => edit(cwd, '**Status:** PLANNED\nNotes for TEST-2', '**Status:** ' + to + '\nNotes for TEST-2');

for (const [name, alter, why = /changed.*review/i] of [
  ['record text', cwd => change(cwd, 'TEST-2', { description: 'A revised requirement' })],
  ['prerequisite list', cwd => change(cwd, 'TEST-2', { depends_on: [] })],
  ['prerequisite record', cwd => change(cwd, 'OLD-1', { description: 'Replaced basis' })],
  ['prerequisite reopened', cwd => change(cwd, 'OLD-1', { status: 'PARKED' }), /parked/i],
  ['reviewed document', cwd => put(cwd, folder('TEST-2') + '/plan.md', 'Only ship after review')],
  ['section prose', cwd => edit(cwd, 'Notes for TEST-2', 'Revised workflow')],
  ['heading words', cwd => edit(cwd, '### TEST-2 — Work on TEST-2', '### TEST-2 — New scope')],
  ['row parked', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 | PLANNED |', '| TEST-2 | Work on TEST-2 | PARKED |'), /parked/i],
  ['row blocked', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 | PLANNED |', '| TEST-2 | Work on TEST-2 | BLOCKED |'), /blocked/i],
  ['row removed', cwd => edit(cwd, /^\| .*TEST-2 \| PLANNED \|\n/m, ''), /removed|changed/i],
  ['row moved to partial', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 | PLANNED |', '| TEST-2 | Work on TEST-2 | PARTIAL |')],
  ['section parked', cwd => editStatus(cwd, 'PARKED'), /parked/i],
  ['section blocked', cwd => editStatus(cwd, 'BLOCKED'), /blocked/i],
  ['section moved to partial', cwd => editStatus(cwd, 'PARTIAL')],
  ['the record itself in progress', cwd => change(cwd, 'TEST-2', { status: 'IN_PROGRESS' })],
]) {
  test('after a completion the affected row still stops for ' + name, async t => {
    // A row can only be removed if it existed at confirmation or was recorded
    // under a live claim. This direct check uses a row present from the start.
    const layout = name === 'row removed' ? 'table plus sections' : 'in phase';
    // Only a record filed from the roadmap text still gets a generated row
    // beside its section. Any other section is the whole place of its record.
    const filed = name.startsWith('row ');
    const { cwd, plan } = writerProject(t, { layout, offList: true, filed });
    const [first] = plan.order;
    assert.equal(first.code, 'TEST-1');
    const result = await completionGate({ workspaceRoot: cwd, featureCode: first.code, testsPass: true });
    assert.equal(result.ok, true, result.reason);
    const check = code => openPrerequisites({ cwd, code, sweep: plan.sweep, requireOpen: true,
      built: new Map([[first.code, first.status]]), sourceRevision: plan.order.find(row => row.code === code).sourceRevision });
    if (layout === 'in phase') assert.equal(read(cwd, 'ROADMAP.md').includes('| TEST-2 |'), filed);
    assert.equal(check('TEST-2'), null, 'untouched after the render');
    alter(cwd);
    assert.match(check('TEST-2'), why);
    assert.equal(check('TEST-3'), null, 'another branch remains open');
  });
}

// The owner permits the generated row to say the same work differently or
// show progress during the run. The accepted feature record still governs it.
for (const [name, display] of [
  ['manual wording', 'A shorter label | PLANNED'],
  ['manual progress', null],
]) {
  test('after a completion the same feature continues for ' + name, async t => {
    const { cwd, plan } = writerProject(t, { layout: 'in phase', offList: true, reworded: true, filed: true });
    const [first] = plan.order;
    const next = plan.order.find(row => row.code === 'TEST-2');
    assert.equal(first.code, 'TEST-1');
    const result = await completionGate({ workspaceRoot: cwd, featureCode: first.code, testsPass: true });
    assert.equal(result.ok, true, result.reason);
    const check = () => openPrerequisites({ cwd, code: next.code, requireOpen: true, sweep: plan.sweep,
      sourceRevision: next.sourceRevision, built: new Map([[first.code, first.status]]) });
    assert.equal(check(), null);
    edit(cwd, /\| TEST-2 \| [^|]+ \| PLANNED \|/, text => display ? '| TEST-2 | ' + display + ' |'
      : text.replace('PLANNED', 'IN_PROGRESS'));
    assert.equal(check(), null);
    change(cwd, next.code, { depends_on: [] });
    assert.match(check(), /changed.*review/i, 'the display exception cannot hide an edge edit');
    change(cwd, next.code, { depends_on: ['OLD-1'], description: 'Requirement changed' });
    assert.match(check(), /changed.*review/i, 'the reviewed record remains bound');
  });
}

test('a row without a record remains bound to the words the reviewer saw', t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md') + '| 5 | FREE-1 | Text only | PLANNED |\n');
  const plan = planBuildAll({ cwd });
  const row = plan.order.find(item => item.code === 'FREE-1');
  assert.ok(row);
  edit(cwd, 'Text only', 'Different words');
  assert.match(openPrerequisites({ cwd, code: row.code, requireOpen: true, sourceRevision: row.sourceRevision }), /changed.*review/i);
  assert.match(openPrerequisites({ cwd, code: row.code, requireOpen: true, sweep: plan.sweep,
    built: new Map([['TEST-1', 'PLANNED']]), sourceRevision: row.sourceRevision }), /changed.*review/i);
});

test('an earlier attempt permits the same row to progress, without allowing reverse or record changes', t => {
  const { cwd, plan } = writerProject(t, { layout: 'table' });
  const check = review => openPrerequisites({ cwd, code: 'TEST-2', requireOpen: true, attempted: true,
    sourceRevision: review.order.find(row => row.code === 'TEST-2').sourceRevision, sweep: review.sweep });
  const before = 'Work on TEST-2 | PLANNED';
  const after = 'New label | IN_PROGRESS';
  edit(cwd, before, after);
  assert.equal(check(plan), null);
  const newer = planBuildAll({ cwd });
  edit(cwd, after, before);
  assert.match(check(newer), /changed.*review/i, 'IN_PROGRESS to PLANNED is not progress');
  edit(cwd, before, after);
  change(cwd, 'TEST-2', { status: 'IN_PROGRESS' });
  assert.match(check(plan), /changed.*review/i, 'a record change cannot pass as a progress label');
});

test('the label of an already partial item can change while the status stays fixed', t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  change(cwd, 'TEST-2', { status: 'PARTIAL' });
  edit(cwd, 'Work on TEST-2 | PLANNED', 'Work on TEST-2 | PARTIAL');
  const plan = planBuildAll({ cwd });
  const check = () => openPrerequisites({ cwd, code: 'TEST-2', requireOpen: true, attempted: true,
    sourceRevision: plan.order.find(row => row.code === 'TEST-2').sourceRevision, sweep: plan.sweep });
  edit(cwd, 'Work on TEST-2 | PARTIAL', 'Updated title | PARTIAL');
  assert.equal(check(), null);
  edit(cwd, 'Updated title | PARTIAL', 'Updated title | PLANNED');
  assert.match(check(), /changed.*review/i);
});

test('a generated table inside a section keeps own cells, unknown rows and authored examples', () => {
  const table = ['| # | Feature | Description | Notes | Status |', '|---|---|---|---|---|',
    '| 1 | TEST-1 | Generated | Keep this note | PLANNED (during review) |',
    '| 2 | OTHER-1 | No record | Not generated | PLANNED |'];
  const body = ['## Now', '', '### TEST-1 — Scope', '**Status:** PLANNED', 'Intro', '',
    '~~~', ...table, '~~~', '', '| Sample | Meaning |', '|---|---|', '| A | First |', '',
    ...table, '', 'Last paragraph', '', '---', ''];
  const input = lines => buildSections(lines.join('\n'), new Set(['TEST-1']))(2);
  const reviewed = input(body);
  assert.equal(reviewed.split('Generated').length - 1, 1, 'code sample survives');
  assert.match(reviewed, /Sample \| Meaning/);
  assert.match(reviewed, /Last paragraph$/);
  for (const token of ['Keep this note', 'during review', 'No record', 'Last paragraph']) {
    const changed = body.slice();
    const line = changed.findLastIndex(text => text.includes(token));
    changed[line] = changed[line].replace(token, 'Someone edited this');
    assert.notEqual(input(changed), reviewed, token);
  }
});
