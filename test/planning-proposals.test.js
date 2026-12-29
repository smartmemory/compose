import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { join } from 'node:path';
import { attachReader } from '../server/roadmap-reader.js';
import { mark, TOKEN, serve } from './helpers/research-project.js';
import { waveProject } from './helpers/wave-project.js';

const old = process.env.COMPOSE_API_TOKEN;
before(() => { process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (old === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = old; });

const workspace = 'test-waves', path = '/proposals';
const work = work => ({ workspace, project: 'app', work });
const target = work('SHIP-1'), producer = work('MODEL-1'), consumer = work('EXPORT-1');
const content = { name: 'Weekly reports', brief: 'Download the report every Friday', target,
  alternatives: ['Mail a link'], workers: 3, machine: 2,
  items: [{ id: producer, title: 'Select rows', needs: [work('BASE-1')] }, { id: consumer, title: 'Export rows', needs: [producer] }],
  outputs: [{ producer, consumer, name: 'Selected rows', check: 'No duplicate IDs' }] };

async function project(t) {
  const files = waveProject({ enrolled: true });
  t.after(files.close);
  const open = async (remote = false) => {
    const host = await serve({ root: files.root, id: workspace, dataDir: join(files.root, '.compose/data') },
      { remote, extra: app => attachReader(app) });
    t.after(() => host.close());
    return host;
  };
  const host = await open();
  const graph = async (server = host) => {
    const get = async suffix => {
      const response = await fetch(server.origin + '/api/roadmap/reader' + suffix, { headers: { 'X-Compose-Workspace-Id': workspace } });
      assert.equal(response.status, 200);
      return response.json();
    };
    return (await get('/plan?cut=' + (await get('')).cut)).revision;
  };
  const body = { request: mark(), content, source: await graph() };
  return { files, host, body, open, graph };
}

test('a named proposal preserves the exact reading, survives a restart and recovers a lost receipt after drift', async t => {
  const { files, host, body, open } = await project(t);
  const before = files.state();
  const saved = await host.post(path, body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { id, revision } = saved.body;
  assert.equal(id, 'discussion:' + body.request);
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(host.sent, []);
  assert.deepEqual(files.state().filter(([name]) => !name.endsWith('/records.json')), before.filter(([name]) => !name.endsWith('/records.json')));
  host.close();
  files.change('BASE-1', { remainingMinutes: 88 });
  const again = await open();
  const state = files.state();
  const read = (await again.get(path + '/' + id + '?request=' + body.request)).body;
  assert.equal(read.current, revision);
  assert.deepEqual(read.selected.content, content);
  assert.equal(read.selected.source, body.source);
  assert.deepEqual(read.selected.scope.map(row => row.id.work).sort(), ['API-1', 'APP-1', 'BASE-1', 'SHIP-1']);
  assert.equal(read.selected.scope.find(row => row.id.work === 'BASE-1').planningFactors.remainingMinutes, 5);
  assert.deepEqual(await again.post(path, body), saved);
  assert.equal((await again.post(path, { ...body, content: { ...content, name: 'Other' } })).status, 409);
  assert.equal((await again.post(path, { ...body, request: mark() })).status, 409);
  assert.equal((await again.get(path)).body.proposals.length, 1);
  assert.deepEqual(files.state(), state);
});

test('only one concurrent editor advances the head, previous versions compare and restore without rewriting', async t => {
  const { files, host, body, graph } = await project(t);
  const { id, revision: first } = (await host.post(path, body)).body;
  files.change('BASE-1', { remainingMinutes: 88 });
  const source = await graph();
  const edit = { id, of: first, source, content: { ...content, name: 'Monthly reports', alternatives: [], workers: 5,
    outputs: [{ ...content.outputs[0], check: 'Audit by ID' }] } };
  const requests = [mark(), mark()].map(request => ({ ...edit, request }));
  const saved = await Promise.all(requests.map(cmd => host.post(path, cmd)));
  assert.deepEqual(saved.map(s => s.status).sort(), [200, 409]);
  const winner = saved.findIndex(s => s.status === 200);
  const { revision: second } = saved[winner].body;
  const url = path + '/' + id;
  const read = (await host.get(url + '?revision=' + second + '&against=' + first)).body;
  assert.equal(read.selected.previous, first);
  assert.equal(read.comparison.against, first);
  const changes = read.comparison.changes;
  assert.ok(changes.some(row => row.kind === 'name' && row.before === 'Weekly reports' && row.after === 'Monthly reports'));
  assert.ok(changes.some(row => row.kind === 'output' && row.after.check === 'Audit by ID'));
  assert.ok(changes.some(row => row.kind === 'source' && row.after.id.work === 'BASE-1' && row.after.planningFactors.remainingMinutes === 88));
  assert.ok(changes.some(row => row.kind === 'item' && row.change === 'unchanged'));
  assert.deepEqual(changes.filter(row => row.kind === 'source' && row.change === 'changed').map(row => row.after.id.work), ['BASE-1']);
  assert.equal((await host.get(url + '?revision=' + '0'.repeat(64))).status, 404);
  assert.equal((await host.get(url + '?against=' + '0'.repeat(64))).status, 404);
  const restore = { id, of: second, restoredFrom: first, source, request: mark(), content };
  assert.equal((await host.post(path, { ...restore, content: edit.content })).status, 409);
  const recovered = await host.post(path, restore);
  assert.equal(recovered.status, 200);
  assert.notEqual(recovered.body.revision, first);
  assert.deepEqual(await host.post(path, requests[winner]), saved[winner]);
  const past = (await host.get(url + '?revision=' + first)).body;
  assert.equal(past.history.length, 3);
  assert.equal(past.current, recovered.body.revision);
  assert.equal(past.selected.source, body.source);
  assert.deepEqual(past.selected.content, content);
  assert.equal((await host.get(url)).body.selected.restoredFrom, first);
  assert.equal((await host.get(url + '?request=' + requests[1 - winner].request)).status, 404);
});

test('refuses unauthorized writes, mismatched projects, broken owners, missing targets and cyclic outputs without side effects', async t => {
  const { files, host, body, open } = await project(t);
  const remote = await open(true);
  const before = files.state();
  assert.equal((await remote.post(path, body)).status, 404);
  assert.equal((await remote.get(path)).status, 404);
  assert.ok([401, 403].includes((await host.post(path, body, { token: null })).status));
  assert.equal((await host.post(path, body, { id: 'other' })).status, 409);
  assert.equal((await host.get(path, 'other')).status, 409);
  for (const change of [{ approved: true }, { start: true }, { of: 'a'.repeat(64) }, { id: 'discussion:' + mark() }])
    assert.equal((await host.post(path, { ...body, ...change })).status, 400);
  for (const patch of [{ target: work('GONE-1') }, { target: { ...target, workspace: 'other' } }, { items: [...content.items, content.items[0]] },
    { items: [{ ...content.items[0], id: target }] }, { items: [{ ...content.items[0], id: { ...producer, project: 'other' } }] },
    { outputs: [{ ...content.outputs[0], producer: consumer, consumer: producer }] }, { outputs: [{ ...content.outputs[0], check: '' }] }]) {
    const reply = await host.post(path, { ...body, content: { ...content, ...patch } });
    assert.equal(reply.status, 400, JSON.stringify([patch, reply]));
  }
  assert.deepEqual(files.state(), before);
  assert.deepEqual(host.sent, []);
});

test('a saved research draft stays independent and a stale draft version cannot seed another proposal', async t => {
  const { files, host, body } = await project(t);
  const { saveDraft, parseDraft, readDrafts } = await import('../lib/planning-draft.js');
  const draft = { mark: mark(), title: 'Friday report', outcome: 'One CSV', alternatives: ['Plain text'], check: 'Read the header' };
  const idea = { handle: 'idea-1', title: 'Mail a file', body: 'A weekly report' };
  const id = saveDraft(files.root, parseDraft({ ...draft, action: 'start', question: null, idea: idea.handle }), idea, 'Tester');
  const before = readDrafts(files.root, [idea]);
  const { seed } = (await host.get(path + '?draft=' + id)).body;
  assert.deepEqual(seed, { id, mark: draft.mark, name: draft.title, brief: draft.outcome, alternatives: draft.alternatives, check: draft.check });
  const command = { ...body, fromDraft: { id, mark: seed.mark } };
  const reply = await host.post(path, command);
  assert.equal(reply.status, 200);
  assert.deepEqual(readDrafts(files.root, [idea]), before);
  assert.equal((await host.get(path + '/' + id)).status, 404);
  saveDraft(files.root, parseDraft({ ...draft, mark: mark(), action: 'save', id, of: seed.mark, title: 'New draft' }), idea, 'Tester');
  assert.equal((await host.post(path, { ...command, request: mark() })).status, 409);
  assert.deepEqual(await host.post(path, command), reply);
  const named = await host.get(path + '/' + reply.body.id);
  assert.deepEqual(named.body.selected.fromDraft, command.fromDraft);
  assert.equal(readDrafts(files.root, [idea]).length, 1);
});

test('repeated names stay qualified across two real owners, disconnection and unobstructed independent work', async t => {
  const { writeFileSync } = await import('node:fs');
  const files = waveProject({ enrolled: true }), child = waveProject({ enrolled: true });
  t.after(files.close);
  t.after(child.close);
  writeFileSync(join(child.root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'child', paths: { roadmap: 'ROADMAP.md' } }));
  writeFileSync(join(files.root, '.compose/roadmap.json'), JSON.stringify({ workspaces: [{ id: 'child' }],
    integrationItems: ['SHIP-1', 'API-1', 'APP-1', 'FREE-1', 'BASE-1'].map(code => 'app:' + code) }));
  let connected = true;
  const resolveKnownWorkspace = id => connected && id === 'child' ? { root: child.root } : null;
  const host = await serve({ id: workspace, root: files.root, dataDir: join(files.root, '.compose/data') },
    { extra: app => attachReader(app, { resolveKnownWorkspace }) });
  t.after(host.close);
  const get = async suffix => {
    const response = await fetch(host.origin + '/api/roadmap/reader' + suffix, { headers: { 'X-Compose-Workspace-Id': workspace } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const graph = async () => (await get('/plan?cut=' + (await get('')).cut)).revision;
  const foreign = { ...work('BASE-1'), workspace: 'child' };
  const linked = { ...content, brief: 'API-1 needs FREE-1.', items: [{ ...content.items[0], needs: [work('BASE-1'), foreign] }, content.items[1]] };
  const command = { request: mark(), source: await graph(), content: linked };
  const childState = child.state();
  const saved = await host.post(path, command);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  connected = false;
  const source = await graph();
  assert.notEqual(source, command.source);
  assert.equal((await host.post(path, { ...command, request: mark() })).status, 409);
  assert.equal((await host.post(path, { ...command, source, request: mark() })).status, 400);
  const other = { ...command, content, source, request: mark() };
  assert.equal((await host.post(path, other)).status, 200);
  const read = await host.get(path + '/' + saved.body.id);
  assert.deepEqual(read.body.selected.suggestions, []);
  assert.match(read.body.selected.notices.join(' '), /exactly one project/);
  assert.deepEqual(read.body.selected.scope.filter(row => row.id.work === 'BASE-1').map(row => row.id.workspace).sort(), ['child', workspace]);
  assert.deepEqual(await host.post(path, command), saved);
  assert.deepEqual(child.state(), childState);
});

test('invalid portfolio configuration blocks new saves but preserves exact recovery of earlier records', async t => {
  const { files, host, body } = await project(t);
  const saved = await host.post(path, body);
  const unavailable = await serve({ id: workspace, root: files.root, dataDir: join(files.root, '.compose/data') },
    { extra: app => attachReader(app, { sourceConfigFailed: true }) });
  t.after(unavailable.close);
  const before = files.state();
  assert.deepEqual(await unavailable.post(path, body), saved);
  assert.equal((await unavailable.post(path, { ...body, request: mark() })).status, 409);
  assert.equal((await unavailable.get(path + '/' + saved.body.id)).body.current, saved.body.revision);
  assert.deepEqual(files.state(), before);
});

test('a rejected brief link survives a restart and unrelated edits, then its words or owning source reopen review', async t => {
  const { files, host, body, open, graph } = await project(t);
  const words = 'API-1 needs FREE-1 for the report.';
  const draft = { ...content, brief: words + ' ' + words + ' API-1 depends on BASE-1. APP-1 does not need FREE-1.' };
  const baseline = files.state();
  const { id, revision } = (await host.post(path, { ...body, content: draft })).body;
  const read = async (server, suffix = '') => (await server.get(path + '/' + id + suffix)).body;
  const first = (await read(host)).selected;
  assert.equal(first.suggestions.length, 1);
  const [candidate] = first.suggestions;
  assert.equal(candidate.edge.consumer.work, 'API-1');
  assert.equal(candidate.edge.prerequisite.work, 'FREE-1');
  assert.equal(candidate.edge.disposition, 'proposed');
  assert.equal(candidate.edge.origin, 'inferred');
  assert.equal(candidate.edge.strength, 'hard');
  assert.ok(candidate.edge.confidence > 0 && candidate.edge.confidence <= 1);
  assert.match(candidate.edge.evidence, /for the report/);
  assert.ok(!first.scope.some(row => row.id.work === 'FREE-1'));
  const review = { key: candidate.key, disposition: 'rejected', strength: 'hard', reason: 'Independent work' };
  const command = { id, of: revision, source: body.source, content: draft, request: mark(), review };
  for (const patch of [{ review: { ...review, key: '0'.repeat(64) } }, { content: { ...draft, name: 'Unreviewed' } }])
    assert.equal((await host.post(path, { ...command, ...patch })).status, 409);
  assert.equal((await host.post(path, { ...command, review: { ...review, decision: 'trusted' } })).status, 400);
  const refused = await host.post(path, command);
  assert.equal(refused.status, 200);
  host.close();
  const again = await open();
  assert.deepEqual(await again.post(path, command), refused);
  const previous = (await read(again)).selected.suggestions[0];
  assert.equal(previous.edge.disposition, 'rejected');
  assert.equal(previous.review.reason, review.reason);
  assert.equal(previous.review.by, first.by);
  assert.equal(previous.review.of, revision);
  const revise = async (of, content, source = body.source) => {
    const saved = await again.post(path, { id, of, source, request: mark(), content });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    return (await read(again)).selected;
  };
  const kept = await revise(refused.body.revision, { ...draft, name: 'New name', brief: draft.brief + ' Change the title.' });
  assert.deepEqual(kept.suggestions[0], previous);
  const changed = await revise(kept.revision, { ...draft, brief: 'API-1 needs FREE-1 for a new reason.' });
  assert.equal(changed.suggestions[0].edge.disposition, 'proposed');
  assert.notEqual(changed.suggestions[0].key, previous.key);
  const decline = { ...command, request: mark(), of: changed.revision, content: changed.content,
    review: { ...review, key: changed.suggestions[0].key } };
  const last = (await again.post(path, decline)).body;
  assert.deepEqual(files.state().filter(([name]) => !name.endsWith('/records.json')), baseline.filter(([name]) => !name.endsWith('/records.json')));
  files.change('FREE-1', { remainingMinutes: 111 });
  const source = await graph(again);
  const reopened = await revise(last.revision, changed.content, source);
  assert.equal(reopened.suggestions[0].edge.disposition, 'proposed');
  assert.notEqual(reopened.suggestions[0].key, changed.suggestions[0].key);
  assert.equal((await read(again, '?revision=' + last.revision)).selected.suggestions[0].edge.disposition, 'rejected');
});

test('reviewing one proposed link extends only its draft, excludes advisory cycles and refuses a hard cycle', async t => {
  const { files, host, body, graph } = await project(t);
  const draft = { ...content, brief: 'API-1 needs FREE-1. BASE-1 waits on API-1. APP-1 requires UNKNOWN-1.' };
  const { id, revision } = (await host.post(path, { ...body, content: draft })).body;
  const read = async (suffix = '') => (await host.get(path + '/' + id + suffix)).body;
  const { selected } = await read();
  assert.equal(selected.suggestions.length, 2);
  assert.match(selected.notices.join(' '), /UNKNOWN-1/);
  const decide = (key, strength, of = revision) => host.post(path, { id, of, content: draft, source: body.source, request: mark(),
    review: { key, strength, disposition: 'accepted', reason: 'Reviewed output ordering' } });
  const key = name => selected.suggestions.find(row => row.edge.consumer.work === name).key;
  const state = files.state();
  const wrong = await decide(key('BASE-1'), 'hard');
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /cycle/i);
  assert.deepEqual(files.state(), state);
  const soft = await decide(key('BASE-1'), 'soft');
  assert.equal(soft.status, 200);
  const linked = await decide(key('API-1'), 'hard', soft.body.revision);
  assert.equal(linked.status, 200);
  const { selected: saved, comparison } = await read('?against=' + revision);
  assert.equal(saved.scope.filter(row => row.id.work === 'FREE-1').length, 1);
  assert.deepEqual(saved.scope.find(row => row.id.work === 'API-1').needs, [work('BASE-1')]);
  assert.equal(comparison.changes.filter(row => row.kind === 'suggestion' && row.change === 'changed').length, 2);
  assert.equal(saved.suggestions.find(row => row.key === key('BASE-1')).edge.strength, 'soft');
  assert.equal(saved.suggestions.find(row => row.key === key('API-1')).edge.strength, 'hard');
  assert.ok(saved.suggestions.every(row => row.binding && row.edge.decision));
  assert.notEqual(saved.projection, selected.projection);
  assert.equal(await graph(), body.source);
  assert.deepEqual(host.sent, []);
});

test('the reviewed graph includes proposed outputs in cycle checks and a restored version keeps the later rejection', async t => {
  const { host, body } = await project(t);
  const draft = { ...content, brief: 'API-1 needs FREE-1.', outputs: [
    { producer: work('API-1'), consumer: work('FREE-1'), name: 'Meeting notes', check: 'Check the date' },
  ] };
  const { id, revision } = (await host.post(path, { ...body, content: draft })).body;
  const url = path + '/' + id;
  const { key } = (await host.get(url)).body.selected.suggestions[0];
  const review = { key, strength: 'hard', disposition: 'accepted', reason: 'Use the API' };
  const command = { id, of: revision, request: mark(), content: draft, source: body.source, review };
  const blocked = await host.post(path, command);
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.error, /cycle/i);
  const rejected = await host.post(path, { ...command, request: mark(), review: { ...review, disposition: 'rejected' } });
  assert.equal(rejected.status, 200);
  const restore = await host.post(path, { id, request: mark(), source: body.source, content: draft, of: rejected.body.revision, restoredFrom: revision });
  assert.equal(restore.status, 200);
  assert.equal((await host.get(url)).body.selected.suggestions[0].edge.disposition, 'rejected');
  assert.equal((await host.get(url + '?revision=' + revision)).body.selected.suggestions[0].edge.disposition, 'proposed');
});

test('one damaged proposal does not conceal another or turn damage into absence', async t => {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { files, host, body } = await project(t);
  const first = (await host.post(path, body)).body;
  const next = (await host.post(path, { ...body, request: mark() })).body;
  const file = join(files.root, '.compose/data/records.json');
  const data = JSON.parse(readFileSync(file));
  data.records.find(r => r.id === first.id).data.entries[0].content.brief = 'Unverified words';
  writeFileSync(file, JSON.stringify(data));
  const list = await host.get(path);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.proposals.map(row => row.id), [next.id]);
  assert.deepEqual(list.body.damaged, [first.id]);
  assert.equal((await host.get(path + '/' + next.id)).body.current, next.revision);
  const damaged = await host.get(path + '/' + first.id);
  assert.equal(damaged.status, 409);
  assert.match(damaged.body.error, /verify/i);
  assert.equal((await host.get(path + '/discussion:' + mark())).status, 404);
});

test('setting aside and reopening preserve the revisions, respect a later edit and replay the same request', async t => {
  const { files, host, body } = await project(t);
  const before = files.state();
  const first = (await host.post(path, body)).body;
  const change = { action: 'set-aside', request: mark(), id: first.id, of: first.revision };
  const refuse = async (command, why = /This has changed/) => {
    const unchanged = files.state();
    const result = await host.post(path, { ...command, request: mark() });
    assert.equal(result.status, 409);
    assert.match(result.body.error, why);
    assert.deepEqual(files.state(), unchanged);
  };
  await refuse({ ...change, action: 'reopen' });
  const closed = await host.post(path, change);
  assert.equal(closed.status, 200);
  assert.deepEqual(await host.post(path, change), closed);
  assert.equal((await host.get(path)).body.proposals[0].aside, true);
  const read = async () => (await host.get(path + '/' + first.id)).body;
  assert.equal((await read()).aside, true);
  await refuse({ ...body, id: first.id, of: closed.body.revision }, /set aside.*reopen/i);
  await refuse({ ...change, of: closed.body.revision });
  await refuse({ ...change, action: 'reopen' });
  const opened = await host.post(path, { ...change, of: closed.body.revision, action: 'reopen', request: mark() });
  assert.equal(opened.status, 200);
  const now = await read();
  assert.equal(now.aside, false);
  assert.deepEqual(now.selected.content, body.content);
  assert.deepEqual(now.history.map(x => x.revision), [first.revision, closed.body.revision, opened.body.revision]);
  assert.deepEqual(await host.post(path, change), closed);
  assert.equal((await read()).aside, false);
  await refuse(change);
  const saved = await host.post(path, { ...body, id: first.id, of: opened.body.revision, request: mark(),
    content: { ...body.content, brief: 'Revised scope' } });
  assert.equal(saved.status, 200);
  await refuse({ ...change, of: opened.body.revision });
  assert.equal((await read()).current, saved.body.revision);
  assert.deepEqual(files.state().filter(([name]) => !name.endsWith('/records.json')), before.filter(([name]) => !name.endsWith('/records.json')));
});

test('a member closing between the worker read and the save leaves no proposal behind', async t => {
  const { writeFileSync } = await import('node:fs');
  const files = waveProject({ enrolled: true }), member = waveProject({ enrolled: true });
  t.after(files.close);
  t.after(member.close);
  writeFileSync(join(member.root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'child' }));
  writeFileSync(join(files.root, '.compose/roadmap.json'), JSON.stringify({ workspaces: [{ id: 'child' }],
    integrationItems: ['SHIP-1', 'API-1', 'APP-1', 'FREE-1', 'BASE-1'].map(code => 'app:' + code) }));
  let reading = false, checks = 0;
  function resolveKnownWorkspace(id) {
    if (id !== 'child') return null;
    if (reading && ++checks > 1) return null;
    return { root: member.root };
  }
  const host = await serve({ id: workspace, root: files.root, dataDir: join(files.root, '.compose/data') },
    { extra: app => attachReader(app, { resolveKnownWorkspace }) });
  t.after(host.close);
  const read = async suffix => {
    const res = await fetch(host.origin + '/api/roadmap/reader' + suffix, { headers: { 'X-Compose-Workspace-Id': workspace } });
    assert.equal(res.status, 200);
    return res.json();
  };
  const source = (await read('/plan?cut=' + (await read('')).cut)).revision;
  const before = files.state();
  reading = true;
  const response = await host.post(path, { request: mark(), source, content });
  assert.equal(response.status, 409, JSON.stringify(response.body));
  assert.match(response.body.error, /membership changed/);
  assert.equal(checks, 2);
  assert.deepEqual(files.state(), before);
});

