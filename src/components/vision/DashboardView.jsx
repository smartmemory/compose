import React, { useMemo, useState, useCallback } from 'react';
import { isPendingGate } from '../../../lib/gate-state.js';
import { runVisionMutation } from './shared/visionMutation.js';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.jsx';
import { CheckCircle2, Circle, ArrowRight, Bot, FileText, Terminal, List } from 'lucide-react';
import { LIFECYCLE_PHASE_LABELS, LIFECYCLE_PHASE_ARTIFACTS, GATE_STEP_LABELS } from './constants.js';
import ArtifactDiff from '../shared/ArtifactDiff.jsx';
import GateChange from '../shared/GateChange.jsx';
import AgentCard from '../shared/AgentCard.jsx';
import EntityLink from '../shared/EntityLink.jsx';
import { useNavigation } from '@/lib/navigation.jsx';
import EventTimeline from './EventTimeline.jsx';
import PhaseTimeline, { PHASES } from './PhaseTimeline.jsx';
import HomeSections from './HomeSections.jsx';
import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import { deriveHomeSections } from './homeSectionsState.js';
import { BuildFoldersSummary } from '../build/BuildFolders.jsx';
import { withWork } from '../../lib/buildWork.js';
import { useBuildWork } from '../../lib/useBuildWork.js';
import { useVisionStore } from './useVisionStore.js';
import { useConfirmWithReason } from '@/components/ui/DialogProvider.jsx';
import { useShownGateScope, captureGateRef, refusalNow, decisionOpts } from './shared/gateDecision.js';
import WhatLine from '../cockpit/what/WhatLine.jsx';
import ProjectNews from '../cockpit/what/ProjectNews.jsx';
import { itemTitle } from '../../../lib/item-record.js';
import { gateItemFinder } from '../roadmap/reader/decisionPaths.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { useRead } from '../roadmap/reader/useReader.js';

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

