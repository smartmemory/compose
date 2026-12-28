/** C9-G12-6: an item that is not in this checkout says so on the list, on its page and on the phone, and has no Start. */
import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import TreeView from '../../src/components/vision/TreeView.jsx';
import ItemCard from '../../src/mobile/components/ItemCard.jsx';
import ItemDetailSheet from '../../src/mobile/components/ItemDetailSheet.jsx';
import { compactStats, computeAttentionQueue } from '../../src/components/vision/attentionQueueState.js';
import { deriveHomeSections } from '../../src/components/vision/homeSectionsState.js';

class FakeWS { close() {} set onmessage(_) {} set onerror(_) {} set onclose(_) {} set onopen(_) {} }
const noop = () => {};
const here = { id: 'one', type: 'feature', title: 'Compare', status: 'in_progress', lifecycle: { featureCode: 'ED-2' }, record: { title: 'Compare' } };
const away = { ...here, notHere: true };
const page = (item) => render(<ItemDetailPanel item={item} items={[]} connections={[]} gates={[]} onUpdate={noop} onDelete={noop} onCreateConnection={noop}
  onDeleteConnection={noop} onSelect={noop} onClose={noop} onPressureTest={noop} onResolveGate={noop} />);

describe('an item that is not in this checkout', () => {
  it('finds a tracker row by the exact title it displays or by its item code', () => {
    const item = { ...here, title: 'ED-2', record: { title: 'Only in the twin project' } };
    render(<TreeView items={[item]} connections={[]} gates={[]} onSelect={noop} />);
    const input = screen.getByLabelText('Search tracker items');
    for (const value of ['no such title', item.record.title, 'ed-2', '']) {
      fireEvent.change(input, { target: { value } });
      expect(!!screen.queryByText(item.record.title)).toBe(value !== 'no such title');
    }
  });

  it('distinguishes an empty tracker from an empty roadmap', () => {
    render(<TreeView items={[]} connections={[]} gates={[]} isEmptyProject onSelect={noop} />);
    expect(screen.getByText('No items in the tracker')).toBeTruthy();
    expect(screen.getByText(/Open Roadmap/)).toBeTruthy();
  });

  beforeEach(() => { globalThis.WebSocket = FakeWS; });

  it('says so on its page, without Start; one that is here has its Start', () => {
    const { unmount } = page(away);
    expect(screen.getByTestId('item-not-here').textContent).toMatch(/ED-2 is not in this checkout.*notes and links are kept/);
    expect(screen.queryByTestId('item-start-build')).toBeNull();
    expect(screen.queryByTestId('item-start-terminal')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/i })).toBeNull();
    unmount();
    page(here);
    expect(screen.queryByTestId('item-not-here')).toBeNull();
    expect(screen.queryByTestId('item-start-build')).not.toBeNull();
  });

  it('says so on the list and on the phone', () => {
    const { unmount } = render(<TreeView items={[away]} connections={[]} gates={[]} onSelect={noop} />);
    expect(screen.getAllByText('not in this checkout')).toHaveLength(1);
    unmount();
    const card = render(<ItemCard item={away} />);
    expect(screen.getByTestId('mobile-item-not-here').textContent).toBe('Not in this checkout');
    card.unmount();
    render(<ItemDetailSheet item={away} onClose={noop} />);
    expect(screen.getByTestId('mobile-item-not-here').textContent).toMatch(/ED-2 is not in this checkout/);
  });

  it('is not counted as work in progress, blocked or waiting for a person', () => {
    expect(compactStats([here, away], []).inProgress).toBe(1);
    expect(compactStats([{ ...away, status: 'blocked' }], []).blocked).toBe(0);
    expect(computeAttentionQueue([{ ...away, status: 'blocked' }, { ...away, id: 'two', type: 'decision' }], [])).toEqual([]);
    expect(deriveHomeSections({ items: [here, { ...away, id: 'two' }] }).inProgress.map((item) => item.id)).toEqual(['one']);
  });
});
