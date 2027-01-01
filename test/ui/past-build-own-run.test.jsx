/**
 * A past build opens its own recorded Stratum run, and Back leaves the person on that attempt.
 */
import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import { WorkspaceBuilds } from '../../src/overview/WorkspaceBuilds.jsx';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';

const wsFetch = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/wsFetch.js', async (original) => ({ ...await original(), wsFetch }));

const older = { featureCode: 'FEAT-B', status: 'failed', completedAt: '2026-06-08T01:00:00.000Z', flowId: 'own-flow',
  previousFlowId: 'earlier-flow', failureReason: 'test step failed' };
const newer = { featureCode: 'FEAT-B', status: 'killed', completedAt: '2026-06-09T01:00:00.000Z', flowId: 'newer-flow' };

const navigation = (extra) => ({ openRoom: vi.fn(), rememberRoom: vi.fn(), ...extra });
const within = (nav, node) => <NavigationContext.Provider value={nav}>{node}</NavigationContext.Provider>;
const openDetails = () => screen.getAllByText('Attempt details').forEach(summary => fireEvent.click(summary));
// Past builds shows no run number (past-builds-view.test.jsx), so its control is named without one.
const ownRun = () => document.querySelector('button[data-run="own-flow"]');
const listedRun = () => screen.getByRole('button', { name: 'Open run · own-flow' });

beforeEach(() => { Element.prototype.scrollIntoView = () => {}; sessionStorage.clear(); }); // jsdom has no scrollIntoView
afterEach(() => { cleanup(); resetRoomFocus(); wsFetch.mockReset(); });

describe('Past builds: an attempt and its own run', () => {
  it('opens exactly the recorded run and first saves the attempt to come back to', () => {
    const nav = navigation();
    render(within(nav, <PastBuildsView builds={[older]} />));
    openDetails();
    expect(screen.getByRole('button', { name: 'Open this run' })).toBe(ownRun());
    fireEvent.click(ownRun());
    const focus = { kind: 'attempt', featureCode: 'FEAT-B', completedAt: older.completedAt, flowId: 'own-flow', run: 'own-flow' };
    expect(nav.rememberRoom).toHaveBeenCalledWith('context-origin', focus);
    expect(nav.openRoom.mock.calls).toEqual([['stratum', { kind: 'run', id: 'own-flow' }]]);
    expect(nav.rememberRoom.mock.invocationCallOrder[0]).toBeLessThan(nav.openRoom.mock.invocationCallOrder[0]);
  });

  it('keeps the earlier run as its own link, which also comes back to the attempt', () => {
    const nav = navigation();
    render(within(nav, <PastBuildsView builds={[older]} />));
    openDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Previous run · earlier-flow' }));
    expect(nav.rememberRoom).toHaveBeenCalledWith('context-origin', expect.objectContaining({ flowId: 'own-flow', run: 'earlier-flow' }));
    expect(nav.openRoom.mock.calls).toEqual([['stratum', { kind: 'run', id: 'earlier-flow' }]]);
  });

  it('offers no run for an attempt without a run id, and only text while Stratum is unavailable', () => {
    const { rerender } = render(within(navigation(), <PastBuildsView builds={[{ ...older, flowId: null, previousFlowId: null }]} />));
    openDetails();
    expect(screen.queryByRole('button', { name: /run ·/i })).toBeNull();
    rerender(within(navigation({ canNavigate: () => false }), <PastBuildsView builds={[older]} />));
    openDetails();
    expect(screen.queryByRole('button', { name: 'Open this run' })).toBeNull();
    expect(document.body.textContent).not.toContain('own-flow');
  });

  it('on return opens and focuses the attempt that was left, also after the history is read again', async () => {
    const focus = { kind: 'attempt', featureCode: 'FEAT-B', completedAt: older.completedAt, flowId: 'own-flow', run: 'own-flow' };
    requestRoomFocus('context-origin', focus);
    const nav = navigation();
    const view = (loading) => within(nav, <PastBuildsView builds={[newer, older]} loading={loading} />);
    const { rerender } = render(view(false));
    await waitFor(() => expect(document.activeElement).toBe(ownRun()));
    rerender(view(true));
    rerender(view(false));
    await waitFor(() => expect(document.activeElement).toBe(ownRun()));
    expect(ownRun().closest('details').open).toBe(true);
    expect(document.querySelector('button[data-run="newer-flow"]').closest('details').open).toBe(false);
  });

  it('does not take focus again once the person has moved on', async () => {
    requestRoomFocus('context-origin', { kind: 'attempt', featureCode: 'FEAT-B', completedAt: older.completedAt, flowId: 'own-flow', run: 'own-flow' });
    const view = (loading) => within(navigation(), <PastBuildsView builds={[older]} loading={loading} />);
    const { rerender } = render(view(false));
    await waitFor(() => expect(document.activeElement).toBe(ownRun()));
    fireEvent.pointerDown(screen.getByLabelText('Search build history'));
    rerender(view(true));
    rerender(view(false));
    expect(document.activeElement).not.toBe(ownRun());
    // The attempt itself stays open when the history is read again, as it does after a reload.
    expect(ownRun().closest('details').open).toBe(true);
  });
});

describe('Overview build history: an attempt and its own run', () => {
  const answers = (builds) => wsFetch.mockImplementation(async (path) => ({ ok: true, status: 200,
    json: async () => (path.startsWith('/api/builds') ? { builds, damaged: 0 } : { work: [] }) }));
  const panel = (nav) => within(nav, <React.Activity mode={nav.hidden ? 'hidden' : 'visible'}>
    <WorkspaceBuilds workspace="ws" workspaceId="ws" origin="ws" />
  </React.Activity>);

  it('opens exactly the recorded run, and shows only text where no run can be opened', async () => {
    answers([older, { ...newer, featureCode: 'FEAT-C', flowId: null }]);
    const nav = navigation();
    render(panel(nav));
    fireEvent.click(await screen.findByRole('button', { name: 'Open run · own-flow', hidden: true }));
    expect(nav.openRoom.mock.calls).toEqual([['stratum', { kind: 'run', id: 'own-flow' }]]);
    expect(screen.getByText('No run ID recorded')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /open run/i, hidden: true })).toHaveLength(1);
  });

  it('comes back to the same attempt although a newer build landed meanwhile', async () => {
    answers([older]);
    const nav = navigation();
    const { rerender } = render(panel(nav));
    await screen.findByText('Attempt details');
    openDetails();
    fireEvent.click(listedRun());
    rerender(panel({ ...nav, hidden: true }));
    answers([newer, older]);
    rerender(panel({ ...nav }));
    await screen.findByRole('button', { name: 'Open run · newer-flow', hidden: true });
    await waitFor(() => expect(document.activeElement).toBe(listedRun()));
    expect(listedRun().closest('details').open).toBe(true);
  });
});
