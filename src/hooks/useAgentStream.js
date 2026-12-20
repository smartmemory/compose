/**
 * useAgentStream — React hook wrapping the pure agentStream.js consumer.
 *
 * Subscribes to /api/agent/stream and exposes the rolling event list (capped at
 * `max`). When `agentId` is provided, events are filtered to those whose payload
 * carries a matching agentId / agent_id / id field. Build consumers can filter
 * by flowId, including child flows. The unfiltered consumer is
 * kept for AgentStream.jsx (desktop) which derives agent state from message
 * type + _source rather than agent id.
 */

import { useEffect, useRef, useState, useMemo } from 'react';
import { createAgentStream, defaultAgentStreamUrl } from '../lib/agentStream.js';

function payloadAgentId(p) {
  if (!p || typeof p !== 'object') return null;
  return p.agentId || p.agent_id || p.id || null;
}

export function useAgentStream({ url, agentId, attemptId, flowId, max = 500, enabled = true } = {}) {
  const [events, setEvents] = useState([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState(null);
  const closedRef = useRef(null);

  const resolvedUrl = useMemo(() => url || defaultAgentStreamUrl(), [url]);

  useEffect(() => {
    if (!enabled || !resolvedUrl) return undefined;
    setEvents([]);
    setConnected(false);
    setError(null);
    const handle = createAgentStream({
      url: resolvedUrl,
      onOpen: () => {
        setConnected(true);
        setError(null);
      },
      onError: setError,
      onClose: () => setConnected(false),
      onEvent: (payload /*, name */) => {
        setEvents(prev => {
          const next = prev.length >= max ? prev.slice(prev.length - max + 1) : prev.slice();
          next.push(payload);
          return next;
        });
      },
    });
    closedRef.current = handle;
    return () => {
      try { handle.close(); } catch { /* */ }
    };
  }, [resolvedUrl, enabled, max]);

  const filtered = useMemo(() => {
    if (flowId) {
      return events.filter(e => e?._source === 'build' && (
        e.flowId === flowId || e.parentFlowId === flowId || e.lane?.flowId === flowId ||
        (e.type === 'buildStreamEvent' && e.event?.flow_id === flowId)
      ));
    }
    if (!agentId) return events;
    return events.filter(e => {
      const id = payloadAgentId(e);
      return id === agentId && (!attemptId || e.attemptId === attemptId);
    });
  }, [events, agentId, attemptId, flowId]);

  return { events: filtered, allEvents: events, connected, error };
}
