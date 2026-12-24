/** Reading a stored session. It keeps reads, writes and summaries per item it touched, not as totals. Null = nobody measured it. */
export function touched(session, field) {
  if (Number.isFinite(session[field])) return session[field];
  const counts = Object.values(session.items ?? {}).map((i) => i?.[field]).filter(Number.isFinite);
  return counts.length ? counts.reduce((a, b) => a + b, 0) : null;
}

export function lastSummary(session) {
  if (typeof session.summary === 'string') return session.summary;
  const last = Object.values(session.items ?? {}).flatMap((i) => (Array.isArray(i?.summaries) ? i.summaries : [])).at(-1);
  return typeof last === 'string' ? last : (typeof last?.summary === 'string' ? last.summary : null);
}

/** A row of GET /api/session/history in the shape the sessions list shows. */
export function storedSession(session) {
  return {
    ...session,
    status: session.status ?? (session.endedAt ? 'completed' : 'active'),
    agent: session.agent ?? 'claude',
    reads: touched(session, 'reads'),
    writes: touched(session, 'writes'),
    summary: lastSummary(session),
    stored: true,
  };
}
