import React, { useMemo, useState, useCallback } from 'react';
import { runVisionMutation } from './shared/visionMutation.js';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.jsx';
import { CheckCircle2, Circle, ArrowRight, Bot, FileText, Terminal, List } from 'lucide-react';
import { LIFECYCLE_PHASE_LABELS, LIFECYCLE_PHASE_ARTIFACTS, GATE_STEP_LABELS } from './constants.js';
import ArtifactDiff from '../shared/ArtifactDiff.jsx';
import AgentCard from '../shared/AgentCard.jsx';
import EntityLink from '../shared/EntityLink.jsx';
import { useNavigation } from '@/lib/navigation.jsx';
import EventTimeline from './EventTimeline.jsx';
import PhaseTimeline, { PHASES } from './PhaseTimeline.jsx';
import HomeSections from './HomeSections.jsx';
import { deriveHomeSections } from './homeSectionsState.js';
import { useConfirmWithReason } from '@/components/ui/DialogProvider.jsx';
import WhatLine from '../cockpit/what/WhatLine.jsx';

function relativeTime(isoString) {
  if (!isoString) return '';
  const diffMs = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function ActiveAgents({ spawnedAgents, activeBuild, sessionState, agentActivity }) {
  const nav = useNavigation();
  const openSessions = typeof nav?.openView === 'function' ? () => nav.openView('sessions') : undefined;
  const running = (spawnedAgents || []).filter(a => a.status === 'running');
  const recent = (spawnedAgents || [])
    .filter(a => a.status !== 'running')
    .slice(-3)
    .reverse();

  const artifacts = useMemo(() => {
    const expected = ['design.md', 'blueprint.md', 'plan.md', 'prd.md', 'architecture.md'];
    const completedSteps = new Set(
      (activeBuild?.steps || []).filter(s => s.status === 'done' || s.status === 'completed').map(s => s.id || s.name)
    );
    return expected.map(name => ({
      name,
      done: completedSteps.has(name) ||
        (activeBuild?.steps || []).some(s =>
          (s.status === 'done' || s.status === 'completed') &&
          (s.id?.includes(name.replace('.md', '')) || s.name?.includes(name.replace('.md', '')))
        ),
    }));
  }, [activeBuild]);

  return (
    <div className="space-y-3">
      {/* Running agents */}
      <div>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Agents</span>
        {running.length === 0 && recent.length === 0 && (
          <p className="text-[11px] text-muted-foreground/50 mt-1">No agents active</p>
        )}
        <div className="mt-1 space-y-1.5">
          {running.map((a, i) => (
            <AgentCard
              key={a.agentId || i}
              agent={a}
              onOpen={openSessions}
              toolCount={sessionState?.toolCount || 0}
              errorCount={sessionState?.errorCount || 0}
              currentTool={agentActivity?.tool}
              currentCategory={agentActivity?.category}
            />
          ))}
          {recent.map((a, i) => (
            <AgentCard
              key={a.agentId || `r-${i}`}
              agent={a}
              onOpen={openSessions}
            />
          ))}
        </div>
      </div>

      {/* Artifacts */}
      <div>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Artifacts</span>
        <div className="mt-1 space-y-1">
          {artifacts.map(art => (
            <div key={art.name} className="flex items-center gap-2">
              <FileText className={cn('w-3 h-3', art.done ? 'text-emerald-400' : 'text-muted-foreground/40')} />
              {/* COMP-UI-LINKS-2: a written artifact opens in the wiki; one not written yet (or no feature) says why */}
              {art.done && activeBuild?.featureCode ? (
                <EntityLink kind="file" id={`docs/features/${activeBuild.featureCode}/${art.name}`} label={art.name} className="text-[11px]" />
              ) : (
                <span className="text-[11px] font-mono text-muted-foreground/50" title={art.done ? 'No feature code on this build, so no path to open' : 'Not written yet'}>
                  {art.name}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PendingGates({ gates, allGates, items, onResolveGate }) {
  const confirmWithReason = useConfirmWithReason(); // COMP-COCKPIT-6
  const priorMap = useMemo(() => {
    const map = new Map();
    const resolved = (allGates || []).filter(g =>
      g.resolvedAt && (g.outcome === 'revised' || g.outcome === 'revise')
    ).sort((a, b) => new Date(b.resolvedAt) - new Date(a.resolvedAt));
    for (const pg of gates || []) {
      const prior = resolved.find(rg =>
        rg.stepId === pg.stepId && rg.itemId === pg.itemId
      );
      if (prior?.artifactSnapshot && pg.artifactSnapshot) {
        map.set(pg.id, { priorSnapshot: prior.artifactSnapshot, currentSnapshot: pg.artifactSnapshot });
      }
    }
    return map;
  }, [gates, allGates]);

  if (!gates || gates.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground/50 px-1">No gates pending.</p>
    );
  }
  return (
    <div className="space-y-2">
      {gates.map(gate => {
        const item = items.find(i => i.id === gate.itemId);
        const completeness = gate.artifactAssessment?.completeness;
        return (
          <div key={gate.id} className="px-3 py-2 rounded border border-border bg-muted/30">
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-foreground truncate">
                  {item?.title ?? 'Unknown'}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {GATE_STEP_LABELS[gate.stepId] ?? LIFECYCLE_PHASE_LABELS[gate.fromPhase] ?? gate.fromPhase ?? 'Gate'}
                  {completeness != null && ` \u00b7 ${Math.round(completeness * 100)}% complete`}
                </p>
                {priorMap.has(gate.id) && (
                  <div className="mt-1">
                    <ArtifactDiff
                      oldText={priorMap.get(gate.id).priorSnapshot}
                      newText={priorMap.get(gate.id).currentSnapshot}
                    />
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="outline" size="sm"
                  className="h-6 text-[10px] gap-1 text-success border-success/30 hover:bg-success/10"
                  onClick={() => runVisionMutation('Resolve gate', () => onResolveGate(gate.id, 'approved'))}
                >
                  Approve
                </Button>
                <Button
                  variant="outline" size="sm"
                  className="h-6 text-[10px] gap-1 text-amber-400 border-amber-400/30 hover:bg-amber-400/10"
                  onClick={() => runVisionMutation('Resolve gate', () => onResolveGate(gate.id, 'revised'))}
                >
                  Revise
                </Button>
                <Button
                  variant="outline" size="sm"
                  className="h-6 text-[10px] gap-1 text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={async () => {
                    const reason = await confirmWithReason({
                      title: 'Kill this gate?',
                      label: 'Reason (required)',
                      destructive: true,
                    });
                    if (reason) await runVisionMutation('Resolve gate', () => onResolveGate(gate.id, 'killed', reason));
                  }}
                >
                  Kill
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function RecentSessions({ sessions, items, onSelect }) {
  const recent = (sessions || []).slice(-5).reverse();
  if (recent.length === 0) {
    return <p className="text-[11px] text-muted-foreground/50 px-1">No sessions yet.</p>;
  }
  return (
    <div className="space-y-1">
      {recent.map(s => {
        const fc = s.featureCode || s.feature_code;
        const featureItem = fc
          ? items.find(i => i.featureCode === fc || i.feature_code === fc || i.lifecycle?.featureCode === fc)
          : null;
        const startedAt = s.startedAt || s.created_date;
        return (
          <div
            key={s.id}
            className={cn(
              'flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted/50 transition-colors',
              featureItem && 'cursor-pointer',
            )}
            onClick={() => featureItem && onSelect(featureItem.id)}
          >
            <Terminal className="w-3 h-3 text-muted-foreground shrink-0" />
            <span className="text-[11px] text-foreground">{s.agent || 'agent'}</span>
            {fc && (
              <EntityLink kind="feature" id={fc} label={fc} className="text-[9px]" />
            )}
            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums shrink-0">
              {relativeTime(startedAt)}
            </span>
            <span className={cn(
              'w-1.5 h-1.5 rounded-full shrink-0',
              s.status === 'active' ? 'bg-emerald-400' : 'bg-slate-600',
            )} />
          </div>
        );
      })}
    </div>
  );
}

export default function DashboardView({
  items = [],
  gates = [],
  sessions = [],
  activeBuild,
  spawnedAgents = [],
  featureCode,
  sessionState,
  agentActivity,
  iterationStates,
  onSelect,
  onResolveGate,
  onOpenGate,
  onCreateFeature,
  isEmptyProject,
  // Home (COMP-AUDIT-18): unfiltered data, so a phase filter never hides a gate
  allItems,
  allGates,
  agentErrors = [],
  buildHistory = [],
  buildHistoryLoading,
  buildHistoryError,
  untriagedIdeas = 0,
  cadenceAvailable = false,
  onJumpToGate,
  onStopAgent,
  onNavigate,
  onOpenFleet,
}) {
  const homeItems = allItems ?? items;
  const homeGates = allGates ?? gates;
  const sections = useMemo(
    () => deriveHomeSections({ items: homeItems, gates: homeGates, agentErrors, activeBuild, spawnedAgents, buildHistory }),
    [homeItems, homeGates, agentErrors, activeBuild, spawnedAgents, buildHistory],
  );
  const featureItem = useMemo(
    () => items.find(i => i.featureCode === featureCode || i.lifecycle?.featureCode === featureCode),
    [items, featureCode],
  );

  const [timelineOpen, setTimelineOpen] = useState(() => {
    try { return localStorage.getItem('compose:timeline-open') === 'true'; } catch { return false; }
  });
  const toggleTimeline = useCallback(() => {
    setTimelineOpen(prev => {
      const next = !prev;
      try { localStorage.setItem('compose:timeline-open', String(next)); } catch {}
      return next;
    });
  }, []);

  const currentPhase = featureItem?.lifecycle?.currentPhase || featureItem?.phase || activeBuild?.currentStepId || activeBuild?.currentStep || null;

  const phaseIdx = PHASES.indexOf(currentPhase);
  const progress = currentPhase ? Math.max(0, (phaseIdx + 1) / PHASES.length) : 0;

  const pendingGates = useMemo(() => {
    let pg = gates.filter(g => g.status === 'pending' || !g.resolvedAt);
    if (featureCode) {
      const featureItemIds = new Set(
        items.filter(i => i.featureCode === featureCode || i.lifecycle?.featureCode === featureCode).map(i => i.id),
      );
      pg = pg.filter(g => featureItemIds.has(g.itemId));
    }
    return pg;
  }, [gates, items, featureCode]);

  // Empty project: the create-feature CTA only (COMP-COCKPIT-5).
  if (!featureCode && isEmptyProject) {
    return (
      <div className="flex-1 overflow-auto p-4" data-testid="home">
        <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
          <p className="text-sm text-muted-foreground">No items yet.</p>
          {onCreateFeature && (
            <Button variant="outline" size="sm" onClick={onCreateFeature}>
              Create your first feature
            </Button>
          )}
          <p className="text-[11px] text-muted-foreground/70 font-mono">
            Run /compose build &lt;feature-code&gt; in the terminal to start.
          </p>
        </div>
      </div>
    );
  }

  const featureBody = (
    <div className="flex flex-row" data-testid="home-feature">
      {/* Main dashboard content */}
      <div className="flex-1 p-1 space-y-4 min-w-0">
      {/* A. Feature Header */}
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground truncate">
            {featureItem?.title ?? featureCode}
          </h2>
          <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-mono shrink-0">
            {featureCode}
          </Badge>
          {currentPhase && (
            <Badge variant="secondary" className="text-[9px] px-1.5 py-0 h-4 shrink-0">
              {LIFECYCLE_PHASE_LABELS[currentPhase] ?? currentPhase}
            </Badge>
          )}
          <button
            className={cn(
              'ml-auto flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition-colors shrink-0',
              timelineOpen
                ? 'bg-foreground/10 text-foreground'
                : 'text-muted-foreground/60 hover:text-muted-foreground hover:bg-muted/30',
            )}
            onClick={toggleTimeline}
          >
            <List className="w-3 h-3" />
            Timeline
          </button>
        </div>
        {/* Progress bar */}
        <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full rounded-full bg-blue-500"
            style={{
              width: `${Math.round(progress * 100)}%`,
              transition: 'width 800ms cubic-bezier(0.4, 0, 0.2, 1)',
            }}
          />
        </div>
        <p className="text-[10px] text-muted-foreground mt-1">
          {phaseIdx >= 0 ? `${phaseIdx + 1} of ${PHASES.length} phases` : 'Phase unknown'}
        </p>
      </div>

      {/* B. Two-column grid */}
      <div className="grid grid-cols-2 gap-4">
        {/* Left: Phase Timeline */}
        <Card className="bg-card border-border" style={{ animation: 'phase-card-enter 400ms ease-out' }}>
          <CardHeader className="p-3 pb-2">
            <CardTitle className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
              Phase Timeline
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <PhaseTimeline currentPhase={currentPhase} />
          </CardContent>
        </Card>

        {/* Right: Active Agents + Artifacts */}
        <Card className="bg-card border-border" style={{ animation: 'phase-card-enter 400ms ease-out 100ms both' }}>
          <CardHeader className="p-3 pb-2">
            <CardTitle className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
              Agents &amp; Artifacts
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <ActiveAgents spawnedAgents={spawnedAgents} activeBuild={activeBuild} sessionState={sessionState} agentActivity={agentActivity} />
          </CardContent>
        </Card>
      </div>

      {/* B2. Iteration Progress (COMP-UX-9) */}
      {iterationStates && iterationStates.size > 0 && (
        <div className="space-y-2">
          {[...iterationStates.values()].map(iter => (
            <div key={iter.loopId} className="px-3 py-2.5 rounded border border-blue-500/30 bg-blue-500/10">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] text-blue-400 font-medium">
                  {iter.status === 'running' ? '\u21BB' : iter.outcome === 'clean' ? '\u2713' : '\u2717'}
                  {' '}{iter.loopType === 'review' ? 'Review Loop' : 'Coverage Sweep'}
                </span>
                <span className="text-[11px] text-blue-300 font-mono">
                  {iter.count} of {iter.maxIterations}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-blue-500/20 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round((iter.count / iter.maxIterations) * 100)}%`,
                    transition: 'width 600ms cubic-bezier(0.4, 0, 0.2, 1)',
                    backgroundColor: iter.outcome === 'clean' ? '#22c55e' :
                      iter.outcome === 'max_reached' ? '#ef4444' : '#3b82f6',
                  }}
                />
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">
                {iter.status === 'running'
                  ? (iter.loopType === 'review' ? 'Waiting for clean review...' : 'Waiting for tests passing...')
                  : iter.outcome === 'clean' ? 'Clean!'
                  : iter.outcome === 'max_reached' ? 'Max iterations reached'
                  : 'Aborted'}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* C. Pending Gates */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
            Pending Gates
          </span>
          {pendingGates.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/15 text-amber-400 font-medium">
              {pendingGates.length}
            </span>
          )}
        </div>
        <PendingGates gates={pendingGates} allGates={gates} items={items} onResolveGate={onResolveGate} />
      </div>

      {/* D. Recent Sessions */}
      <div>
        <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
          Compose agent sessions
        </span>
        <div className="mt-2">
          <RecentSessions sessions={sessions} items={items} onSelect={onSelect} />
        </div>
      </div>
      </div>

      {/* E. Event Timeline Panel (COMP-UX-11) */}
      {timelineOpen && (
        <div className="w-80 border-l border-border flex flex-col shrink-0">
          <div className="px-3 py-2 border-b border-border">
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
              Event Timeline
            </span>
          </div>
          <EventTimeline
            featureCode={featureCode}
            itemId={featureItem?.id}
            onSelectItem={onSelect}
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="flex-1 overflow-auto p-4 space-y-5" data-testid="home">
      <WhatLine onOpenFleet={onOpenFleet} onNavigate={onNavigate} />
      {featureCode ? (
        <section aria-label="Focused feature" className="pb-4 border-b border-border">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2" data-testid="home-feature-source">
            Agent session: {featureCode}
          </p>
          {featureBody}
        </section>
      ) : (
        sections.inProgress.length === 0 && (
          <div className="py-2">
            <p className="text-sm text-muted-foreground">No feature in progress.</p>
            <p className="text-[11px] text-muted-foreground/70 font-mono mt-1">
              Run /compose build &lt;feature-code&gt; in the terminal to start.
            </p>
          </div>
        )
      )}

      <HomeSections
        sections={sections}
        buildHistoryLoading={buildHistoryLoading}
        buildHistoryError={buildHistoryError}
        untriagedIdeas={untriagedIdeas}
        showFleet
        onSelect={onSelect}
        onJumpToGate={onJumpToGate || onOpenGate}
        onStopAgent={onStopAgent}
        onNavigate={onNavigate}
      />

      {!featureCode && (
        <section data-testid="home-sessions">
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
            Compose agent sessions
          </span>
          <div className="mt-2">
            <RecentSessions sessions={sessions} items={homeItems} onSelect={onSelect} />
          </div>
        </section>
      )}
    </div>
  );
}
