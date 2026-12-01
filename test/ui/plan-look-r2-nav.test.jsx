/**
 * COMP-PLAN-LOOK-1 fix r2: (3) the App's navigation guard opens a home-dir `localfile` link (it fell to `default: false`, so
 * every inbox, roadmap-map and Live work "Roadmap entry" file link rendered as text); (2) a unit jump into the Cadence room
 * carries its lane, and the Board opens that lane's row or says "not on the board", never another lane's row with the same id.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import { requestRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import CadenceView, { cadenceRouteFor } from '../../src/components/cockpit/CadenceView.jsx';
import EntityLink from '../../src/components/shared/EntityLink.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';

// A probe in place of the always-mounted command palette: it reads the App's own navigation value.
vi.mock('../../src/components/vision/shared/CommandPalette.jsx', async () => {
  const { useNavigation } = await import('../../src/lib/navigation.jsx');
  return { default: function NavProbe() { globalThis.__appNav = useNavigation(); return null; } };
});

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); localStorage.clear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete globalThis.__appNav; });

describe('App navigation guard: localfile (part 3)', () => {
  it('a home-dir path can be opened, a non-home path cannot; a localfile EntityLink under the App guard is a button', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }));
    window.history.pushState({}, '', '/');
    const { default: App } = await import('../../src/App.jsx');
    render(<WorkspaceProvider><App /></WorkspaceProvider>);
    await waitFor(() => expect(globalThis.__appNav?.canNavigate).toBeTypeOf('function'));
    const nav = globalThis.__appNav;
    expect(nav.canNavigate('localfile', '~/reg/my/SmartMemory/smart-memory-docs/docs/ROADMAP.md:498')).toBe(true);
    expect(nav.canNavigate('localfile', '/Users/someone/units/X-1/brief.md')).toBe(true);
    expect(nav.canNavigate('localfile', '/etc/passwd')).toBe(false);
    expect(nav.canNavigate('localfile', '~/a/../b')).toBe(false);
    cleanup();
    render(<NavigationContext.Provider value={nav}><EntityLink kind="localfile" id="~/u/X-1/brief.md" label="Roadmap entry X-1" /></NavigationContext.Provider>);
    expect(screen.getByText('Roadmap entry X-1').tagName).toBe('BUTTON');
  }, 30000);
});

const linked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;
const at = new Date().toISOString();
const row = (id, lane, rawState) => ({ id, lane, column: 'ready', rawState, title: `${id} in ${lane}`, priority: 'P1', model: null, since: at, blocker: null, blockers: [], decision: null, dependsOn: [], sha: null });
const client = (units) => ({
  getBelt: vi.fn(async () => ({ generatedAt: at, units, lanes: [...new Set(units.map((u) => u.lane))], landedWindowH: 24, offBelt: 0, readiness: null, errors: [] })),
  getSeats: vi.fn(async () => ({ generatedAt: at, source: 'cadence', seats: [], recommendation: null, unassignedJobs: [], errors: [] })),
  getChains: vi.fn(async () => ({ generatedAt: at, chains: [], errors: [] })),
  getLive: vi.fn(async () => ({ generatedAt: at, lanes: [], errors: [] })),
  getAttention: vi.fn(async () => ({ generatedAt: at, alerts: [], overdue: [], cadenceStatus: 'ok', cadenceTs: at, errors: [], asks: [] })),
  getReview: vi.fn(async () => ({ generatedAt: at, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, reviewMaxH: 24, errors: [] })),
  getDiary: vi.fn(async () => ({ generatedAt: at, scanned: 0, skipped: 0, errors: [], events: [] })),
});

describe('Cadence route keeps the unit lane (part 2)', () => {
  it('a unit target sends its lane as unitLane; a target with no lane sends null (by id, as before)', () => {
    expect(cadenceRouteFor({ kind: 'unit', id: 'U-1', lane: 'main' })).toEqual({ view: 'belt', unit: 'U-1', unitLane: 'main', lane: null });
    expect(cadenceRouteFor({ kind: 'unit', id: 'U-1' }, { view: 'belt', lane: 'ops' })).toEqual({ view: 'belt', unit: 'U-1', unitLane: null, lane: 'ops' });
  });
});

describe.skipIf(!linked)('Cadence Board opens by lane and id (part 2)', () => {
  // The belt lists main's row first, so an id-only Map (last row wins) would have opened the ops row.
  const UNITS = [row('SHARED-1', 'main', 'main-state'), row('SHARED-1', 'ops', 'ops-state')];

  it('the same id in two lanes: the jump opens the named lane\'s row', async () => {
    requestRoomFocus('cadence', { kind: 'unit', id: 'SHARED-1', lane: 'main' });
    render(<CadenceView client={client(UNITS)} />);
    const aside = await screen.findByLabelText('unit SHARED-1');
    expect(aside.textContent).toContain('main-state');
    expect(aside.textContent).not.toContain('ops-state');
    expect(aside.hasAttribute('data-absent')).toBe(false);
  });

  it('a lane with no row in this read: "not on the board", the other lane only as its own link, never opened in its place', async () => {
    requestRoomFocus('cadence', { kind: 'unit', id: 'SHARED-1', lane: 'hub' });
    render(<CadenceView client={client(UNITS)} />);
    const aside = await screen.findByLabelText('unit SHARED-1');
    expect(aside.hasAttribute('data-absent')).toBe(true);
    expect(aside.textContent).toContain('not on the board: this read has no row for SHARED-1 in lane hub');
    expect(aside.textContent).toContain('in lane main');
    expect(aside.textContent).not.toContain('main-state');
  });
});
