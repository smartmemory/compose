/**
 * side-by-side-builds.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, C9-G11-7. Builds of different items run at the same time: every one
 * is named with its state and can be stopped, on the desk and on the phone, not only the one that started last.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

let _state;
let answers;
const sent = [];
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: (sel) => (sel ? sel(_state) : _state) }));
vi.mock('../../src/lib/wsFetch.js', async (original) => ({
  ...await original(),
  wsFetch: vi.fn(async (url, options = {}) => {
    if (options.method === 'POST') sent.push([url, JSON.parse(options.body)]);
    const body = Object.entries(answers).find(([path]) => String(url).startsWith(path))?.[1] ?? {};
    return { ok: true, status: 200, json: async () => body };
  }),
}));
vi.mock('../../src/lib/wsReconnect.js', () => ({ createReconnectingWS: () => ({ close() {} }) }));

const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');
const { default: HomeSections } = await import('../../src/components/vision/HomeSections.jsx');
const { default: DashboardView } = await import('../../src/components/vision/DashboardView.jsx');
const { default: LaunchPopover } = await import('../../src/components/cockpit/LaunchPopover.jsx');
const { handleVisionMessage } = await import('../../src/components/vision/visionMessageHandler.js');
const { default: BuildsTab } = await import('../../src/mobile/tabs/BuildsTab.jsx');
const { useActiveBuild } = await import('../../src/mobile/hooks/useActiveBuild.js');

const build = (featureCode, more) => ({ featureCode, status: 'running', currentStepId: 'review', stepNum: 2, totalSteps: 3, steps: [],
  flowId: 'run-' + featureCode, pid: 10, startedAt: '2026-12-26T01:00:00.000Z', ...more });
const NEW = build('SEVEN');
const OLD = build('SIX');
const THIRD = build('FIVE', { status: 'stopping' });

beforeEach(() => {
  sent.length = 0;
  answers = { '/api/build/abort': { ok: true, aborted: true }, '/api/builds': { builds: [] } };
  _state = { activeBuild: NEW, otherBuilds: [OLD, THIRD, NEW, build('GONE', { status: 'interrupted' })], refreshBuilds: vi.fn(),
    gates: [{ id: 'g', flowId: OLD.flowId, status: 'pending' }] };
  window.confirm = () => true;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const rows = () => screen.getAllByTestId('other-build');

describe('the desk', () => {
  it('names every other build at work with its state, and stops the one whose button was pressed', async () => {
    render(<PipelineView activeBuild={NEW} />);
    expect(rows().map((row) => row.dataset.feature)).toEqual(['SIX', 'FIVE']);
    expect(rows()[0].textContent).toMatch(/SIX.*waiting for your approval · step 2\/3/);
    expect(rows()[1].textContent).toMatch(/FIVE.*stopping.*Stop again/);
    fireEvent.click(within(rows()[0]).getByRole('button'));
    await waitFor(() => expect(_state.refreshBuilds).toHaveBeenCalled());
    expect(sent).toEqual([['/api/build/abort', { featureCode: 'SIX', attempt: { flowId: 'run-SIX', pid: 10, startedAt: OLD.startedAt } }]]);
  });

  it('shows them also when no build is shown there', () => {
    _state.activeBuild = null;
    _state.otherBuilds = [OLD];
    render(<PipelineView activeBuild={null} />);
    expect(rows()).toHaveLength(1);
  });

  it('lists them on Home', () => {
    _state.activeBuild = { ...NEW, status: 'complete' };
    render(<HomeSections sections={{ running: { build: null, agents: [] }, recentBuilds: [] }} />);
    expect(within(screen.getByTestId('home-running')).getAllByTestId('other-build')).toHaveLength(2);
  });

  it('Home names every interrupted one with how it goes on, the ones beside the latest too', () => {
    const latest = { ...NEW, status: 'interrupted', mode: 'bug' };
    _state = { ..._state, activeBuild: latest, otherBuilds: [latest, build('GONE', { status: 'interrupted' })] };
    render(<DashboardView items={[{ id: 'x', type: 'feature', status: 'planned' }]} gates={[]} activeBuild={latest} featureCode={null} />);
    expect(screen.getAllByTestId('home-interrupted-row').map((row) => row.textContent)).toEqual(['Fix SEVEN', 'Build GONE']);
    expect(screen.getByTestId('home-interrupted').textContent).toMatch(/choose Resume.*start the build of this feature again/);
    expect(screen.queryByText('No feature in progress.')).toBeNull();
  });

  it('Launch goes on with the interrupted fix that was picked, not only with the latest build', async () => {
    _state = { ..._state, activeBuild: NEW, otherBuilds: ['FIX-1', 'FIX-2'].map((code) => build(code, { status: 'interrupted', mode: 'bug' })) };
    render(<LaunchPopover activeBuild={NEW} onClose={() => {}} unitsApi={{ fetchLaunchables: async () => ({ entries: [], sources: {} }) }} />);
    fireEvent.click(screen.getByTestId('launch-mode-resume'));
    fireEvent.change(screen.getByLabelText(/Resume fix/), { target: { value: 'FIX-2' } });
    fireEvent.click(screen.getByTestId('launch-submit'));
    const go = await screen.findByRole('button', { name: /^(Start|Resume|Launch|Confirm)/ });
    fireEvent.click(go);
    await waitFor(() => expect(sent.find(([url]) => url === '/api/build/start')?.[1]).toMatchObject({ featureCode: 'FIX-2', resume: true, expectedFlowId: 'run-FIX-2' }));
  });

  it('takes the list the service sends', () => {
    const setOtherBuilds = vi.fn();
    handleVisionMessage({ type: 'otherBuilds', builds: [OLD] }, { current: {} }, { setOtherBuilds });
    expect(setOtherBuilds).toHaveBeenCalledWith([OLD]);
  });
});

describe('the phone', () => {
  const tab = (props) => render(<BuildsTab active={NEW} others={[OLD]} loading={false} error={null} {...props} />);
  const cards = () => screen.getAllByTestId('mobile-build-card');

  it('has a card for each, and stops the one whose button was pressed', async () => {
    const abortBuild = vi.fn(async () => ({ ok: true }));
    tab({ abortBuild });
    expect(cards().map((card) => card.dataset.feature)).toEqual(['SEVEN', 'SIX']);
    fireEvent.click(within(cards()[1]).getByRole('button', { name: /Abort/ }));
    await waitFor(() => expect(abortBuild).toHaveBeenCalledWith({ featureCode: 'SIX', attempt: { flowId: 'run-SIX', pid: 10, startedAt: OLD.startedAt } }));
  });

  it('shows the older one when the newer one has ended', () => {
    tab({ active: { ...NEW, status: 'complete' } });
    expect(cards().map((card) => card.dataset.feature)).toEqual(['SIX']);
    expect(screen.queryByTestId('mobile-build-empty')).toBeNull();
  });

  it('keeps the page of a build open on that build when another one starts', () => {
    const view = tab({ active: OLD, others: [] });
    fireEvent.click(cards()[0]);
    view.rerender(<BuildsTab active={NEW} others={[OLD]} loading={false} error={null} />);
    expect(screen.getByTestId('mobile-build-detail').textContent).toMatch(/SIX/);
  });

  it('looks again while only an older build is open, so one killed from outside goes away (C9-G11-4)', async () => {
    vi.useFakeTimers();
    answers['/api/build/state'] = { state: { ...NEW, status: 'complete' }, others: [OLD] };
    const { result } = renderHook(() => useActiveBuild());
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(result.current.others.map((other) => other.featureCode)).toEqual(['SIX']);
    answers['/api/build/state'] = { state: { ...NEW, status: 'complete' }, others: [{ ...OLD, status: 'interrupted' }] };
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(result.current.others).toEqual([]);
  });
});
