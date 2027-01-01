import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';

// Nothing serves this page: no request and no socket may reach a Compose that happens to run on this machine.
vi.stubGlobal('WebSocket', class IdleSocket { readyState = 0; send() {} close() {} });
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })));

const { default: ItemDetailPanel } = await import('../../src/components/vision/ItemDetailPanel.jsx');

const noop = () => {};
const show = ({ items, gates }, title) => render(<ItemDetailPanel item={items.find((i) => i.title === title)} items={items}
  connections={[]} gates={gates} onUpdate={noop} onDelete={noop} onCreateConnection={noop} onDeleteConnection={noop}
  onSelect={noop} onClose={noop} onPressureTest={noop} onResolveGate={noop} />);
const filed = [{ title: 'Alpha export', featureCode: 'AX-1' }, { title: 'Tenth thing', featureCode: 'AX-10' }];
const pending = () => screen.queryByText('Pending:', { exact: false });
const approve = () => screen.queryByRole('button', { name: 'Approve' });

describe('Item panel: a design review opened before its feature had an item', () => {
  afterEach(cleanup);

  it('shows it as waiting on the item its link names', async () => {
    const records = await designReviewRecords(filed);
    expect(records.gates[0].itemId).toBeNull();
    show(records, 'Alpha export');
    expect(pending()).toBeTruthy();
    expect(approve()).toBeTruthy();
  });

  it('keeps it off a similar code and off both of two items with the code', async () => {
    show(await designReviewRecords(filed), 'Tenth thing');
    expect(pending()).toBeNull();
    cleanup();
    const twice = await designReviewRecords(
      [{ title: 'First copy', featureCode: 'AX-1' }, { title: 'Second copy', featureCode: 'AX-1' }]);
    show(twice, 'First copy');
    expect(pending()).toBeNull();
  });

  it('lists a decided one by its outcome, never as waiting', async () => {
    show(await designReviewRecords(filed, { outcome: 'approve' }), 'Alpha export');
    expect(screen.getByText('approve')).toBeTruthy();
    expect(pending()).toBeNull();
    expect(approve()).toBeNull();
  });
});