function PendingGates({ gates, allGates, itemOf, onResolveGate }) {
  const confirmWithReason = useConfirmWithReason(); // COMP-COCKPIT-6
  // Fix r3 (delta 2 H1): each decision names the workspace of the gate shown when it was opened (gateDecision.js).
  const shown = useShownGateScope();
  const decide = (gateId, ref, outcome, reason) =>
    runVisionMutation('Resolve gate', () => onResolveGate(gateId, outcome, reason, decisionOpts(ref)));
  const priorMap = useMemo(() => {
    const map = new Map();
    const resolved = (allGates || []).filter(g =>
      g.resolvedAt && (g.outcome === 'revised' || g.outcome === 'revise')
    ).sort((a, b) => new Date(b.resolvedAt) - new Date(a.resolvedAt));
    for (const pg of gates || []) {
      const prior = resolved.find(rg =>
        rg.stepId === pg.stepId && rg.itemId === pg.itemId
      );
      if (prior?.artifactSnapshot && pg.artifactSnapshot && prior.artifact === pg.artifact) {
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
        const item = itemOf(gate);
        const completeness = gate.artifactAssessment?.completeness;
        return (
          <div key={gate.id} className="px-3 py-2 rounded border border-border bg-muted/30">
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-foreground truncate">
                  {itemTitle(item) ?? 'Unknown'}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {GATE_STEP_LABELS[gate.stepId] ?? LIFECYCLE_PHASE_LABELS[gate.fromPhase] ?? gate.fromPhase ?? 'Gate'}
                  {completeness != null && ` \u00b7 ${Math.round(completeness * 100)}% complete`}
                </p>
                {priorMap.has(gate.id) && (
                  <div className="mt-1 text-[10px] text-muted-foreground">
                    Since the last round:{' '}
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
                  onClick={() => decide(gate.id, captureGateRef(shown, gate.id), 'approved')}
                >
                  Approve
                </Button>
                <Button
                  variant="outline" size="sm"
                  className="h-6 text-[10px] gap-1 text-amber-400 border-amber-400/30 hover:bg-amber-400/10"
                  onClick={async () => {
                    const ref = captureGateRef(shown, gate.id); // captured at open, not at confirm
                    const reason = await confirmWithReason({ title: 'Send this work back?', label: 'What should change? (required)', check: () => refusalNow(ref) });
                    if (reason) await decide(gate.id, ref, 'revised', reason);
                  }}
                >
                  Revise
                </Button>
                <Button
                  variant="outline" size="sm"
                  className="h-6 text-[10px] gap-1 text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={async () => {
                    const ref = captureGateRef(shown, gate.id); // captured at open, not at confirm
                    const reason = await confirmWithReason({
                      title: 'Kill this gate?',
                      label: 'Reason (required)',
                      destructive: true,
                      check: () => refusalNow(ref),
                    });
                    if (reason) await decide(gate.id, ref, 'killed', reason);
                  }}
                >
                  Kill
                </Button>
              </div>
            </div>
            <GateChange gate={gate} />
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
  buildHistoryDamaged = 0,
  untriagedIdeas = 0,
  cadenceAvailable = false,
  onJumpToGate,
  onStopAgent,
  onNavigate,
  onOpenFleet,
}) {
  const homeItems = allItems ?? items;
  const homeGates = allGates ?? gates;
  // Approvals are placed against every item, so a phase filter never makes two items with one code look like one.
  const itemOf = useMemo(() => gateItemFinder(homeItems), [homeItems]);
  const otherBuilds = useVisionStore((s) => s.otherBuilds);
  const { work } = useBuildWork();
  const sections = useMemo(() => {
    const derived = deriveHomeSections({ items: homeItems, gates: homeGates, agentErrors, activeBuild, otherBuilds, spawnedAgents, buildHistory });
    return { ...derived, recentBuilds: derived.recentBuilds.map((build) => withWork(build, work)) };
  }, [homeItems, homeGates, agentErrors, activeBuild, otherBuilds, spawnedAgents, buildHistory, work]);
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

  // A build that ended keeps its record: its last step is no phase the project is in.
  const liveBuild = isTerminalBuildStatus(activeBuild?.status) ? null : activeBuild;
  const currentPhase = featureItem?.lifecycle?.currentPhase || featureItem?.phase || liveBuild?.currentStepId || liveBuild?.currentStep || null;

  const phaseIdx = PHASES.indexOf(currentPhase);
  const progress = currentPhase ? Math.max(0, (phaseIdx + 1) / PHASES.length) : 0;

  const pendingGates = useMemo(() => {
    let pg = gates.filter(isPendingGate);
    if (featureCode) {
      const featureItemIds = new Set(
        items.filter(i => i.featureCode === featureCode || i.lifecycle?.featureCode === featureCode).map(i => i.id),
      );
      pg = pg.filter(g => featureItemIds.has(itemOf(g)?.id));
    }
    return pg;
  }, [gates, items, itemOf, featureCode]);

  // C9-G03-4: an empty tracker is not an empty project while the roadmap has entries, or cannot be read.
  const workspaceId = useWorkspace()?.workspace?.id ?? null;
  const askRoadmap = !featureCode && isEmptyProject && workspaceId;
  const roadmap = useRead(askRoadmap ? workspaceId : null, '');

  // A tracker can be empty while the project has new landings. Keep the
  // same visit across the roadmap read and changes in tracker state.
  const news = <ProjectNews onNavigate={onNavigate} />;
  if (askRoadmap && !roadmap.none && !(roadmap.data && !roadmap.data.features?.length)) {
    return (
      <div className="flex-1 overflow-auto p-4" data-testid="home">
        {news}
        <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
          {roadmap.data || roadmap.error ? (
            <>
              <p className="text-sm text-muted-foreground">
                {roadmap.data ? 'Your features are on the roadmap. Nothing is in the tracker yet.'
                  : 'Nothing is in the tracker yet, and the roadmap could not be read.'}
              </p>
              <Button variant="outline" size="sm" onClick={() => onNavigate?.('tree')}>Open the roadmap</Button>
            </>
          ) : <p role="status" className="text-sm text-muted-foreground">Reading the roadmap…</p>}
        </div>
      </div>
    );
  }
  if (!featureCode && isEmptyProject) {
    return (
      <div className="flex-1 overflow-auto p-4" data-testid="home">
        {news}
        <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
          <p className="text-sm text-muted-foreground">No items in the tracker yet.</p>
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
            {itemTitle(featureItem) ?? featureCode}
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
        <PendingGates gates={pendingGates} allGates={gates} itemOf={itemOf} onResolveGate={onResolveGate} />
      </div>

      {/* COMP-UI-DROP-FIRST-1 item 3 (audit #54): no "Compose agent sessions" box; it only ever said "No sessions yet". */}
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
      {news}
      <WhatLine separateLandings onOpenFleet={onOpenFleet} onNavigate={onNavigate} />
      {featureCode ? (
        <section aria-label="Focused feature" className="pb-4 border-b border-border">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2" data-testid="home-feature-source">
            Agent session: {featureCode}
          </p>
          {featureBody}
        </section>
      ) : (
        sections.inProgress.length === 0 && !sections.running.build && !sections.interrupted.length && (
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
        buildHistoryDamaged={buildHistoryDamaged}
        untriagedIdeas={untriagedIdeas}
        onSelect={onSelect}
        onJumpToGate={onJumpToGate || onOpenGate}
        onStopAgent={onStopAgent}
        onNavigate={onNavigate}
        copies={<BuildFoldersSummary onOpen={onNavigate && (() => onNavigate('build-history'))} />}
      />

    </div>
  );
}
