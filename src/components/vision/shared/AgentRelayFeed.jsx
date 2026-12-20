import React, { useMemo } from 'react';

function relativeTime(ts) {
  if (!ts) return '';
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if (diff < 5) return 'now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

/**
 * AgentRelayFeed — shows dispatch/result relay messages for a given agent.
 */
function AgentRelayFeed({ agentId, attemptId, relays, errors }) {
  const filtered = useMemo(() => {
    if (!relays || !agentId) return [];
    return relays.filter(r => r.attemptId === attemptId && (r.fromAgentId === agentId || r.toAgentId === agentId));
  }, [relays, agentId, attemptId]);

  const failures = (errors || []).filter(e => attemptId && e.attemptId === attemptId && e.agentId === agentId);
  if (!filtered.length && !failures.length) return null;

  return (
    <div>
      {failures.map((error, i) => <p key={i} className="text-xs text-destructive break-words">{error.message}</p>)}
      {filtered.length > 0 && <p className="text-[10px] font-medium uppercase tracking-wider mb-0.5"
         style={{ color: 'hsl(var(--muted-foreground))' }}>
        Relays
      </p>}
      <div className="space-y-0.5">
        {filtered.map((relay, i) => {
          const isResult = relay.direction === 'result';
          return (
            <div key={relay.id || i} className="flex items-start gap-1 text-[10px] font-mono">
              <span className={isResult ? 'text-foreground shrink-0' : 'text-muted-foreground shrink-0'}>
                {isResult ? '\u2192' : '\u2190'}
              </span>
              <span className={isResult ? 'text-foreground truncate' : 'text-muted-foreground truncate'}
                    title={relay.messagePreview}>
                {relay.messagePreview}
              </span>
              <span className="text-muted-foreground opacity-50 ml-auto shrink-0 tabular-nums">
                {relativeTime(relay.timestamp)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default React.memo(AgentRelayFeed);
