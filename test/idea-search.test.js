import test from 'node:test';
import assert from 'node:assert/strict';
import { searchIdeas, matchedField } from '../src/components/shared/ideaSearch.js';
import { ideaStatusKey, ideaState } from '../src/components/vision/ideaMetrics.js';

test('source, priority, original questions and individual replies find the same idea', () => {
  const item = { id: 'IDEA-7', title: 'Export', description: 'Quarterly review', author: 'Jo',
    source: 'Town hall', uncertainty: 'Which formats?', priorityLabel: 'P3',
    tags: ['docs'], cluster: 'File operations', promotedTo: 'WEB-7',
    discussion: [{ author: 'Sam', text: 'Keep CSV' }, { text: 'Support PDF' }] };
  const list = [item, { id: 'IDEA-8' }];
  for (const query of ['idea-7', 'export', 'quarterly', 'Jo', '  TOWN HALL ', 'formats?', 'P3',
    'docs', 'file operations', 'web-7', 'sam', 'keep CSV', 'pdf']) {
    assert.deepEqual(searchIdeas(list, query), [item], query);
  }
  assert.equal(matchedField(item, 'PDF'), 'discussion');
  assert.equal(matchedField(item, 'town'), 'source');
  assert.deepEqual(searchIdeas(list, 'csv support'), []);
  assert.deepEqual(searchIdeas(list, 'undefined'), []);
  assert.deepEqual(searchIdeas(list, ' '), list);
});

test('status filters and analytics agree even with legacy annotations', () => {
  for (const [status, key, label] of [
    ['PROMOTED(→ WEB-7)', 'PROMOTED', 'Promoted'], ['HOLD: follow up', 'DEFERRED', 'Deferred'],
    ['DEFERRED', 'DEFERRED', 'Deferred'], ['PARKED', 'DEFERRED', 'Deferred'], ['CUSTOM', 'OTHER', 'Other'],
  ]) {
    assert.equal(ideaStatusKey({ status }), key);
    assert.equal(ideaState({ status }), label);
  }
});
