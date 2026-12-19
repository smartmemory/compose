import test from 'node:test';
import assert from 'node:assert/strict';
import { ideaOutcomes } from '../src/components/vision/ideaOutcomes.js';

const roadmap = { workspace: 'suite', portfolio: true };
const idea = { id: 'IDEA-1', status: 'PROMOTED', promotedProject: 'web', promotedTo: 'A-1' };
const web = { id: 'web:A-1', project: 'web', status: 'PLANNED', promotedFrom: idea.id };
const data = { ...roadmap, features: [web, { ...web, id: 'api:A-1', project: 'api' }] };

test('a promotion resolves only within the workspace and project that recorded it', () => {
  const check = (change, changes = {}) => ideaOutcomes([{ ...idea, ...change }], roadmap, { ...data, ...changes });
  assert.equal(check({}, { workspace: 'peer' }), null);
  assert.equal(check({}, { portfolio: false }), null);
  assert.deepEqual(check({ status: 'DEFERRED' }), []);
  assert.equal(check({ promotedProject: undefined })[0].reason, 'Project unverified');
  assert.equal(check({ promotedTo: '' })[0].reason, 'No recorded link');
  assert.equal(check({ promotedProject: 'other' })[0].reason, 'Missing from roadmap');
  const [result] = check({});
  assert.equal(result.reason, null);
  const link = new URLSearchParams(result.href);
  assert.equal(link.get('rm'), 'suite');
  assert.equal(link.get('rm_item'), 'web:A-1');
  const alias = check({ promotedTo: 'OLD-1' }, { features: [{ ...web, aliases: ['web:OLD-1'] }] });
  assert.equal(alias[0].href, result.href);
  assert.equal(check({}, { features: [{ ...web, id: 'api:A-1', aliases: ['web:A-1'] }] })[0].reason, 'Project differs');
});

test('a reference, conflict, unclassified parent or one-way link cannot verify a promotion', () => {
  const scope = { workspace: 'single' };
  const record = { id: 'A-1', promotedFrom: idea.id };
  const subject = { ...idea, promotedProject: undefined };
  const check = (features, references = []) => ideaOutcomes([subject], scope, { ...scope, features, references })[0];
  assert.equal(check([], [record]).reason, 'Reference only');
  assert.equal(check([record, { ...record }]).reason, 'Multiple matches');
  for (const hold of ['ownershipHold', 'invalidRecord', 'statusNote']) {
    const row = check([{ ...record, [hold]: 'Check' }]);
    assert.equal(row.href, undefined);
    assert.equal(row.reason, 'Check ownership or status');
  }
  assert.equal(check([{ ...record, promotedFrom: 'IDEA-2' }]).reason, 'Links to another idea');
  assert.equal(check([{ id: record.id }]).reason, 'No link back');
  assert.equal(check([record]).reason, null);
});
