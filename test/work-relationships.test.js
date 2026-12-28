// Scoped relationship edits against disposable catalogs, evidence and review files.
import test from 'node:test';
import { createWorkController } from '../lib/work-control.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decideRelationship, relationshipsOf, inverseRelationshipEdits, reviewObservations, verifyRelationshipReadBack,
} from '../lib/work-relationships.js';

const subject = { workspace: 'ws', project: 'p', work: 'shared' };
const standalone = { kind: 'standalone', reason: 'operational maintenance' };
const dependency = { kind: 'depends_on', target: { ...subject, work: 'other' } };
const feature = (feature, project = 'p') => ({ kind: 'contributes', target: { project, feature, catalogRevision: 'main' } });
const add = value => ({ op: 'add', value });
const remove = (previous, previousEvent) => ({ op: 'remove', previous, previousEvent });

// Read fresh evidence and catalogs on every decision.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'test-compose-relationships-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => writeFileSync(join(root, file), JSON.stringify(value));
  const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const catalog = { revision: 'main', features: ['A', 'B'], localRevision: 'draft', localFeatures: ['A'] };
  write('p', catalog);
  write('other', { ...catalog, features: ['C'] });
  write('record', { lane: 'primary', attempt: 'first', ...subject, title: 'keep me' });
  const policy = {
    readCatalog: read,
    readPreview: read,
    readSource: ({ locator }) => ({
      locator, sha256: createHash('sha256').update(readFileSync(join(root, locator))).digest('hex'),
      identity: read(locator),
    }),
    allowTarget: edge => edge.kind === 'depends_on' && edge.target.work === 'other',
    authorizeRelationship: command => command.change.authorization === 'approved',
  };
  const source = policy.readSource({ locator: 'record' });
  delete source.identity;
  const events = [];
  const scope = key => ({ subject, request: 'req', actor: 'reviewer', baseVersion: events.length, idempotencyKey: key });
  function preview(edits, reason = 'correct') {
    const command = { context: scope('preview'), change: { op: 'preview', proposal: { edits, reason, source } } };
    const detail = decideRelationship(command, events, policy);
    write(detail.previewDigest, { command, detail });
    return detail;
  }
  function apply({ previewDigest }, change = {}, context = {}) {
    const command = {
      context: { ...scope('write-' + events.length), ...context },
      change: { op: 'apply', previewDigest, authorization: 'approved', ...change },
    };
    const detail = decideRelationship(command, events, policy);
    const receipt = { event: 'event-' + events.length, version: events.length + 1, outcome: 'applied' };
    events.push({ command, receipt, detail });
    return receipt.event;
  }
  return { root, events, read, write, policy, preview, apply, source };
}

test('preview, correct multiple links atomically, clear and restore across a rebuild', t => {
  const { preview, apply, events, read } = fixture(t);
  const record = read('record');
  const edges = [feature('A'), feature('B'), dependency];
  const first = preview(edges.map(add));
  assert.deepEqual(first.before, []);
  assert.deepEqual(first.after, edges);
  assert.deepEqual(first.unresolved, []);
  assert.deepEqual(first.catalogs[0].missingLocally, ['B']);
  assert.equal(preview(edges.map(add)).previewDigest, first.previewDigest);
  assert.equal(events.length, 0);
  const id = apply(first);
  const original = structuredClone(events);
  const clear = apply(preview([remove(edges[0], id), remove(edges[1], id), add(standalone)]));
  assert.deepEqual(relationshipsOf(events), [{ value: dependency, previousEvent: id }, { value: standalone, previousEvent: clear }]);
  const restore = preview(inverseRelationshipEdits(events, clear), 'restore');
  assert.throws(() => apply(restore, { op: 'reverse', event: id, reason: 'restore' }), /changed|inverse/);
  const undo = apply(restore, { op: 'reverse', event: clear, reason: 'restore' });
  const restored = relationshipsOf(JSON.parse(JSON.stringify(events)));
  assert.deepEqual(restored.map(r => r.value), [dependency, feature('A'), feature('B')]);
  assert.deepEqual(restored.map(r => r.previousEvent), [id, undo, undo]);
  assert.deepEqual(events.slice(0, 1), original);
  assert.equal(events.length, 3);
  assert.deepEqual(read('record'), record);
});

