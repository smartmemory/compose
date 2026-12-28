/**
 * buildFailure: why a build failed, as a sentence for a person.
 *
 * The record keeps what the runner or the agent said, often a technical line ("MCP error -32603: ... spawn EPERM"). A reason
 * that already is plain stays as it is. A technical one becomes a sentence, and its own text stays behind it.
 */

/** What the record of a stopped build says: asked for on a page, by Ctrl+C or from outside. */
const STOPPED = /^(flow_cancelled|abort|signal:SIG[A-Z]+)$/i;

/** Tried in this order, the first match wins. Only for causes the text really names. */
const CAUSES = [
  [STOPPED, 'The build was stopped.'],
  [/^setup:/i, 'The project is not set up for a build, so no agent was started.'],
  [/\b(spawn|posix_spawn)\b.*\b(EPERM|EACCES)\b/is, 'The agent could not be started: this computer did not allow it.'],
  [/\b(spawn|posix_spawn)\b.*\bENOENT\b/is, 'The agent could not be started: its program was not found on this computer.'],
  [/\bENOSPC\b/, 'The disk of this computer is full.'],
  [/\b(rate limit|usage limit|quota exceeded|too many requests)\b/i, 'The agent has reached its usage limit. Try again later.'],
  [/\b(not logged in|unauthorized|authentication[ _]error|invalid api key)\b/i, 'The agent is not signed in.'],
  [/\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EPIPE|socket hang up|fetch failed|connection closed)\b/i, 'The connection to the agent was lost.'],
  [/\b(ETIMEDOUT|-32001|request timed out)\b/i, 'The agent did not answer in time.'],
];

/** Signs of text written for a program: an error code, an error class, a file path, a stack, a record. */
const TECHNICAL = /\bMCP error\b|-32\d{3}\b|^\w*(Error|Exception)\b|\bE[A-Z]{4,}\b|(^|[\s('"])(\/[\w.@-]+){2,}|\n\s+at |^[a-z]+(_[a-z]+)+$|^\s*[[{]/m;

/**
 * @param {unknown} reason what the record says
 * @returns {{ text: string, raw: string|null } | null} `raw` only when the sentence replaced it, null when no reason is there
 */
export function failureWords(reason) {
  const raw = typeof reason === 'string' ? reason.trim() : '';
  if (!raw) return null;
  const score = /^Health score (\d+) below threshold (\d+)$/.exec(raw);
  if (score) return { text: `The result scored ${score[1]}. This project asks for at least ${score[2]}.`, raw: null };
  const cause = CAUSES.find(([sign]) => sign.test(raw));
  // A sentence that names its cause in plain words needs no other one.
  if (cause && (TECHNICAL.test(raw) || STOPPED.test(raw) || /^setup:/i.test(raw))) return { text: cause[1], raw };
  if (TECHNICAL.test(raw)) return { text: 'The build stopped on a technical error.', raw };
  return { text: raw, raw: null };
}
