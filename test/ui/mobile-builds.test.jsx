import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import BuildsTab from '../../src/mobile/tabs/BuildsTab.jsx';
import BuildStepsList from '../../src/mobile/components/BuildStepsList.jsx';
import BuildHistoryList from '../../src/mobile/components/BuildHistoryList.jsx';
import BuildDetailView from '../../src/mobile/components/BuildDetailView.jsx';
import { useBuildHistory } from '../../src/mobile/hooks/useBuildHistory.js';
import { setSensitiveToken, withComposeToken } from '../../src/lib/compose-api.js';

// EventSource stub — useAgentStream uses it
class FakeEventSource {
  constructor(url) { this.url = url; this.readyState = 0; FakeEventSource.instances.push(this); }
  addEventListener() {}
  close() { this.readyState = 2; }
}
FakeEventSource.instances = [];

class FakeWS {
  constructor(url) { this.url = url; FakeWS.instances.push(this); }
  close() {}
  set onmessage(_) {}
  set onerror(_) {}
  set onclose(_) {}
}
FakeWS.instances = [];

let fetchCalls = [];
let buildState = null;
let startResponse = { ok: true, status: 200, body: { started: true, featureCode: 'F-1' } };
let historyBuilds = [];

function buildFetchMock() {
  fetchCalls = [];
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    const u = String(url);
    if (u.includes('/api/build/state')) {
      return new Response(JSON.stringify({ state: buildState }), { status: 200 });
    }
    if (u.includes('/api/build/start') && opts.method === 'POST') {
      return new Response(JSON.stringify(startResponse.body), { status: startResponse.status });
    }
    if (u.includes('/api/build/abort') && opts.method === 'POST') {
      return new Response(JSON.stringify({ aborted: true }), { status: 200 });
    }
    if (u.includes('/api/builds')) {
      return new Response(JSON.stringify({ builds: historyBuilds }), { status: 200 });
    }
    if (u.includes('/api/vision/items')) {
      return new Response(JSON.stringify({ items: [
        { id: 'COMP-MOBILE', lifecycle: { featureCode: 'COMP-MOBILE' } },
        { id: 'COMP-X', lifecycle: { featureCode: 'COMP-X' } },
      ] }), { status: 200 });
    }
    return new Response(JSON.stringify(u.includes('/feature-check') ? { state: 'ready', title: null, plan: null } : {}));
  });
}

