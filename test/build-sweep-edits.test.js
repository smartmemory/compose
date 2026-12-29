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

for (const [name, alter, why = /changed.*review/i] of [
  ['record text', cwd => change(cwd, 'TEST-2', { description: 'A revised requirement' })],
  ['prerequisite list', cwd => change(cwd, 'TEST-2', { depends_on: [] })],
  ['prerequisite record', cwd => change(cwd, 'OLD-1', { description: 'Replaced basis' })],
  ['prerequisite reopened', cwd => change(cwd, 'OLD-1', { status: 'PARKED' }), /parked/i],
  ['reviewed document', cwd => put(cwd, folder('TEST-2') + '/plan.md', 'Only ship after review')],
  ['section prose', cwd => edit(cwd, 'Notes for TEST-2', 'Revised workflow')],
  ['heading words', cwd => edit(cwd, '### TEST-2 — Work on TEST-2', '### TEST-2 — New scope')],
  ['row parked', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 | PLANNED |', '| TEST-2 | Work on TEST-2 | PARKED |'), /parked/i],
  ['manual wording', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 |', '| TEST-2 | A revised requirement |')],
  ['manual progress', cwd => edit(cwd, '| TEST-2 | Work on TEST-2 | PLANNED |', '| TEST-2 | Work on TEST-2 | IN_PROGRESS |')],
]) {
  test('after a completion the affected row still stops for ' + name, async t => {
    const { cwd, plan } = writerProject(t, { layout: 'in phase', offList: true });
    const [first] = plan.order;
    assert.equal(first.code, 'TEST-1');
    const result = await completionGate({ workspaceRoot: cwd, featureCode: first.code, testsPass: true });
    assert.equal(result.ok, true, result.reason);
    const check = code => openPrerequisites({ cwd, code, sweep: plan.sweep, requireOpen: true,
      built: new Map([[first.code, first.status]]), sourceRevision: plan.order.find(row => row.code === code).sourceRevision });
    assert.equal(check('TEST-2'), null, 'untouched after the render');
    alter(cwd);
    assert.match(check('TEST-2'), why);
    assert.equal(check('TEST-3'), null, 'another branch remains open');
  });
}

test('a row without a record remains bound to the words the reviewer saw', t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md') + '| 5 | FREE-1 | Text only | PLANNED |\n');
  const row = planBuildAll({ cwd }).order.find(item => item.code === 'FREE-1');
  assert.ok(row);
  edit(cwd, 'Text only', 'Different words');
  assert.match(openPrerequisites({ cwd, code: row.code, requireOpen: true, sourceRevision: row.sourceRevision }), /changed.*review/i);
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
