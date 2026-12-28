/** What the pages about builds say while a build runs, when it ends, and when it is stopped (A09-K1, K3, K4, K6; A15 E-18). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import PipelineView from '../../src/components/vision/PipelineView.jsx';
import { useHistoryAfterBuild } from '../../src/hooks/useHistoryAfterBuild.js';
import BuildsTab from '../../src/mobile/tabs/BuildsTab.jsx';

const running = { featureCode: 'BUG-SUM-2', mode: 'bug', status: 'running', flowId: 'flow-1', pid: 41, startedAt: '2026-12-25T08:00:00Z',
  currentStepId: 'test', steps: [{ id: 'reproduce', status: 'done' }, { id: 'fix', status: 'done' }] };
const attempt = { flowId: 'flow-1', pid: 41, startedAt: '2026-12-25T08:00:00Z' };
let asked;
let answer;

beforeEach(() => {
  asked = [];
  answer = { status: 200, body: { ok: true } };
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    if (String(url).includes('/api/build/abort')) {
      asked.push(JSON.parse(opts.body));
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }
    return new Response('{"builds":[],"starts":[]}', { status: 200 });
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the end of a build', () => {
  function Reader({ build, history, read }) { useHistoryAfterBuild(build, history, read); return null; }

  it('reads the history again until the ended build is in it', async () => {
    vi.useFakeTimers();
    const read = vi.fn();
    const view = render(<Reader build={running} history={[]} read={read} />);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(read).not.toHaveBeenCalled();
    view.rerender(<Reader build={{ ...running, status: 'failed' }} history={[]} read={read} />);
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(read).toHaveBeenCalledTimes(2);
    view.rerender(<Reader build={{ ...running, status: 'failed' }} history={[{ flowId: 'flow-1', status: 'failed' }]} read={read} />);
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('also when its record is gone at once, and stops asking after a while', async () => {
    vi.useFakeTimers();
    const read = vi.fn();
    const view = render(<Reader build={running} history={[]} read={read} />);
    view.rerender(<Reader build={null} history={[]} read={read} />);
    await act(async () => { vi.advanceTimersByTime(600_000); });
    expect(read).toHaveBeenCalledTimes(4);
  });
});

describe('Live build', () => {
  const page = (build) => render(<DialogProvider><PipelineView activeBuild={build} onSelectStep={() => {}} /></DialogProvider>);

  it('shows a bug fix in its own steps, not in those of a feature', () => {
    const { container } = page(running);
    for (const step of ['reproduce', 'fix', 'test']) expect(screen.getAllByText(step).length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(/PRD|Blueprint|\/24|\?/);
  });

  it('keeps the steps of a feature build', () => {
    const { container } = page({ ...running, mode: 'feature', currentStepId: 'plan', steps: [] });
    expect(container.textContent).toMatch(/Blueprint/);
    expect(container.textContent).not.toMatch(/\?/);
  });

  it('stops a running build after a question that names it', async () => {
    page(running);
    fireEvent.click(screen.getByRole('button', { name: 'Stop build' }));
    expect(await screen.findByText('Stop the build of BUG-SUM-2?')).toBeTruthy();
    expect(asked).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(asked).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Stop build' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Stop the build' })); });
    expect(asked).toEqual([{ featureCode: 'BUG-SUM-2', attempt }]);
  });

  it('tells a browser that is not paired how to pair, and says what else went wrong', async () => {
    answer = { status: 401, body: { error: 'Unauthorized' } };
    page(running);
    fireEvent.click(screen.getByRole('button', { name: 'Stop build' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Stop the build' })); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/not paired/);
    expect(screen.getByRole('link', { name: 'Pair this browser' }).getAttribute('href')).toMatch(/^\/m\/pair/);
    expect(document.body.textContent).not.toMatch(/Unauthorized/);
    answer = { status: 409, body: { ok: false, reason: 'driver_still_running', message: 'Its program is still running.' } };
    fireEvent.click(screen.getByRole('button', { name: 'Stop build' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Stop the build' })); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Its program is still running/);
  });

  it('offers no stop for a build that has ended', () => {
    page({ ...running, status: 'failed' });
    expect(screen.queryByRole('button', { name: 'Stop build' })).toBeNull();
  });
});

describe('the phone', () => {
  const press = async (id = 'mobile-build-abort') => {
    fireEvent.click(screen.getByTestId(id));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Stop the build' })); });
  };
  const page = (active, abortBuild) => <DialogProvider><BuildsTab active={active} loading={false} abortBuild={abortBuild} /></DialogProvider>;

  it('asks before it stops a build, and no is no', async () => {
    const abortBuild = vi.fn(async () => ({ ok: true }));
    render(page(running, abortBuild));
    fireEvent.click(screen.getByTestId('mobile-build-abort'));
    expect(await screen.findByText('Stop the build of BUG-SUM-2?')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(abortBuild).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mobile-toast')).toBeNull();
    await press();
    expect(abortBuild).toHaveBeenCalledWith({ featureCode: 'BUG-SUM-2', attempt });
  });

  it('says how to pair instead of "Unauthorized"', async () => {
    render(page(running, vi.fn(async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); })));
    await press();
    expect(screen.getAllByText(/not paired/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Pair this browser' })[0].getAttribute('href')).toMatch(/^\/m\/pair/);
    expect(document.body.textContent).not.toMatch(/Unauthorized/);
  });

  it.each([['already_complete', 'complete'], ['no_active_build', null]])('says that a stop came too late (%s)', async (reason, end) => {
    const said = reason === 'no_active_build' ? 'No build is running.' : 'The build had already finished.';
    let refuse;
    const abortBuild = vi.fn(() => new Promise((_, no) => { refuse = () => no(Object.assign(new Error(said), { status: 409, data: { reason } })); }));
    const view = render(page(running, abortBuild));
    await press();
    view.rerender(page(end && { ...running, status: end }, abortBuild));
    await act(async () => refuse());
    expect(screen.getByTestId('mobile-toast').textContent).toContain(said);
  });
});

describe('Past builds', () => {
  it('the earlier attempt names the one that came after it', () => {
    const first = { featureCode: 'BUG-1', mode: 'bug', status: 'failed', flowId: 'a', startedAt: '2026-12-25T08:00:00Z', completedAt: '2026-12-25T08:01:00Z', steps: [] };
    const other = { ...first, flowId: 'x', completedAt: '2026-12-25T07:00:00Z' };
    const second = { ...first, flowId: 'b', status: 'complete', startedAt: '2026-12-25T08:05:00Z', completedAt: '2026-12-25T08:06:00Z', retryOf: { flowId: 'a', completedAt: first.completedAt } };
    render(<PastBuildsView builds={[second, first, other]} />);
    const said = screen.getAllByText(/^Retried by the attempt that ended /);
    expect(said).toHaveLength(1);
    expect(said[0].textContent).toContain(new Date(second.completedAt).toLocaleString());
  });
});
