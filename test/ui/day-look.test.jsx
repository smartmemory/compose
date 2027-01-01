/**
 * day-look.test.jsx — COMP-PLAN-LOOK-DAY-1: the Day page's upper panel opens on the Live work look (the same component as
 * Fleet > Ops > Live work); a switch brings back the old lanes timeline whole (range bar, ribbon), remembered per browser;
 * the WHAT line, the meter and the footer stay on both sides; the tray's "Show <lane>" switches to the timeline.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => <div data-testid="live-work-stub">look</div> }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the vision store asks for the open session as it loads
import { wsFetch } from '../../src/lib/wsFetch.js';
import DayView, { UPPER_KEY, EVT } from '../../src/components/ribbon/DayView.jsx';
import { requestRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';

const FIXTURE = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/ribbon/day.json'), 'utf8'));
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });

describe('Day page shows the Live work look (COMP-PLAN-LOOK-DAY-1)', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
    wsFetch.mockReset(); resetFleetPoller();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    wsFetch.mockImplementation(async (url) => ok(String(url).startsWith('/api/ribbon') ? FIXTURE : {}));
    global.fetch = vi.fn(async () => ok({}));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('N1/N14: the look is the default upper panel; the range bar and the strip are not drawn; WHAT, meter and footer stay', async () => {
    render(<DayView onNavigate={() => {}} />);
    expect(await screen.findByTestId('live-work-stub')).toBeTruthy();
    expect(screen.getByTestId('day-upper').contains(screen.getByTestId('day-look'))).toBe(true);
    expect(screen.getByTestId('day-upper-look').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('range-bar')).toBeNull();
    expect(screen.queryByTestId('day-ribbon')).toBeNull();
    for (const id of ['day-what', 'day-meter-box', 'day-footer', 'day-split-handle']) expect(screen.getByTestId(id)).toBeTruthy();
  });

  it('N15: the switch brings back the timeline whole and is remembered; switching back shows the look', async () => {
    const first = render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('day-upper-lanes'));
    expect(await screen.findByTestId('day-ribbon')).toBeTruthy();
    expect(screen.getByTestId('range-bar')).toBeTruthy();
    for (const k of ['6h', 'day', '3d', 'week']) expect(screen.getByTestId(`range-preset-${k}`)).toBeTruthy();
    expect(screen.getByTestId('range-now').textContent).toContain('Live');
    expect(screen.queryByTestId('live-work-stub')).toBeNull();
    expect(localStorage.getItem(UPPER_KEY)).toBe('lanes');
    first.unmount();
    render(<DayView onNavigate={() => {}} />);
    expect(await screen.findByTestId('day-ribbon')).toBeTruthy();
    fireEvent.click(screen.getByTestId('day-upper-look'));
    expect(screen.getByTestId('live-work-stub')).toBeTruthy();
    expect(localStorage.getItem(UPPER_KEY)).toBe('look');
  });

  async function openLanePage() {
    fireEvent.click(await screen.findByTestId('lane-2.0'));
    fireEvent.click(await screen.findByTestId('lane-open-page'));
    expect(screen.getByTestId('lane-page')).toBeTruthy();
  }

  it('C5-A14-1: a view button shows its view, also over an open lane page and when it is the pressed one already', async () => {
    render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('day-upper-lanes'));
    await openLanePage();
    fireEvent.click(screen.getByTestId('day-upper-look'));
    expect(screen.getByTestId('live-work-stub')).toBeTruthy();
    expect(screen.queryByTestId('lane-page')).toBeNull();
    fireEvent.click(screen.getByTestId('day-upper-lanes'));
    await openLanePage();
    fireEvent.click(screen.getByTestId('day-upper-lanes'));
    expect(screen.queryByTestId('lane-page')).toBeNull();
    expect(screen.getByTestId('day-ribbon')).toBeTruthy();
  });

  it('C5-A14-1: a unit chosen in the Overview is not hidden by an open lane page', async () => {
    render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('day-upper-lanes'));
    await openLanePage();
    act(() => { requestRoomFocus('day', { kind: 'unit', id: 'U-1' }); });
    expect(await screen.findByTestId('live-work-stub')).toBeTruthy();
    expect(screen.queryByTestId('lane-page')).toBeNull();
  });

  it('the tray\'s "Show <lane>" switches to the timeline and flashes that lane', async () => {
    render(<DayView onNavigate={() => {}} />);
    await screen.findByTestId('live-work-stub');
    const lane = FIXTURE.lanes.find((l) => !l.idle)?.lane ?? FIXTURE.lanes[0].lane;
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    let taken = false;
    act(() => { taken = !window.dispatchEvent(new CustomEvent(EVT.focus, { detail: { lane }, cancelable: true })); });
    expect(taken).toBe(true);
    expect(await screen.findByTestId('day-ribbon')).toBeTruthy();
    expect(screen.getByTestId('day-upper-lanes').getAttribute('aria-pressed')).toBe('true');
  });
});
