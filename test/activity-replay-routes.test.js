// Exercise the production local reader, the worker and actual journal writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { recoverDue } from '../lib/work-recovery.js';
import { indexActivity, activityAt } from '../src/overview/activityModel.js';
import { digest } from '../lib/work-contracts.js';
import { createWorkController } from '../lib/work-control.js';
import { attachReader } from '../server/roadmap-reader.js';

const at = min => new Date(Date.UTC(2026, 11, 18, 0, min)).toISOString();
const period = { from: at(0), until: at(30) };

async function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-activity-')));
  const workspace = basename(root), project = 'app';
  const dir = join(root, '.compose', 'data', 'work-control');
  mkdirSync(dir, { recursive: true });
  const policy = { controller: 'compose', workspace, project, policyRevision: 'v1', maxMinutes: 60,
    participants: { author: { routeRevision: 'a', roles: ['request', 'verify'] }, reader: { routeRevision: 'r', roles: ['review'] } } };
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ project: { name: project, lanes: [], modules: [] } }));
  const policyFile = join(dir, 'policy.json');
  writeFileSync(policyFile, JSON.stringify(policy));
  const step = (min, actor, change, revision = 1) => {
    const control = createWorkController({ root, policy, actor, clock: () => new Date(at(min)) });
    const subject = { workspace, project, work: 'TEST-ACTIVITY' };
    return control.execute({
      attempt: { assignment: 'proof', revision, attempt: 'pass-' + revision }, change,
      context: { subject, request: 'test-r', actor, baseVersion: control.status(subject.work).version, idempotencyKey: 'key-' + min },
    }).receipt;
  };
  const proof = name => {
    writeFileSync(join(root, name), name);
    return { locator: name, sha256: digest(name) };
  };
  const offer = (min, revision = 1) => step(min, 'author', {
    op: 'offer', participant: 'reader', permission: 'review', returnTo: 'author', acceptBy: at(min + 30),
    criteria: ['private notes'], deliverable: 'private review instructions', input: proof('private-brief'),
    plan: null, routeRevision: 'r', policyRevision: 'v1', workflowRevision: 'w' }, revision);
  const app = express();
  let fallback = false;
  app.use((req, res, next) => {
    req.workspace = { root, id: workspace };
    if (fallback) res.set('X-Compose-Workspace-Fallback', '1');
    next();
  });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  const read = async (query = {}, expected = 200, selected = workspace, headers = {}) => {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/builds/activity/replay?';
    const res = await fetch(url + new URLSearchParams({ ...period, ...query }), { headers: { 'x-compose-workspace-id': selected, ...headers } });
    assert.equal(res.status, expected, await res.clone().text().then(s => s.slice(0, 140)));
    assert.match(res.headers.get('cache-control'), /no-store/);
    return res.json();
  };
  const recover = min => recoverDue(createWorkController({
    root, policy, actor: 'compose', clock: () => new Date(at(min)),
  }), { now: at(min) });
  return { root, workspace, markFallback: () => { fallback = true; },
    read, recover, offer, step, proof, policyFile, journal: join(dir, 'events.jsonl') };
}

test('actual requests expose receipt IDs with no command text and stay pinned across a later acceptance', async t => {
  const { read, offer, step, journal, policyFile } = await project(t);
  const sent = offer(-1);
  const delivered = step(1, 'compose', { op: 'delivered', transportReceipt: 'delivery-1' });
  const before = readFileSync(journal);
  const page = await read({ limit: 1 });
  assert.equal(page.coverage, 'complete');
  assert.equal(page.events[0].id, sent.event);
  assert.equal(page.events[0].carried, true);
  assert.equal(page.next, '1');
  assert.deepEqual(readFileSync(journal), before);
  const accepted = step(2, 'reader', { op: 'accept', firstStep: 'private context', firstEvidenceBy: at(10) });
  const { revision, next } = page;
  const later = await read({ revision, next });
  assert.equal(later.next, null);
  assert.deepEqual(later.events.map(e => e.kind), ['delivered']);
  assert.equal(later.events[0].evidence, 'delivery-1');
  assert.equal(later.events[0].id, delivered.event);
  const refreshed = await read();
  assert.notEqual(refreshed.revision, revision);
  assert.deepEqual(refreshed.events.map(e => e.id), [sent.event, delivered.event, accepted.event]);
  assert.equal(new Set(refreshed.events.map(e => e.handoff)).size, 1);
  assert.doesNotMatch(JSON.stringify(refreshed), /private|instructions|routeRevision|idempotencyKey/);
  assert.equal((await read({ revision, next, until: at(29) }, 409)).status, 'expired');
  assert.equal((await read({ revision, next }, 409, 'other')).status, 'denied');
  rmSync(policyFile);
  assert.deepEqual((await read({ revision, next }, 409)).events, []);
});

