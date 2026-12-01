// COMP-PLAN-LOOK-1: the Live work view. Join rules first (lookData.js, lookParts.js), then the view (toggle, days, links,
// keyboard, states, saved look).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import {
  buildLookData, itemsFor, zoneCounts, currentStep, savedLook, lookPatch, stuckAge, dayKey,
} from '../../src/components/cockpit/ops/lookData.js';
import { landBands, skyBins, stuckSorted } from '../../src/components/cockpit/ops/looks/lookParts.js';
import LiveWorkView from '../../src/components/cockpit/ops/LiveWorkView.jsx';

const OFF = 480; // SGT
const NOW = Date.parse('2026-12-01T17:20:00+08:00');
const INDEX = {
  asOf: '2026-12-01T09:20:00Z',
  units: [
    { id: 'A-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: '2026-12-01T10:05:00+08:00', authorDoneAt: '2026-11-30T22:00:00+08:00' },
    { id: 'COMP-OPEN-1', lane: 'forge', title: 'In review', state: 'review', dispatchedAt: '2026-11-29T09:00:00+08:00' },
    { id: 'B-OWNER-1', lane: 'main', title: null, state: 'author', waiting: 'owner', ownerWaitSince: '2026-12-01T08:00:00+08:00' },
    { id: 'C-OLD-1', lane: 'ops', title: 'Long ago', state: 'landed', landedAt: '2026-10-01T10:00:00+08:00' },
    { id: 'D-FILED-1', lane: 'ops', title: 'Filed only', state: 'filed' },
    { id: 'E-ODD-1', lane: 'hub', title: 'Odd state', state: 'weird', readyAt: '2026-12-01T12:30:00+08:00' },
  ],
  coverage: { main: {}, broken: { error: 'broken: stamp file not found' } },
};
const data = () => buildLookData(INDEX, { roadmapCodes: ['COMP-OPEN-1'], now: NOW, offsetMin: OFF });

describe('lookData join', () => {
  it('builds 7 days ending today, today labelled Today', () => {
    const d = data();
    expect(d.days.map((x) => x.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
    expect(d.days[6].label).toBe('Today');
    expect(d.days[5].label).toBe('Mon 11-30');
  });

  it('one item per unit per touched day; open units are on today; old and never-touched units are not drawn', () => {
    const d = data();
    const today = itemsFor(d, '2026-12-01').map((i) => `${i.id}:${i.state}`).sort();
    expect(today).toEqual(['A-LANDED-1:landed', 'B-OWNER-1:owner', 'COMP-OPEN-1:review', 'E-ODD-1:unknown']);
    expect(itemsFor(d, '2026-11-30').map((i) => `${i.id}:${i.state}`)).toEqual(['A-LANDED-1:worked']);
    expect(itemsFor(d, '2026-11-29').map((i) => `${i.id}:${i.state}`)).toEqual(['COMP-OPEN-1:worked']);
    expect(itemsFor(d, 'week')).toHaveLength(6);
  });

  it('zones and counts follow the states', () => {
    expect(zoneCounts(itemsFor(data(), '2026-12-01'))).toEqual({ stuck: 1, moving: 2, landed: 1 });
  });

  it('every item carries the step-state seam as unknown and a link flag; unlinked is counted, not dropped', () => {
    const d = data();
    const all = itemsFor(d, 'week');
    expect(all.every((i) => i.stepState === 'unknown')).toBe(true);
    expect(all.filter((i) => i.linked).map((i) => i.id)).toEqual(['COMP-OPEN-1', 'COMP-OPEN-1']);
    expect(d.unlinked).toBe(4);
  });

  it('names a lane that failed to read; a null index stays null (loading, not empty)', () => {
    expect(data().warnings).toEqual(['broken: broken: stamp file not found']);
    expect(buildLookData(null)).toBeNull();
  });

  it('current step reads waits before the lane state; an unknown lane state is unknown', () => {
    expect(currentStep({ state: 'author', waiting: 'owner' })).toBe('owner');
    expect(currentStep({ state: 'author', waiting: 'review' })).toBe('review');
    expect(currentStep({ state: 'queue' })).toBe('queued');
    expect(currentStep({ state: 'zzz' })).toBe('unknown');
  });

  it('stuck age counts from the owner wait to now', () => {
    const d = data();
    const b = itemsFor(d, '2026-12-01').find((i) => i.id === 'B-OWNER-1');
    expect(stuckAge(b, d)).toBe(560);
    expect(stuckSorted(itemsFor(d, '2026-12-01'), d)[0].age).toBe(560);
  });

  it('land bands and skyline bins put items at their local hour', () => {
    const today = itemsFor(data(), '2026-12-01');
    expect(landBands(today.filter((i) => i.state === 'landed'), OFF)[1][1].map((i) => i.id)).toEqual(['A-LANDED-1']);
    const bins = skyBins(today, { startDate: '2026-12-01', hours: 24, offsetMin: OFF });
    expect(bins.up[10].map((i) => i.id)).toEqual(['A-LANDED-1']);
    expect(bins.down[12].map((i) => i.id)).toEqual(['E-ODD-1']);
    expect(bins.noTime.map((i) => i.id)).toEqual(['COMP-OPEN-1']); // its last stamp is before today
    expect(dayKey(NOW, OFF)).toBe('2026-12-01');
  });

  it('the saved look is read from ui.liveWork and falls back to flow', () => {
    expect(savedLook({ ui: { liveWork: { look: 'board' } } })).toBe('board');
    expect(savedLook({ ui: { liveWork: { look: 'nope' } } })).toBe('flow');
    expect(savedLook(null)).toBe('flow');
    expect(lookPatch('sky')).toEqual({ ui: { liveWork: { look: 'sky' } } });
  });
});
