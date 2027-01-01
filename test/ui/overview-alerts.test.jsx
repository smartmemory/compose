/**
 * COMP-OVERVIEW-1 (plan section 4, Attention): the Overview's open-alert count is the alert chip's own number, its button
 * opens that same tray, the owner asks inside the total are named, and decisions, held efforts and held steps stay four
 * separate numbers. fetch is faked at the boundary only (the fleet body and Cadence's three reads), the chip is the real
 * one, and the Overview side reads through the real shared useNotifySources loop, the way the FirstScreen host does.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';

vi.mock('../../src/components/vision/useVisionStore.js', () => {
  const s = { activeBuild: null, gates: new Map(), items: new Map(), recentErrors: [], resolveGate: null, iterationStates: new Map() };
  return { useVisionStore: (sel) => (typeof sel === 'function' ? sel(s) : s) };
});

const { default: NotifyChip } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const { resetNotifyPoller, useNotifySources } = await import('../../src/components/cockpit/notify/useNotifySources.js');
const { resetNotifyState } = await import('../../src/components/cockpit/notify/useNotifyState.js');
const { Attention, Efforts } = await import('../../src/overview/Work.jsx');
const { alertLine } = await import('../../src/overview/Alerts.jsx');

const up = (value) => ({ value, error: null });
const Q = {
  sec: { id: 'sec-1', by: 'ops-main', text: 'SECURITY: a token in history', age: 7200, red: true },
  opt: { id: 'ask-opt', by: 'ops-main', text: 'QUESTION: ship it? (a) yes (b) no', age: 900, red: false },
  fyi: { id: 'fyi-1', by: 'ops-main', text: 'FYI: moved the cron', age: 60, red: false },
};
const WALL = { name: 'seat1 5h', state: 'tripped', value: 99, trip: 95 };

function fakeServer({ queue = [], alerts = [], fleetDown = false, attentionDown = false } = {}) {
  const reply = (status, json) => ({ ok: status < 400, status, json: async () => json });
  vi.stubGlobal('fetch', async (url) => {
    const u = String(url);
    if (u === '/api/fleet') {
      if (fleetDown) return reply(500, { error: 'down' });
      return reply(200, { sources: { sm_status: up({ queue: up(queue), sessions: up([]), df: up({ free_gb: 500 }) }) }, generated: new Date().toISOString(), notify: { v: 1, entries: {} } });
    }
    if (u.endsWith('/outage')) return reply(200, { state: 'ok' });
    if (u.endsWith('/attention')) return attentionDown ? reply(500, { error: 'down' }) : reply(200, { alerts });
    if (u.endsWith('/review')) return reply(200, { reviewMaxH: 24, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, errors: [] });
    return reply(404, {});
  });
}

const DATA = {
  decisions: ['ship it?', 'what cap?'],
  efforts: [
    { id: 'E1', state: 'held', pieces: [] },
    { id: 'E2', state: 'moving', pieces: [{ id: 'p1', state: 'held' }, { id: 'p2', state: 'held' }, { id: 'p3', state: 'moving' }] },
  ],
};

/** The FirstScreen host's wiring: the shared read, null while loading, else the chip's own state. */
function LiveAttention({ data = DATA }) {
  const n = useNotifySources();
  return <Attention data={data} filter={() => {}} go={() => {}} alerts={n.loading ? null : n.chip} />;
}

const mount = async (opts) => {
  fakeServer(opts);
  render(<><NotifyChip /><LiveAttention /></>);
  await waitFor(() => expect(screen.getByTestId('overview-alerts').getAttribute('data-state')).not.toBe('loading'));
  return screen.getByTestId('overview-alerts');
};

