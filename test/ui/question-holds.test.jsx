/**
 * COMP-ROOM-PROJECT 007: an owner question says what it holds up, since when, and the recommended choice when one was given.
 * The same line stands in the inbox, the alerts list, Decisions and Fleet; nothing the asker left out is filled in.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the alerts read the vision store, which asks for the open session as it loads
vi.mock('../../src/lib/useUnitIndex.js', () => ({ useUnitIndex: () => ({ data: { units: [{ id: 'PR-HELD-1', lane: 'print', title: 'Print layout', titleSource: 'goal' }], glossary: {} }, error: null }) }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import InboxDrawer from '../../src/components/cockpit/notify/InboxDrawer.jsx';
import NotifyChip from '../../src/components/cockpit/notify/NotifyChip.jsx';
import WaitingOnYou from '../../src/components/first/shared/WaitingOnYou.jsx';
import FleetPanels from '../../src/components/cockpit/FleetPanels.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';

const AGE = 3 * 3600 + 45 * 60;
const AT = new Date(Date.now() - AGE * 1000).toISOString();
const PAPER = { id: 'ASK-PAPER', by: 'print', version: '1.0', text: 'Which paper size first?', age: AGE, asked_at: AT, unit: 'PR-HELD-1', options: [{ value: 'A4', label: 'A4 pages' }, { value: 'Letter', label: 'Letter pages' }], default: 'A4' };
const MARGIN = { id: 'ASK-MARGIN', by: 'print', version: '2.0', text: 'Which margin?', age: 60, options: [{ value: 'n', label: 'Narrow' }, { value: 'w', label: 'Wide' }] };
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const fleet = (queue) => ({
  generated: new Date().toISOString(),
  sources: { sm_status: { value: { sessions: { value: [], error: null }, jobs: { value: [], error: null }, queue: { value: queue, error: null } }, error: null, ts: Date.now(), stale: false } },
});
const nav = { openUnit: vi.fn(), openRoom: vi.fn(), canNavigate: () => true };
const shown = (ui) => render(<NavigationContext.Provider value={nav}>{ui}</NavigationContext.Provider>);

beforeEach(() => {
  wsFetch.mockReset(); resetFleetPoller(); nav.openUnit.mockReset();
  wsFetch.mockImplementation(async (url) => (String(url).startsWith('/api/fleet') ? ok(fleet([PAPER, MARGIN])) : ok({})));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function complete(el) {
  expect(el.textContent).toContain('Holds up Print layout (PR-HELD-1)');
  expect(el.textContent).toContain('waiting 3h 45m');
  expect(el.textContent).toMatch(/since \d{1,2} \w{3}/);
  expect(el.textContent).toContain('Recommended: A4 pages');
}
function bare(el) {
  expect(el.textContent).toContain('What it holds up was not recorded');
  expect(el.textContent).not.toMatch(/Recommended: /);
  expect(el.textContent).toContain('No recommendation was given');
}

describe('007: what a question holds up', () => {
  it('the inbox says it on the closed row, and the held work opens', async () => {
    shown(<InboxDrawer />);
    await act(async () => { window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })); });
    const rows = await screen.findAllByTestId('inbox-row');
    complete(rows.find((r) => r.dataset.id === 'ASK-PAPER'));
    bare(rows.find((r) => r.dataset.id === 'ASK-MARGIN'));
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Print layout (PR-HELD-1)' }));
    expect(nav.openUnit).toHaveBeenCalledWith('PR-HELD-1');
  });

  it('a window opened later: the answered question says who holds the work now', async () => {
    const answered = { v: 1, entries: { 'ask:ASK-PAPER': { action: 'answered', at: new Date().toISOString(), answer: 'OWNER (via cockpit): A4 pages', first: PAPER.text, unit: 'PR-HELD-1' } } };
    const open = async (queue) => {
      resetFleetPoller();
      wsFetch.mockImplementation(async (url) => (String(url).startsWith('/api/fleet') ? ok({ ...fleet(queue), notify: answered }) : ok({})));
      shown(<InboxDrawer />);
      await act(async () => { window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })); });
      fireEvent.click(await screen.findByTestId('inbox-answered-toggle'));
      return screen.getByTestId('inbox-answered-row').textContent;
    };
    expect(await open([{ ...MARGIN, unit: 'PR-HELD-1' }])).toContain('Print layout (PR-HELD-1) still waits on: Which margin?');
    cleanup();
    expect(await open([MARGIN])).toContain('No other question holds up Print layout (PR-HELD-1)');
  });

  it('the alerts list says it', async () => {
    shown(<NotifyChip />);
    fireEvent.click(await screen.findByTestId('notify-chip'));
    const rows = (await screen.findAllByTestId('notify-row')).filter((r) => r.dataset.kind.startsWith('ask'));
    complete(rows.find((r) => r.textContent.includes('paper')));
    bare(rows.find((r) => r.textContent.includes('margin')));
  });

  it('Fleet says it', () => {
    shown(<FleetPanels data={fleet([PAPER, MARGIN])} />);
    const card = screen.getByTestId('fleet-owner');
    const facts = within(card).getAllByTestId('ask-facts');
    complete(facts[0]); bare(facts[1]);
  });

  const waits = (row) => ({ id: row.id, version: row.version, title: row.text, line: { text: row.text, cites: ['ask:' + row.id] }, options: row.options, src: 'owner-queue', effort: null, ...(row.unit ? { unit: row.unit } : {}), ...(row.asked_at ? { asked_at: row.asked_at } : {}), ...(row.default ? { recommended: row.default } : {}) });

  it('Decisions says it, and the question stands there once', () => {
    shown(<WaitingOnYou waiting={[waits(PAPER), waits(MARGIN)]} />);
    const el = screen.getByTestId('ask-ASK-PAPER');
    complete(el); bare(screen.getByTestId('ask-ASK-MARGIN'));
    expect(el.textContent.split('Which paper size first?').length - 1).toBe(1);
  });

  it('after the answer it says whether another question still holds the work', async () => {
    wsFetch.mockImplementation(async (url) => (String(url).includes('owner-answer') ? ok({ reply: 'accepted', id: 'ASK-PAPER', version: '1.0', answer: 'A4 pages' }) : ok({})));
    const other = { ...waits(MARGIN), unit: 'PR-HELD-1' };
    const { rerender } = render(<WaitingOnYou waiting={[waits(PAPER), other]} />);
    fireEvent.click(screen.getByRole('button', { name: 'A4 pages' }));
    await act(async () => { fireEvent.click(screen.getByTestId('ask-confirm-send')); });
    expect(screen.getByTestId('ask-ASK-PAPER').textContent).toContain('Print layout (PR-HELD-1) still waits on: Which margin?');
    rerender(<WaitingOnYou waiting={[waits(PAPER)]} />);
    expect(screen.getByTestId('ask-ASK-PAPER').textContent).toContain('No other question holds up Print layout (PR-HELD-1)');
    expect(screen.queryByTestId('ask-confirm-send')).toBeNull();
    rerender(<WaitingOnYou waiting={[other]} />);
    expect(screen.queryByTestId('ask-ASK-PAPER')).toBeNull();
    expect(screen.getByTestId('decision-receipt').textContent).toContain('still waits on: Which margin?');
    rerender(<WaitingOnYou waiting={[]} blocked />);
    expect(screen.getByTestId('decision-receipt').textContent).toContain('could not be verified');
    expect(screen.getByTestId('decision-receipt').textContent).not.toContain('No other question');
    rerender(<WaitingOnYou waiting={[{ ...waits(PAPER), title: 'Pick again', version: '2.0' }]} />);
    expect(screen.getByTestId('decision-receipt').textContent).toContain('still waits on: Pick again');
    expect(within(screen.getByTestId('ask-ASK-PAPER')).getByRole('button', { name: 'A4 pages' })).toBeTruthy();
  });
});
