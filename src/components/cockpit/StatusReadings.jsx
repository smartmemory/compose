import React, { useCallback, useEffect, useRef, useState } from 'react';
import { readAgentSession } from '../../lib/agentSessionStatus.js';
import { INITIAL_SOURCE, sourceFail, sourceOk } from '../../lib/sourceState.js';
import { refreshFleet } from '../../lib/fleetPoller.js';
import { readingTime } from '../../../lib/reading-age.js';
import { oldFleetAt } from './fleetLogic.js';

function stamp(time) {
  return time ? new Date(time).toLocaleString() : 'time unknown';
}

// Check the interactive service only while the status detail is visible.
// A successful response says nothing about queue capacity or background jobs.
export default function StatusReadings({ fleet }) {
  const [agent, setAgent] = useState(INITIAL_SOURCE);
  const current = useRef(null);
  const [refreshing, setRefreshing] = useState(false);
  const check = useCallback(async () => {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    const timer = setTimeout(() => request.abort(), 8000);
    setAgent(prev => ({ ...prev, loading: true }));
    try {
      const result = await readAgentSession(request.signal);
      if (current.current === request) setAgent(sourceOk({ active: result.active }));
    } catch (err) {
      if (current.current === request) {
        const problem = request.signal.aborted ? 'Timed out' : err;
        setAgent(prev => sourceFail(prev, problem));
      }
    } finally {
      clearTimeout(timer);
    }
  }, []);
  useEffect(() => {
    check();
    window.addEventListener('online', check);
    return () => {
      current.current?.abort();
      current.current = null;
      window.removeEventListener('online', check);
    };
  }, [check]);
  const state = agent.data?.active ? 'active' : 'idle';
  // The time of the reading itself, not of our asking: a reading may lie there for days (C9-G01-2).
  const fleetAt = readingTime(fleet.data?.sources?.sm_status) ?? fleet.fetchedAt;
  const fleetWord = fleet.error ? 'Last read' : oldFleetAt(fleet.data) ? 'Old reading' : 'Read';
  return <span className="mt-2 flex flex-col gap-2 border-t border-border pt-2 text-xs [overflow-wrap:anywhere]">
    <span role="status" data-testid="status-agent-source">
      Interactive agent · {agent.error ? 'Unavailable · '+agent.error : agent.loading ? 'Checking…' : 'Connected · '+state}
      {agent.data && <span className="block text-muted-foreground">
        {agent.error || agent.loading ? 'Last read · '+state : 'Read'} · {stamp(agent.fetchedAt)}
      </span>}
    </span>
    <span data-testid="status-fleet-time" className="text-muted-foreground">
      Fleet · {fleet.data?.refreshing?.length ? 'Refreshing · last read ' + stamp(fleetAt) : fleet.loading ? 'Loading…' : fleet.fetchedAt ? fleetWord+' · '+stamp(fleetAt) : 'No successful read'}
    </span>
    <button type="button" className="self-start text-primary underline" disabled={refreshing} onClick={async () => {
      setRefreshing(true);
      try { await Promise.all([check(), refreshFleet()]); }
      finally { setRefreshing(false); }
    }}>Refresh status</button>
  </span>;
}