beforeEach(() => { resetFleetPoller(); resetNotifyPoller(); resetNotifyState(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('COMP-OVERVIEW-1 Attention: the open-alert count', () => {
  it('overlapping asks: the count equals the tray rows, the asks inside it are named, and a click opens that same tray', async () => {
    const button = await mount({ queue: [Q.sec, Q.opt, Q.fyi], alerts: [WALL] });
    expect(screen.queryByTestId('notify-tray')).toBeNull();
    expect(button.textContent).toMatch(/^3 open alerts/);
    expect(screen.getByTestId('overview-alerts-note').textContent).toMatch(/2 of them owner asks, already in decisions/);
    fireEvent.click(button);
    const tray = await screen.findByTestId('notify-tray');
    expect(within(tray).getAllByTestId('notify-row')).toHaveLength(3);
    expect(screen.getByTestId('notify-chip').textContent).toMatch(/3 alerts/);
  });

  it('decisions, held efforts, held steps and alerts are four separate numbers', async () => {
    await mount({ queue: [Q.opt] });
    const box = screen.getByTestId('overview-alerts').parentElement;
    expect(box.textContent).toMatch(/2 awaiting your decision/);
    expect(box.textContent).toMatch(/1 held effort/);
    expect(screen.getByTestId('overview-held-steps').textContent).toBe('2 held steps');
    expect(screen.getByTestId('overview-alerts').textContent).toMatch(/^1 open alert \(all of them owner asks/);
  });

  it('A06 F7: with the records of the efforts unread, held work is unknown and not 0', async () => {
    const { model } = await import('../../src/overview/model.js');
    const down = { ok: false, why: 'file not found' };
    const data = model('w', { asOf: new Date().toISOString(), sources: { ledger: down, waves: down }, waiting: [], efforts: [], edges: [], done: [], parked: [], seats: null }, null);
    render(<Attention data={data} filter={() => {}} go={() => {}} />);
    expect(screen.getByTestId('overview-alerts').parentElement.textContent).toMatch(/Held efforts unknown/);
    expect(screen.getByTestId('overview-held-steps').textContent).toBe('Held steps unknown');
  });

  it('A06 F7: an open question does not hide that the records of the work were not read', async () => {
    const { model } = await import('../../src/overview/model.js');
    const down = { ok: false, why: 'file not found' };
    const ask = { id: 'ask:1', kind: 'ask', name: 'Which paper size?', state: 'you', pieces: [] };
    const data = { ...model('w', { asOf: new Date().toISOString(), sources: { ledger: down, waves: down }, waiting: [], efforts: [], edges: [], done: [], parked: [], seats: null }, null),
      efforts: [ask], asks: [{ effort: 'ask:1' }], areas: null };
    const { container } = render(<Efforts data={data} open={() => {}} filter={() => {}} state="all" />);
    expect(container.querySelector('h2').textContent).toMatch(/^All work\s+unknown$/);
    expect(container.textContent).toMatch(/Current efforts are unknown, their records could not be read/);
    expect(container.textContent).not.toMatch(/No active work|No matching efforts|All work\s*0/);
  });

  it('zero: every source answered with nothing open', async () => {
    const button = await mount({});
    expect(button.getAttribute('data-state')).toBe('all-clear');
    expect(button.textContent).toMatch(/^No open alerts/);
    expect(screen.queryByTestId('overview-alerts-note')).toBeNull();
  });

  it('partial: rows from the sources that answered, and the source that did not is named', async () => {
    const button = await mount({ queue: [Q.opt], attentionDown: true });
    expect(button.getAttribute('data-state')).toBe('alerts');
    expect(button.textContent).toMatch(/^1 open alert/);
    expect(screen.getByTestId('overview-alerts-note').textContent).toMatch(/1 source unavailable/);
  });

  it('an approval whose alert was cleared is named, never "No open alerts"', () => {
    expect(alertLine({ state: 'waiting', waiting: '1 approval waiting', count: 0, asks: 0, unavailable: 0 })).toEqual({ text: '1 approval waiting', tone: 'held' });
  });

  it('unavailable: no rows and a source down reads "Alerts unknown", never "No open alerts"', async () => {
    const button = await mount({ fleetDown: true });
    expect(button.getAttribute('data-state')).toBe('unknown');
    expect(button.textContent).toMatch(/^Alerts unknown/);
    expect(button.textContent).not.toMatch(/No open alerts/);
  });

  it('a click with no chip mounted opens nothing and warns once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Attention data={DATA} filter={() => {}} go={() => {}} alerts={{ state: 'alerts', count: 1, asks: 0, unavailable: 0 }} />);
    fireEvent.click(screen.getByTestId('overview-alerts'));
    expect(warn.mock.calls.filter(([m]) => /no alert tray is mounted/.test(m))).toHaveLength(1);
  });

  it('alertLine: still reading, and every owner ask in the total', () => {
    expect(alertLine(null).text).toBe('Reading alerts…');
    expect(alertLine({ state: 'alerts', count: 2, asks: 2, unavailable: 0 }).note).toBe('all of them owner asks, already in decisions');
    expect(alertLine({ state: 'unknown', count: 0, asks: 0, unavailable: 2 }).note).toBe('2 sources unavailable');
  });
});
