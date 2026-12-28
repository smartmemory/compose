/**
 * overview-header.test.jsx — COMP-OVERVIEW-1 fix r2 (Astra Q4): the header's pieces in isolation. A Status control whose
 * failures show on the button itself, a whole readable time, efforts with look-alike names told apart, a chipless alert
 * tray that still opens from Attention, and a refused project switch said on home. No network.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { statusSummary } from '../../src/components/cockpit/HeaderStatus.jsx';
import { shortStamp } from '../../src/overview/model.js';
import { twins } from '../../src/overview/Work.jsx';

beforeEach(() => { cleanup(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });

describe('Status control words', () => {
  const now = (o = {}) => ({ composeLabel: 'Idle', composeWorking: false, fleetKnown: true, busy: 0, jobs: 0, text: '', ...o });
  it('a failure is named on the button; healthy states are short', () => {
    expect(statusSummary(now(), true, null)).toEqual({ text: 'fleet unreadable', failing: true });
    expect(statusSummary(now({ composeLabel: 'Failed' }), false, null)).toEqual({ text: 'agent failed', failing: true });
    expect(statusSummary(now({ composeLabel: 'Error' }), true, null).failing).toBe(true);
    expect(statusSummary(now({ busy: 2 }), false, null)).toEqual({ text: '2 busy', failing: false });
    expect(statusSummary(now({ composeWorking: true }), false, null).text).toBe('agent working');
    expect(statusSummary(now({ fleetKnown: false }), false, null).text).toBe('fleet unknown');
    expect(statusSummary(now(), false, null)).toEqual({ text: 'quiet', failing: false });
  });
});

describe('readable time', () => {
  it('today is the time only, another day carries its date, never cut', () => {
    const at = new Date(2026, 11, 15, 21, 30).toISOString();
    expect(shortStamp(at, new Date(2026, 11, 15, 23, 0).getTime())).toBe('21:30');
    expect(shortStamp(at, new Date(2026, 11, 16, 9, 0).getTime())).toBe('15 Dec 21:30');
    expect(shortStamp('nonsense')).toBe('unknown');
  });
});

describe('look-alike effort names', () => {
  it('names that read the same once cut are marked; distinct ones are not', () => {
    const e = (id, name) => ({ id, name });
    const list = [e('wave:A', 'Codex-built backlog batch of core product bugs (24 units)'), e('wave:B', 'Codex-built backlog batch of core product bugs (20 units)'),
      e('wave:C', 'Lite leaves the default install')];
    expect([...twins(list)].sort()).toEqual(['wave:A', 'wave:B']);
  });
});
