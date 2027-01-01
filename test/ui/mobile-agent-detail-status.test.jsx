import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import AgentsTab from '../../src/mobile/tabs/AgentsTab.jsx';

let sockets = [];
class FakeWS {
  constructor(url) { this.url = url; sockets.push(this); }
  close() {}
}

describe('the open agent page', () => {
  let agents;
  let failTree;

  beforeEach(() => {
    sockets = [];
    Element.prototype.scrollIntoView = () => {};
    agents = [{ agentId: 'agent-1', status: 'running', startedAt: new Date().toISOString() }];
    failTree = false;
    globalThis.EventSource = class { addEventListener() {} close() {} };
    globalThis.WebSocket = FakeWS;
    globalThis.fetch = vi.fn(async (url) => {
      if (!String(url).includes('/api/agents/tree')) return new Response('{}', { status: 200 });
      if (failTree) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ agents }), { status: 200 });
    });
  });

  async function openThenReadAgain(change) {
    render(<AgentsTab gates={[]} resolveGate={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('mobile-agent-card-agent-1'));
    const page = screen.getByRole('dialog');
    expect(page.querySelector('.m-status-pill').dataset.status).toBe('running');
    change();
    const reads = globalThis.fetch.mock.calls.length;
    await act(async () => {
      for (const ws of sockets) ws.onmessage?.({ data: JSON.stringify({ type: 'agentKilled' }) });
    });
    await waitFor(() => expect(globalThis.fetch.mock.calls.length).toBeGreaterThan(reads));
    return page;
  }

  it('is no longer running, and cannot be killed, once a complete read no longer lists the agent', async () => {
    const page = await openThenReadAgain(() => { agents = []; });
    await waitFor(() => expect(page.querySelector('.m-status-pill').dataset.status).toBe('ended'));
    expect([...page.querySelectorAll('button')].find((b) => b.textContent === 'Kill').disabled).toBe(true);
  });

  it('can still be asked to stop when it is not known whether the agent runs', async () => {
    agents = [{ ...agents[0], status: 'unknown' }];
    render(<AgentsTab gates={[]} resolveGate={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('mobile-agent-card-agent-1'));
    expect(screen.getByTestId('mobile-agent-detail-kill').disabled).toBe(false);
  });

  it('keeps what it last showed when the read fails', async () => {
    const page = await openThenReadAgain(() => { failTree = true; });
    await screen.findByText(/Could not load spawned agents/);
    expect(page.querySelector('.m-status-pill').dataset.status).toBe('running');
  });
});