test('rejects changed scope, authority, source, tampered artifact and revoked authorization', t => {
  const { preview, apply, write, read, events } = fixture(t);
  const detail = preview([add(feature('A'))]);
  for (const scope of [{ actor: 'different' }, { request: 'different' }, { baseVersion: 1 }, { subject: { ...subject, project: 'q' } }]) {
    assert.throws(() => apply(detail, {}, scope), /scope|version/);
  }
  assert.throws(() => apply(detail, { authorization: 'denied' }), /authoriz/);
  const catalog = read('p');
  write('p', { ...catalog, localRevision: 'later' });
  assert.throws(() => apply(detail), /drift|stale/);
  write('p', { ...catalog, revision: 'new' });
  assert.throws(() => apply(detail), /revision|stale/);
  write('p', { ...catalog, features: ['B'] });
  assert.throws(() => apply(detail), /missing/);
  write('p', catalog);
  const record = read('record');
  write('record', { ...record, attempt: 'retry' });
  assert.throws(() => apply(detail), /source/);
  write('record', record);
  const stored = read(detail.previewDigest);
  stored.detail.after = [];
  write(detail.previewDigest, stored);
  assert.throws(() => apply(detail), /digest|drift/);
  assert.deepEqual(events, []);
});

test('cross-project move requires permission, independent work requires explicit correction', t => {
  const { preview, apply, events, policy, write, read } = fixture(t);
  const id = apply(preview([add(feature('A'))]));
  const conflict = preview([add(standalone)]);
  assert.match(conflict.unresolved.join(), /standalone/);
  assert.throws(() => apply(conflict), /standalone|unresolved/);
  assert.throws(() => preview([remove(feature('A'), 'wrong')]), /changed|previous/);
  assert.throws(() => preview([add(feature('A'))]), /duplicate/);
  write('p', { ...read('p'), features: ['B'], revision: 'moved' });
  const move = [{ op: 'replace', previous: feature('A'), previousEvent: id, value: feature('C', 'other') }];
  assert.throws(() => preview(move), /permission|target/);
  assert.equal(events.length, 1);
  policy.allowTarget = edge => edge.kind === 'contributes' && edge.target.project === 'other';
  apply(preview(move));
  assert.deepEqual(relationshipsOf(events).map(r => r.value), [feature('C', 'other')]);
});

test('reversal refuses re-added then cleared edges even when current values look unchanged', t => {
  const { preview, apply } = fixture(t);
  const id = apply(preview([add(standalone)]));
  const clear = apply(preview([remove(standalone, id)]));
  const again = apply(preview([add(standalone)]));
  apply(preview([remove(standalone, again)]));
  assert.throws(() => apply(preview([add(standalone)]), { op: 'reverse', event: clear, reason: 'correct' }), /changed/);
});

test('review retains ambiguous suggestions, raw declarations, unknowns and separate attempts', t => {
  const { source, policy, write, read } = fixture(t);
  write('p', { ...read('p'), tasks: ['A', 'B'].map(parent => ({ id: 'T-' + parent, parent, units: ['shared'] })) });
  const row = { workspace: 'ws', project: 'p', unit: 'shared', lane: 'one', attempt: 'first', jobMark: 'launch',
    basis: 'declared', field: 'feature', value: 'A,B', unresolvedReason: null, source };
  const observations = [
    { ...row, basis: 'text', field: 'mention' }, row, { ...row, field: 'wave', value: 'w' },
    { ...row, field: 'part_of', value: 'w' }, { ...row, lane: 'two', jobMark: 'another-lane', field: 'no_home', value: 'local' },
    { ...row, attempt: 'second', jobMark: 'another', field: 'standalone', value: 'different run' },
    { ...row, project: null, unresolvedReason: 'unmapped project' },
    { ...row, field: 'roadmap_id', value: 'T-A' },
  ];
  const original = structuredClone(observations);
  const result = reviewObservations({ observations }, policy);
  assert.equal(result.readOnly, true);
  assert.deepEqual(result.observations, original);
  assert.deepEqual(result.declared.map(item => item.feature), ['A', 'B']);
  assert.deepEqual(new Set(result.suggestions.map(item => item.feature)), new Set(['A', 'B']));
  assert.ok(result.unresolved.some(item => item.reason === 'unmapped project'));
  assert.ok(result.unresolved.some(item => /ambiguous/.test(item.reason)));
  assert.equal(result.conflicts.length, 0);
  const conflict = reviewObservations({ observations: [row, { ...row, field: 'no_home', value: 'independent' }] }, policy);
  assert.match(conflict.conflicts[0].reason, /standalone/);
  assert.deepEqual(observations, original);
});

test('observations expose reused launch marks and incompatible attempts', t => {
  const { source, policy } = fixture(t);
  const row = { workspace: 'ws', project: 'p', unit: 'shared', lane: 'one', attempt: 'first', jobMark: 'launch',
    basis: 'declared', field: 'feature', value: 'A,B', unresolvedReason: null, source };
  const review = observations => reviewObservations({ observations }, policy);
  assert.match(review([row, { ...row, lane: 'other' }]).conflicts[0].reason, /launch/);
  assert.match(review([row, { ...row, attempt: 'second' }]).conflicts[0].reason, /launch/);
  assert.match(review([row, { ...row, jobMark: 'other' }]).conflicts[0].reason, /launch/);
  assert.throws(() => review([{ ...row, project: null }]), /Invalid observations/);
});

