// Frozen, checked proposal files go through the real G3 scheduler with no fleet service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { saveProposal, readProposal } from '../lib/planning-proposals.js';
import { waveProject } from './helpers/wave-project.js';
import { proposalForecast } from '../src/components/roadmap/reader/proposalForecast.js';
import { compareWaves } from '../src/components/roadmap/reader/waveScenario.js';

const workspace = 'test-waves';
const item = work => ({ workspace, project: 'app', work });
const producer = item('BUNDLE-1'), consumer = item('CHECK-1');
const content = { name: 'Bundle reports', brief: 'Bundle and verify', target: consumer, workers: 4, machine: 2,
  items: [{ id: producer, title: 'Bundle', needs: [item('SHIP-1')], remainingMinutes: 10 },
    { id: consumer, title: 'Read it back', needs: [], remainingMinutes: 5 }],
  outputs: [{ producer, consumer, name: 'Bundle', check: 'Read every row' }] };
const places = result => result.waves.map(row => row.items.map(entry => entry.row.code));
function setup(t) {
  const files = waveProject({ enrolled: true });
  t.after(files.close);
  const family = () => composedRoadmaps([{ root: files.root, id: workspace }]);
  const save = async (content, from, review) => {
    const { id, revision } = await saveProposal(files.root, { content, source: family().revision, request: randomUUID(),
      ...(from && { id: from.id, of: from.selected.revision }), ...(review && { review }) }, 'Planner', family);
    return readProposal(files.root, id, { revision });
  };
  return { files, save };
}

test('frozen revisions preserve outputs, limits, priorities and timing over source drift, including a missing estimate', async t => {
  const { files, save } = setup(t);
  const first = await save(content);
  const before = files.state();
  const reading = JSON.stringify(first);
  const plan = proposalForecast(first.selected);
  assert.equal(plan.revision, first.selected.revision);
  assert.equal(plan.width, 2);
  assert.deepEqual(places(plan), [['BASE-1'], ['APP-1', 'API-1'], ['SHIP-1'], ['BUNDLE-1'], ['CHECK-1']]);
  assert.deepEqual(plan.timing, { total: 75, longest: 55, elapsed: 55, missing: 0 });
  assert.deepEqual(files.state(), before);
  assert.equal(JSON.stringify(first), reading);
  files.change('BASE-1', { remainingMinutes: 60 });
  const second = await save({ ...content, machine: 1, items: [content.items[0], { ...content.items[1], remainingMinutes: null }] }, first);
  const original = readProposal(files.root, first.id, { revision: first.selected.revision }).selected;
  assert.equal(proposalForecast(original).timing.elapsed, 55);
  const next = proposalForecast(second.selected);
  assert.equal(next.waves.length, 6);
  assert.equal(next.timing.missing, 1);
  assert.equal(next.timing.elapsed, null);
  const changes = compareWaves(plan, next);
  assert.equal(changes.moved.length, 4);
  assert.equal(changes.same, 2);
  assert.equal(changes.added.length, 0);
});

test('only reviewed hard links change placement and held work leaves independent items intact', async t => {
  const { files, save } = setup(t);
  const draft = { ...content, brief: 'API-1 needs FREE-1.' };
  const first = await save(draft);
  const { key } = first.selected.suggestions[0];
  const use = { key, disposition: 'accepted', reason: 'Needs a prior pass' };
  const advice = await save(draft, first, { ...use, strength: 'soft' });
  const hard = await save(draft, advice, { ...use, strength: 'hard' });
  assert.deepEqual(places(proposalForecast(first.selected)), places(proposalForecast(advice.selected)));
  const reviewed = proposalForecast(hard.selected);
  assert.equal(places(reviewed).flat().filter(code => code === 'FREE-1').length, 1);
  assert.ok(reviewed.path.edges.some(edge => edge.from.endsWith('/FREE-1') && edge.to.endsWith('/API-1')));
  files.change('BASE-1', { release: 'hold' });
  const newReading = await save({ ...content, items: [...content.items, { id: item('OTHER-1'), title: 'Independent', needs: [], remainingMinutes: 1 }] }, hard);
  const held = proposalForecast(newReading.selected);
  assert.deepEqual(places(held), [['OTHER-1']]);
  assert.equal(held.holds.length, 6);
  assert.equal(held.timing.elapsed, null);
});

