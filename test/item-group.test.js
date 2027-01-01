/** A group comes from a feature code. A hand-made item whose title only starts with a capital letter holds none. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveGroup } from '../lib/item-group.js';

test('an ordinary title gives no group', () => {
  for (const title of ['Check the region list with legal', 'API rate limits', 'A-frame layout', 'Q3 numbers'])
    assert.equal(deriveGroup(title), null, title);
});

test('a title that starts with a feature code, or an item with one, keeps its family', () => {
  assert.equal(deriveGroup('COMP-MCP-PUBLISH: publish the server'), 'COMP-MCP');
  assert.equal(deriveGroup('STRAT-REV-7'), 'STRAT-REV');
  assert.equal(deriveGroup('Send a receipt', 'BILL-RECEIPT-1'), 'BILL-RECEIPT');
});
