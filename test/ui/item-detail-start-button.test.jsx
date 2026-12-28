import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import GateView from '../../src/components/vision/GateView.jsx';
import { assembleTimeline } from '../../src/components/vision/timelineAssembler.js';

class FakeWS { constructor() {} close() {} set onmessage(_) {} set onerror(_) {} set onclose(_) {} set onopen(_) {} }

const noop = () => {};
const baseProps = {
  items: [], connections: [], gates: [],
  onUpdate: noop, onDelete: noop, onCreateConnection: noop, onDeleteConnection: noop,
  onSelect: noop, onClose: noop, onPressureTest: noop, onResolveGate: noop,
};

function renderPanel(item) {
  return render(<ItemDetailPanel item={item} {...baseProps} />);
}

describe('ItemDetailPanel — Start button gating (#31)', () => {
  beforeEach(() => { globalThis.WebSocket = FakeWS; });

  it('the item names expired and replaced reviews and offers neither for a decision', () => {
    const item = { id: 'closed', title: 'Planning', type: 'feature', status: 'planned' };
    const gate = { itemId: item.id, stepId: 'review_plan', status: 'pending' };
    render(<ItemDetailPanel {...baseProps} item={item} gates={[
      { ...gate, id: 'expired', status: 'expired' },
      { ...gate, id: 'superseded', status: 'superseded' },
      { ...gate, id: 'earlier', supersededBy: 'next' },
    ]} />);
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.getAllByText('Replaced')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it.each([
    ['approve', 'Approved'], ['revise', 'Revised'], ['kill', 'Killed'],
  ])('preserves a person’s %s decision when the step asks again', (outcome, label) => {
    const item = { id: 'reviewed', title: 'Design', type: 'feature', status: 'planned' };
    const decided = { id: 'first', itemId: item.id, stepId: 'review_design', status: 'resolved',
      outcome, resolvedBy: 'human', comment: 'Earlier reasoning', resolvedAt: new Date().toISOString(), supersededBy: 'next' };
    const panel = render(<ItemDetailPanel {...baseProps} item={item} gates={[decided]} />);
    expect(screen.getByText(outcome)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    panel.unmount();
    render(<GateView gates={[decided]} items={[item]} />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText('Earlier reasoning')).toBeTruthy();
    expect(screen.queryByText('Replaced')).toBeNull();
    const event = assembleTimeline([], [decided], item).find(e => e.id === 'gate-resolved-first');
    expect(event).toMatchObject({ title: 'Gate ' + label.toLowerCase(), detail: decided.comment, meta: { outcome } });
  });

  it('the item, review history and timeline distinguish stopping from a human refusal', () => {
    const item = { id: 'stop-item', title: 'Planning', type: 'feature', status: 'planned' };
    const gate = { id: 'stop-review', stepId: 'review_design', itemId: item.id, status: 'resolved', outcome: 'kill',
      resolvedBy: 'system', resolvedAt: new Date().toISOString(), closeReason: 'stopped' };
    const panel = render(<ItemDetailPanel {...baseProps} item={item} gates={[gate]} />);
    expect(screen.getByText('Build stopped')).toBeTruthy();
    expect(screen.queryByText('kill')).toBeNull();
    panel.unmount();
    const human = { ...gate, id: 'human-review', closeReason: undefined, comment: 'The build was stopped before an answer.', resolvedBy: 'human' };
    const system = { ...gate, id: 'rule', closeReason: undefined, comment: 'Change refused by a workflow rule' };
    render(<GateView gates={[gate, human, system]} items={[item]} />);
    expect(screen.getByText('Build stopped')).toBeTruthy();
    expect(screen.getAllByText('Killed')).toHaveLength(2);
    const events = assembleTimeline([], [gate, human], item);
    const later = assembleTimeline([], [{ ...gate, supersededBy: 'next' }], item);
    expect(later.find(e => e.id === 'gate-resolved-stop-review')).toMatchObject({ title: 'Build stopped', severity: 'info' });
    expect(events.find(e => e.id === 'gate-resolved-stop-review')).toMatchObject({ title: 'Build stopped', severity: 'info' });
    expect(events.find(e => e.id === 'gate-resolved-human-review')).toMatchObject({ title: 'Gate killed', severity: 'error' });
  });

  it('shows the Start button for a UI item with no lifecycle', () => {
    renderPanel({ id: 'ui-1', title: 'Idea', type: 'feature', status: 'planned' });
    expect(screen.queryByTestId('item-start-build')).not.toBeNull();
  });

  it.each(['planned', 'in_progress', 'blocked'])('an item with a feature record has its Start button while it is %s (F-11)', (status) => {
    renderPanel({ id: 'ui-2', title: 'Building', type: 'feature', status, lifecycle: { featureCode: 'FOO-1' } });
    expect(screen.queryByTestId('item-start-build')).not.toBeNull();
  });

  it.each(['complete', 'killed', 'superseded', 'parked'])('no Start button on a %s item, with or without a record', (status) => {
    const { unmount } = renderPanel({ id: 'ui-3', title: 'Closed', type: 'feature', status, lifecycle: { featureCode: 'FOO-1' } });
    expect(screen.queryByTestId('item-start-build')).toBeNull();
    unmount();
    renderPanel({ id: 'ui-4', title: 'Closed', type: 'feature', status });
    expect(screen.queryByTestId('item-start-build')).toBeNull();
  });

  it('hides the Start button for question items and killed items', () => {
    const { unmount } = renderPanel({ id: 'q-1', title: 'Q?', type: 'question', status: 'planned' });
    expect(screen.queryByTestId('item-start-build')).toBeNull();
    unmount();
    renderPanel({ id: 'k-1', title: 'Dead', type: 'feature', status: 'killed' });
    expect(screen.queryByTestId('item-start-build')).toBeNull();
  });
});