test('modified evidence cannot be presented as the original saved revision', async t => {
  const { files, save } = setup(t);
  const first = await save(content);
  const file = join(files.root, '.compose/data/records.json');
  const data = JSON.parse(readFileSync(file));
  const row = data.records.find(item => item.id === first.id);
  row.data.entries[0].content.items[0].remainingMinutes = 1;
  writeFileSync(file, JSON.stringify(data));
  assert.throws(() => readProposal(files.root, first.id, { revision: first.selected.revision }), /verify/i);
  await assert.rejects(save(content, first), /verify/i);
});

test('the saved product serializes competing repository changes and keeps their priority after drift', async t => {
  const { files, save } = setup(t);
  for (const id of ['API-1', 'APP-1']) files.change(id, {}, { repositories: ['reports'] });
  const first = await save(content);
  const earlier = proposalForecast(first.selected);
  assert.deepEqual(places(earlier), [['BASE-1'], ['APP-1'], ['API-1'], ['SHIP-1'], ['BUNDLE-1'], ['CHECK-1']]);
  assert.deepEqual(earlier.waves[2].items[0].conflicts, ['repo test-waves/app/reports']);
  files.change('APP-1', {}, { priority: 'P3' });
  files.change('API-1', {}, { priority: 'P0' });
  const second = await save(content, first);
  assert.deepEqual(places(proposalForecast(second.selected))[1], ['API-1', 'APP-1']);
  const reloaded = readProposal(files.root, first.id, { revision: first.selected.revision });
  assert.deepEqual(places(proposalForecast(reloaded.selected)), places(earlier));
});

test('remaining estimates accept zero and reject fractional, negative and out of range values without a save', async t => {
  const { files, save } = setup(t);
  const withMinutes = remainingMinutes => ({ ...content, items: [{ ...content.items[0], remainingMinutes }, content.items[1]] });
  const before = files.state();
  for (const minutes of [0.5, -1, 5256001, '5']) await assert.rejects(save(withMinutes(minutes)), /cannot be saved/i);
  assert.deepEqual(files.state(), before);
  const first = await save(withMinutes(0));
  assert.equal(proposalForecast(first.selected).timing.elapsed, 45);
});

test('a completed target is finished, with no outstanding dependencies or missing estimates', async t => {
  const { files, save } = setup(t);
  files.change('SHIP-1', {}, { status: 'COMPLETE' });
  const { selected } = await save({ ...content, target: item('SHIP-1'), items: [], outputs: [] });
  assert.deepEqual(selected.scope.map(row => row.id.work), ['SHIP-1']);
  const plan = proposalForecast(selected);
  assert.deepEqual(plan.finished, ['test-waves/app/SHIP-1']);
  assert.equal(plan.plan.unavailable, 0);
  assert.equal(plan.waves.length, 0);
  assert.deepEqual(plan.timing, { total: 0, elapsed: 0, longest: 0, missing: 0 });
});

test('time-critical membership follows minutes across equal branches, separately from step depth', async t => {
  const { files, save } = setup(t);
  const long = { id: item('LONG-1'), title: 'Independent work', needs: [], remainingMinutes: 80 };
  const first = await save({ ...content, items: [...content.items, long] });
  const plan = proposalForecast(first.selected);
  assert.equal(plan.timing.longest, 80);
  assert.deepEqual([...plan.timed], ['test-waves/app/LONG-1']);
  assert.ok(!plan.path.critical.has('test-waves/app/LONG-1'));
  files.change('BASE-1', { remainingMinutes: 30 });
  const next = await save({ ...content, items: [...content.items, long] }, first);
  const tied = proposalForecast(next.selected);
  assert.equal(tied.timing.longest, 80);
  assert.deepEqual([...tied.timed].map(id => id.split('/').pop()).sort(),
    ['API-1', 'APP-1', 'BASE-1', 'BUNDLE-1', 'CHECK-1', 'LONG-1', 'SHIP-1']);
});

test('a blocked prerequisite prevents any claim of a finish despite independent work', async t => {
  const { files, save } = setup(t);
  files.change('BASE-1', {}, { status: 'BLOCKED' });
  const { selected } = await save({ ...content, items: [...content.items,
    { id: item('FREE-2'), title: 'Ready', needs: [], remainingMinutes: 20 }] });
  const result = proposalForecast(selected);
  assert.equal(result.plan.blocked.length > 0, true);
  assert.deepEqual(places(result), [['FREE-2']]);
  assert.deepEqual(result.timing, { total: null, elapsed: null, longest: null, missing: 0 });
  assert.equal(result.timed.size, 0);
});