test('retiring a request and offering a genuine replacement preserves both attempts, without implying delivery', async t => {
  const { offer, step, proof, read } = await project(t);
  offer(0);
  step(1, 'author', { op: 'retire', reason: 'superseded', proof: proof('replaced') });
  offer(2, 2);
  const result = await read();
  assert.deepEqual(result.events.map(e => e.kind), ['sent', 'retired', 'retried', 'sent']);
  const [prior, , retry, replacement] = result.events;
  assert.deepEqual(retry.previousAttempt, prior.attempt);
  assert.deepEqual(retry.attempt, replacement.attempt);
  assert.notEqual(prior.handoff, replacement.handoff);
  assert.match(retry.id, /:retry$/);
});

test('an empty workspace, incomplete source, unknown reading and invalid dates are distinct', async t => {
  const { read, journal } = await project(t);
  assert.equal((await read()).status, 'empty');
  await read({ next: 1 }, 400);
  await read({ limit: 501 }, 400);
  await read({ until: at(-1) }, 400);
  await read({ from: '2026-02-30T00:00:00Z' }, 400);
  await read({ from: '2026-12-18T00:00' }, 400);
  await read({ project: 'no-such-filter' }, 400);
  assert.equal((await read({ revision: 'unknown' }, 409)).status, 'expired');
  writeFileSync(journal, '{');
  const broken = await read({}, 503);
  assert.equal(broken.status, 'unavailable');
  assert.equal(broken.coverage, 'unknown');
  assert.deepEqual(broken.events, []);
  assert.equal(readFileSync(journal, 'utf8'), '{');
});

function waiting({ events, from, until }) {
  return activityAt(indexActivity(events, Date.parse(from), Date.parse(until)), events.length - 1).waits;
}

test('inspection ends only the expired offer and a new revision has its own wait', async t => {
  const { offer, step, read, recover } = await project(t);
  offer(-28);
  step(-25, 'compose', { op: 'delivered', transportReceipt: 'test-delivery' });
  assert.equal(waiting(await read({ until: at(2) })), 1);
  const [expired] = await recover(2);
  assert.equal(expired.view.state, 'retired');
  const result = await read();
  assert.equal(result.events.at(-1).id, expired.receipt.event);
  assert.equal(result.events.at(-1).kind, 'retired');
  assert.equal(waiting(result), 0);
  assert.deepEqual((await read({ from: at(3) })).events, []);
  offer(4, 2);
  assert.equal(waiting(await read()), 1);
});

test('submission stays with the verifier across midnight until the result is verified', async t => {
  const { offer, step, proof, read } = await project(t);
  offer(-4);
  step(-3, 'reader', { op: 'accept', firstStep: 'review', firstEvidenceBy: at(5) });
  const result = proof('test-review');
  const submission = step(-1, 'reader', { op: 'submit', result, checkAt: at(6) });
  const pending = await read();
  assert.equal(pending.events[0]?.id, submission.event);
  assert.equal(pending.events[0].carried, true);
  assert.equal(waiting(pending), 1);
  step(4, 'author', { op: 'verify', result, verification: proof('test-check'), reason: 'checked', decision: 'accept' });
  assert.equal(waiting(await read()), 0);
  assert.deepEqual((await read({ from: at(5) })).events, []);
});

test('only a local read in the selected workspace can reuse a saved page', async t => {
  const { read, offer, step, markFallback } = await project(t);
  offer(0);
  step(1, 'compose', { op: 'delivered', transportReceipt: 'test-delivery' });
  const { revision, next } = await read({ limit: 1 });
  const page = { revision, next };
  assert.equal((await read(page)).events[0].kind, 'delivered');
  const remote = await read(page, 409, undefined, { origin: 'https://example.invalid' });
  assert.equal(remote.status, 'denied');
  assert.deepEqual(remote.events, []);
  markFallback();
  const fallback = await read(page, 409);
  assert.equal(fallback.status, 'denied');
  assert.deepEqual(fallback.events, []);
});

test('mismatched work and launch readers each deny the whole reading', async t => {
  const { observedActivity } = await import('../lib/activity-sources.js');
  const { root, workspace, offer } = await project(t);
  offer(0);
  const read = (selected, catalog) => observedActivity(root, { ...period, workspace: selected, catalog }, Date.parse(at(31)));
  assert.equal(read(workspace).events[0].kind, 'sent');
  const work = read('another');
  assert.equal(work.status, 'denied');
  assert.deepEqual(work.events, []);
  writeFileSync(join(root, '.compose/data/feature-events.jsonl'), '');
  const launch = read(workspace, { workspace: 'another', features: [] });
  assert.equal(launch.status, 'denied');
  assert.deepEqual(launch.events, []);
});

test('a receipt matching the command still needs the named recipient to accept', async t => {
  const { assignmentActivity } = await import('../lib/activity-handovers.js');
  const { offer, step, journal } = await project(t);
  offer(0);
  step(1, 'reader', { op: 'accept', firstStep: 'check', firstEvidenceBy: at(5) });
  const rows = readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(assignmentActivity(rows).events.map(e => e.kind), ['sent', 'accepted']);
  // Test the projection independently of the writer. Never edit the saved journal.
  rows[1].receipt.actor = rows[1].command.context.actor = 'author';
  const reading = assignmentActivity(rows);
  assert.equal(reading.unverified, 1);
  assert.deepEqual(reading.events.map(e => e.kind), ['sent']);
});
