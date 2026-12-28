// COMP-V2-GAPS-WAVE-3 (A05-N13, B-DV2): a replaced decision leads to the one that took its place, and back.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import DesignSidebar from '../../src/components/vision/DesignSidebar.jsx';
import EarlierDesigns from '../../src/components/vision/EarlierDesigns.jsx';

const question = 'Which columns should the export have?';
const made = (title, more = {}) => ({ question, selectedOption: { id: title[0], title }, comment: null, superseded: false, ...more });
const CHAIN = [
  made('All four columns', { comment: 'all of it is needed', superseded: true, askedAgainAt: 2, replacedBy: 1 }),
  made('Id and amount'),
];
afterEach(cleanup);

const SHOWN = [
  ['the design that is open', (decisions, more) => render(<DesignSidebar decisions={decisions} {...more} />)],
  ['an earlier design', (decisions) => render(<EarlierDesigns renderMessage={() => null} designs={[{ id: 'x', scope: 'product', createdAt: '2026-12-20T10:00:00Z', messages: [], decisions }]} />)],
];

describe.each(SHOWN)('%s', (_, show) => {
  it('goes to the successor and back', () => {
    show(CHAIN);
    fireEvent.click(screen.getByRole('button', { name: 'Replaced by: Id and amount', hidden: true }));
    expect(document.activeElement.textContent).toContain('Took the place of: All four columns');
    fireEvent.click(within(document.activeElement).getByRole('button', { name: 'Took the place of: All four columns', hidden: true }));
    expect(document.activeElement.textContent).toContain('all of it is needed');
  });

  it('says that the successor is unknown when none was recorded', () => {
    const { container } = show([made('All four columns', { superseded: true }), made('Id and amount')]);
    expect(container.textContent).toContain('Which decision followed is unknown.');
    expect(screen.queryByRole('button', { name: /Replaced by|Took the place/, hidden: true })).toBeNull();
  });

  it('does not lead to a place that is not there', () => {
    show([made('All four columns', { superseded: true, replacedBy: 9 })]);
    expect(screen.queryByRole('button', { name: /Replaced by/, hidden: true })).toBeNull();
  });
});

describe('the design that is open', () => {
  it('shows the question and changes a decision only with its button', () => {
    const change = vi.fn();
    render(<DesignSidebar decisions={CHAIN} onReviseDecision={change} />);
    expect(screen.getAllByText(question)).toHaveLength(2);
    fireEvent.click(screen.getByText('Id and amount'));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Change this decision: Id and amount' }));
    expect(change).toHaveBeenCalledWith(1);
    expect(screen.getAllByRole('button', { name: /Change this/ })).toHaveLength(1);
  });

  it('says that the new decision is still open', () => {
    const waiting = [made('All four columns', { superseded: true, askedAgainAt: 2 })];
    const { container, rerender } = render(<DesignSidebar decisions={waiting} />);
    expect(container.textContent).toContain('The new decision is still open.');
    rerender(<DesignSidebar decisions={waiting} sessionComplete />);
    expect(container.textContent).toContain('Which decision followed is unknown.');
  });

  it('can still be followed when the design is finished', () => {
    render(<DesignSidebar decisions={CHAIN} sessionComplete />);
    expect(screen.queryByRole('button', { name: /Change this/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Replaced by: Id and amount' }));
    expect(document.activeElement.textContent).toContain('Id and amount');
  });
});
