// Scope comes from the reviewed record, never from a textual match in a ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contextAt, instant } from '../lib/decision-context.js';

const base = Date.parse('2026-10-12T01:00:00Z');
const entry = (id, start, changes = {}) => ({
  id, title: id + ' approval', topic: 'reports', project: 'books', repositories: ['app', 'site'],
  except: [], start: base + start, end: null, ...changes,
});
const before = entry('earlier', 0);
const replacement = entry('later', 200, { replaces: before.id, except: ['site'] });
const peer = entry('sibling', 100, { project: 'pictures' });
const scope = (input, at, project = 'books', repo = 'app') =>
  contextAt(input, at, { project, repo }).map(r => [r.current?.id ?? null, r.problem ?? null]);

test('replacement takes effect at its own boundary in one repository, keeping the other project and sibling unchanged', () => {
  const input = [replacement, peer, before];
  assert.deepEqual(scope(input, base + 199), [['earlier', null]]);
  assert.deepEqual(scope(input, base + 200), [['later', null]]);
  assert.deepEqual(scope(input, base + 500, 'books', 'site'), [['earlier', null]]);
  assert.deepEqual(scope(input, base + 500, 'pictures'), [['sibling', null]]);
  assert.equal(contextAt(input, base + 500, {}).find(r => r.current?.id === 'later').previous[0].id, before.id);
});

test('do not silently revive an old decision, including when a later one expired or was retired', () => {
  const after = { ...replacement, end: base + 400 };
  assert.deepEqual(scope([before, after], base + 399), [['later', null]]);
  assert.deepEqual(scope([before, after], base + 400), []);
  const next = entry('third', 450, { repositories: ['app'] });
  assert.deepEqual(scope([next, before, after], base + 500), [['third', null]]);
});

test('competing, cyclic, same-time, missing and unrelated replacements remain uncertain', () => {
  for (const input of [
    [before, entry('disputed', 201)], [replacement], [before, { ...replacement, start: base }],
    [before, { ...replacement, replaces: 'missing' }], [peer, { ...replacement, replaces: peer.id }],
    [{ ...before, replaces: 'later' }, replacement], [before, replacement, entry('other', 202, { replaces: before.id })],
  ]) {
    const [result] = scope(input, base + 500);
    assert.equal(result[0], null);
    assert.match(result[1], /missing|conflict|match|overlap|ambiguous/i);
  }
});

test('dates require a real instant including a time zone', () => {
  assert.equal(instant('2026-10-12T09:00:00+08:00'), base);
  for (const value of [null, '2026-02-30T01:00:00Z', '2026-10-12', '2026-10-12T01:00', 'invalid', 0]) {
    assert.equal(instant(value), null);
  }
});
