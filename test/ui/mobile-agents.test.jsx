import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import AgentsTab from '../../src/mobile/tabs/AgentsTab.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

// Stub EventSource (jsdom does not have it). Records URL + holds onerror so
// we never try to open a real network connection.
class FakeEventSource {
  constructor(url) { this.url = url; this.readyState = 0; FakeEventSource.instances.push(this); }
  addEventListener() {}
  close() { this.readyState = 2; }
  set onopen(_) {}
  set onmessage(_) {}
  set onerror(_) {}
}
FakeEventSource.instances = [];

// WebSocket stub
class FakeWS {
  constructor(url) { this.url = url; FakeWS.instances.push(this); }
  close() {}
  set onmessage(_) {}
  set onerror(_) {}
  set onclose(_) {}
}
FakeWS.instances = [];

const SAMPLE_AGENTS = [
  { agentId: 'agent-1', status: 'running', startedAt: new Date().toISOString() },
  { agentId: 'agent-2', status: 'completed', startedAt: new Date().toISOString() },
];

const SAMPLE_GATES = [
  { id: 'F:s1:1', flowId: 'F', stepId: 's1', toPhase: 'design', summary: 'Review design', status: 'pending' },
];

let fetchCalls = [];

function installFetchMock() {
  fetchCalls = [];
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    const u = String(url);
    if (u.includes('/api/agents/tree')) {
      return new Response(JSON.stringify({ sessionId: null, agents: SAMPLE_AGENTS }), { status: 200 });
    }
    if (u.includes('/api/vision/gates') && (!opts.method || opts.method === 'GET')) {
      return new Response(JSON.stringify({ gates: SAMPLE_GATES }), { status: 200 });
    }
    if (u.includes('/api/vision/gates/') && opts.method === 'POST') {
      return new Response(JSON.stringify({ ok: true, gateId: 'F:s1:1' }), { status: 200 });
    }
    if (u.includes('/api/agent/session/status')) {
      return new Response(JSON.stringify({ active: true, sessionId: 'sess-1' }), { status: 200 });
    }
    if (u.endsWith('/stop') && opts.method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.includes('/api/agent/message') || u.includes('/api/agent/session')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  });
}

