import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { input, setup } from './helpers/idea-workspace.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';
import { parseIdeabox, serializeIdeabox } from '../lib/ideabox.js';
import { ideaToRecord } from '../lib/fluid/import-ideabox.js';
import { ideaState, ideaStatusKey, statusOptions, needsTriage } from '../src/components/vision/ideaMetrics.js';

const { workspace } = input;
const reason = 'Wait for the billing change';

test('an idea is set aside with a reason, stays findable and comes back with the history of both', async t => {
  const { root, post, change, read, open } = await setup(t);
  const { revision } = (await post(input)).body;
  for (const [body, status] of [
    [{ workspace, revision }, 400], [{ workspace, revision, reason: ' ' }, 400], [{ workspace, revision, reason: 'a\nb' }, 400],
    [{ workspace, reason }, 400], [{ reason }, 400], [{ workspace, revision, reason, note: 'x' }, 400],
    [{ workspace: 'other', revision, reason }, 409], [{ workspace, revision: '0'.repeat(64), reason }, 409],
  ]) assert.equal((await change(body, '/set-aside')).status, status, JSON.stringify(body));
  assert.equal((await change({ workspace, revision, reason }, '/set-aside', 'other')).status, 409);
  assert.equal((await change({ workspace, revision }, '/reopen')).status, 409);

  const aside = await change({ workspace, revision, reason }, '/set-aside');
  assert.equal(aside.status, 200, JSON.stringify(aside.body));
  assert.equal(aside.body.status, 'DEFERRED');
  assert.equal(aside.body.setAside.reason, reason);
  assert.match(aside.body.setAside.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(ideaStatusKey(aside.body), 'DEFERRED');
  assert.equal(needsTriage(aside.body), false);
  const again = await change({ workspace, revision: aside.body.revision, reason: 'Other words' }, '/set-aside');
  assert.equal(again.body.setAside.reason, reason);

  const text = readFileSync(join(root, 'docs/product/ideabox.md'), 'utf8');
  assert.match(text, /^\*\*Set aside:\*\* \d{4}-\d{2}-\d{2} — Wait for the billing change$/m);
  assert.equal(serializeIdeabox(parseIdeabox(text)), text);
  assert.equal((await change({ featureCode: 'TEST-1' }, '/promote')).status, 409);

  // A second reader of the same files is what a restart sees.
  const stored = await (await open()).getRecord('IDEA-1');
  assert.equal(stored.status, 'deferred');
  assert.equal(stored.set_aside.reason, reason);
  await assert.rejects((await open()).updateRecord('IDEA-1', { set_aside_history: [] }));

  const back = await change({ workspace, revision: again.body.revision }, '/reopen');
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.status, 'NEW');
  assert.equal(back.body.setAside, undefined);
  const [past] = (await read()).setAsideHistory;
  assert.equal(past.reason, reason);
  assert.equal(past.outcome, 'reopened');
  assert.ok(Date.parse(past.endedAt) >= Date.parse(past.at));
  assert.equal((await change({ workspace, revision: back.body.revision }, '/reopen')).status, 409);
});

test('the command line and the tool set aside and reopen the same record', async t => {
  const { root, post, read, session } = await setup(t);
  const { id, revision } = (await post(input)).body;
  const lines = [];
  t.mock.method(console, 'log', line => lines.push(String(line)));
  t.mock.method(console, 'error', () => {});
  assert.equal(await runIdeaboxCommand(root, ['set-aside', id]), 1);
  assert.equal(await runIdeaboxCommand(root, ['set-aside', id, reason, '--revision', '0'.repeat(64)]), 1);
  assert.equal(await runIdeaboxCommand(root, ['set-aside', id, reason, '--revision', revision]), 0);
  assert.equal(await runIdeaboxCommand(root, ['list']), 0);
  assert.ok(lines.some(line => line.includes('[DEFERRED]')), lines.join('\n'));
  assert.ok(lines.some(line => line.includes(id) && line.includes(reason)));
  assert.equal(await runIdeaboxCommand(root, ['triage']), 0);
  assert.ok(lines.includes('No untriaged ideas.'));
  assert.equal(await runIdeaboxCommand(root, ['reopen', id]), 0);
  assert.equal(await runIdeaboxCommand(root, ['reopen', id]), 1);

  const client = await session('orchestrator');
  const invoke = args => client.callTool({ name: 'review_idea', arguments: { id, workspace, ...args } });
  const aside = await invoke({ action: 'set-aside', revision: (await read()).revision, reason: 'Later' });
  assert.ok(!aside.isError, aside.content[0].text);
  assert.equal(JSON.parse(aside.content[0].text).setAside.reason, 'Later');
  const back = await invoke({ action: 'reopen', revision: JSON.parse(aside.content[0].text).revision });
  assert.ok(!back.isError, back.content[0].text);
  assert.deepEqual((await read()).setAsideHistory.map(e => e.reason), [reason, 'Later']);
});

