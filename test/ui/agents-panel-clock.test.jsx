// A08 F9: the clock of a stopped agent went on, its text stood on a solid accent box, and Status said nothing runs while an agent ran.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const sockets = [];
let AgentPanel, AgentCard, AgentStatusPill, useVisionStore, tree = [];
beforeEach(async () => {
  sockets.length = 0;
  vi.resetModules();
  vi.stubGlobal('WebSocket', class { constructor() { sockets.push(this); } close() {} send() {} });
  vi.stubGlobal('fetch', async (url) => ({ ok: true, status: 200, text: async () => '', json: async () => (String(url).includes('/api/agents/tree') ? { agents: tree } : {}) }));
  AgentPanel = (await import('../../src/components/vision/AgentPanel.jsx')).default;
  AgentCard = (await import('../../src/components/shared/AgentCard.jsx')).default;
  ({ AgentStatusPill } = await import('../../src/components/cockpit/HeaderStatus.jsx'));
  ({ useVisionStore } = await import('../../src/components/vision/useVisionStore.js'));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const LONG_AGO = Date.now() - 292_000;
const at = (ms) => new Date(LONG_AGO + ms).toISOString();
const killed = { agentId: 'one', attemptId: 'a', agentType: 'claude', status: 'killed', startedAt: at(0), completedAt: at(4000) };

it('a stopped agent shows how long it lived, not the time since it began', () => {
  const { container, unmount } = render(<AgentPanel spawnedAgents={[killed]} agentRelays={[]} />);
  expect(container.textContent).toContain('killed4s');
  expect(container.textContent).not.toContain('4m');
  unmount();
  render(<AgentPanel spawnedAgents={[{ ...killed, completedAt: null }]} agentRelays={[]} />);
  expect(document.body.textContent).toMatch(/killed$/);
  cleanup();
  render(<AgentCard agent={{ ...killed, completedAt: undefined }} />);
  expect(document.body.textContent).not.toMatch(/\d+(s|m)/);
});

it('a page opened later knows when the agent ended', async () => {
  tree = [killed];
  useVisionStore.getState();
  await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
  sockets[0].onopen();
  await waitFor(() => expect(useVisionStore.getState().spawnedAgents[0]?.completedAt).toBe(at(4000)));
});

it('the text of the Session tab stands on a quiet ground and the tabs wrap', () => {
  const { container } = render(<AgentPanel spawnedAgents={[killed]} agentRelays={[]} />);
  expect(container.innerHTML).not.toContain('--accent)');
  expect(screen.getByText('Session').parentElement.className).toContain('flex-wrap');
});

it('Status names a running agent that was started here', () => {
  render(<AgentStatusPill wrap />);
  expect(screen.getByTestId('header-agent-status').textContent).toContain('No current activity reported');
  act(() => useVisionStore.setState({ spawnedAgents: [killed, { ...killed, agentId: 'two', status: 'running', completedAt: null }] }));
  expect(screen.getByTestId('header-agent-status').textContent).toBe('Compose agent events · 1 agent running');
});
