/**
 * E-12: the exact run and step opens from Work, and the unit opens from the run in Stratum, each with a way back to where the
 * person was; the run says when it was read. On the real App and the real Stratum page; `fetch` and Stratum's own answers are
 * given at the boundary.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';

const { client } = vi.hoisted(() => ({ client: {} }));
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
vi.mock('../../src/lib/clients/stratum.js', () => ({ createStratumDataClient: () => client }));

const { default: App } = await import('../../src/App.jsx');
const { resetPaneMemory } = await import('../../src/components/cockpit/PaneSwitcher.jsx');
const { resetRoomFocus } = await import('../../src/components/cockpit/roomFocus.js');

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const at = '2026-12-24T08:00:00Z';
const step = (id, unit) => ({ id, kind: 'do', do: `BUILD unit=${unit} brief=units/${unit}/brief.md` });
const RUN = {
  id: 'run-1', flowName: 'wave', status: 'succeeded', displayStatus: 'succeeded', project: null, stepCount: 3, completedSteps: 3, currentStepId: null,
  round: 0, maxRounds: null, startedAt: at, updatedAt: at, spent: {}, waitingGates: 0, events: [],
  steps: [step('build_core', 'CORE-1'), step('build_service', 'SVC-1'), { id: 'tidy', kind: 'do', do: 'tidy up' }],
  stepStates: Object.fromEntries(['build_core', 'build_service', 'tidy'].map((id) => [id, { status: 'succeeded', attempts: [{ attempt: 1, at }] }])),
};
const EFFORTS = {
  asOf: '2026-12-24T09:00:00Z', sources: {}, waiting: [], edges: [], areas: [], links: [],
  efforts: [{ id: 'W-1', kind: 'wave', name: 'Service wave', state: 'done', updatedAt: at, pieces: [
    { id: 'W-1#build_service', name: 'Build the service', state: 'done', line: { text: 'done', cites: [] }, today: { unit: 'SVC-1' }, recorded: { run: 'run-1', step: 'build_service', number: 1, at } },
  ] }],
};
const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const RECORD = {
  id: 'SVC-1', lane: 'main', step: 'landed', stampRow: true, why: { text: 'landed', since: null, source: 'stamps' }, waitsOn: [],
  verdicts: { review: none, report: none, verdict: none }, events: [], job: null, jobCount: 0, files: [], sources: { stamps: 'ok' },
  wave: { wave: 'W-1', step: 'build_service', after: [], run: 'run-1' },
};

const q = () => new URLSearchParams(window.location.search);
const goBack = async () => { await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 50)); }); };
const pressed = (name, el) => within(el).findByRole('button', { name });
const click = async (el) => { await act(async () => {}); fireEvent.click(el); };
const runPage = async () => { const el = await screen.findByTestId('stratum-view'); await within(el).findByTestId('run-actions'); return el; };
const open = (search) => { window.history.replaceState(null, '', '/' + search); render(<App />); };

describe.skipIf(!linked)('E-12: a unit and its run open each other', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); resetPaneMemory(); resetRoomFocus();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.assign(client, {
      listRuns: vi.fn(async () => [RUN]), getRun: vi.fn(async (id) => (id === RUN.id ? RUN : null)), listGates: vi.fn(async () => []),
      resolveGate: vi.fn(), builds: vi.fn(async () => []),
    });
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      const body = u.includes('/api/stratum-ui/available') ? { available: true } : u.includes('/api/efforts') ? EFFORTS
        : u.includes('/api/units/SVC-1/record') ? RECORD : u.includes('/api/workspace') ? { id: 'ws-a', root: '/w/ws-a' } : {};
      return { ok: true, status: 200, json: async () => body, text: async () => '' };
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

  it('Work step to its run, from there to the unit, and Back the same way to the open step', async () => {
    open('?view=first&page=work');
    await click(await screen.findByRole('button', { name: /Service wave/ }));
    await click(await pressed(/Build the service/, await screen.findByTestId('overview-drawer')));
    await click(await pressed('Open this step in Stratum', screen.getByTestId('overview-drawer')));

    let room = await runPage();
    expect(q().get('view')).toBe('stratum');
    expect(client.getRun.mock.calls.at(-1)[0]).toBe('run-1');
    const units = within(room).getByTestId('run-units');
    expect(within(units).getAllByRole('button').map((b) => b.textContent)).toEqual(['CORE-1', 'SVC-1']); // a step that builds no unit has no link
    expect(units.querySelector('[data-current]').textContent).toContain('SVC-1'); // the step that was opened
    expect(within(room).getByTestId('run-read-at').textContent).toMatch(/^Read at \d\d:\d\d:\d\d$/);

    await click(within(units).getByRole('button', { name: 'SVC-1' }));
    expect((await screen.findByTestId('unit-record-panel')).dataset.unit).toBe('SVC-1');
    expect(q().get('view')).toBe('stratum');
    await goBack();
    await waitFor(() => expect(screen.queryByTestId('unit-record-panel')).toBeNull());
    room = await runPage();
    expect(room.querySelector('[data-current]').textContent).toContain('SVC-1');

    await goBack();
    expect([q().get('view'), q().get('page')]).toEqual(['first', 'work']);
    expect(await pressed('Open this step in Stratum', await screen.findByTestId('overview-drawer'))).toBeTruthy();
  }, 30000);

  it("a unit's record opens its run at its step, and Back returns to the record", async () => {
    open('?view=build-history&unit=SVC-1');
    await click(await pressed('Open its step in Stratum', await screen.findByTestId('unit-record-panel')));
    const room = await runPage();
    expect(q().get('unit')).toBeNull();
    expect(room.querySelector('[data-current]').textContent).toContain('SVC-1');
    await goBack();
    expect((await screen.findByTestId('unit-record-panel')).dataset.unit).toBe('SVC-1');
    expect(q().get('view')).toBe('build-history');
  }, 30000);
});
