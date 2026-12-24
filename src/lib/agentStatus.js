/** The word a screen shows for a spawned agent's status. 'ended' and 'unknown' come from the server's look at the process (GET /api/agents/tree). */
const WORDS = { ended: 'ended', unknown: 'not known if it still runs' };

/** How, or whether, it ended was not seen: no end time, no success and no failure to show. */
export const isUnseenEnd = (status) => status === 'ended' || status === 'unknown';

export const agentStatusWord = (status) => WORDS[status] ?? status ?? WORDS.unknown;
