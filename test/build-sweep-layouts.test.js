// Confirm ordinary roadmap sections, let the real completion writer add its
// first table and status, and check each remaining start against the preview.
import './helpers/own-port.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { completionGate } from '../lib/completion-gate.js';
import { openPrerequisites, planBuildAll } from '../lib/build-all-plan.js';
import { buildSections } from '../lib/build-all-sections.js';
import { buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { put, read } from './helpers/build-work.js';
import { writerProject, load, save } from './helpers/sweep-writers.js';

const codes = ['TEST-1', 'TEST-2', 'TEST-3'];
const preserved = '<!-- preserved-section: notes -->\nKeep this instruction.\n<!-- /preserved-section -->';

// A chain makes an early stop observable on the next feature and its child.
function prepare(t, named, gap, suffix, filed) {
  const { cwd } = writerProject(t, { layout: 'sections', offList: true, filed });
  const parts = codes.map((code, i) => {
    const title = code + ' — Work on ' + code + suffix(code);
    save(cwd, code, { ...load(cwd, code), phase: named ? title : 'Now', depends_on: i ? [codes[i - 1]] : [] });
    return (named ? '## ' : '### ') + title + '\n**Status:** PLANNED\nNotes for ' + code;
  });
  if (!named) parts.unshift('## Now');
  put(cwd, 'ROADMAP.md', '# Roadmap\n\n' + parts.join('\n\n') + gap + '\n');
  const confirmed = buildAllPayload(planBuildAll({ cwd }));
  assert.deepEqual(confirmed.features, codes);
  const plan = planBuildAll({ cwd, ...confirmed });
  assert.deepEqual(buildAllPayload(plan), confirmed);
  return { cwd, plan };
}

for (const [name, named, gap, suffix = () => ''] of [
  ['preserved block', false, '\n\n' + preserved],
  ['adjacent preserved block', false, '\n' + preserved],
  ['extra space before the block', false, '\n\n\n\n' + preserved],
  ['heading without a status', true, ''],
  ['parenthesized code without a status', true, '', code => ' (' + code + ')'],
  ['both in one phase', true, '\n\n' + preserved],
]) for (const filed of [true, false]) {
  // A record filed from the roadmap text gets a generated table beside its
  // section. Any other section is complete and only its status word changes.
  test('three confirmed builds survive ' + (filed ? 'the first table: ' : 'the status written in place: ') + name, async t => {
    const { cwd, plan } = prepare(t, named, gap, suffix, filed);
    const built = new Map();
    for (const { code, sourceRevision, status } of plan.order) {
      const check = () => openPrerequisites({ cwd, code, sourceRevision, sweep: plan.sweep, built, requireOpen: true });
      const file = read(cwd, 'ROADMAP.md');
      if (built.size) {
        if (filed) assert.match(file, /\| TEST-3 \|/, 'the writer really added the table');
        else {
          assert.doesNotMatch(file, /\| TEST-\d \|/, 'no second copy of a section');
          for (const done of built.keys()) assert.ok(file.includes('**Status:** COMPLETE\nNotes for ' + done));
          assert.ok(file.includes('**Status:** PLANNED\nNotes for ' + code));
        }
        if (named && filed) assert.ok(file.includes('## ' + code + ' — Work on ' + code + suffix(code) + ' — PLANNED'));
        if (gap) assert.ok(file.includes(preserved));
      }
      assert.equal(check(), null, 'still approved: ' + code);
      if (code === 'TEST-3') {
        const controls = ['Notes for TEST-3', 'Work on TEST-3', ...(gap ? ['Keep this instruction.'] : [])];
        for (const word of controls) {
          const changed = file.replace(word, 'New requirement');
          assert.notEqual(changed, file);
          put(cwd, 'ROADMAP.md', changed);
          assert.match(check(), /changed|removed|no longer/i, word);
          put(cwd, 'ROADMAP.md', file);
        }
        assert.equal(check(), null);
      }
      const done = await completionGate({ workspaceRoot: cwd, featureCode: code, testsPass: true });
      assert.equal(done.ok, true, done.reason);
      assert.equal(load(cwd, code).status, 'COMPLETE');
      built.set(code, status);
    }
    assert.deepEqual([...built.keys()], codes);
  });
}

test('only the generated separator may disappear from the reviewed text', () => {
  const source = ['## Phase', '### TEST-2 — Scope', 'Write tests', '', '', '~~~md',
    '', preserved, '~~~', '', '', '', preserved].join('\n');
  const text = input => buildSections(input, new Set(['TEST-2']))(1);
  assert.notEqual(text(source), text(source.replace('~~~md\n\n', '~~~md\n')));
  assert.notEqual(text(source), text(source.replace('~~~\n\n\n\n', '~~~\n\n')));
  assert.equal(text(source).split('Keep this instruction.').length, 3);
});
