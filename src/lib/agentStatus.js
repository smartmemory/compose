/** The word a screen shows for a spawned agent's status. 'ended' and 'unknown' come from the server's look at the process (GET /api/agents/tree). */
const WORDS = { ended: 'ended', unknown: 'not known if it still runs' };

/** How, or whether, it ended was not seen: no end time, no success and no failure to show. */
export const isUnseenEnd = (status) => status === 'ended' || status === 'unknown';

export const agentStatusWord = (status) => WORDS[status] ?? status ?? WORDS.unknown;

/** How long it ran, in ms: up to now while it runs, up to its recorded end after that. Null when the start or the end is not known. */
export function agentElapsed(agent, now = Date.now()) {
  const end = agent.status === 'running' ? now : Date.parse(agent.completedAt);
  const ms = end - Date.parse(agent.startedAt);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}