test('removing a set-aside idea ends the pause and keeps its reason', async t => {
  const { post, change } = await setup(t);
  const { revision } = (await post(input)).body;
  const aside = (await change({ workspace, revision, reason }, '/set-aside')).body;
  const killed = await change({ workspace, revision: aside.revision, reason: 'Done elsewhere' }, '/kill');
  assert.equal(killed.body.status, 'KILLED');
  assert.equal(killed.body.setAside, undefined);
  assert.equal(killed.body.setAsideHistory[0].outcome, 'killed');
  assert.equal((await change({ workspace, revision: killed.body.revision, reason }, '/set-aside')).status, 409);
});

test('older wording counts as set aside, unknown date and reason, and can be reopened', async t => {
  const { change, open, read } = await setup(t);
  const store = await open();
  await store.createRecord({ kind: 'idea', title: 'Old', status_label: 'PARKED (2025)', provenance: { origin: 'cli:ideabox' } });
  const old = await read();
  assert.equal(old.status, 'PARKED (2025)');
  assert.deepEqual(old.setAside, { reason: null, date: null });
  assert.equal(ideaState(old), 'Deferred');
  const back = await change({ workspace, revision: old.revision }, '/reopen');
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.status, 'NEW');
  const [past] = back.body.setAsideHistory;
  assert.equal(past.at, null);
  assert.equal(past.reason, null);
});

test('a set-aside record survives the file and back, plain old words keep their label', () => {
  const parse = lines => {
    const parsed = parseIdeabox(['# Ideas', '## Ideas', '### Unclustered <!-- compose:ungrouped -->', '#### IDEA-1 — One', ...lines, ''].join('\n'));
    return ideaToRecord(parsed.ideas[0], { parsed, clusterHandleByName: new Map(), provenance: { origin: 'import:ideabox' } });
  };
  const kept = parse(['**Status:** DEFERRED', '**Set aside:** 2026-12-20 — Not now']);
  assert.equal(kept.status, 'deferred');
  assert.equal(kept.status_label, null);
  assert.equal(kept.set_aside.reason, 'Not now');
  assert.match(kept.set_aside.at, /^2026-12-20/);
  assert.deepEqual(kept.extra_fields, []);
  const old = parse(['**Status:** DEFERRED (waiting)']);
  assert.equal(old.status, 'new');
  assert.equal(old.status_label, 'DEFERRED (waiting)');
  const loose = parse(['**Status:** NEW', '**Set aside:** some words']);
  assert.deepEqual(loose.extra_fields, ['**Set aside:** some words']);
});

test('every status on the board filter can be filled', () => {
  assert.deepEqual(statusOptions.map(([, label]) => label), ['New', 'Discussing', 'Promoted', 'Deferred', 'Other']);
  assert.equal(ideaState({ status: 'NEW', discussion: [{ text: 'Why?' }] }), 'Discussing');
  assert.equal(ideaState({ status: 'NEW', discussion: [] }), 'New');
  assert.equal(ideaState({ status: 'DEFERRED', discussion: [{ text: 'Why?' }] }), 'Deferred');
});
