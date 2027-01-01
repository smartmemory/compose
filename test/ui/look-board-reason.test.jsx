/**
 * The Day block panel offers "Show on the Cadence board" only for a row the board really has, and otherwise says why not.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LookPanel } from '../../src/components/cockpit/ops/looks/LookDetail.jsx';
import { beltTarget } from '../../src/components/cockpit/ops/looks/useLookSources.js';

const ITEM = { key: 'forge:END-1', id: 'END-1', name: 'Job ended cleanly', lane: 'forge', date: '2027-01-01', state: 'worked', laneState: 'authoring', since: null, linkState: 'unknown', stamps: [], allStamps: [] };
const panel = (belt, onOpenUnit = vi.fn()) => {
  render(<LookPanel item={ITEM} data={{ offsetMin: 480 }} belt={belt} onClose={() => {}} onOpenUnit={onOpenUnit} />);
  return onOpenUnit;
};
const why = () => screen.getByTestId('unit-record-board-why').textContent;
const button = () => screen.queryByTestId('look-open-board');

describe('Day block panel: the Board row or the reason', () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{"error":"no record here"}', { status: 404 }))));
  afterEach(cleanup);

  it('the board has this lane row: the button opens it, and no reason is shown', () => {
    const open = panel({ status: 'ok', rows: [{ id: 'END-1', lane: 'forge' }] });
    fireEvent.click(button());
    expect(open).toHaveBeenCalledWith({ id: 'END-1', lane: 'forge' });
    expect(screen.queryByTestId('unit-record-board-why')).toBeNull();
  });

  it('the board has the unit only in another lane', () => {
    panel({ status: 'ok', rows: [{ id: 'END-1', lane: 'main' }] });
    expect(button()).toBeNull();
    expect(why()).toBe('on the Cadence board only in lane main, not forge');
  });

  it.each([
    ['no row', { status: 'ok', rows: [] }],
    ['still loading', { status: 'loading' }],
    ['unreadable', { status: 'error', error: 'Cadence was not found on the computer where Compose runs.' }],
  ])('%s: no button, and the reason the board lookup gives', (_name, belt) => {
    panel(belt);
    expect(button()).toBeNull();
    expect(why()).toBe(beltTarget(belt, 'forge', 'END-1').why);
    expect(why().length).toBeGreaterThan(5);
  });
});
