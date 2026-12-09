// COMP-USABILITY-S6-BLOCK-PANEL: the block panel. The join (lookData.js blockLook / blockView), honest since, then the panel
// (drift link sets the Map's filter, Show on Day address) and Day's block= filter.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { buildLookData, blockLook, blockView, blockOfItem, itemsFor, quietFor } from '../../src/components/cockpit/ops/lookData.js';

const OFF = 480; // SGT
const NOW = Date.parse('2026-12-09T17:20:00+08:00');
const INDEX = {
  asOf: '2026-12-09T09:20:00Z',
  units: [
    { id: 'B2-RUN-1', lane: 'main', title: 'Running today', state: 'authoring', dispatchedAt: '2026-12-09T09:00:00+08:00' },
    { id: 'B2-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: '2026-12-09T10:05:00+08:00' },
    { id: 'B2-HELD-1', lane: 'ops', title: 'Held, no start recorded', state: 'held', readyAt: '2026-12-09T15:00:00+08:00' },
    { id: 'B2-OWNER-1', lane: 'main', title: 'Waits on the owner', state: 'author', waiting: 'owner', ownerWaitSince: '2026-12-07T08:00:00+08:00' },
    { id: 'B2-OWNER-2', lane: 'main', title: 'Owner wait, no start', state: 'author', waiting: 'owner' },
    { id: 'B2-QUIET-1', lane: 'main', title: 'Open, untouched', state: 'filed', readyAt: '2026-10-01T10:00:00+08:00' },
    { id: 'B3-RUN-1', lane: 'main', title: 'Other block', state: 'review', dispatchedAt: '2026-12-09T11:00:00+08:00' },
    { id: 'NO-LINK-1', lane: 'main', title: 'No roadmap link', state: 'authoring', dispatchedAt: '2026-12-09T11:00:00+08:00' },
  ],
};
const rec = (id, block) => ({ id: `F-${id}`, level: 'task', via: 'task units', feature: `F-${id}`, featureTitle: 'F', status: 'PLANNED', block, source: null, source_path: null });
const ROADMAP = { status: 'ok', units: Object.fromEntries(['B2-RUN-1', 'B2-LANDED-1', 'B2-HELD-1', 'B2-OWNER-1', 'B2-OWNER-2', 'B2-QUIET-1'].map((id) => [id, rec(id, '2')]).concat([['B3-RUN-1', rec('B3', '3')]])) };
const data = (roadmap = ROADMAP) => buildLookData(INDEX, { roadmap, now: NOW, offsetMin: OFF });
const ids = (rows) => rows.map((r) => r.id);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('blockLook: today\'s units of one block, by roadmap link', () => {
  it('puts each kind in its list: moving, held or stuck, waiting on you', () => {
    const b = blockLook(data(), '2');
    expect(b.status).toBe('ok');
    expect(ids(b.moving)).toEqual(['B2-LANDED-1', 'B2-RUN-1']);
    expect(ids(b.stuck)).toEqual(['B2-HELD-1']);
    expect(ids(b.waiting)).toEqual(['B2-OWNER-1', 'B2-OWNER-2']);
    expect(b.total).toBe(6); // the quiet unit counts in the block, but is not "moving today"
    expect(b.moving.find((r) => r.id === 'B2-LANDED-1').reason).toBe('landed today');
  });
  it('a held unit\'s since is not recorded (null), never today\'s stamp; an owner wait carries its recorded start', () => {
    const b = blockLook(data(), '2');
    const held = b.stuck[0];
    expect(held.since).toBeNull(); // its readyAt stamp is today (15:00) and must not be read as the held start
    expect(held.reason).toMatch(/held \/ land refused \(lane state held\)/);
    expect(b.waiting.find((r) => r.id === 'B2-OWNER-1').since).toBe(Date.parse('2026-12-07T08:00:00+08:00'));
    expect(b.waiting.find((r) => r.id === 'B2-OWNER-2').since).toBeNull();
  });
  it('other blocks and unlinked units stay out; an unknown block is empty, not an error', () => {
    expect(ids(blockLook(data(), '3').moving)).toEqual(['B3-RUN-1']);
    const six = blockLook(data(), '6');
    expect([six.status, six.total, six.moving.length, six.stuck.length, six.waiting.length]).toEqual(['ok', 0, 0, 0, 0]);
    expect(blockOfItem(itemsFor(data(), data().days.at(-1).date).find((i) => i.id === 'NO-LINK-1'))).toBeNull();
  });
  it('an unread roadmap lookup is unknown, never an empty block', () => {
    const b = blockLook(data({ status: 'error', units: {}, error: 'boom' }), '2');
    expect(b.status).toBe('unknown');
    expect(b.error).toBe('boom');
    expect(blockLook(null, '2').status).toBe('loading');
  });
  it('blockView keeps only the block\'s items and quiet units (the rule Day\'s block= uses), null keeps everything', () => {
    const d = data();
    const today = d.days.at(-1).date;
    const v = blockView(d, '2');
    expect([...itemsFor(v, today), ...quietFor(v, today)].map((i) => i.id).sort()).toEqual(['B2-HELD-1', 'B2-LANDED-1', 'B2-OWNER-1', 'B2-OWNER-2', 'B2-QUIET-1', 'B2-RUN-1']);
    expect(blockView(d, null)).toBe(d);
    expect(blockLook(d, '2').total).toBe([...itemsFor(v, today), ...quietFor(v, today)].length);
  });
});
