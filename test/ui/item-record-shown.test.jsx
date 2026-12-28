/** COMP-V2-GAPS-WAVE-2, B-IT2: title, priority and version of the record stand where the code stood as a title. */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import ItemCard from '../../src/mobile/components/ItemCard.jsx';
import { gateLabel } from '../../src/components/vision/constants.js';
import DashboardView from '../../src/components/vision/DashboardView.jsx';
import ItemDetailSheet from '../../src/mobile/components/ItemDetailSheet.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import { composeGateRows } from '../../src/components/cockpit/notify/gatePublishers.js';
import { roadmapOf } from '../../src/components/cockpit/contextSources.js';

const noop = () => {};
const props = {
  items: [], connections: [], gates: [], onUpdate: noop, onDelete: noop, onCreateConnection: noop, onDeleteConnection: noop,
  onSelect: noop, onClose: noop, onPressureTest: noop, onResolveGate: noop,
};
const held = {
  id: 'i-1', title: 'PR-HELD-1', type: 'feature', status: 'planned', lifecycle: { featureCode: 'PR-HELD-1' },
  record: { title: 'Hold the parcel until the address is checked', priority: 'P1' },
};
const version = { commit: 'a'.repeat(40), uncommitted: false, plan: null, record: 'c'.repeat(64) };
const answer = (status, body) => vi.fn(async (url) => (
  String(url).endsWith('/api/vision/items/i-1')
    ? new Response(JSON.stringify(body), { status })
    : new Response('{}', { status: 404 })));

describe('the title of a work item', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => { globalThis.WebSocket = class { close() {} }; });
  afterEach(() => { globalThis.fetch = realFetch; });

  it('shows the real title, and under it code, priority and version', async () => {
    globalThis.fetch = answer(200, { ...held, version });
    render(<ItemDetailPanel item={held} {...props} />);
    expect(screen.getByTestId('item-detail-title').textContent).toBe(held.record.title);
    await waitFor(() => expect(screen.getByTestId('item-detail-record').textContent)
      .toBe('PR-HELD-1 · priority P1 · version aaaaaaa, record cccccc'));
  });

  it('explains why a tracker item kept by its project files cannot be deleted', async () => {
    globalThis.fetch = answer(200, { ...held, version, keptByFiles: true });
    render(<ItemDetailPanel item={held} {...props} />);
    expect(await screen.findByText(/kept by project files/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.getByText('Kill')).toBeTruthy();
  });

  it('says what is not known and what could not be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(noop);
    globalThis.fetch = answer(500, {});
    render(<ItemDetailPanel item={{ ...held, record: undefined }} {...props} />);
    expect(screen.getByTestId('item-detail-title').textContent).toBe('PR-HELD-1');
    await waitFor(() => expect(screen.getByTestId('item-detail-record').textContent)
      .toBe('priority unknown · version could not be read'));
  });

  it('opening and leaving the title editor saves nothing', () => {
    globalThis.fetch = answer(200, { ...held, version });
    const onUpdate = vi.fn();
    render(<ItemDetailPanel item={held} {...props} onUpdate={onUpdate} />);
    fireEvent.doubleClick(screen.getByTestId('item-detail-title'));
    fireEvent.blur(screen.getByDisplayValue(held.record.title));
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('the phone card and the name of a question use it too', () => {
    render(<ItemCard item={held} />);
    const card = screen.getByTestId('mobile-item-card-i-1').textContent;
    for (const words of [held.record.title, 'PR-HELD-1', 'Priority P1']) expect(card).toContain(words);
    expect(gateLabel({ stepId: 'x' }, held)).toBe(`Gate — ${held.record.title}`);
  });

  it('the phone card shows a description without the marks of its file (C9-G11-9)', () => {
    render(<ItemCard item={{ ...held, id: 'i-9', description: '## Intent\n\nPlan the **tree** rows.\n\n## Notes\n\n- one' }} />);
    expect(document.querySelector('[data-testid="mobile-item-card-i-9"] .m-item-card-desc').textContent).toBe('Intent Plan the tree rows. Notes one');
  });

  it('Project home, the alerts, the context card and the phone sheet name the work, not its code', () => {
    globalThis.fetch = answer(200, { ...held, version });
    render(<DialogProvider><DashboardView items={[held]} gates={[]} featureCode="PR-HELD-1" onResolveGate={noop} /></DialogProvider>);
    expect(screen.getByRole('heading', { name: held.record.title })).toBeTruthy();
    const { container } = render(<ItemDetailSheet item={held} items={[held]} open onClose={noop} />);
    expect((container.ownerDocument.querySelector('.m-sheet-title')).textContent).toBe(held.record.title);
    expect(roadmapOf(held, 'PR-HELD-1').title).toBe(held.record.title);
    const [gate] = composeGateRows([{ id: 'g1', status: 'pending', itemId: 'i-1', stepId: 'review', createdAt: '2026-12-24T10:00:00Z' }], { items: [held], scope: 'ws' });
    expect(gate.title).toBe(`${held.record.title}: review waiting`);
  });
});