describe('<BuildsTab>', () => {
  beforeEach(() => {
    setSensitiveToken('test-token');
    window.confirm = () => true; // the question before a stop, tested in build-rooms.test.jsx
    globalThis.EventSource = FakeEventSource;
    globalThis.WebSocket = FakeWS;
    FakeEventSource.instances = [];
    FakeWS.instances = [];
    buildState = null;
    startResponse = { ok: true, status: 200, body: { started: true, featureCode: 'F-1' } };
    historyBuilds = [];
    buildFetchMock();
  });

  afterEach(() => {
    setSensitiveToken(null);
    vi.restoreAllMocks();
  });

  // Helper: create a startBuild function that calls the mock fetch (identical headers/body)
  function makeStartBuild() {
    return async ({ featureCode, mode, description }) => {
      const res = await fetch('/api/build/start', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ featureCode, mode, description }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    };
  }

  function makeAbortBuild() {
    return async ({ featureCode }) => {
      const res = await fetch('/api/build/abort', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ featureCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      return data;
    };
  }

  it('renders empty state with Start button when no active build', async () => {
    render(<BuildsTab active={null} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-empty'));
    expect(screen.getByTestId('mobile-build-start')).toBeTruthy();
  });

  it('renders BuildCard when an active build exists', async () => {
    const active = {
      featureCode: 'COMP-MOBILE',
      mode: 'feature',
      status: 'in_progress',
      startedAt: new Date().toISOString(),
    };
    render(<BuildsTab active={active} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-card'));
    const card = screen.getByTestId('mobile-build-card');
    expect(card.getAttribute('data-feature')).toBe('COMP-MOBILE');
    expect(screen.getByTestId('mobile-build-abort')).toBeTruthy();
  });

  it('keeps a current-build read failure distinct from idle', async () => {
    render(<BuildsTab loading={false} error="HTTP 503" />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the current build.');
    expect(screen.getByRole('alert').textContent).not.toContain('HTTP 503');
    expect(screen.queryByText('No active build')).toBeNull();
    expect(screen.queryByTestId('mobile-build-start')).toBeNull();
    await waitFor(() => expect(fetchCalls.some(c => c.url.includes('/api/builds'))).toBe(true));
  });

  it('StartBuildSheet submits with featureCode + mode + description', async () => {
    render(<BuildsTab active={null} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-start'));

    fireEvent.click(screen.getByTestId('mobile-build-start'));
    expect(screen.getByTestId('mobile-start-build-sheet')).toBeTruthy();

    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), {
      target: { value: 'COMP-MOBILE' },
    });
    fireEvent.click(screen.getByTestId('mobile-build-mode-bug'));
    fireEvent.change(screen.getByTestId('mobile-build-description'), {
      target: { value: 'fix the thing' },
    });

    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
    });

    const startCall = fetchCalls.find(c =>
      c.url.includes('/api/build/start') && c.opts.method === 'POST'
    );
    expect(startCall).toBeTruthy();
    expect(startCall.opts.headers['x-compose-token']).toBe('test-token');
    const body = JSON.parse(startCall.opts.body);
    expect(body.featureCode).toBe('COMP-MOBILE');
    expect(body.mode).toBe('bug');
    expect(body.description).toBe('fix the thing');
  });

  it('the sheet that started a build goes away once that build runs, so that it can be stopped, and its end closes no later sheet', async () => {
    let ended;
    const startBuild = vi.fn(() => new Promise((done) => { ended = done; }));
    const tab = (active) => <BuildsTab active={active} loading={false} error={null} startBuild={startBuild} abortBuild={vi.fn()} />;
    const { rerender } = render(tab(null));
    fireEvent.click(await screen.findByTestId('mobile-build-start'));
    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'TEST-1' } });
    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm start' })); });
    expect(startBuild).toHaveBeenCalledTimes(1); // it answers when the build has ended
    expect(screen.getByTestId('mobile-start-build-sheet')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-cancel').disabled).toBe(false);

    rerender(tab({ featureCode: 'OTHER-1', status: 'running', startedAt: '2026-12-26T08:00:00Z' }));
    expect(screen.getByTestId('mobile-start-build-sheet')).toBeTruthy();
    const running = { featureCode: 'TEST-1', status: 'running', startedAt: '2026-12-26T08:00:01Z' };
    rerender(tab(running));
    await waitFor(() => expect(screen.queryByTestId('mobile-start-build-sheet')).toBeNull());
    expect(screen.getByTestId('mobile-build-abort').disabled).toBe(false);

    // Another one can be asked for meanwhile. The end of the first says so and leaves this sheet and its text alone.
    fireEvent.click(screen.getByTestId('mobile-build-start-secondary'));
    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'TEST-2' } });
    await act(async () => ended({ status: 'complete' }));
    expect(screen.getByTestId('mobile-build-feature-input').value).toBe('TEST-2');
    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm start' })); });
    expect(startBuild).toHaveBeenLastCalledWith(expect.objectContaining({ featureCode: 'TEST-2' }));
  });

  it('Abort button hits /api/build/abort with featureCode and x-compose-token', async () => {
    const active = {
      featureCode: 'COMP-MOBILE',
      mode: 'feature',
      status: 'in_progress',
      startedAt: new Date().toISOString(),
    };
    render(<BuildsTab active={active} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-card'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('mobile-build-abort'));
    });

    const abortCall = fetchCalls.find(c =>
      c.url.includes('/api/build/abort') && c.opts.method === 'POST'
    );
    expect(abortCall).toBeTruthy();
    expect(abortCall.opts.headers['x-compose-token']).toBe('test-token');
    const body = JSON.parse(abortCall.opts.body);
    expect(body.featureCode).toBe('COMP-MOBILE');
  });

  it('sends the displayed attempt and never announces a refused stop as successful', async () => {
    const attempt = { flowId: 'flow-1', pid: 123, startedAt: '2026-12-24T00:00:00Z' };
    const active = { ...attempt, featureCode: 'TEST-1', status: 'running' };
    const abortBuild = vi.fn(async () => ({ ok: false, reason: 'attempt_mismatch' }));
    render(<BuildsTab active={active} loading={false} abortBuild={abortBuild} />);
    fireEvent.click(screen.getByTestId('mobile-build-abort'));
    await screen.findByText(/Could not confirm stop/);
    expect(abortBuild).toHaveBeenCalledWith({ featureCode: 'TEST-1', attempt });
    expect(screen.queryByText('Aborted TEST-1')).toBeNull();
  });

  it('says "stopping" while the program of a stopped build still runs, and offers to ask again', () => {
    const active = { featureCode: 'TEST-1', status: 'stopping', flowId: 'flow-1' };
    render(<BuildsTab active={active} loading={false} abortBuild={vi.fn()} />);
    expect(screen.getByText('stopping')).toBeTruthy();
    expect(screen.getByText(/still running/)).toBeTruthy();
    expect(screen.getByTestId('mobile-build-abort').textContent).toBe('Stop again');
    expect(screen.queryByTestId('mobile-build-empty')).toBeNull();
  });

  it('says that an agent may still be working when its end was not seen, on the card and on the build page (D11)', () => {
    const active = { featureCode: 'TEST-1', status: 'stopping', agentsLeft: true, flowId: 'flow-1' };
    render(<BuildsTab active={active} loading={false} abortBuild={vi.fn()} />);
    expect(screen.queryByText(/program is still running/)).toBeNull();
    fireEvent.click(screen.getByTestId('mobile-build-card'));
    expect(screen.getAllByText(/One of its agents may still be working/).length).toBe(2);
    expect(screen.getByTestId('mobile-build-detail-abort').textContent).toBe('Stop again');
  });

  it('says "stopping" from the press on, until the answer is there', async () => {
    let answer;
    const abortBuild = vi.fn(() => new Promise((done) => { answer = done; }));
    render(<BuildsTab active={{ featureCode: 'TEST-1', status: 'running' }} loading={false} abortBuild={abortBuild} />);
    fireEvent.click(screen.getByTestId('mobile-build-abort'));
    expect(await screen.findByText('stopping')).toBeTruthy();
    expect(screen.queryByText(/Aborted TEST-1/)).toBeNull();
    await act(async () => answer({ ok: true }));
    expect(screen.getByText('Aborted TEST-1')).toBeTruthy();
  });

  it('takes back "still running" once the build is shown as ended, on the list and on the build page (C3-N1)', async () => {
    const running = { featureCode: 'TEST-1', status: 'running', flowId: 'flow-1', pid: 41, startedAt: '2026-12-24T08:00:00Z' };
    const said = 'The build was asked to stop, but its program is still running.';
    const abortBuild = vi.fn(async () => { throw Object.assign(new Error(said), { status: 409, data: { reason: 'driver_still_running' } }); });
    const view = render(<BuildsTab active={running} loading={false} abortBuild={abortBuild} />);
    fireEvent.click(screen.getByTestId('mobile-build-card'));
    fireEvent.click(screen.getByTestId('mobile-build-detail-abort'));
    expect((await screen.findAllByText(new RegExp(said))).length).toBe(2);
    view.rerender(<BuildsTab active={{ ...running, status: 'aborted' }} loading={false} abortBuild={abortBuild} />);
    expect(screen.queryByText(new RegExp(said))).toBeNull();
    expect(screen.getByText(/Last build: TEST-1 \(aborted\)/)).toBeTruthy();
    view.rerender(<BuildsTab active={{ ...running, flowId: 'flow-2', pid: 42 }} loading={false} abortBuild={abortBuild} />);
    expect(screen.queryByText(new RegExp(said))).toBeNull();
  });

  it('C5-A15-1: a stop that comes after the build has failed or was stopped says so', async () => {
    for (const [status, said] of [['failed', 'This build has already failed.'], ['aborted', 'This build was already stopped.']]) {
      const running = { featureCode: 'TEST-1', status: 'running', flowId: 'flow-1', pid: 41, startedAt: '2026-12-24T08:00:00Z' };
      const abortBuild = vi.fn(async () => { throw Object.assign(new Error(said), { status: 409, data: { reason: 'already_' + status } }); });
      const view = render(<BuildsTab active={running} loading={false} abortBuild={abortBuild} />);
      fireEvent.click(screen.getByTestId('mobile-build-abort'));
      await screen.findByText('TEST-1 was not stopped. ' + said);
      view.rerender(<BuildsTab active={{ ...running, status }} loading={false} abortBuild={abortBuild} />);
      expect(screen.getByText('TEST-1 was not stopped. ' + said)).toBeTruthy();
      view.unmount();
    }
  });

  it('409 already-active surfaces a toast', async () => {
    startResponse = {
      ok: false,
      status: 409,
      body: { error: 'Build is already active for COMP-MOBILE' },
    };
    render(<BuildsTab active={null} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-start'));

    fireEvent.click(screen.getByTestId('mobile-build-start'));
    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), {
      target: { value: 'COMP-MOBILE' },
    });

    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
    });

    await waitFor(() => screen.getByTestId('mobile-toast'));
    const toast = screen.getByTestId('mobile-toast');
    expect(toast.getAttribute('data-kind')).toBe('error');
    expect(toast.textContent.toLowerCase()).toContain('already active');
  });

  it('renders history section with BuildHistoryList', async () => {
    historyBuilds = [
      { flowId: 'flow-1', featureCode: 'COMP-A', status: 'complete', completedAt: new Date().toISOString() },
    ];
    render(<BuildsTab active={null} loading={false} error={null} startBuild={makeStartBuild()} abortBuild={makeAbortBuild()} />);
    await waitFor(() => screen.getByTestId('mobile-build-history-section'));
    await waitFor(() => screen.getByTestId('mobile-build-history'));
    // Should show the history row once loaded
    await waitFor(() => screen.getByTestId('mobile-build-history-0'));
  });
});