test('a prior reviewed suggestion is checked against its own evidence before reuse', async t => {
  const { proposalLinks } = await import('../lib/proposal-suggestions.js');
  const { composedRoadmaps } = await import('../lib/roadmap-reader/composition.js');
  const { files, host, body } = await project(t);
  const first = { ...body, content: { ...content, brief: 'API-1 needs FREE-1.' } };
  const saved = await host.post(path, first);
  const { id, revision } = saved.body;
  const selected = async () => (await host.get(path + '/' + id)).body.selected;
  const key = (await selected()).suggestions[0].key;
  const review = { key, disposition: 'accepted', strength: 'hard', reason: 'The reports use the export.' };
  const recorded = await host.post(path, { ...first, request: mark(), id, of: revision, review });
  assert.equal(recorded.status, 200);
  const prior = await selected();
  const family = composedRoadmaps([{ root: files.root, id: workspace }]);
  const send = { ...first, request: mark(), of: prior.revision };
  assert.equal(proposalLinks(family, send, prior, 'Planner').suggestions[0].edge.disposition, 'accepted');
  prior.suggestions[0].edge.evidence = 'A different claim.';
  assert.throws(() => proposalLinks(family, send, prior, 'Planner'), /suggestion changed/);
});

test('a damaged earlier revision is flagged and withheld without hiding or renumbering later saves', async t => {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { files, host, body } = await project(t);
  const first = (await host.post(path, body)).body;
  const next = (await host.post(path, { ...body, request: mark(), id: first.id, of: first.revision })).body;
  const file = join(files.root, '.compose/data/records.json');
  const data = JSON.parse(readFileSync(file));
  data.records.find(r => r.id === first.id).data.entries[0].content.brief = 'Text that must stay hidden';
  writeFileSync(file, JSON.stringify(data));
  const original = readFileSync(file);
  const url = path + '/' + first.id;
  const read = await host.get(url);
  assert.equal(read.status, 200);
  assert.equal(read.body.selected.revision, next.revision);
  assert.deepEqual(read.body.damagedRevisions, [1]);
  assert.deepEqual(read.body.history.map(row => [row.number, row.revision]), [[2, next.revision]]);
  assert.doesNotMatch(JSON.stringify(read.body), /Text that must stay hidden/);
  for (const query of ['revision=' + first.revision, 'against=' + first.revision, 'request=' + body.request])
    assert.equal((await host.get(url + '?' + query)).status, 409);
  assert.deepEqual(readFileSync(file), original);
});
