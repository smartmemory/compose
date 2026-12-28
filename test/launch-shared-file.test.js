/** launch-shared-file.test.js: a job waits for a running one that changes the same file, and the reason names both. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { launchWorld } from './helpers/launch-world.js';
import { claimStart, launchReceipts } from '../lib/roadmap-launch-receipts.js';

const label = (args) => args[args.indexOf('--label') + 1];
async function twoFeatures(t, second) {
  const w = await launchWorld(t);
  w.feature('RD-1', { planningFactors: { version: 1, people: ['Kim'], files: ['src/report.js'] } });
  w.feature('RD-2', { planningFactors: { version: 1, people: ['Kim'], files: [second] } });
  w.unit('RD2-A', 'RD-2');
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const first = await w.launch(plan);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.write('.compose/data/feature-events.jsonl', ''); // the launcher writes the history
  w.job('RD1-A', label(w.calls[0]));
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  return w;
}

test('the second job waits while the first runs, and may start when it has ended', async (t) => {
  const w = await twoFeatures(t, 'src/report.js');
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 409, JSON.stringify(plan.body));
  assert.match(plan.body.error, /^Waits for RD-1 .*both change src\/report\.js\.$/);
  assert.equal(w.calls.length, 1);
  w.programs = [];
  w.job('RD1-A', label(w.calls[0]), { exit: '0' });
  assert.equal((await w.preview('RD2-A')).status, 200);
});

test('a folder that holds the file counts as the same file, a person in common does not hold', async (t) => {
  const folder = await twoFeatures(t, 'src');
  assert.equal((await folder.preview('RD2-A')).status, 409);
  const person = await twoFeatures(t, 'src/other.js');
  const plan = await person.preview('RD2-A');
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
});

/** RD-2 is approved here. Between its checks and its claim another Compose process claims RD-1, which changes `file`. */
async function otherComposeIsFaster(t, file) {
  const w = await launchWorld(t);
  w.feature('RD-1', { planningFactors: { version: 1, people: ['Ann'], files: [file] } });
  w.feature('RD-2', { planningFactors: { version: 1, people: ['Bea'], files: ['src/report.js'] } });
  w.unit('RD2-A', 'RD-2');
  const other = await w.preview('RD1-A');
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  // The launcher's command line is put together after the checks and before the claim.
  let claimed = false;
  Object.defineProperty(w.cfg, 'python', { get() {
    if (!claimed) {
      claimed = true;
      claimStart(w.root, { workspace: 'desk', revision: null, unit: 'RD1-A', feature: other.body.feature, lane: 'another',
        request: 'other-1', digest: 'other' });
    }
    return 'py-stub';
  } });
  const answer = await w.launch(plan, 'RD2-A');
  assert.equal(claimed, true);
  return { w, answer };
}

test('two Compose processes approve at the same moment: the second one waits for the shared file', async (t) => {
  const { w, answer } = await otherComposeIsFaster(t, 'src/report.js');
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.match(answer.body.error, /^Waits for RD-1 .*both change src\/report\.js\.$/);
  assert.equal(w.calls.length, 0, 'the launcher was not asked');
  assert.equal(launchReceipts(w.root).find((r) => r.unit === 'RD2-A')?.state, 'refused', 'the refusal is kept with its reason');
});

test('two approvals at the same moment without a shared file both start', async (t) => {
  const { w, answer } = await otherComposeIsFaster(t, 'src/other.js');
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(w.calls.length, 1);
});

/** The files a unit says it changes stand in its brief, under "## Files" (A07-X10). */
const brief = (w, id, files) => w.write(`ops/units/${id}/brief.md`,
  `# ${id}\n\nmodel: sonnet\nwork-kind: fix-round\n\n## Do\nwork\n\n## Files\n${files.map((f) => `- \`${f}\``).join('\n')}\n`);
async function twoBriefs(t, first, second, planned = {}) {
  const w = await launchWorld(t);
  w.feature('RD-1', planned.first && { planningFactors: { version: 1, people: ['Kim'], files: planned.first } });
  w.feature('RD-2');
  w.unit('RD2-A', 'RD-2');
  brief(w, 'RD1-A', first);
  brief(w, 'RD2-A', second);
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.deepEqual(plan.body.words.review.files, [...new Set([...(planned.first ?? []), ...first])]);
  assert.equal((await w.launch(plan)).status, 200);
  w.write('.compose/data/feature-events.jsonl', '');
  w.job('RD1-A', label(w.calls[0]));
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  return w;
}

test('a file named only in the briefs makes the second job wait, until the first has ended', async (t) => {
  const w = await twoBriefs(t, ['src/report.js'], ['src/report.js']);
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 409, JSON.stringify(plan.body));
  assert.match(plan.body.error, /^Waits for RD-1 .*both change src\/report\.js\.$/);
  w.programs = [];
  w.job('RD1-A', label(w.calls[0]), { exit: '0' });
  assert.equal((await w.preview('RD2-A')).status, 200);
});

test('a brief and a plan name the same file, with the project in front or without; other files and the changelog do not hold', async (t) => {
  const mixed = await twoBriefs(t, [], ['app/src/report.js'], { first: ['src/report.js'] });
  assert.equal((await mixed.preview('RD2-A')).status, 409);
  const free = await twoBriefs(t, ['src/a.js', 'CHANGELOG.md'], ['src/b.js', 'CHANGELOG.md']);
  const plan = await free.preview('RD2-A');
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
});

test('the preview says on which computer it runs and how many places are taken', async (t) => {
  const w = await launchWorld(t);
  w.fleet([{ session: 'elsewhere', label: 'other' }]);
  const { body } = await w.preview();
  assert.equal(body.words.machine, hostname());
  assert.deepEqual(body.words.limits, { used: 1, max: 4 });
});
