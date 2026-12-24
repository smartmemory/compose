/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A08-F2): an open page asks for the agents again when the server comes back, and says 'ended'
 * or that it is not known, in words, on the desktop and the phone card.
 */
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import DesktopCard from '../../src/components/shared/AgentCard.jsx';
import AgentPanel from '../../src/components/vision/AgentPanel.jsx';
import PhoneCard from '../../src/mobile/components/AgentCard.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetModules(); });

it('an open page stops saying running once the restarted server says the agent ended', async () => {
  const sockets = [];
  vi.stubGlobal('WebSocket', class { constructor() { sockets.push(this); } close() {} send() {} });
  let agents = [{ agentId: 'one', attemptId: 'a', status: 'running' }, { agentId: 'two', attemptId: 'b', status: 'running' }, { agentId: 'three', attemptId: 'c' }];
  vi.stubGlobal('fetch', async (url) => ({ ok: true, status: 200, text: async () => '', json: async () => (String(url).includes('/api/agents/tree') ? { agents } : {}) }));
  const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
  useVisionStore.getState();
  await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
  const status = () => useVisionStore.getState().spawnedAgents.map((a) => a.status);
  sockets[0].onopen();
  await waitFor(() => expect(status()).toEqual(['running', 'running', 'unknown']));

  agents = [{ agentId: 'one', attemptId: 'a', status: 'ended' }, { agentId: 'two', attemptId: 'later attempt', status: 'ended' }];
  sockets[0].onopen();
  await waitFor(() => expect(status()).toEqual(['ended', 'running', 'unknown']));
});

const agent = (status) => ({ agentId: 'one', agentType: 'claude', status, startedAt: '2026-12-24T04:00:00Z' });
it('the cards use words, and show no running time for an end nobody saw', () => {
  for (const Card of [DesktopCard, PhoneCard]) {
    const { container, unmount } = render(<Card agent={agent('unknown')} />);
    expect(container.textContent).toContain('not known if it still runs');
    unmount();
  }
  render(<DesktopCard agent={agent('ended')} />);
  expect(screen.getByText('ended').className).toContain('text-muted-foreground');
  expect(document.body.textContent).not.toMatch(/\dh|\dm/);
});

it('the agents panel uses the same words, with no clock and no failure mark for an end nobody saw', () => {
  const { container } = render(<AgentPanel spawnedAgents={[agent('ended'), { ...agent('unknown'), agentId: 'two' }]} />);
  const list = screen.getByText('Subagents').parentElement;
  expect(list.textContent).toBe('Subagentsclaudeendedclaudenot known if it still runs');
  expect(container.innerHTML).not.toContain('--destructive');
});
