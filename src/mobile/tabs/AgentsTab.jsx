import React, { useState, useCallback } from 'react';
import { useLiveAgents } from '../hooks/useLiveAgents.js';
import { useInteractiveSession } from '../hooks/useInteractiveSession.js';
import AgentCard from '../components/AgentCard.jsx';
import AgentDetailView from '../components/AgentDetailView.jsx';
import InteractiveSessionCard from '../components/InteractiveSessionCard.jsx';
import GateCard from '../components/GateCard.jsx';
import GatePromptSheet from '../components/GatePromptSheet.jsx';
import { notLoadedWords } from '../../lib/sourceWords.js';

/**
 * AgentsTab — receives gate state and resolveGate from the shell (MobileApp).
 * useLiveAgents and useInteractiveSession remain local.
 */
export default function AgentsTab({ gates = [], items = [], gatesLoading = false, gatesError, resolveGate }) {
  const { agents, loading: agentsLoading, error: agentsError, offline, asOf, refetch: refetchAgents } = useLiveAgents();
  const session = useInteractiveSession();

  const [activeAgent, setActiveAgent] = useState(null);
  const [activeGate, setActiveGate] = useState(null);

  // The open page shows the agent as the list last read it, not as it was when tapped. A running agent is always listed,
  // so one that a complete read no longer has is not running any more.
  const listedAgent = activeAgent && agents.find((a) => (a.agentId || a.id) === (activeAgent.agentId || activeAgent.id) && a.attemptId === activeAgent.attemptId);
  const shownAgent = activeAgent && (listedAgent ?? (agentsLoading || agentsError ? activeAgent : { ...activeAgent, status: 'ended' }));

  const itemOf = (gate) => items.find((row) => row.id === gate.itemId);
  const currentGate = activeGate && gates.find(g => g.id === activeGate.id);
  const unavailable = gatesLoading || gatesError ? 'Waiting for current gate evidence.'
    : !currentGate || currentGate.reviewVersion !== activeGate?.reviewVersion
      ? 'This gate changed or closed. Reopen the current gate to decide.' : null;

  const onAfterKill = useCallback(() => {
    refetchAgents();
    setActiveAgent(null);
  }, [refetchAgents]);

  return (
    <section data-testid="mobile-tab-agents" className="m-agents-tab">
      <div className="m-section" data-testid="mobile-section-spawned">
        <h2 className="m-section-title">Spawned agents</h2>
        {agentsLoading ? (
          <div className="m-empty">Loading agents…</div>
        ) : agentsError ? (
          <div role="alert" className="m-agent-card-error">{notLoadedWords('Could not load spawned agents.', agentsError)}</div>
        ) : agents.length === 0 ? (
          <div className="m-empty">No spawned agents.</div>
        ) : (
          <div className="m-stack">
            {agents.map((a) => (
              <AgentCard
                key={a.agentId || a.id}
                agent={a}
                onOpen={setActiveAgent}
                onAfterKill={onAfterKill}
              />
            ))}
          </div>
        )}
      </div>

      <div className="m-section" data-testid="mobile-section-session">
        <h2 className="m-section-title">Interactive session</h2>
        <InteractiveSessionCard session={session} />
      </div>

      <div className="m-section" data-testid="mobile-section-gates">
        <h2 className="m-section-title">Pending gates</h2>
        {gatesLoading ? (
          <div className="m-empty">Loading gates…</div>
        ) : gatesError ? (
          <div role="alert" className="m-agent-card-error">{notLoadedWords('Could not load pending gates.', gatesError)}</div>
        ) : gates.length === 0 ? (
          <div className="m-empty">No pending gates.</div>
        ) : (
          <div className="m-stack">
            {gates.map((g) => (
              <GateCard key={g.id} gate={g} item={itemOf(g)} onOpen={setActiveGate} />
            ))}
          </div>
        )}
      </div>

      {activeAgent && (
        <AgentDetailView agent={shownAgent} offline={offline} asOf={asOf} onClose={() => setActiveAgent(null)} />
      )}
      {activeGate && (
        <GatePromptSheet
          gate={activeGate}
          item={itemOf(activeGate)}
          unavailable={unavailable}
          onResolve={resolveGate}
          onClose={() => setActiveGate(null)}
        />
      )}
    </section>
  );
}
