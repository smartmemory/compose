/**
 * An alert names an item for a design review only when that item can be told to be its feature. Real review writer and items.
 */
import { describe, expect, it } from 'vitest';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import { composeGateRows, publishComposeGates } from '../../src/components/cockpit/notify/gatePublishers.js';

const alpha = { title: 'Alpha', featureCode: 'AX-1' };
const beta = { title: 'Beta', featureCode: 'AX-1' };

describe('alerts: whose design review waits', () => {
  it('names no owner once a second item records the code, and keeps the question', async () => {
    // The review is attached to Alpha while Alpha is the only AX-1; Beta is filed with the same code afterwards.
    const { items, gates } = await designReviewRecords([beta], { before: [alpha] });
    expect(gates[0].itemId).toBe(items.find((item) => item.title === 'Alpha').id);
    const [row] = composeGateRows(gates, { items, scope: 'ws' });
    expect(row).toMatchObject({ title: 'Gate: design_gate waiting', gateId: gates[0].id, action: 'gate',
      detail: 'Design doc generated for AX-1. Approve to advance.' });
    const published = [];
    publishComposeGates({ publish: (source, rows, extra) => published.push(...extra.earlier) }, {
      items, gates, connected: true, scope: 'ws', lastBuild: { at: '2099-01-01T00:00:00Z' } });
    expect(published.map((older) => older.title)).toEqual(['Gate: design_gate waiting']);
  });

  it('names the item when it is the only one with the code', async () => {
    const { items, gates } = await designReviewRecords([], { before: [alpha] });
    expect(composeGateRows(gates, { items, scope: 'ws' })[0].title).toBe('Alpha: design_gate waiting');
  });

  it('names the item of a review opened before it was filed', async () => {
    const { items, gates } = await designReviewRecords([alpha]);
    expect(gates[0].itemId).toBeNull();
    expect(composeGateRows(gates, { items, scope: 'ws' })[0].title).toBe('Gate: design_gate waiting');
  });
});
