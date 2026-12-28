import React from 'react';
import { it, expect } from 'vitest';
import { render } from '@testing-library/react';
import AgentRelayFeed from '../../src/components/vision/shared/AgentRelayFeed.jsx';
import { handleVisionMessage } from '../../src/components/vision/visionMessageHandler.js';

it('keeps delayed errors and relays off a reused agent name', () => {
  let agents = [], errors = [], relays = [], session = { id: 's', active: true, errorCount: 0 };
  const send = msg => handleVisionMessage(msg, {}, {
    setAgentErrors: update => { errors = update(errors); },
    setSessionState: update => { session = update(session); },
    setAgentRelays: update => { relays = update(relays); },
    setSpawnedAgents: update => { agents = update(agents); },
  });
  for (const attemptId of ['old', 'fresh']) {
    send({ type: 'agentSpawned', agentId: 'a', attemptId });
    send({ type: 'agentRelay', toAgentId: 'a', attemptId, messagePreview: attemptId + ' relay' });
    send({ type: 'agentError', agentId: 'a', attemptId, parentSessionId: attemptId === 'old' ? 'previous' : 's', message: attemptId + ' failure' });
  }
  send({ type: 'agentComplete', agentId: 'a', attemptId: 'old', status: 'failed' });
  send({ type: 'agentError', agentId: 'b', attemptId: 'fresh', message: 'another agent' });
  send({ type: 'agentError', agentId: 'a', message: 'unknown attempt' });
  expect(session.errorCount).toBe(2);
  expect(agents).toHaveLength(1);
  expect(agents[0].status).toEqual('running');
  const { container, unmount } = render(<AgentRelayFeed {...agents[0]} relays={relays} errors={errors} />);
  expect(container.textContent).toContain('fresh relay');
  expect(container.textContent).toContain('fresh failure');
  expect(container.textContent).not.toMatch(/old|unknown|another/);
  unmount();
});