describe('<AgentsTab>', () => {
  beforeEach(() => {
    setSensitiveToken('test-token');
    globalThis.EventSource = FakeEventSource;
    globalThis.WebSocket = FakeWS;
    FakeEventSource.instances = [];
    FakeWS.instances = [];
    installFetchMock();
  });

  afterEach(() => {
    setSensitiveToken(null);
  });

  it('renders three sections: spawned, interactive session, pending gates', async () => {
    render(<AgentsTab gates={SAMPLE_GATES} gatesLoading={false} resolveGate={vi.fn(async () => ({ ok: true }))} />);
    expect(screen.getByTestId('mobile-section-spawned')).toBeTruthy();
    expect(screen.getByTestId('mobile-section-session')).toBeTruthy();
    expect(screen.getByTestId('mobile-section-gates')).toBeTruthy();
  });

  it('renders an AgentCard per spawned agent and Kill calls /stop with x-compose-token', async () => {
    render(<AgentsTab gates={[]} gatesLoading={false} resolveGate={vi.fn()} />);
    await waitFor(() => screen.getByTestId('mobile-agent-card-agent-1'));
    expect(screen.getByTestId('mobile-agent-card-agent-2')).toBeTruthy();

    const killBtn = screen.getByTestId('mobile-agent-kill-agent-1');
    expect(killBtn).toBeTruthy();

    await act(async () => {
      fireEvent.click(killBtn);
    });

    const stopCall = fetchCalls.find(c => c.url.includes('/api/agent/agent-1/stop'));
    expect(stopCall).toBeTruthy();
    expect(stopCall.opts.method).toBe('POST');
    expect(stopCall.opts.headers['x-compose-token']).toBe('test-token');
  });

  it('keeps an open decision bound to its reviewed artifact during a refresh', async () => {
    const resolveGate = vi.fn();
    const record = {...SAMPLE_GATES[0], reviewVersion:'first', artifactSnapshot:'Original document'};
    const {rerender} = render(<AgentsTab gates={[record]} resolveGate={resolveGate}/>);
    fireEvent.click(await screen.findByTestId('mobile-gate-card-F:s1:1'));
    expect(screen.getByText('Original document')).toBeTruthy();
    fireEvent.click(screen.getByTestId('mobile-gate-outcome-approve'));
    rerender(<AgentsTab gates={[{...record,reviewVersion:'second'}]} resolveGate={resolveGate}/>);
    expect(screen.getByText(/gate changed or closed/)).toBeTruthy();
    const submit = screen.getByTestId('mobile-gate-submit');
    expect(submit.disabled).toBe(true);
    fireEvent.submit(submit.closest('form'));
    expect(resolveGate).not.toHaveBeenCalled();
  });

  it('names a waiting approval by its work, never by an id', async () => {
    const gate = { id: 'b7a4d0c2-1111-4222-8333-944455558888', flowId: 'run-7f3e', stepId: 'design_gate', itemId: 'item-1', toPhase: 'blueprint', summary: 'Read the design', status: 'pending' };
    render(<AgentsTab gates={[gate]} items={[{ id: 'item-1', title: 'Weekly report as a file' }]} resolveGate={vi.fn()} />);
    const card = await screen.findByTestId(`mobile-gate-card-${gate.id}`);
    expect(card.textContent).toContain('Review Design — Weekly report as a file');
    fireEvent.click(card);
    const sheet = screen.getByTestId('mobile-gate-sheet');
    expect(sheet.textContent).toContain('Review Design — Weekly report as a file');
    for (const shown of [card.textContent, sheet.textContent]) expect(shown).not.toMatch(/b7a4d0c2|run-7f3e|design_gate/);
  });

  it('a waiting approval without a known item still shows no id', async () => {
    render(<AgentsTab gates={[{ id: 'b7a4d0c2', stepId: 'x1', status: 'pending' }]} resolveGate={vi.fn()} />);
    expect((await screen.findByTestId('mobile-gate-card-b7a4d0c2')).textContent).toBe('Gate');
  });

  it('renders a GateCard per pending gate, opens GatePromptSheet, approve calls resolveGate', async () => {
    const resolveGate = vi.fn(async () => ({ ok: true, gateId: 'F:s1:1' }));
    render(<AgentsTab gates={SAMPLE_GATES} gatesLoading={false} resolveGate={resolveGate} />);
    await waitFor(() => screen.getByTestId('mobile-gate-card-F:s1:1'));

    fireEvent.click(screen.getByTestId('mobile-gate-card-F:s1:1'));
    expect(screen.getByTestId('mobile-gate-sheet')).toBeTruthy();

    // Sending back asks what should change first; nothing leaves the phone without it.
    fireEvent.click(screen.getByTestId('mobile-gate-outcome-revise'));
    await act(async () => { fireEvent.click(screen.getByTestId('mobile-gate-submit')); });
    expect(screen.getByTestId('mobile-gate-sheet').textContent).toContain('Say what should change');
    expect(resolveGate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('mobile-gate-outcome-approve'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('mobile-gate-submit'));
    });

    expect(resolveGate).toHaveBeenCalledWith(
      'F:s1:1',
      expect.objectContaining({ outcome: 'approve' })
    );
  });

  it('InteractiveSessionCard renders and shows the active sessionId', async () => {
    render(<AgentsTab gates={[]} gatesLoading={false} resolveGate={vi.fn()} />);
    expect(screen.getByTestId('mobile-interactive-session')).toBeTruthy();
    await waitFor(() => {
      const node = screen.getByTestId('mobile-interactive-session');
      expect(node.textContent.includes('sess-1') || node.textContent.includes('active')).toBe(true);
    });
  });
});
