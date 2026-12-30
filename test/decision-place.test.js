import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionSearch, readDecision, requestKey, taskDecision, taskAt } from '../lib/decision-place.js';
import { buildUrl } from '../lib/url-state.js';

const question = { src: 'owner-queue', id: 'test:report', version: '123.45', unit: 'EXPORT-1', step: 'W#run', effort: 'W',
  text: 'Private request body', answer: 'Private answer body' };
const recorded = { run: 'job-1', step: 'run', number: 2, at: '2026-12-12T01:23:45Z' };
const step = { id: question.step, unit: question.unit, recorded };
const data = { efforts: [{ id: 'W', pieces: [step] }] };
const workspace = 'test project';
const current = taskDecision(workspace, question, step);
const search = decisionSearch('?view=first&tab=review&keep=abc', current);
const fromLink = readDecision(search);

test('only request and task identity travel in the link, with the exact recorded attempt', () => {
  assert.equal(requestKey(fromLink), requestKey(question));
  assert.deepEqual(taskAt(data, fromLink, workspace), { e: data.efforts[0], p: step });
  assert.equal(search.includes('Private'), false);
  assert.equal(new URLSearchParams(search).get('keep'), 'abc');
  assert.equal(decisionSearch(search, null), '?view=first&tab=review&keep=abc');
  assert.equal(readDecision('?view=first'), null);
  assert.doesNotMatch(buildUrl({ view: 'sessions' }, search), /ask(Id|Step|Version|Workspace)/);
});

test('never substitute a different workspace, step, execution attempt or missing task', () => {
  for (const key of ['workspace', 'unit', 'step', 'effort', 'run', 'runStep', 'number', 'at']) {
    assert.equal(taskAt(data, { ...fromLink, [key]: 'changed' }, workspace), null, key);
  }
  assert.equal(taskAt({ ...data, workElsewhere: true }, fromLink, workspace), null);
  assert.equal(taskAt({ efforts: [] }, fromLink, workspace), null);
  assert.equal(taskAt({ efforts: [{ id: 'W', pieces: [{ ...step, gone: true }] }] }, fromLink, workspace), null);
  const unstarted = { ...step, recorded: undefined };
  assert.equal(taskAt(data, taskDecision(workspace, question, unstarted), workspace), null);
  assert.equal(taskAt({ efforts: [{ id: 'W', pieces: [unstarted] }] }, fromLink, workspace), null);
});

test('an explicit task without an attempt can return before launch', () => {
  const bare = { id: step.id, today: { unit: step.unit } };
  const raw = { efforts: [{ id: 'W', pieces: [bare] }] };
  const noAttempt = readDecision(decisionSearch('', taskDecision(workspace, question, bare)));
  assert.equal(taskAt(raw, noAttempt, workspace).p, bare);
  for (const key of ['src', 'id', 'version', 'unit']) assert.notEqual(requestKey(question), requestKey({ ...question, [key]: 'other' }));
});

test('decision history deep links keep scope and selection but never transport search text or reply drafts', async () => {
  const { decisionSearch, readReview } = await import('../lib/decision-place.js');
  const review = { mode: 'history', workspace: 'test-app', repo: 'books', project: 'sales', record: 'test-report' };
  const url = decisionSearch('?view=first&tab=review', null, { ...review, q: 'sensitive', answer: 'private' });
  assert.doesNotMatch(url, /sensitive|private/);
  assert.deepEqual(readReview(url), review);
  const approval = { mode: 'history', workspace: 'test-app', approval: 'test:report:2', version: 'test-version' };
  const proof = decisionSearch(url, null, { ...approval, reason: 'private' });
  assert.deepEqual(readReview(proof), approval);
  assert.doesNotMatch(proof, /private|reviewRecord/);
  assert.doesNotMatch(buildUrl({ view: 'sessions' }, proof), /reviewApproval|reviewVersion/);
  assert.equal(readReview(decisionSearch(url, null)), null);
  assert.equal(readReview('?reviewMode=unknown'), null);
});