test('retry after one failed item reuses the first receipt and checks mirror read-back separately', t => {
  const { root, read, write, source, policy } = fixture(t);
  Object.assign(policy, { workspace: 'ws', project: 'p', controller: 'control', participants: { reviewer: { roles: ['link'] } } });
  const open = () => createWorkController({ root, policy, actor: 'reviewer' });
  const second = { ...subject, work: 'second' };
  write('other-record', { ...read('record'), ...second });
  const otherSource = { locator: 'other-record', sha256: policy.readSource({ locator: 'other-record' }).sha256 };
  function prepare(item, evidence, edits, baseVersion = 0) {
    const context = { subject: item, request: 'review', actor: 'reviewer', baseVersion, idempotencyKey: 'preview' };
    const change = { op: 'preview', proposal: { edits, source: evidence, reason: 'correct' } };
    const { detail } = open().execute({ context, change });
    return { context: { ...context, idempotencyKey: 'commit-' + baseVersion },
      change: { op: 'apply', authorization: 'approved', previewDigest: detail.previewDigest } };
  }
  const first = prepare(subject, source, [add(feature('A')), add(feature('B'))]);
  const last = prepare(second, otherSource, [add(standalone)]);
  const confirmed = open().execute(first);
  const snapshot = read('other-record');
  write('other-record', { ...snapshot, attempt: 'changed' });
  assert.throws(() => open().execute(last), /source/);
  assert.deepEqual(open().links(second), []);
  const links = open().links(subject);
  const mirrors = [{ name: 'queue', edges: null }, { name: 'folder', edges: [feature('A')] }];
  assert.deepEqual(verifyRelationshipReadBack(confirmed, links, mirrors), {
    canonical: 'verified', projections: [{ name: 'queue', status: 'pending' }, { name: 'folder', status: 'conflict' }],
  });
  write('other-record', snapshot);
  assert.deepEqual(open().execute(first), confirmed);
  const final = open().execute(last);
  assert.equal(verifyRelationshipReadBack(final, open().links(second)).canonical, 'verified');
  const inverse = open().inverse(subject, confirmed.receipt.event);
  const reverse = prepare(subject, source, inverse, 1);
  Object.assign(reverse.change, { op: 'reverse', event: confirmed.receipt.event, reason: 'correct' });
  open().execute(reverse);
  assert.deepEqual(open().links(subject), []);
  assert.equal(verifyRelationshipReadBack(confirmed, open().links(subject)).canonical, 'conflict');
  assert.equal(readFileSync(open().journal, 'utf8').trim().split('\n').length, 3);
});

test('a refusal names what it is about, and nothing of a project the caller may not read', t => {
  const { preview, write, read, policy, events } = fixture(t);
  const refused = (edits, message) => assert.throws(() => preview(edits), { message });
  refused([add(feature('A')), add(feature('Z'))], 'missing feature Z: the project p has no such feature');
  const catalog = read('p');
  write('p', { ...catalog, features: ['A', 'B', 'B'] });
  refused([add(feature('A')), add(feature('B'))], 'ambiguous feature B: the project p has it 2 times');
  write('p', { ...catalog, revision: 'new' });
  refused([add(feature('A'))], 'stale catalog revision: the features of p changed since A was chosen, read them again');
  write('p', { features: null });
  refused([add(feature('A'))], 'missing project authority: the features of p cannot be read, so A cannot be checked');
  write('p', { ...catalog, localRevision: null });
  refused([add(feature('A'))], 'missing local catalog of p');
  write('p', catalog);
  const link = target => add({ kind: 'depends_on', target: { ...subject, ...target } });
  refused([link({})], `self target: ${subject.work} cannot be linked to itself`);
  refused([link({ work: 'lost' })], 'missing relationship target or permission: depends_on lost');
  refused([add(feature('A')), add(feature('A'))], 'duplicate relationship: feature A is linked already');
  refused([remove(feature('A'), 'gone')], 'previous relationship changed: feature A');

  // The same words whether the target of another project is there or not, and never its name.
  for (const secret of ['C', 'not-there']) {
    refused([add(feature(secret, 'other'))], 'missing relationship target or permission: contributes link to another project');
  }
  refused([link({ workspace: 'secret-desk' })], `cross-workspace target: a link of ${subject.work} cannot leave the workspace ${subject.workspace}`);

  // Once the project may be read, the feature is named like one of our own.
  policy.allowTarget = () => true;
  refused([add(feature('Z', 'other'))], 'missing feature Z: the project other has no such feature');
  assert.equal(events.length, 0);
});
