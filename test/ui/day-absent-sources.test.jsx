/**
 * day-absent-sources.test.jsx — A01-X3: Day on a computer that never had our operations tools says nothing about them. The same
 * page still names a source that is set up and missing.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => null }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
import { wsFetch } from '../../src/lib/wsFetch.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const at = new Date().toISOString();
const missing = (file, absent) => ({ value: null, error: `reader missing: ${file}`, ts: Date.now(), stale: false, ...(absent ? { absent: true } : {}) });

/** Day with every operations source missing; `absent`: nobody ever set them up. */
async function day(absent) {
  vi.resetModules(); // the fleet and index polls keep their last answer
  const answers = {
    '/api/fleet': { generated: at, sources: { stratum: { value: { jobs: [] }, error: null, ts: Date.now() }, sm_status: missing('sm_status.py', absent), cadence: missing('snapshot.json', absent) } },
    '/api/units/index': { asOf: at, units: [], lanes: [], warnings: [] },
    '/api/usage/seats': { v: 1, generated_at: at, seats: missing('usage_watch.py', absent) },
    '/api/usage/credit': { v: 1, generated_at: at, credit: missing('api_credit.py', absent) },
    '/api/usage/hourly': { v: 1, generated_at: at, hourly: missing('spend_attr.py', absent) },
    '/api/ribbon': { v: 1, lanes: [], owner: { open: [] }, sourceErrors: {}, asOf: at },
  };
  const { wsFetch: fetcher } = await import('../../src/lib/wsFetch.js');
  fetcher.mockImplementation(async (url) => ok(answers[String(url).split('?')[0]] ?? {}));
  const { default: DayView } = await import('../../src/components/ribbon/DayView.jsx');
  const { StatusControl } = await import('../../src/components/cockpit/HeaderStatus.jsx');
  render(<><StatusControl /><DayView onNavigate={() => {}} /></>);
  await screen.findByTestId('what-line', {}, { timeout: 10000 });
  await waitFor(() => expect(screen.queryByTestId('cost-meter-skeleton')).toBeNull());
  await waitFor(() => expect(screen.queryByTestId('day-skeleton')).toBeNull());
  return document.body.textContent;
}

describe('Day without the operations tools (A01-X3)', () => {
  beforeEach(() => {
    localStorage.clear(); localStorage.setItem('compose:dayUpper', 'lanes'); sessionStorage.clear();
    wsFetch.mockReset();
    global.fetch = vi.fn(async () => ok({}));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('never set up: no word about them, no empty meter, no question about our own release', async () => {
    const text = await day(true);
    expect(text).not.toMatch(/not found|fleet unknown|Seat usage|2\.0/);
    expect(screen.queryByTestId('cost-meter')).toBeNull();
    expect(screen.getByTestId('what-count-working').textContent).toBe('0 working');
  }, 60000);

  it('set up and missing: named as before', async () => {
    const text = await day(false);
    for (const words of ['Seat usage: not found', 'fleet not found', 'How far is 2.0 from flipping?']) expect(text).toContain(words);
  }, 60000);
});
