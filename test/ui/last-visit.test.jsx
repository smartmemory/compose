/**
 * last-visit.test.jsx — COMP-V2-ACCEPTANCE-FIXES-1 (A02-N1): "landed since your last visit" never skips a landing.
 * The mark goes to the time the shown answer covers, never to now, and each project has its own. Marks are made by
 * visiting, not by writing the storage, so the rows hold whatever the key is called.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => null }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the first line of Day reads the vision store, which asks for the open session as it loads
const ws = vi.hoisted(() => ({ current: null }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ws.current }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import WhatLine from '../../src/components/cockpit/what/WhatLine.jsx';
import ProjectNews from '../../src/components/cockpit/what/ProjectNews.jsx';
import DayView from '../../src/components/ribbon/DayView.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { readBoundary, saveLastVisit, readLastVisit } from '../../src/components/cockpit/what/whatRules.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const down = { ok: false, status: 500, json: async () => ({}), text: async () => 'down' };
const ago = (s) => Date.now() - s * 1000;
const iso = (t) => new Date(t).toISOString();
const project = (root) => ({ workspace: { id: root.split('/').at(-1), root }, loading: false, error: null });
const FLEET = { generated: iso(Date.now()), sources: { sm_status: { value: { sessions: { value: [], error: null }, jobs: { value: [], error: null }, queue: { value: [], error: null } }, error: null, ts: 1, stale: false } } };
const landing = (id, t) => ({ id, lane: 'f', title: id, waiting: null, landedAt: iso(t), deployedAt: null });
const answer = (asOf, units = [], over = {}) => ({ asOf: iso(asOf), units, ...over });

let index; let fleet; let asked;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
  ws.current = project('/w/a'); fleet = async () => ok(FLEET); index = async () => ok(answer(Date.now())); asked = [];
  wsFetch.mockReset();
  wsFetch.mockImplementation(async (url, opts) => {
    const u = String(url);
    if (u.startsWith('/api/fleet')) return fleet();
    if (u.startsWith('/api/units/index')) { asked.push(opts?.headers?.['X-Compose-Visit-After'] ?? null); return index(opts); }
    return ok({});
  });
  global.fetch = vi.fn(async () => ok({}));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const Home = () => <WhatLine onOpenFleet={() => {}} onNavigate={() => {}} />;
const Day = () => <DayView onOpenFleet={() => {}} onNavigate={() => {}} />;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const landed = () => screen.getByTestId('what-count-landed').textContent;
/** The page is loaded, read and closed; returns what the line said. */
async function visit(Page = Home, { until = 'what-line' } = {}) {
  resetFleetPoller(); resetUnitIndex();
  render(<Page />);
  if (until) await screen.findByTestId(until);
  await settle();
  const said = screen.queryByTestId('what-line') ? landed() : null;
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  cleanup();
  return said;
}
const NEVER = 'landed since your last visit: no earlier visit recorded';

