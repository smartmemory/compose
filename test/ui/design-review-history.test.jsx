import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import GateView from '../../src/components/vision/GateView.jsx';

const show = ({ gates, items }) => render(<GateView gates={gates} items={items} />);

describe('Decided approvals: a design review opened before its feature had an item', () => {
  afterEach(cleanup);

  it('names the one feature its link names', async () => {
    const records = await designReviewRecords(
      [{ title: 'Alpha export', featureCode: 'AX-1' }, { title: 'Tenth thing', featureCode: 'AX-10' }], { outcome: 'approve' });
    expect([records.gates[0].itemId, records.gates[0].flowId]).toEqual([null, 'design-AX-1']);
    show(records);
    expect(screen.getByText('Alpha export')).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.queryByText('Not linked to a feature')).toBeNull();
  });

  it.each([
    ['only a similar code', [{ title: 'Tenth thing', featureCode: 'AX-10' }]],
    ['two items with the code', [{ title: 'First copy', featureCode: 'AX-1' }, { title: 'Second copy', featureCode: 'AX-1' }]],
    ['an item that is only titled like the code', [{ title: 'AX-1' }]],
  ])('names no feature for %s', async (_, items) => {
    show(await designReviewRecords(items, { outcome: 'approve' }));
    expect(screen.getByText('Not linked to a feature')).toBeTruthy();
  });

  it('names no feature when the gate points to an item that is gone, or to an item of another code', async () => {
    const records = await designReviewRecords(
      [{ title: 'Alpha export', featureCode: 'AX-1' }, { title: 'Beta import', featureCode: 'AX-2' }], { outcome: 'approve' });
    const other = records.items.find((item) => item.title === 'Beta import');
    show({ ...records, gates: [{ ...records.gates[0], itemId: other.id }] });
    expect(screen.queryByText('Beta import')).toBeNull();
    expect(screen.queryByText('Alpha export')).toBeNull();
    cleanup();
    show({ ...records, gates: [{ ...records.gates[0], itemId: 'gone' }] });
    expect(screen.queryByText('Alpha export')).toBeNull();
    expect(screen.getByText('A feature no longer on the board')).toBeTruthy();
  });
});
