/** Offline examples for the draft read contract. They do not connect to the service or send work. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true, ownProperties: true });
addFormats(ajv);
ajv.addSchema(load('../COMP-WORK-CONTROL-1/assignment-contract.json'));
const check = ajv.compile(load('./replay-contract.json'));
const work = { workspace: 'sample', project: 'docs', work: 'BUILD-1' };
const attempt = { assignment: 'write', revision: 1, attempt: 'first' };
const base = { work, attempt, sender: 'writer', recipient: 'reviewer', handoff: 'request' };
const sent = { ...base, actor: 'writer', id: 'send', kind: 'sent', at: '2026-01-01T23:59:00Z', evidence: 'outbox' };
const delivered = { ...base, actor: 'relay', id: 'receive', kind: 'delivered', at: '2026-01-02T00:00:00Z', evidence: 'inbox' };
const accepted = { ...base, actor: 'reviewer', id: 'ack', kind: 'accepted', at: '2026-01-02T00:01:00Z', evidence: 'response' };
const retry = { id: 'again', actor: 'writer', kind: 'retried', work, at: '2026-01-02T00:02:00Z',
  attempt: { ...attempt, attempt: 'second' }, previousAttempt: attempt, evidence: 'retry-log' };
const window = { version: 1, workspace: 'sample', revision: 'sample-cut',
  from: '2026-01-01T23:55:00Z', until: '2026-01-02T00:05:00Z', readAt: '2026-01-02T00:10:00Z',
  coverage: 'complete', status: 'ok', unverified: 0, events: [sent, delivered, accepted, retry], next: null };

const valid = [window, { ...window, events: [sent], next: 'cursor' },
  { ...window, status: 'stale', coverage: 'partial', unverified: 1 },
  { ...window, status: 'empty', events: [] },
  { ...window, status: 'denied', coverage: 'unknown', events: [] }];
const invalid = [{ ...window, status: 'denied' }, { ...window, status: 'expired' },
  { ...window, status: 'empty', events: [], next: 'old-page' }, { ...window, from: 'yesterday' },
  ...[{ ...sent, recipient: '' }, { ...sent, sender: '' }, { ...accepted, evidence: '' },
    { ...delivered, handoff: '' }, { ...accepted, attempt: {} }, { ...sent, body: 'raw content' },
    { ...sent, work: { ...work, project: 'unknown' } }, { ...retry, previousAttempt: undefined },
    { ...retry, kind: 'started' }].map(event => ({ ...window, events: [event] }))];
for (const sample of valid) assert.ok(check(sample), ajv.errorsText(check.errors));
for (const sample of invalid) assert.equal(check(sample), false, JSON.stringify(sample));
console.log('Activity Replay draft contract:', valid.length, 'valid and', invalid.length, 'invalid windows checked.');