describe('no landing is skipped (A02-N1)', () => {
  it('a visit to Projects cannot clear a landing only Day shows', async () => {
    const first = ago(90);
    index = async () => ok(answer(first, [], { projectLanes: ['f'] }));
    await visit(Day);
    const visitProjects = async () => {
      resetUnitIndex();
      const view = render(<ProjectNews />);
      await screen.findByTestId('what-count-landed');
      await settle();
      const text = landed();
      view.unmount();
      return text;
    };
    expect(await visitProjects()).toContain('no earlier visit recorded');
    const both = [landing('INSIDE', ago(40)), { ...landing('OUTSIDE', ago(30)), lane: 'g' }];
    index = async () => ok(answer(Date.now(), both, { projectLanes: ['f'] }));
    expect(await visitProjects()).toBe('1 landed since your last visit');
    expect(readLastVisit('/w/a')).toBe(first);
    expect(await visit(Day)).toBe('2 landed since your last visit');
  });
  for (const [name, Page] of [['Project home', Home], ['Day', Day]]) {
    it(`${name}: a landing the kept answer did not cover is announced by the next answer`, async () => {
      index = async () => ok(answer(ago(90)));
      await visit(Page); // the answer covers up to 90 s ago; the page is closed now
      index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
      expect(await visit(Page)).toBe('1 landed since your last visit');
      index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
      expect(await visit(Page)).toBe('0 landed since your last visit');
    });
  }

  it('Project home: any number of visits on the same kept answer use up nothing', async () => {
    const kept = ago(90);
    index = async () => ok(answer(kept));
    for (let i = 0; i < 3; i++) await visit();
    index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
    expect(await visit()).toBe('1 landed since your last visit');
  });

  it('a landing stamped in the same second as the answer is announced (stamps have whole seconds)', async () => {
    const second = Math.floor(ago(60) / 1000) * 1000;
    index = async () => ok(answer(second + 400));
    await visit();
    index = async () => ok(answer(Date.now(), [landing('NEW', second)]));
    expect(await visit()).toBe('1 landed since your last visit');
  });

  let release = null;
  // Every way the page can be closed without having shown the count.
  for (const [name, broken] of [
    ['the read failed', () => { index = async () => down; }],
    ['the answer is not complete', () => { index = async () => ok(answer(Date.now(), [], { warnings: ['queues/f-units.json: not JSON'] })); }],
    ['the line was still loading', () => { index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))])); fleet = () => new Promise((r) => { release = () => r(ok(FLEET)); }); }],
  ]) {
    it(`a visit where ${name} does not use up the news`, async () => {
      index = async () => ok(answer(ago(90)));
      await visit();
      broken();
      await visit(Home, { until: name.includes('loading') ? 'what-line-skeleton' : 'what-line' });
      await act(async () => { release?.(); });
      fleet = async () => ok(FLEET);
      index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
      expect(await visit()).toBe('1 landed since your last visit');
    });
  }

  it('Day asks for an answer newer than the one it showed last', async () => {
    const kept = ago(90);
    index = async () => ok(answer(kept));
    await visit(Day);
    asked = [];
    index = async (opts) => ok(opts?.headers?.['X-Compose-Visit-After'] ? answer(Date.now(), [landing('NEW', ago(30))]) : answer(kept));
    expect(await visit(Day)).toBe('1 landed since your last visit');
    expect(asked.filter(Boolean).length).toBe(1);
  });

  it('Day on a phone: the summary behind Live work was not seen, so its news stays', async () => {
    window.innerWidth = 390;
    index = async () => ok(answer(ago(90)));
    await visit(Day);
    window.history.pushState({}, '', '/?unit=X'); // opens on Live work
    index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
    await visit(Day);
    window.history.pushState({}, '', '/');
    expect(await visit(Day)).toBe('1 landed since your last visit');
  });
});

describe('each project has its own last visit', () => {
  it('a project never visited says so, and visiting it moves only its own mark', async () => {
    index = async () => ok(answer(ago(90)));
    expect(await visit()).toBe(NEVER);
    ws.current = project('/w/b');
    index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
    expect(await visit()).toBe(NEVER);
    expect(await visit()).toBe('0 landed since your last visit');
    ws.current = project('/w/a');
    expect(await visit()).toBe('1 landed since your last visit');
  });

  it('two folders with the same name are two projects', async () => {
    await visit();
    ws.current = { workspace: { id: 'a', root: '/other/a' }, loading: false, error: null };
    expect(await visit()).toBe(NEVER);
  });

  it('a switch on the open page is the end of one visit and the start of another, and carries no count over', async () => {
    index = async () => ok(answer(ago(90)));
    await visit();
    index = async () => ok(answer(Date.now(), [landing('NEW', ago(30))]));
    resetFleetPoller(); resetUnitIndex();
    const { rerender } = render(<Home />);
    await waitFor(() => expect(landed()).toBe('1 landed since your last visit'));
    ws.current = project('/w/b');
    rerender(<Home />);
    await settle();
    expect(landed()).toBe(NEVER);
    ws.current = project('/w/a');
    rerender(<Home />);
    await settle();
    expect(landed()).toBe('0 landed since your last visit');
  });

  it('until the project is known the line claims no visit and writes none', async () => {
    index = async () => ok(answer(ago(90)));
    await visit();
    const before = JSON.stringify({ ...localStorage });
    ws.current = { workspace: null, loading: true, error: null };
    expect(await visit()).toBe('landed since your last visit: still reading the project');
    ws.current = { workspace: null, loading: false, error: new Error('GET /api/workspace failed: 500') };
    expect(await visit()).toBe('landed since your last visit: the project could not be read');
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });
});

it('a late departure cannot rewind the visit or claim another project’s landing', () => {
  const second = ago(60);
  saveLastVisit('/one/demo', second + 700, localStorage, ['recent']);
  saveLastVisit('/one/demo', second, localStorage, ['older']);
  expect(readLastVisit('/one/demo')).toBe(second + 700);
  expect([...readBoundary('/one/demo', second + 700)]).toEqual(['recent']);
  expect(readBoundary('/two/demo', second + 700).size).toBe(0);
  expect(readBoundary('/one/demo', second).size).toBe(0);
  saveLastVisit('/one/demo', second + 5000, localStorage);
  expect(readBoundary('/one/demo', second + 700).size).toBe(0);
});