// ── S02: BuildStepsList tests ─────────────────────────────────────────────

describe('<BuildStepsList>', () => {
  it('shows custom steps and the current ID without inventing a provider or default stages', () => {
    render(<BuildStepsList active={{ status: 'running', currentStepId: 'publish_draft',
      steps: [{ id: 'legal_check', phase: 'legal', status: 'done' }] }} />);
    expect(screen.getByTestId('mobile-build-step-legal_check')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-step-publish_draft').dataset.status).toBe('active');
    expect(screen.queryByTestId('mobile-build-step-ship')).toBeNull();
    expect(screen.getByTestId('mobile-build-steps').textContent).not.toMatch(/claude/i);
  });

  it('renders all 4 phase headers when active has no steps', () => {
    render(<BuildStepsList active={{ featureCode: 'TEST', status: 'running', steps: [], currentStepId: null }} />);
    const container = screen.getByTestId('mobile-build-steps');
    expect(container).toBeTruthy();
    // All 4 phase headers
    expect(container.textContent).toContain('Design');
    expect(container.textContent).toContain('Blueprint');
    expect(container.textContent).toContain('Implementation');
    expect(container.textContent).toContain('Ship');
  });

  it('renders step rows with data-testids', () => {
    render(<BuildStepsList active={{ featureCode: 'TEST', status: 'running', steps: [], currentStepId: null }} />);
    // explore_design should exist
    expect(screen.getByTestId('mobile-build-step-explore_design')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-step-ship')).toBeTruthy();
  });

  it('marks currentStepId step as active with ◉ glyph', () => {
    render(<BuildStepsList active={{
      featureCode: 'TEST',
      status: 'running',
      steps: [],
      currentStepId: 'blueprint',
    }} />);
    const activeRow = screen.getByTestId('mobile-build-step-blueprint');
    expect(activeRow.getAttribute('data-status')).toBe('active');
    expect(activeRow.textContent).toContain('◉');
  });

  it('shows active glyph from currentStepId, not from steps[]', () => {
    // steps[] is completed history — blueprint is listed there as 'done'
    // but currentStepId=verification means verification should be active
    render(<BuildStepsList active={{
      featureCode: 'TEST',
      status: 'running',
      steps: [{ id: 'blueprint', status: 'done' }],
      currentStepId: 'verification',
    }} />);
    const bpRow = screen.getByTestId('mobile-build-step-blueprint');
    expect(bpRow.getAttribute('data-status')).toBe('done');
    const verRow = screen.getByTestId('mobile-build-step-verification');
    expect(verRow.getAttribute('data-status')).toBe('active');
  });

  it('applies failed emphasis styling to failed steps', () => {
    render(<BuildStepsList active={{
      featureCode: 'TEST',
      status: 'failed',
      steps: [{ id: 'execute', status: 'failed', summary: 'Tests broke' }],
      currentStepId: null,
    }} />);
    const row = screen.getByTestId('mobile-build-step-execute');
    expect(row.className).toContain('m-step-row--failed');
    // summary visible in failed row
    expect(row.textContent).toContain('Tests broke');
  });

  it('collapses a run of 3+ done steps into a single "N done" row', () => {
    // Make design phase steps all done (there are 9 design steps)
    const donedSteps = [
      { id: 'explore_design', status: 'done' },
      { id: 'design_review', status: 'done' },
      { id: 'design_gate', status: 'done' },
      { id: 'prd', status: 'done' },
      { id: 'prd_review', status: 'done' },
    ];
    render(<BuildStepsList active={{
      featureCode: 'TEST',
      status: 'running',
      steps: donedSteps,
      currentStepId: 'prd_gate',
    }} />);
    const container = screen.getByTestId('mobile-build-steps');
    // There should be at least one collapsed row in the design phase
    const collapsedRows = container.querySelectorAll('[data-testid="mobile-build-steps-collapsed"]');
    expect(collapsedRows.length).toBeGreaterThan(0);
    // The collapsed label should mention the count
    const collapsed = collapsedRows[0];
    expect(collapsed.textContent).toContain('done ✓');
  });

  it('expands collapsed done-run on tap', async () => {
    const donedSteps = [
      { id: 'explore_design', status: 'done' },
      { id: 'design_review', status: 'done' },
      { id: 'design_gate', status: 'done' },
    ];
    render(<BuildStepsList active={{
      featureCode: 'TEST',
      status: 'running',
      steps: donedSteps,
      currentStepId: 'prd',
    }} />);
    const collapsed = screen.getByTestId('mobile-build-steps-collapsed');
    expect(collapsed.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(collapsed);
    expect(collapsed.getAttribute('aria-expanded')).toBe('true');
    // After expand, individual step rows should appear inside
    expect(collapsed.textContent).toContain('Design Review');
  });

  it('renders null active gracefully', () => {
    render(<BuildStepsList active={null} />);
    const container = screen.getByTestId('mobile-build-steps');
    expect(container).toBeTruthy();
    // All steps shown as pending
    expect(screen.getByTestId('mobile-build-step-explore_design')).toBeTruthy();
  });
});

// ── S02: BuildDetailView toggle tests ────────────────────────────────────

describe('<BuildDetailView> Steps/Log toggle', () => {
  beforeEach(() => {
    globalThis.EventSource = FakeEventSource;
    globalThis.WebSocket = FakeWS;
    FakeEventSource.instances = [];
    FakeWS.instances = [];
  });

  const activeBase = {
    featureCode: 'COMP-TEST',
    flowId: 'flow-abc',
    status: 'running',
    mode: 'feature',
    steps: [],
    currentStepId: 'blueprint',
  };

  it('shows Steps tab by default', () => {
    render(<BuildDetailView active={activeBase} onClose={() => {}} onAbort={() => {}} />);
    const stepsTab = screen.getByTestId('mobile-build-detail-tab-steps');
    expect(stepsTab.getAttribute('aria-pressed')).toBe('true');
    // BuildStepsList should be visible
    expect(screen.getByTestId('mobile-build-steps')).toBeTruthy();
  });

  it('shows only matching live build events after connecting to the Log tab', () => {
    render(<BuildDetailView active={activeBase} onClose={() => {}} onAbort={() => {}} />);
    const logTab = screen.getByTestId('mobile-build-detail-tab-log');
    fireEvent.click(logTab);
    expect(logTab.getAttribute('aria-pressed')).toBe('true');
    // Log content area should be visible; steps list gone
    expect(screen.queryByTestId('mobile-build-steps')).toBeFalsy();
    expect(screen.getByText('Connecting to build log…')).toBeTruthy();
    const stream = FakeEventSource.instances[0];
    act(() => stream.onopen());
    expect(screen.getByText('No live events yet.')).toBeTruthy();
    const emit = (payload) => stream.onmessage({ data: JSON.stringify(payload) });
    act(() => {
      emit({ type: 'system', _source: 'build', flowId: 'other-build', message: 'Other build event' });
      emit({ type: 'assistant', agentId: 'flow-abc', message: 'Agent event' });
      emit({ type: 'system', _source: 'build', flowId: 'flow-abc', message: 'Matching build event' });
      emit({ type: 'assistant', _source: 'build', flowId: 'flow-abc', message: { content: [{ type: 'text', text: 'Sequential build output' }] } });
      emit({ type: 'assistant', _source: 'build', flowId: 'flow-abc', message: { content: [{ type: 'tool_use', name: 'Read', input: {} }] } });
      emit({ type: 'assistant', _source: 'build', flowId: 'other-build', message: { content: [{ type: 'text', text: 'Other build output' }] } });
      emit({ type: 'system', subtype: 'build_step_done', _source: 'build', flowId: 'flow-abc', stepId: 'execute' });
      emit({ type: 'system', _source: 'build', flowId: 'child', parentFlowId: 'flow-abc', message: 'Child flow event' });
      emit({ type: 'assistant', _source: 'build', lane: { flowId: 'flow-abc' }, message: 'Build lane event' });
      emit({ type: 'buildStreamEvent', _source: 'build', event: { flow_id: 'flow-abc', kind: 'agent_relay' } });
    });
    expect(screen.getByText('[system] Matching build event')).toBeTruthy();
    expect(screen.getByText(/Sequential build output/)).toBeTruthy();
    expect(screen.getByText(/"name":"Read"/)).toBeTruthy();
    expect(screen.getByText(/build_step_done/)).toBeTruthy();
    expect(screen.getByText('[system] Child flow event')).toBeTruthy();
    expect(screen.getByText('[assistant] Build lane event')).toBeTruthy();
    expect(screen.getByText(/^\[buildStreamEvent\]/)).toBeTruthy();
    expect(screen.queryByText(/Other build event|Other build output|Agent event/)).toBeNull();
    act(() => stream.onerror(new Error('Disconnected')));
    expect(screen.getByRole('alert').textContent).toBe('Build log connection failed. Close this build and open it again to try again.');
    expect(screen.getByText('[system] Matching build event')).toBeTruthy();
  });

  it('says of a build that has ended what History says, and keeps the plain word while it runs', () => {
    const pill = () => document.querySelector('.m-build-detail .m-status-pill');
    const { rerender } = render(<BuildDetailView active={{ ...activeBase, status: 'complete', completionHeld: true }} onClose={() => {}} />);
    expect([pill().textContent, pill().dataset.status]).toEqual(['needs review', 'review']);
    expect(screen.queryByTestId('mobile-build-detail-abort')).toBeNull();
    rerender(<BuildDetailView active={{ ...activeBase, status: 'complete' }} onClose={() => {}} />);
    expect(pill().textContent).toBe('complete');
    rerender(<BuildDetailView active={{ ...activeBase, status: 'running' }} onClose={() => {}} />);
    expect(pill().textContent).toBe('running');
  });

  it('preserves existing testids', () => {
    render(<BuildDetailView active={activeBase} onClose={() => {}} onAbort={() => {}} />);
    expect(screen.getByTestId('mobile-build-detail')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-detail-abort')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-detail-close')).toBeTruthy();
  });
});

// ── S02: BuildHistoryList tests ───────────────────────────────────────────

describe('<BuildHistoryList>', () => {
  it('shows an unresolved completion as review without overriding cancellation', () => {
    const held = { flowId: 'held', featureCode: 'FEAT-H', completedAt: new Date().toISOString(),
      status: 'complete', completionHeld: true, roadmapNote: 'The roadmap still says PLANNED.' };
    const stopped = { ...held, status: 'aborted', flowId: 'stopped', featureCode: 'FEAT-S' };
    render(<BuildHistoryList builds={[held, stopped]} loading={false} error={null} />);
    const first = screen.getByTestId('mobile-build-history-0');
    expect(first.textContent).toContain('needs review');
    expect(first.textContent).toContain(held.roadmapNote);
    expect(first.querySelector('.m-status-pill--ok')).toBeNull();
    expect(screen.getByTestId('mobile-build-history-1').textContent).toContain('aborted');
  });

  it('renders per-step results in expanded row when steps[] present (COMP-MOBILE-1-1)', () => {
    const builds = [{
      flowId: 'f-steps', featureCode: 'FEAT-S', status: 'failed',
      completedAt: new Date().toISOString(), stepCount: 2, failureReason: 'review red',
      steps: [
        { id: 'execute', status: 'done', agent: 'claude', durationMs: 1000 },
        { id: 'review', status: 'failed', agent: 'codex', durationMs: 500, summary: 'tests red' },
      ],
    }];
    render(<BuildHistoryList builds={builds} loading={false} error={null} />);
    fireEvent.click(screen.getByTestId('mobile-build-history-0'));
    const steps = screen.getByTestId('mobile-build-history-steps-0');
    expect(steps.textContent).toContain('execute');
    expect(steps.textContent).toContain('review');
    expect(steps.textContent).toContain('tests red');
    const failedRow = steps.querySelector('[data-status="failed"]');
    expect(failedRow).toBeTruthy();
    expect(failedRow.className).toContain('is-failed');
  });

  it('omits the steps block for legacy records without steps[]', () => {
    const builds = [{
      flowId: 'f-legacy', featureCode: 'FEAT-L', status: 'complete',
      completedAt: new Date().toISOString(), stepCount: 3,
    }];
    render(<BuildHistoryList builds={builds} loading={false} error={null} />);
    fireEvent.click(screen.getByTestId('mobile-build-history-0'));
    expect(screen.queryByTestId('mobile-build-history-steps-0')).toBeNull();
  });

  it('two attempts of one run are two rows, also after the list was read again', () => {
    const ended = (code, flowId, status, minute) => ({ featureCode: code, flowId, status, completedAt: `2026-12-26T11:${minute}:00.000Z` });
    const failed = ended('FA-1', 'run-a', 'failed', 22);
    const complete = ended('FA-1', 'run-a', 'complete', 24);
    const { rerender } = render(<BuildHistoryList builds={[complete, failed]} loading={false} error={null} />);
    for (const minute of [25, 26, 27]) {
      rerender(<BuildHistoryList builds={[ended('FB-2', `run-${minute}`, 'aborted', minute), complete, failed]} loading={false} error={null} />);
    }
    expect(screen.getAllByText('FA-1')).toHaveLength(2);
    expect(screen.getAllByText('FB-2')).toHaveLength(1);
  });

  it('renders empty state when no builds', () => {
    render(<BuildHistoryList builds={[]} loading={false} error={null} />);
    const container = screen.getByTestId('mobile-build-history');
    expect(container.textContent).toContain('No past builds.');
  });

  it('renders loading state', () => {
    render(<BuildHistoryList builds={[]} loading={true} error={null} />);
    const container = screen.getByTestId('mobile-build-history');
    expect(container.textContent.toLowerCase()).toContain('loading');
  });

  it('renders error state', () => {
    render(<BuildHistoryList builds={[]} loading={false} error="Network error" />);
    const container = screen.getByTestId('mobile-build-history');
    expect(container.textContent).toContain('Could not load build history.');
    expect(container.textContent).not.toContain('Network error');
  });

  it('renders a row per build with data-testid', () => {
    const builds = [
      { flowId: 'f1', featureCode: 'COMP-A', status: 'complete', completedAt: new Date().toISOString() },
      { flowId: 'f2', featureCode: 'COMP-B', status: 'failed', completedAt: new Date().toISOString(), failureReason: 'Step crashed hard' },
    ];
    render(<BuildHistoryList builds={builds} loading={false} error={null} />);
    expect(screen.getByTestId('mobile-build-history-0')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-history-1')).toBeTruthy();
    expect(screen.getByTestId('mobile-build-history-0').textContent).toContain('COMP-A');
    expect(screen.getByTestId('mobile-build-history-1').textContent).toContain('COMP-B');
  });

  it('shows truncated failureReason in summary for failed builds', () => {
    const builds = [
      { flowId: 'f1', featureCode: 'COMP-X', status: 'failed', failureReason: 'Something broke quite badly in the CI pipeline', completedAt: new Date().toISOString() },
    ];
    render(<BuildHistoryList builds={builds} loading={false} error={null} />);
    const row = screen.getByTestId('mobile-build-history-0');
    expect(row.textContent).toContain('Something broke');
  });

  it('distinguishes pending changes to project records from the other files left behind', () => {
    render(<BuildHistoryList builds={[{ flowId: 'f1', featureCode: 'COMP-Z', status: 'complete', mode: 'feature',
      uncommittedRecords: ['docs/features/COMP-Z/feature.json'], uncommittedFiles: ['draft.js'],
      completedAt: new Date().toISOString() }]} loading={false} error={null} />);
    const row = screen.getByTestId('mobile-build-history-0');
    fireEvent.click(row);
    expect(row.textContent).toContain('Project records outside the commit · docs/features/COMP-Z/feature.json');
    expect(row.textContent).toContain('Not in a commit · draft.js');
  });

  it('C9-G06-2: says that the steps were not recorded instead of 0', () => {
    render(<BuildHistoryList builds={[{ flowId: 'f1', featureCode: 'COMP-Z', status: 'complete', mode: 'feature', durationMs: 1000,
      stepCount: 0, steps: [], completedAt: new Date().toISOString() }]} loading={false} error={null} />);
    const row = screen.getByTestId('mobile-build-history-0');
    fireEvent.click(row);
    expect(row.textContent).toContain('Stepsnot recorded');
  });

  it('expands inline to show full details on tap', () => {
    const builds = [
      {
        flowId: 'f1',
        featureCode: 'COMP-Y',
        status: 'failed',
        mode: 'bug',
        durationMs: 125000,
        stepCount: 7,
        failureReason: 'Full failure reason text',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      },
    ];
    render(<BuildHistoryList builds={builds} loading={false} error={null} />);
    const row = screen.getByTestId('mobile-build-history-0');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    // Expanded detail shows mode, duration, stepCount, failureReason
    expect(row.textContent).toContain('bug');
    expect(row.textContent).toContain('2m 5s');
    expect(row.textContent).toContain('7');
    expect(row.textContent).toContain('Full failure reason text');
  });
});

// ── S02: useBuildHistory hook tests ──────────────────────────────────────

describe('useBuildHistory hook', () => {
  beforeEach(() => {
    globalThis.EventSource = FakeEventSource;
    globalThis.WebSocket = FakeWS;
    FakeEventSource.instances = [];
    FakeWS.instances = [];
    historyBuilds = [];
    buildFetchMock();
  });

  afterEach(() => {
    setSensitiveToken(null);
    vi.restoreAllMocks();
  });

  function HookHarness({ active, limit }) {
    const { builds, loading, error } = useBuildHistory({ active, limit });
    return (
      <div>
        <span data-testid="loading">{loading ? 'loading' : 'done'}</span>
        <span data-testid="error">{error || ''}</span>
        <span data-testid="count">{builds.length}</span>
        {builds.map((b, i) => (
          <span key={i} data-testid={`build-${i}`}>{b.featureCode}</span>
        ))}
      </div>
    );
  }

  it('does NOT fire corrective alert when the rebroadcast already flipped active to failed (COMP-MOBILE-1-1)', async () => {
    const notifications = [];
    const onNotify = (e) => notifications.push(e.detail);
    window.addEventListener('compose:notify', onNotify);
    try {
      historyBuilds = [];
      const { rerender } = render(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'running' }} />);
      await waitFor(() => screen.getByTestId('loading').textContent === 'done');

      // First terminal observation: complete (pre-health-gate broadcast)
      historyBuilds = [];
      await act(async () => {
        rerender(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'complete' }} />);
      });

      // Backend rebroadcast: same flowId now failed (health-gate downgrade)
      await act(async () => {
        rerender(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'failed' }} />);
      });

      // History row lands with failed — observed status agrees, so no corrective alert
      historyBuilds = [{ flowId: 'f-hg', featureCode: 'F-HG', status: 'failed' }];
      await act(async () => {
        rerender(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'failed' }} limit={21} />);
      });
      await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('1'));

      const corrective = notifications.filter(n => String(n?.message || '').includes('post-checks'));
      expect(corrective.length).toBe(0);
    } finally {
      window.removeEventListener('compose:notify', onNotify);
    }
  });

  it('fetches on mount', async () => {
    historyBuilds = [
      { flowId: 'f1', featureCode: 'F-MOUNT', status: 'complete' },
    ];
    render(<HookHarness active={null} />);
    await waitFor(() => screen.getByTestId('loading').textContent === 'done');
    expect(screen.getByTestId('count').textContent).toBe('1');
    expect(screen.getByTestId('build-0').textContent).toBe('F-MOUNT');
    const buildsCalls = fetchCalls.filter(c => c.url.includes('/api/builds'));
    expect(buildsCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('refetches when active build reaches terminal status', async () => {
    historyBuilds = [];
    const { rerender } = render(<HookHarness active={{ flowId: 'f-run', featureCode: 'F-RUN', status: 'running' }} />);
    await waitFor(() => screen.getByTestId('loading').textContent === 'done');

    const callsBefore = fetchCalls.filter(c => c.url.includes('/api/builds')).length;

    // Now set terminal status
    historyBuilds = [{ flowId: 'f-run', featureCode: 'F-RUN', status: 'complete' }];
    rerender(<HookHarness active={{ flowId: 'f-run', featureCode: 'F-RUN', status: 'complete' }} />);

    await waitFor(() => {
      const callsAfter = fetchCalls.filter(c => c.url.includes('/api/builds')).length;
      expect(callsAfter).toBeGreaterThan(callsBefore);
    });
  });

  it('schedules 2.5s retry when flowId not in fetched builds', async () => {
    // Spy on setTimeout to detect that the 2500ms retry is scheduled
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    // First fetch returns empty — flowId not present
    historyBuilds = [];

    const { rerender } = render(<HookHarness active={{ flowId: 'f-missing', featureCode: 'F-X', status: 'running' }} />);
    await waitFor(() => screen.getByTestId('loading').textContent === 'done');

    // Clear any prior setTimeout calls from mount
    setTimeoutSpy.mockClear();

    // Transition to terminal — triggers refetch (flowId missing → schedules retry)
    await act(async () => {
      rerender(<HookHarness active={{ flowId: 'f-missing', featureCode: 'F-X', status: 'complete' }} />);
    });

    // Wait for the terminal-triggered refetch to complete
    await waitFor(() => {
      const calls = fetchCalls.filter(c => c.url.includes('/api/builds'));
      expect(calls.length).toBeGreaterThanOrEqual(2);
    }, { timeout: 3000 });

    // The 2500ms retry setTimeout should have been scheduled
    const retryTimers = setTimeoutSpy.mock.calls.filter(args => args[1] === 2500);
    expect(retryTimers.length).toBeGreaterThan(0);

    setTimeoutSpy.mockRestore();
  }, 10000);

  it('fires corrective notify when active said complete but history says failed', async () => {
    // Spy on the CustomEvent dispatch to detect notify()
    const dispatchedEvents = [];
    vi.spyOn(window, 'dispatchEvent').mockImplementation((evt) => {
      if (evt && evt.type === 'compose:notify') {
        dispatchedEvents.push(evt.detail || {});
      }
    });

    // First: active running
    historyBuilds = [];
    const { rerender } = render(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'running' }} />);
    await waitFor(() => screen.getByTestId('loading').textContent === 'done');

    // Transition to terminal 'complete' but history records it as 'failed'
    historyBuilds = [{ flowId: 'f-hg', featureCode: 'F-HG', status: 'failed' }];
    await act(async () => {
      rerender(<HookHarness active={{ flowId: 'f-hg', featureCode: 'F-HG', status: 'complete' }} />);
    });

    // Wait for the terminal effect to fire the refetch and then the alert check
    await waitFor(
      () => {
        const alertEvents = dispatchedEvents.filter(d => d?.message && d.message.includes('post-checks'));
        expect(alertEvents.length).toBeGreaterThan(0);
      },
      { timeout: 3000 },
    );
  }, 10000);

  it('does NOT fire corrective notify when statuses agree (both failed)', async () => {
    const dispatchedEvents = [];
    vi.spyOn(window, 'dispatchEvent').mockImplementation((evt) => {
      if (evt && evt.type === 'compose:notify') {
        dispatchedEvents.push(evt.detail || {});
      }
    });

    historyBuilds = [];
    const { rerender } = render(<HookHarness active={{ flowId: 'f-agree', featureCode: 'F-AGREE', status: 'running' }} />);
    await waitFor(() => screen.getByTestId('loading').textContent === 'done');

    // active.status = failed, history also = failed — should NOT alert
    historyBuilds = [{ flowId: 'f-agree', featureCode: 'F-AGREE', status: 'failed' }];
    await act(async () => {
      rerender(<HookHarness active={{ flowId: 'f-agree', featureCode: 'F-AGREE', status: 'failed' }} />);
    });

    // Wait for the refetch to complete
    await waitFor(
      () => {
        const calls = fetchCalls.filter(c => c.url.includes('/api/builds'));
        expect(calls.length).toBeGreaterThanOrEqual(2);
      },
      { timeout: 3000 },
    );

    const alertEvents = dispatchedEvents.filter(d => d?.message && d.message.includes('post-checks'));
    expect(alertEvents.length).toBe(0);
  }, 10000);
});
