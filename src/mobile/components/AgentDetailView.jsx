import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAgentStream } from '../../hooks/useAgentStream.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { withComposeToken } from '../../lib/compose-api.js';
import { agentStatusWord } from '../../lib/agentStatus.js';
import Refusal from '../../components/shared/Refusal.jsx';
import ConnectionNotice from './ConnectionNotice.jsx';


function eventLine(evt, idx) {
  if (typeof evt === 'string') return evt;
  if (evt?.type && evt?.message) return `[${evt.type}] ${typeof evt.message === 'string' ? evt.message : JSON.stringify(evt.message)}`;
  if (evt?.type) return `[${evt.type}] ${JSON.stringify(evt).slice(0, 240)}`;
  try { return JSON.stringify(evt); } catch { return `(unserializable #${idx})`; }
}

export default function AgentDetailView({ agent, onClose, offline = false, asOf = null }) {
  const id = agent?.agentId || agent?.id;
  const { events } = useAgentStream({ agentId: id, attemptId: agent?.attemptId });
  const bottomRef = useRef(null);
  const [killing, setKilling] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [events.length]);

  const handleKill = useCallback(async () => {
    if (!id) return;
    setKilling(true);
    setError(null);
    try {
      const res = await wsFetch(`/api/agent/${encodeURIComponent(id)}/stop`, {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ attemptId: agent.attemptId }),
      });
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch { /* */ }
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setKilling(false);
    }
  }, [agent.attemptId, id]);

  if (!agent) return null;

  return (
    <div className="m-overlay" data-testid="mobile-agent-detail" role="dialog" aria-modal="true">
      <header className="m-overlay-header">
        <div className="m-overlay-header-inner">
          <div className="m-overlay-title" title={id}>{id}</div>
          <span className="m-status-pill" data-status={agent.status}>{offline ? `Last reading: ${agentStatusWord(agent.status)}` : agentStatusWord(agent.status)}</span>
        </div>
        <div className="m-overlay-actions">
          <button
            type="button"
            className="m-btn m-btn-danger m-btn-sm"
            disabled={killing || !['running', 'unknown'].includes(agent.status)}
            onClick={handleKill}
            data-testid="mobile-agent-detail-kill"
          >
            {killing ? 'Killing…' : 'Kill'}
          </button>
          <button
            type="button"
            className="m-btn m-btn-sm"
            onClick={onClose}
            data-testid="mobile-agent-detail-close"
          >
            Close
          </button>
        </div>
      </header>
      {offline && <div className="m-build-card-meta m-build-detail-note"><ConnectionNotice asOf={asOf} /></div>}

      <div className="m-overlay-body m-agent-log">
        {agent.attemptId && <p style={{ overflowWrap:'anywhere' }}>Attempt {agent.attemptId}</p>}
        {events.length === 0 ? (
          <div className="m-empty">No live events for this agent yet.</div>
        ) : (
          events.map((e, i) => (
            <div key={i} className="m-agent-log-line">{eventLine(e, i)}</div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {error && <div className="m-agent-card-error"><Refusal text={error} /></div>}
    </div>
  );
}
