import { agentServerUrl } from './agentServer.js';
import { wsFetch } from './wsFetch.js';

export async function readAgentSession(signal) {
  const response = await wsFetch(agentServerUrl('/api/agent/session/status'), { signal });
  if (!response.ok) {
    if ([401,403].includes(response.status)) throw new Error('Access required');
    throw new Error('Agent service unavailable (' + response.status + ')');
  }
  const data = await response.json();
  if (typeof data?.active !== 'boolean' || (data.sessionId != null && typeof data.sessionId !== 'string')) {
    throw new Error('Invalid agent status');
  }
  return { active: data.active, sessionId: data.sessionId || null };
}
