// A unit nobody has started is not "moving": Day counts and draws it as not started, on every day it appears.
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { buildLookData, itemsFor, zoneCounts, blockLook } from '../../src/components/cockpit/ops/lookData.js';
import { LiveWork } from '../../src/components/cockpit/ops/LiveWorkView.jsx';

const OFF = 480;
const NOW = Date.parse('2026-12-01T17:20:00+08:00');
const at = (day, hour) => `2026-${day}T${hour}:00:00+08:00`;
const INDEX = {
  asOf: '2026-12-01T09:20:00Z', coverage: {},
  units: [
    { id: 'WAITS-REVIEW', lane: 'main', title: 'Sent for review', state: null, waiting: 'review', dispatchedAt: at('12-01', '09'), authorDoneAt: at('12-01', '10') },
    { id: 'NEW-PLAIN', lane: 'main', title: 'Only ready', state: null, readyAt: at('12-01', '11') },
    { id: 'NEW-QUEUED', lane: 'main', title: 'Queued', state: 'queued', readyAt: at('12-01', '12') },
    { id: 'NEW-BLOCKED', lane: 'main', title: 'Blocked', state: 'blocked', readyAt: at('12-01', '13') },
    { id: 'LATER', lane: 'main', title: 'Started today', state: 'author', readyAt: at('11-30', '09'), dispatchedAt: at('12-01', '08') },
  ],
};
const ROADMAP = { status: 'ok', units: { 'NEW-PLAIN': { id: 'F', level: 'task', feature: 'F', block: '2' } } };
const data = () => buildLookData(INDEX, { roadmap: ROADMAP, now: NOW, offsetMin: OFF });

describe('Day: never-started work', () => {
  afterEach(cleanup);

  it('is counted apart from moving; started and waiting work stays moving', () => {
    expect(zoneCounts(itemsFor(data(), '2026-12-01'))).toEqual({ stuck: 0, moving: 2, landed: 0, unstarted: 3 });
    expect(itemsFor(data(), '2026-11-30').map((i) => [i.id, i.state, i.zone])).toEqual([['LATER', 'unstarted', 'unstarted']]);
    expect(blockLook(data(), '2').moving).toEqual([]);
  });

  it.each(['flow', 'board'])('%s draws it outside the moving column', (look) => {
    render(<LiveWork source={{ data: INDEX, error: null, loading: false, stale: false }} roadmap={ROADMAP} roadmapCodes={[]}
      belt={{ status: 'ok', rows: [] }} now={NOW} reducedMotion settings={{ ui: { liveWork: { look } } }} />);
    const col = (zone) => screen.getByTestId(look === 'flow' ? `flow-zone-${zone}` : `board-col-${zone}`);
    const names = (zone) => [...col(zone).querySelectorAll('[data-testid=look-block]')].map((b) => b.dataset.key.split(':')[1]).sort();
    expect(names('moving')).toEqual(['LATER', 'WAITS-REVIEW']);
    expect(names('unstarted')).toEqual(['NEW-BLOCKED', 'NEW-PLAIN', 'NEW-QUEUED']);
    expect(screen.getByTestId('look-head').textContent).toMatch(/moving 2 · not started 3/);
    fireEvent.click(screen.getByTestId('look-day-2026-11-30'));
    expect(names('unstarted')).toEqual(['LATER']);
    expect(names('moving')).toEqual([]);
  });
});
