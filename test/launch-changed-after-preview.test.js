/**
 * launch-changed-after-preview.test.js: what a person reviewed (files, people, a prerequisite in its own project) is read again
 * at the confirmed start. A change in between refuses the start, on both start routes, and the launcher is not asked.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';

const HISTORY = '.compose/data/feature-events.jsonl';
const factors = (people, files) => ({ planningFactors: { version: 1, people, files } });
const NEEDS = { links: [{ kind: 'depends_on', to_project: 'base', to_code: 'BS-1' }] };
const base = (w, status, extra = {}) => w.write('base/docs/features/BS-1/feature.json',
  { code: 'BS-1', description: 'The base', status, commitment: 'active', level: 'feature', links: [], ...extra });

/** RD-1 in project app waits for BS-1, which project base owns in a folder of its own. */
async function twoProjects(t) {
  const w = await launchWorld(t);
  w.write('.compose/roadmap-portfolio.json', { version: 1,
    products: [{ id: 'app', root: '.' }, { id: 'base', root: 'base' }] });
  w.write(HISTORY, '');
  base(w, 'COMPLETE');
  w.feature('RD-1', { ...NEEDS, ...factors(['Kim'], ['src/report.js']) });
  return w;
}

/** What changes after the preview, and the reason the person then reads. */
const CHANGES = {
  'other files': [(w) => w.feature('RD-1', { ...NEEDS, ...factors(['Kim'], ['src/other.js']) }), /Roadmap changed/],
  'other people': [(w) => w.feature('RD-1', { ...NEEDS, ...factors(['Ann'], ['src/report.js']) }), /Roadmap changed/],
  'another plan of the item': [(w) => w.write('docs/features/RD-1/plan.md', '# Another plan'), /Roadmap changed/],
  'another plan of the prerequisite': [(w) => w.write('base/docs/features/BS-1/plan.md', '# Another plan'), /Roadmap changed/],
  'another brief': [(w) => w.write('ops/units/RD1-A/brief.md', '# RD1-A\n\nmodel: sonnet\nwork-kind: fix-round\n\n## Do\nother work\n'), /launch plan changed/],
  'a prerequisite opened again in its own project': [(w) => base(w, 'IN_PROGRESS'), /Roadmap changed/],
  'a prerequisite that is gone': [(w) => w.feature('RD-1', factors(['Kim'], ['src/report.js'])), /Roadmap changed/],
  'a prerequisite handed to another workspace': [(w) => w.write('.compose/roadmap.json',
    { workspaces: [{ id: 'elsewhere', links: ['base:BS-1'] }], integrationItems: ['app:RD-1'] }), /Verify prerequisites in their owning workspaces/],
  'a lane taken by another job': [(w) => w.fleet([{ label: 'other-job', session: 'print' }]), /Lane print is busy with job other-job/],
  'no free place': [(w) => w.fleet(['a', 'b', 'c', 'd'].map((id) => ({ label: id, session: 'lane-' + id }))), /No confirmed free fleet slot/],
};

/** Both ways a person can confirm: the filed-work picker and the roadmap. Each answers a function that confirms. */
const WAYS = {
  'filed work': async (w) => {
    const plan = await w.preview();
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    return { review: plan.body.words.review, confirm: () => w.launch(plan) };
  },
  roadmap: async (w) => {
    const { revision } = (await w.preview()).body.words;
    const body = { workspace: 'desk', revision, feature: 'app:RD-1', unit: 'RD1-A' };
    const plan = await w.post('/api/roadmap/execution/preview', body);
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    const { request, expires, digest } = plan.body.summary;
    return { review: plan.body.words.review, confirm: () => w.post('/api/roadmap/execution/start', { ...body, request, expires, digest }) };
  },
};

for (const [way, open] of Object.entries(WAYS)) {
  test(way + ': an unchanged plan starts once, with the files, people and prerequisite that were shown', async (t) => {
    const w = await twoProjects(t);
    const { review, confirm } = await open(w);
    assert.deepEqual([review.people, review.files, review.prerequisites],
      [['Kim'], ['src/report.js'], [{ id: 'base:BS-1', status: 'COMPLETE' }]]);
    const answer = await confirm();
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(w.calls.length, 1);
  });
  for (const [what, [change, why]] of Object.entries(CHANGES)) test(way + ': ' + what + ' after the preview refuses the start', async (t) => {
    const w = await twoProjects(t);
    const { confirm } = await open(w);
    change(w);
    const answer = await confirm();
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.match(answer.body.error, why);
    assert.equal(answer.body.notSubmitted, true, 'the person is told that nothing was started');
    assert.equal(w.calls.length, 0, 'the launcher was not asked');
  });
}
