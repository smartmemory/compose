import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { input, setup } from './helpers/idea-workspace.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';
import { parseIdeabox, serializeIdeabox } from '../lib/ideabox.js';
import { ideaToRecord } from '../lib/fluid/import-ideabox.js';
import { mapTargets } from '../src/components/vision/ideaLinks.js';

const { workspace } = input;
const add = (post, n) => post({ ...input, title: 'Idea ' + n, requestKey: 'retry-dup-' + n });

test('a duplicate is recorded, seen from both ideas and undone', async t => {
  const { root, post, change, open } = await setup(t);
  const [one, two, three] = [(await add(post, 1)).body, (await add(post, 2)).body, (await add(post, 3)).body];
  const { revision } = one;
  for (const [body, status] of [
    [{ workspace, revision }, 400], [{ workspace, revision, of: 'two' }, 400], [{ workspace, of: two.id }, 400],
    [{ of: two.id }, 400], [{ workspace, revision, of: two.id, reason: 'x' }, 400],
    [{ workspace, revision, of: one.id }, 409], [{ workspace, revision, of: 'IDEA-99' }, 409],
    [{ workspace: 'other', revision, of: two.id }, 409], [{ workspace, revision: '0'.repeat(64), of: two.id }, 409],
  ]) assert.equal((await change(body, '/duplicate')).status, status, JSON.stringify(body));
  assert.equal((await change({ workspace, revision }, '/not-duplicate')).status, 409);

  const saved = await change({ workspace, revision, of: two.id }, '/duplicate');
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.duplicateOf, two.id);
  assert.equal(saved.body.status, 'NEW');
  const later = saved.body.revision;
  assert.equal((await change({ workspace, revision: later, of: two.id }, '/duplicate')).body.revision, later);
  assert.equal((await change({ workspace, revision: later, of: three.id }, '/duplicate')).status, 409);

  // Written once, on the duplicate. The other side is read from it, and its own revision stays.
  assert.deepEqual((await (await open()).getRecord('IDEA-1')).links, [{ type: 'duplicate_of', target: 'IDEA-2' }]);
  assert.deepEqual((await (await open()).getRecord('IDEA-2')).links, []);

  const text = readFileSync(join(root, 'docs/product/ideabox.md'), 'utf8');
  assert.match(text, /^\*\*Duplicate of:\*\* IDEA-2$/m);
  assert.equal(serializeIdeabox(parseIdeabox(text)), text);

  const undone = await change({ workspace, revision: later }, '/not-duplicate');
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.duplicateOf, undefined);
});

test('the command line and the tool record and undo it, without chains', async t => {
  const { root, post, session } = await setup(t);
  for (const n of [1, 2, 3]) await add(post, n);
  const errors = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', line => errors.push(String(line)));
  assert.equal(await runIdeaboxCommand(root, ['duplicate', 'IDEA-1']), 1);
  assert.equal(await runIdeaboxCommand(root, ['duplicate', 'IDEA-1', 'IDEA-2']), 0);
  assert.equal(await runIdeaboxCommand(root, ['duplicate', 'IDEA-3', 'IDEA-1']), 1);
  assert.match(errors.at(-1), /IDEA-1.*duplicate of IDEA-2/);
  assert.equal(await runIdeaboxCommand(root, ['duplicate', 'IDEA-2', 'IDEA-3']), 1);
  assert.match(errors.at(-1), /IDEA-1/);

  const client = await session('orchestrator');
  const invoke = async args => {
    const result = await client.callTool({ name: 'review_idea', arguments: { workspace, ...args } });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  assert.deepEqual((await invoke({ action: 'read', id: 'IDEA-2' })).duplicates, ['IDEA-1']);
  const { revision, duplicateOf } = await invoke({ action: 'read', id: 'IDEA-1' });
  assert.equal(duplicateOf, 'IDEA-2');
  await invoke({ action: 'not-duplicate', id: 'IDEA-1', revision });
  assert.equal((await invoke({ action: 'read', id: 'IDEA-2' })).duplicates, undefined);
  const again = await invoke({ action: 'read', id: 'IDEA-1' });
  assert.equal((await invoke({ action: 'duplicate', id: 'IDEA-1', revision: again.revision, of: 'IDEA-3' })).duplicateOf, 'IDEA-3');
  assert.equal(await runIdeaboxCommand(root, ['not-duplicate', 'IDEA-1']), 0);
  assert.equal(await runIdeaboxCommand(root, ['not-duplicate', 'IDEA-1']), 1);
});

test('the file line comes back as the same link, other wording stays the author\'s own line', () => {
  const parse = line => {
    const parsed = parseIdeabox(['# Ideas', '## Ideas', '### Unclustered <!-- compose:ungrouped -->', '#### IDEA-1 — One', '**Status:** NEW', line, ''].join('\n'));
    return ideaToRecord(parsed.ideas[0], { parsed, clusterHandleByName: new Map(), provenance: { origin: 'import:ideabox' } });
  };
  const kept = parse('**Duplicate of:** IDEA-2');
  assert.deepEqual(kept.links, [{ type: 'duplicate_of', target: 'IDEA-2' }]);
  assert.deepEqual(kept.extra_fields, []);
  for (const line of ['**Duplicate of:** the billing one', '**Duplicate of:** IDEA-1']) {
    assert.deepEqual(parse(line).links, []);
    assert.deepEqual(parse(line).extra_fields, [line]);
  }
});

test('what an idea belongs to opens a module where one has that name', () => {
  const model = { configured: true, projects: [
    { name: 'suite', label: 'Suite', modules: [{ name: 'billing' }, { name: 'shared' }] },
    { name: 'other', label: 'Other', modules: [{ name: 'shared' }] },
  ] };
  const [billing, code, shared] = mapTargets('billing, COMP-1,shared', model);
  assert.equal(billing.text, 'billing');
  assert.deepEqual(billing.modules, [{ project: 'Suite', name: 'suite', lane: 'module:billing', href: '?view=graph&project=suite&lane=module%3Abilling' }]);
  assert.deepEqual(code, { text: 'COMP-1', modules: [] });
  assert.deepEqual(shared.modules.map(m => m.project), ['Suite', 'Other']);
  assert.deepEqual(mapTargets('', model), []);
  assert.deepEqual(mapTargets('billing', null), [{ text: 'billing', modules: [] }]);
});
