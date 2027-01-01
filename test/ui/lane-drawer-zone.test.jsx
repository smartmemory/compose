/**
 * lane-drawer-zone.test.jsx — COMP-V2-ACCEPTANCE-FIXES-1 (A08-F5): the feed stamps its times in UTC ("...Z"); every Day view
 * says them on this computer's clock. One row per case: a zone east and one west of UTC, by day and just after midnight.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/cockpit/useCadenceUiAvailable.js', () => ({ default: () => false, useCadenceUiAvailability: () => 'no' }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the vision store asks for the open session as it loads
import { wsFetch } from '../../src/lib/wsFetch.js';
import DayView from '../../src/components/ribbon/DayView.jsx';
import { daySources } from '../../src/components/ribbon/daySources.js';
import { phoneLines } from '../../src/components/ribbon/now/nowLists.js';
import { PRESETS } from '../../src/components/ribbon/rangeLogic.js';
import { useRibbonFeed } from '../../src/components/ribbon/useRibbonFeed.js';

const FIXTURE = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/ribbon/day.json'), 'utf8'));
const LANE = FIXTURE.lanes.find((l) => l.lane === '2.0');
const utc = (ms) => new Date(ms).toISOString();
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const HOUR = 3_600_000;

/** The feed as the server sends it: every stamp in UTC. The unit started 12 minutes, the estimate lands 2 hours from now. */
const feedAt = (now, extra = {}) => ({
  ...FIXTURE, now: utc(now), asOf: utc(now), bands: [], pins: [], history: undefined, notRecorded: undefined, sourceErrors: {},
  lanes: [{ ...LANE, spans: [], marks: [], next: [], current: { ...LANE.current, since: utc(now - 12 * 60_000) }, eta: { p50: utc(now + 2 * HOUR), p80: utc(now + 3 * HOUR), asOf: utc(now) } }],
  ...extra,
});

// [name, zone, the instant, NOW's words, the estimate's words, the clock now]
const CASES = [
  ['east of UTC, by day', 'Asia/Singapore', '2026-12-24T04:17:00Z', 'since today 12:05', '14:17', '12:17'],
  ['west of UTC, by day', 'America/Los_Angeles', '2026-12-24T20:17:00Z', 'since today 12:05', '14:17', '12:17'],
  ['east of UTC, over midnight', 'Asia/Singapore', '2026-12-23T16:05:00Z', 'since yesterday 23:53', '02:05', '00:05'],
  ['west of UTC, over midnight', 'America/Los_Angeles', '2026-12-24T08:05:00Z', 'since yesterday 23:53', '02:05', '00:05'],
];

describe('the Day views read the feed on this computer\'s clock (A08-F5)', () => {
  const zone = process.env.TZ;
  beforeEach(() => {
    localStorage.clear(); localStorage.setItem('compose:dayUpper', 'lanes'); sessionStorage.clear(); window.history.pushState({}, '', '/');
    wsFetch.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  });
  const setClock = (tz, iso) => {
    process.env.TZ = tz;
    const now = Date.parse(iso);
    vi.useFakeTimers({ toFake: ['Date'], now });
    return now;
  };

  it.each(CASES)('%s: the lane drawer and the lane page', async (_name, tz, iso, since, eta, clockNow) => {
    const now = setClock(tz, iso);
    wsFetch.mockImplementation(async (url) => (String(url).startsWith('/api/ribbon') ? ok(feedAt(now)) : ok({})));
    vi.stubGlobal('fetch', vi.fn(async () => ok({})));
    render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('lane-2.0'));
    expect((await screen.findByTestId('drawer-now')).textContent).toContain(since);
    expect(screen.getByTestId('drawer-landing').textContent).toContain(`p50 ${eta}`);
    expect(screen.getByTestId('drawer-landing').textContent).toContain(`as of today ${clockNow}`);
    fireEvent.click(screen.getByTestId('lane-open-page'));
    expect(screen.getByTestId('lane-page').textContent).toContain('yesterday 18:00 to tomorrow 06:00');
  });

  it.each(CASES)('%s: the phone\'s estimate and the "not read since" line', async (_name, tz, iso, _since, eta, clockNow) => {
    const now = setClock(tz, iso);
    wsFetch.mockImplementation(async () => ok(feedAt(now, { sourceErrors: { seats: 'down' } })));
    const win = PRESETS.day(now);
    const { result } = renderHook(() => useRibbonFeed(win));
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(phoneLines(result.current.data, null, now)[0].text).toContain(`ETA ${eta}`);
    const { missing } = daySources({ feed: { ...result.current, sourceGood: { seats: now } }, nowFeed: null });
    expect(missing[0].text).toContain(`not read since ${clockNow}`);
  });
});
