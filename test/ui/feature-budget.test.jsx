/**
 * The budget of one feature on its detail panel: spend, limit and calls without a price as three values, set and removed by a
 * person, the warning that stays, and going on after a stop. `fetch` is faked at the boundary by a small in-memory server.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

class StubSocket { close() {} send() {} addEventListener() {} removeEventListener() {} }
vi.stubGlobal('WebSocket', StubSocket);

const { default: BudgetPanel, amountOf, limitNote, roundsText, timeText } = await import('../../src/components/vision/BudgetPanel.jsx');
const { default: useBudgetLimits, limitRows, LIMITS_LABEL, LIMITS_SOURCE } = await import('../../src/components/vision/BudgetLimits.jsx');
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { createAttentionSink } = await import('../../src/components/cockpit/subappHost.js');
const { collect, chipState, chipLabel, rowTarget } = await import('../../src/components/cockpit/notify/notifyLogic.js');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');
const { forgetStart } = await import('../../src/lib/startReceipts.js');
const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');
const { Feature } = await import('../../src/components/roadmap/reader/Feature.jsx');

const SPEND = { state: 'complete', usd: 1.2, calls: 4, unpricedCalls: 0, estimatedCalls: 0, buildsWithoutCalls: 0, damagedLines: 0 };
const loop = (used, state = 'complete', maxTotal = null) => ({ usedIterations: 7, maxTotal, remaining: null, rounds: { used, state } });
const budgetOf = (money = {}, rest = {}) => ({
  featureCode: 'FEAT-1',
  feature_total: { usedIterations: 7, usedActions: 9, totalTimeMs: 240_000 },
  per_loop_type: { review: loop(3, 'complete', 5), coverage: loop(null, 'unknown') },
  computed_at: '2026-12-25T00:00:00.000Z',
  money: { spend: SPEND, revision: 0, ceiling: null, changes: [], reached: false, unsure: false, atCeiling: 'warn', ...money },
  ...rest,
});
const LIMIT = { usd: 5, setBy: 'sam', setAt: '2026-12-24T12:00:00.000Z' };
const PAUSED = { flowId: 'run-1', status: 'limit_reached', mode: 'feature', startedAt: '2026-12-24T10:00:00.000Z' };

let server;
const reply = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json) });
beforeEach(() => {
  server = { budget: budgetOf(), limits: [], writes: [], builds: [], answer: null, down: false };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const u = String(url);
    if (server.down) return reply(500, { error: 'The record cannot be read.' });
    if (u.endsWith('/budget/limits')) return reply(200, { limits: server.limits });
    if (u.endsWith('/budget/ceiling')) {
      server.writes.push([init.method, JSON.parse(init.body)]);
      return server.answer();
    }
    if (u.includes('/api/lifecycle/budget?')) return reply(200, server.budget);
    if (u.endsWith('/api/build/start')) { server.builds.push(JSON.parse(init.body)); return server.start ?? reply(200, { ok: true }); }
    return reply(200, {});
  }));
  setWorkspaceId('ws-a');
  useVisionStore.setState({ snapshotWorkspace: 'ws-a', activeBuild: null, settings: null });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  for (const { request } of server.builds) forgetStart(request);
  setWorkspaceId(null);
  vi.restoreAllMocks();
});

const shown = (id) => screen.getByTestId(id).textContent;
const panel = async (props = {}) => {
  render(<BudgetPanel featureCode="FEAT-1" {...props} />);
  await waitFor(() => expect(screen.queryByTestId('budget-spend') ?? screen.queryByRole('alert')).not.toBeNull());
};

describe('the three values', () => {
  it('spend, no limit and unpriced calls stand apart, rounds and time beside them', async () => {
    await panel();
    expect(shown('budget-spend')).toBe('$1.20');
    expect(shown('budget-limit')).toBe('No limit set');
    expect(shown('budget-unpriced')).toBe('none');
    expect(shown('budget-rounds-review')).toBe('3 rounds');
    expect(shown('budget-rounds-coverage')).toBe('unknown');
    expect(shown('budget-time')).toBe('4 min');
    expect(screen.getByTestId('budget-panel').textContent).not.toMatch(/left|\$0/);
    expect(screen.queryByTestId('budget-warning')).toBeNull();
  });

  it('a call without a price makes the sum "at least" and is counted on its own', async () => {
    server.budget = budgetOf({ spend: { ...SPEND, state: 'at_least', unpricedCalls: 2, buildsWithoutCalls: 1 } });
    await panel();
    expect(shown('budget-spend')).toBe('at least $1.20');
    expect(shown('budget-unpriced')).toBe('2 calls have no price');
    expect(screen.getByText(/1 earlier build left no record/)).toBeTruthy();
  });

  it('spend nobody recorded is unknown, never 0', async () => {
    server.budget = budgetOf({ spend: { ...SPEND, state: 'unknown', usd: null, unpricedCalls: 3 } });
    await panel();
    expect(shown('budget-spend')).toBe('unknown');
  });

  it('a budget that cannot be read says so', async () => {
    server.down = true;
    await panel();
    expect(screen.getByRole('alert').textContent).toBe('The record cannot be read.');
    expect(screen.queryByTestId('budget-spend')).toBeNull();
  });

  it('words of rounds, time, amounts and who set it', () => {
    expect([roundsText({ used: 1, state: 'complete' }), roundsText({ used: 2, state: 'at_least' })]).toEqual(['1 round', 'at least 2 rounds']);
    expect([timeText({ usedIterations: 0, totalTimeMs: 0 }), timeText({ usedIterations: 2, totalTimeMs: 0 }), timeText({ usedIterations: 2, totalTimeMs: 3_900_000 })])
      .toEqual(['nothing measured yet', 'unknown', '1 h 5 min']);
    expect(['25', '$7,50', '0', '-1', '1.234', '1,000', ''].map(amountOf)).toEqual([25, 7.5, null, null, null, null, null]);
    expect(limitNote({ ceiling: LIMIT, changes: [] })).toMatch(/^Set by sam on /);
    expect(limitNote({ ceiling: null, changes: [{ action: 'removed', usd: 5, by: 'kim', at: LIMIT.setAt }] })).toMatch(/^\$5\.00 removed by kim on /);
  });
});

describe('a person sets and removes the limit', () => {
  it('saves the amount on the version that was seen, and shows who and when', async () => {
    server.answer = () => reply(200, budgetOf({ ceiling: LIMIT, revision: 1 }));
    await panel();
    fireEvent.click(screen.getByText('Set a limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: '5' } });
    fireEvent.click(screen.getByText('Save limit'));
    await waitFor(() => expect(shown('budget-limit')).toBe('$5.00'));
    expect(server.writes).toEqual([['PUT', { featureCode: 'FEAT-1', revision: 0, usd: 5 }]]);
    expect(screen.getByText(/^Set by sam on /)).toBeTruthy();
  });

  it('removes it without a question', async () => {
    server.budget = budgetOf({ ceiling: LIMIT, revision: 1 });
    server.answer = () => reply(200, budgetOf({ revision: 2, changes: [{ action: 'removed', usd: 5, by: 'sam', at: LIMIT.setAt }] }));
    await panel();
    fireEvent.click(screen.getByText('Remove limit'));
    await waitFor(() => expect(shown('budget-limit')).toBe('No limit set'));
    expect(server.writes).toEqual([['DELETE', { featureCode: 'FEAT-1', revision: 1 }]]);
  });

  it('an amount that is none is refused here, nothing is sent', async () => {
    await panel();
    fireEvent.click(screen.getByText('Set a limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: 'much' } });
    fireEvent.click(screen.getByText('Save limit'));
    expect(screen.getByRole('alert').textContent).toMatch(/amount in dollars/);
    expect(server.writes).toEqual([]);
  });

  it('a limit somebody else changed is shown, the typed amount stays and the next try is made on the new version', async () => {
    server.answer = () => reply(409, { error: 'Somebody changed it.', code: 'CeilingChanged', budget: budgetOf({ ceiling: { ...LIMIT, usd: 9 }, revision: 4 }) });
    await panel();
    fireEvent.click(screen.getByText('Set a limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: '5' } });
    fireEvent.click(screen.getByText('Save limit'));
    await waitFor(() => expect(shown('budget-limit')).toBe('$9.00'));
    expect(screen.getByRole('alert').textContent).toBe('Somebody changed it.');
    expect(screen.getByLabelText('Limit in dollars').value).toBe('5');
    fireEvent.click(screen.getByText('Save limit'));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1][1].revision).toBe(4);
  });

  it('saves nothing after another project was opened', async () => {
    await panel();
    fireEvent.click(screen.getByText('Set a limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: '5' } });
    // the live channel goes with the page and unplaces the records at once; the moment before that is set by hand
    act(() => { setWorkspaceId('ws-b'); useVisionStore.setState({ snapshotWorkspace: 'ws-a' }); });
    fireEvent.click(screen.getByText('Save limit'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Another project/));
    expect(server.writes).toEqual([]);
  });

  it('saves nothing once the live channel has gone to the other project too', async () => {
    await panel();
    fireEvent.click(screen.getByText('Set a limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: '5' } });
    act(() => { setWorkspaceId('ws-b'); });
    expect(useVisionStore.getState().snapshotWorkspace).toBeNull();
    const save = screen.queryByText('Save limit');
    if (save) fireEvent.click(save);
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(server.writes).toEqual([]);
  });
});

describe('at the limit', () => {
  const reached = { ceiling: { ...LIMIT, usd: 1 }, revision: 1, reached: true };

  it('warns and says that work goes on', async () => {
    server.budget = budgetOf(reached);
    await panel();
    expect(shown('budget-warning')).toMatch(/reached its limit of \$1\.00: \$1\.20 measured.*Work goes on/);
  });

  it('says that no new step starts, and the warning goes when the limit is raised', async () => {
    server.budget = budgetOf({ ...reached, atCeiling: 'stop' });
    await panel();
    expect(shown('budget-warning')).toMatch(/No new step starts/);
    expect(screen.getByTestId('budget-warning').getAttribute('data-stops')).toBe('true');
    server.budget = budgetOf({ ceiling: { ...LIMIT, usd: 20 }, revision: 2, atCeiling: 'stop' });
    act(() => { window.dispatchEvent(new CustomEvent('compose:feature-budget', { detail: { featureCode: 'FEAT-1' } })); });
    await waitFor(() => expect(screen.queryByTestId('budget-warning')).toBeNull());
  });

  it('a sum that is only incomplete is said as such', async () => {
    server.budget = budgetOf({ ceiling: LIMIT, revision: 1, unsure: true, spend: { ...SPEND, state: 'at_least', unpricedCalls: 1 } });
    await panel();
    expect(shown('budget-warning')).toMatch(/may be reached already/);
  });

  it('offers to go on only when the limit no longer holds the build', async () => {
    const attempt = { ...PAUSED, mode: 'bug' };
    server.budget = budgetOf({ ...reached, atCeiling: 'stop' }, { attempt });
    await panel();
    expect(screen.queryByText('Go on with the build')).toBeNull();
    cleanup();
    server.budget = budgetOf({ ceiling: { ...LIMIT, usd: 20 }, revision: 2, atCeiling: 'stop' }, { attempt });
    await panel();
    fireEvent.click(screen.getByText('Go on with the build'));
    await waitFor(() => expect(server.builds).toHaveLength(1));
    expect(server.builds[0]).toMatchObject({ featureCode: 'FEAT-1', mode: 'bug', expectedFlowId: 'run-1' });
    await waitFor(() => expect(screen.getByText('Go on with the build').disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    server.start = reply(409, { error: 'FEAT-1 is being built already.' });
    fireEvent.click(screen.getByText('Go on with the build'));
    expect((await screen.findByRole('alert')).textContent).toBe('FEAT-1 is being built already.');
  });
});

describe('the run a limit was seen with', () => {
  const raised = { ceiling: { ...LIMIT, usd: 20 }, revision: 2, atCeiling: 'stop' };
  const reread = () => act(() => { window.dispatchEvent(new CustomEvent('compose:feature-budget', { detail: { featureCode: 'FEAT-1' } })); });

  it('a run that changes while typing holds the save until the person took the new one', async () => {
    server.budget = budgetOf(raised, { attempt: PAUSED });
    server.answer = () => reply(200, server.budget);
    await panel();
    fireEvent.click(screen.getByText('Change limit'));
    fireEvent.change(screen.getByLabelText('Limit in dollars'), { target: { value: '30' } });
    server.budget = budgetOf(raised, { attempt: { ...PAUSED, flowId: 'run-2' } });
    reread();
    fireEvent.click(await screen.findByText('Use current build'));
    expect(server.writes).toEqual([]);
    expect(screen.getByLabelText('Limit in dollars').value).toBe('30');
    fireEvent.click(screen.getByText('Save limit'));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0][1]).toMatchObject({ usd: 30, revision: 2, expectedAttempt: { flowId: 'run-2' } });
  });

  it('a refused edit shows the run of now and sends nothing by itself', async () => {
    server.budget = budgetOf(raised, { attempt: PAUSED });
    const now = budgetOf(raised, { attempt: { ...PAUSED, flowId: 'run-2' } });
    server.answer = () => reply(409, { error: 'The build changed.', code: 'BudgetAttemptChanged', budget: now });
    await panel();
    fireEvent.click(screen.getByText('Remove limit'));
    expect((await screen.findByRole('alert')).textContent).toBe('The build changed.');
    expect(shown('budget-progress')).toContain('run-2');
    expect(shown('budget-limit')).toBe('$20.00');
    expect(server.writes).toEqual([['DELETE', { featureCode: 'FEAT-1', revision: 2, expectedAttempt: PAUSED }]]);
  });

  it('the same run can go on again after it paused a second time', async () => {
    server.budget = budgetOf(raised, { attempt: PAUSED });
    await panel();
    for (const count of [1, 2]) {
      await waitFor(() => expect(screen.getByText('Go on with the build').disabled).toBe(false));
      fireEvent.click(screen.getByText('Go on with the build'));
      await waitFor(() => expect(server.builds).toHaveLength(count));
      expect(server.builds.at(-1).expectedFlowId).toBe('run-1');
    }
  });

  it('a changed limit cannot resolve an unanswered continuation, even after the panel is reopened', async () => {
    server.budget = budgetOf(raised, { attempt: PAUSED });
    server.start = { ok: false, status: 502, json: async () => { throw new SyntaxError('cut off'); } };
    await panel();
    fireEvent.click(screen.getByText('Go on with the build'));
    await screen.findByRole('alert');
    await waitFor(() => expect(screen.queryByText('Go on with the build')).toBeNull());
    server.budget = budgetOf({ ...raised, revision: 3, ceiling: { ...LIMIT, usd: 30 } }, { attempt: PAUSED });
    reread();
    await waitFor(() => expect(shown('budget-limit')).toBe('$30.00'));
    expect(screen.queryByText('Go on with the build')).toBeNull();
    cleanup();
    await panel();
    expect(screen.queryByText('Go on with the build')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Earlier starts');
    act(() => forgetStart(server.builds[0].request));
    expect(await screen.findByText('Go on with the build')).toBeTruthy();
    expect(server.builds).toHaveLength(1);
  });

  it('names no run that the page only guesses, and none without an id', async () => {
    useVisionStore.setState({ activeBuild: { ...PAUSED, featureCode: 'FEAT-1' } });
    server.budget = budgetOf(raised, { attempt: null });
    await panel();
    expect(screen.queryByText('Go on with the build')).toBeNull();
    cleanup();
    server.budget = budgetOf(raised, { attempt: { ...PAUSED, flowId: null } });
    await panel();
    expect(screen.queryByText('Go on with the build')).toBeNull();
    expect(screen.getByText(/cannot be identified/)).toBeTruthy();
  });
});

describe('the warning that stays', () => {
  const HELD = { featureCode: 'FEAT-1', title: 'Checkout', text: 'It has reached its limit.', stops: true };
  function Limits(props) { useBudgetLimits(props); return null; }
  const collected = (sink, state) => collect({ fleet: null, outage: null, attention: null, review: null, sink: sink.readState() }, Date.now(), state);

  it('is an alert of the open project while the cause stays, and leaves with it', async () => {
    const sink = createAttentionSink();
    server.limits = [HELD];
    const { unmount } = render(<Limits workspaceId="ws-a" activeBuild={null} settings={null} sink={sink} />);
    await waitFor(() => expect(sink.read()).toHaveLength(1));
    expect(sink.read()[0]).toMatchObject({ severity: 'critical', title: 'No new step starts: Checkout', detail: HELD.text });
    expect(chipLabel(chipState(collected(sink)))).toBe('1 alert · budget');
    server.limits = [];
    act(() => { window.dispatchEvent(new CustomEvent('compose:feature-budget', { detail: { featureCode: 'FEAT-1' } })); });
    await waitFor(() => expect(sink.read()).toHaveLength(0));
    unmount();
    expect(sink.readState().answered).toEqual([]);
  });

  it('is read again when the build goes a step on', async () => {
    const sink = createAttentionSink();
    const { rerender } = render(<Limits workspaceId="ws-a" activeBuild={{ featureCode: 'FEAT-1', stepNum: 1 }} settings={null} sink={sink} />);
    await waitFor(() => expect(sink.readState().answered).toHaveLength(1));
    server.limits = [HELD];
    rerender(<Limits workspaceId="ws-a" activeBuild={{ featureCode: 'FEAT-1', stepNum: 2 }} settings={null} sink={sink} />);
    await waitFor(() => expect(sink.read()).toHaveLength(1));
  });

  it('a read that fails keeps the last warning and is named as unknown', async () => {
    const sink = createAttentionSink();
    server.limits = [HELD];
    render(<Limits workspaceId="ws-a" activeBuild={null} settings={null} sink={sink} />);
    await waitFor(() => expect(sink.read()).toHaveLength(1));
    server.down = true;
    act(() => { window.dispatchEvent(new CustomEvent('compose:feature-budget', { detail: {} })); });
    await waitFor(() => expect(sink.readState().unavailable).toEqual([LIMITS_LABEL]));
    expect(sink.read()).toHaveLength(1);
    expect(sink.readState().answered[0].source).toBe(LIMITS_SOURCE);
  });

  it('cannot be put away, and leads to the budget of its feature', () => {
    const [row] = limitRows([HELD], 'ws-a');
    const cleared = { v: 1, entries: { [row.key]: { action: 'dismiss', at: '2026-12-25T00:00:00.000Z' } } };
    const sink = createAttentionSink();
    sink.publish(LIMITS_SOURCE, [row], { scope: 'ws-a' });
    expect(collected(sink, cleared).rows.map((r) => r.key)).toEqual([row.key]);
    render(<NotifyActions row={row} notify={{ state: cleared, errors: new Map(), answers: new Map(), seats: null }} />);
    expect(within(screen.getByTestId('notify-actions')).queryAllByRole('button')).toHaveLength(0);
    expect(rowTarget(row)).toEqual({ to: 'feature-budget', code: 'FEAT-1', workspaceId: 'ws-a' });
  });
});

describe('coming from a warning', () => {
  it('takes the focus and offers the way back', async () => {
    const onBack = vi.fn();
    await panel({ request: { requestedAt: 1 }, onBack });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('budget-panel')));
    fireEvent.click(screen.getByTestId('budget-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('on the feature opened in the roadmap', () => {
  const ITEM = { id: 'i-1', title: 'Checkout', type: 'feature', status: 'in_progress', files: [], lifecycle: { featureCode: 'FEAT-1' } };
  const row = (more = {}) => ({ id: 'FEAT-1', title: 'Checkout', status: 'IN_PROGRESS', depends_on: [], source: { file: 'feature.json' }, files: {}, archived: true, ...more });
  const data = { blocks: [], features: [], tasks: [], graph: {}, revision: 'abc', execution: null };
  const card = (workspace = 'ws-a', more = {}) => render(<Feature workspace={workspace} data={data} go={() => {}} tab="list"
    index={{ next: new Map([['FEAT-1', []]]), byId: new Map() }} selected={row(more)} />);
  beforeEach(() => useVisionStore.setState({ items: [ITEM] }));
  afterEach(() => useVisionStore.setState({ items: [] }));

  it('stands there with the same values and the way to set a limit', async () => {
    card();
    await waitFor(() => expect(shown('budget-limit')).toContain('No limit set'));
    expect(screen.getByRole('button', { name: 'Set a limit' })).toBeTruthy();
  });

  it('is not shown for a feature of another project or one the board does not have', () => {
    card('ws-b');
    expect(screen.queryByTestId('budget-panel')).toBeNull();
    cleanup();
    card('ws-a', { ownershipHold: 'Belongs to another project' });
    expect(screen.queryByTestId('budget-panel')).toBeNull();
    cleanup();
    useVisionStore.setState({ items: [] });
    card();
    expect(screen.queryByTestId('budget-panel')).toBeNull();
  });
});

describe('in the Build room', () => {
  const REASON = 'This feature has reached its limit of $2.00: $3.10 measured. No new step starts.';
  const live = (status, reason) => render(<PipelineView onSelectStep={() => {}}
    activeBuild={{ featureCode: 'FEAT-1', status, reason, currentStepId: 'write_code', steps: [], flowId: 'run-1' }} />);

  it('a stop at the limit is named with its reason, in the color of the words around it', () => {
    const { container } = live('limit_reached', REASON);
    expect(container.textContent).toContain('stopped at its limit');
    expect(screen.getByTestId('pipeline-limit-reason').textContent).toBe(REASON);
    expect(screen.getByTestId('pipeline-limit-reason').className).toMatch(/text-foreground/);
  });

  it('a running build shows no such reason', () => {
    live('running', REASON);
    expect(screen.queryByTestId('pipeline-limit-reason')).toBeNull();
  });
});
