/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C9-G01-2): the header, its panel, the line of Home and the Fleet cards on a fleet reading
 * that is three days old. They name its day and say of nobody that they work now.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'a', root: '/w/a' }, loading: false, error: null }) }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (sel) => { const s = { activeBuild: null, gates: new Map(), items: new Map(), recentErrors: [], iterationStates: new Map() }; return typeof sel === 'function' ? sel(s) : s; },
}));
const { StatusControl } = await import('../../src/components/cockpit/HeaderStatus.jsx');
const { default: WhatLine } = await import('../../src/components/cockpit/what/WhatLine.jsx');
const { default: FleetPanels } = await import('../../src/components/cockpit/FleetPanels.jsx');
const { fleetSpend } = await import('../../src/components/usage/FleetUsage.jsx');
const { default: Freshness } = await import('../../src/components/shared/Freshness.jsx');
const { shortStamp } = await import('../../src/overview/model.js');
const { resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { resetUnitIndex } = await import('../../src/lib/useUnitIndex.js');

const DAYS = 3 * 86_400_000;
const body = (ago) => {
  const at = new Date(Date.now() - ago).toISOString();
  return {
    generated: new Date().toISOString(),
    sources: { sm_status: { value: {
      generated: at,
      sessions: { value: [{ name: 's0', busy: true }, { name: 's1', busy: true }], error: null },
      jobs: { value: [{ id: 'j0', session: 'x', kind: 'author', alive: true, age: 60 }], error: null },
      queue: { value: [], error: null },
      ceiling: { value: { line: 'spend today $10 / $100 (10%)', pct: 10 }, error: null },
      spend: { value: { head: 'last hour $2', rows: [] }, error: null },
    }, error: null, ts: Date.now(), stale: ago > 0 } },
  };
};
let fleet;
const day = () => shortStamp(fleet.sources.sm_status.value.generated);
beforeEach(() => {
  localStorage.clear(); resetFleetPoller(); resetUnitIndex();
  global.fetch = vi.fn(async (url) => {
    const u = String(url);
    const b = u.startsWith('/api/fleet') ? fleet : u.startsWith('/api/units/index') ? { units: [], asOf: new Date().toISOString() } : {};
    return { ok: true, status: 200, json: async () => b, text: async () => '' };
  });
});
afterEach(() => { cleanup(); resetFleetPoller(); resetUnitIndex(); vi.restoreAllMocks(); });

describe('a fleet reading of three days ago', () => {
  beforeEach(() => { fleet = body(DAYS); });

  it('the header says that the reading is old, its panel from when', async () => {
    render(<StatusControl />);
    await waitFor(() => expect(screen.getByTestId('header-status-summary').textContent).toBe('· fleet reading old'));
    fireEvent.click(screen.getByTestId('header-status'));
    expect(screen.getByTestId('header-agent-fleet').textContent).toBe('Fleet: old reading · ' + day());
    const time = screen.getByTestId('status-fleet-time').textContent;
    expect(time).toContain('Old reading');
    expect(time).toContain(new Date(fleet.sources.sm_status.value.generated).toLocaleString());
    expect(screen.getByTestId('header-status-panel').textContent).not.toMatch(/busy|\d+ jobs?/);
  });

  it('Home counts nobody as working and dates its line', async () => {
    render(<WhatLine />);
    await screen.findByTestId('what-line');
    const working = screen.getByTestId('what-count-working');
    expect(working.textContent).toBe('working: the fleet reading is old (' + day() + ')');
    expect(screen.getByTestId('what-asof').textContent).toBe('as of ' + day());
    expect(screen.getByTestId('what-state').textContent).not.toContain('Working');
  });

  it('the money of Day, Home and Usage names the day it was read', () => {
    const { ceiling, spend } = fleetSpend(fleet);
    expect(ceiling.text).toBe('spend today $10 / $100 (10%) · old reading: ' + day());
    expect(spend.text).toBe('last hour $2 · old reading: ' + day());
  });

  for (const variant of ['desktop', 'mobile']) {
    it('the Fleet cards (' + variant + ') show the time of the reading and no row as busy now', () => {
      const { container } = render(<FleetPanels data={fleet} variant={variant} />);
      for (const id of ['fleet-sessions', 'fleet-jobs']) {
        const fresh = container.querySelector(`[data-testid="${id}"] [data-testid="freshness"]`);
        expect(fresh.textContent).toBe('stale: ' + day());
      }
      expect(container.querySelector('[title="busy"]')).toBe(null);
      expect(container.innerHTML).not.toContain('--success');
    });
  }
});

describe('a fleet reading of now', () => {
  beforeEach(() => { fleet = body(0); });
  it('reads as before', async () => {
    render(<><StatusControl /><WhatLine /></>);
    await waitFor(() => expect(screen.getByTestId('header-status-summary').textContent).toBe('· 2 busy'));
    expect((await screen.findByTestId('what-count-working')).textContent).toBe('3 working');
    expect(screen.getByTestId('what-asof').textContent).toMatch(/^as of \d\d:\d\d$/);
  });
  it('the money stands without a day', () => {
    expect(fleetSpend(fleet).ceiling.text).toBe('spend today $10 / $100 (10%)');
    expect(fleetSpend(fleet).spend.text).toBe('last hour $2');
  });
  it('minutes stay minutes', () => {
    render(<Freshness ts={Date.now() - 23 * 60_000} />);
    expect(screen.getByTestId('freshness').textContent).toBe('stale: 23 min old');
  });
});
