/** Contract examples only. These do not grant approval or replace the production graph validator. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true, ownProperties: true });
addFormats(ajv);
ajv.addSchema(load('../COMP-WORK-CONTROL-1/assignment-contract.json'));
ajv.addSchema(load('../COMP-WORK-CONTROL-1/execution-contract.json'));
const scope = ajv.getSchema('urn:compose:execution:1#/definitions/scope');
const check = ajv.compile(load('./plan-contract.json'));
const one = { workspace: 'app', project: 'web', work: 'STEP-1' };
const two = { workspace: 'service', project: 'api', work: 'STEP-1' };
const record = (id, product) => ({ id, product, sourceRevision: 'source-7' });
const single = { version: 1, policy: 'declared', revision: 'r1', records: [record(one, 'editor')], edges: [], problems: [] };
const edge = { consumer: one, prerequisite: two, origin: 'inferred', strength: 'hard', disposition: 'proposed',
  confidence: 0.7, evidence: 'design-4#api', reason: 'The page reads the API.' };
const joint = { ...single, revision: 'r2', records: [...single.records, record(two, 'core')], edges: [edge] };
const problem = kind => ({ kind, path: [one, two], reason: 'Refresh the service source.' });
const valid = [single, joint, { ...joint, records: single.records, problems: [problem('unavailable')] },
  { ...joint, problems: [problem('stale')] }, { ...joint, edges: [{ ...edge, disposition: 'accepted', decision: 'review-1' }] },
  { ...joint, edges: [{ ...edge, strength: 'soft', disposition: 'rejected', decision: 'review-2' }] }];
for (const example of valid) assert.ok(check(example), ajv.errorsText(check.errors));
for (const example of [{ ...single, revision: '' }, { ...joint, authorized: true }, { ...joint, edges: [{ ...edge, disposition: 'accepted' }] },
  { ...joint, edges: [{ ...edge, disposition: 'rejected' }] }, { ...joint, edges: [{ ...edge, confidence: 2 }] },
  { ...joint, edges: [{ ...edge, prerequisite: { work: 'STEP-1' } }] }]) assert.equal(check(example), false);
for (const { id } of joint.records) assert.ok(scope({ work: id }), ajv.errorsText(scope.errors));
assert.equal(scope({ work: 'STEP-1' }), false);
assert.equal(scope({ work: one, decision: 'review-1' }), false);
console.log('6 valid and 6 invalid planning examples, 2 valid and 2 invalid execution scopes checked.');
