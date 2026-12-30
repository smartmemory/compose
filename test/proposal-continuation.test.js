// A partial approval is never authority to change another project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filing, filingProject, weekly, workspace } from './helpers/filing-project.js';
import { readProposal, saveProposal } from '../lib/planning-proposals.js';
import { proposalReceipts } from '../lib/proposal-receipts.js';

for (const drift of ['other file', 'another receipt', 'filed producer']) {
  test('hold before preview and prepare only remaining work after a change to ' + drift, async t => {
    const p = filingProject(t);
    // Both projects create CARD-1. Only one of the two has been filed.
    const content = structuredClone(weekly);
    const producer = content.items[1].id;
    producer.work = 'CARD-1';
    content.items[0].needs = [producer];
    content.outputs[0].producer = producer;
    content.outputs.push({ name: 'Data baseline', producer: content.items[1].needs[0], consumer: producer,
      check: 'The input covers the full week.' });
    const saved = await p.save(content);
    const current = revision => readProposal(p.root, saved.id, { revision });
    const status = revision => proposalReceipts(p.root, workspace, current(revision));
    const data = filing(saved, 'data');
    const first = p.apply(data, p.preview(data).digest);
    const old = current(saved.revision);
    assert.equal(status(saved.revision).hold, undefined);
    if (drift === 'other file') p.write('app', 'BASE-1', { priority: 'P3' });
    if (drift === 'another receipt') {
      const edit = { workspace, operation: 'edit', project: 'app', code: 'BASE-1', request: randomUUID(),
        reason: 'An independent edit', values: { priority: 'P3' } };
      p.apply(edit, p.preview(edit).digest);
    }
    if (drift === 'filed producer') p.write('data', 'CARD-1', { description: 'Updated by a person' });
    const before = readFileSync(p.file('data', 'CARD-1'));
    const log = p.events();
    const { hold, remaining, receipts, pending } = status(saved.revision);
    assert.match(hold, /changed.*remaining work.*prerequisite/i);
    assert.deepEqual(receipts, [first.receipt]);
    assert.deepEqual(pending, ['app']);
    assert.deepEqual(remaining.items, [old.selected.content.items[0]]);
    assert.deepEqual(remaining.items[0].needs, [producer]);
    assert.deepEqual(remaining.outputs, old.selected.content.outputs.slice(0, 2));
    assert.deepEqual(remaining.target, content.target);
    assert.deepEqual(p.events(), log);
    assert.deepEqual(current(saved.revision), old);
    const next = await saveProposal(p.root, { id: saved.id, of: saved.revision, request: randomUUID(),
      source: p.graph().revision, content: remaining }, 'other planner', p.graph);
    assert.deepEqual(p.events(), log);
    assert.deepEqual(status(next.revision).pending, ['app']);
    assert.equal(status(next.revision).hold, undefined);
    assert.deepEqual(status(saved.revision).receipts, [first.receipt]);
    assert.equal(status(saved.revision).remaining, undefined);
    const app = filing(next, 'app');
    const preview = p.preview(app);
    assert.deepEqual(p.events(), log);
    assert.equal(preview.revision, next.revision);
    assert.throws(() => p.apply(app, first.receipt.checksum), /changed/i);
    assert.deepEqual(p.apply(app, preview.digest).pending, []);
    assert.deepEqual(readFileSync(p.file('data', 'CARD-1')), before);
    assert.deepEqual(p.read('app', 'CARD-1').links, [{ kind: 'depends_on', to_project: 'data', to_code: 'CARD-1' }]);
    assert.deepEqual(p.events().filter(row => row.operation === 'file-proposal').map(row => row.project), ['data', 'app']);
  });
}
