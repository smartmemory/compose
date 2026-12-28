/**
 * DesignSidebar.jsx
 *
 * COMP-DESIGN-1: Decision log sidebar for the Design tab.
 * COMP-DESIGN-1d: Added Decisions/Research tab bar.
 *
 * Replaces AttentionQueueSidebar when the Design tab is active.
 * Shows the running log of design decisions made during the
 * design conversation. A replaced decision leads to the one that took its place, and back.
 * Research tab shows codebase refs, web searches, and topic outline.
 *
 * Props:
 *   decisions        Decision[]  — array of design decisions
 *   onReviseDecision (index: number) => void — callback for revision flow
 *   projects         node — the left bar's PROJECTS list, shown above the log (COMP-COCKPIT-FLEET-PROJECTS-2)
 */

import React, { useState } from 'react';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { useDesignStore } from './useDesignStore.js';
import ResearchTab from './ResearchTab.jsx';
import DecisionFollows, { FOLLOW_TARGET, decisionTitle, useDecisionPlaces } from './DecisionFollows.jsx';

export default function DesignSidebar({ decisions = [], onReviseDecision, sessionComplete = false, widthPx, projects = null }) {
  const [activeTab, setActiveTab] = useState('decisions');
  const { placeOf, goTo } = useDecisionPlaces();
  const activeCount = decisions.filter(d => !d.superseded).length;
  const researchItems = useDesignStore(s => s.researchItems) || [];
  const topicOutline = useDesignStore(s => s.topicOutline) || [];

  return (
    <aside className="shrink-0 flex flex-col bg-sidebar border-r border-sidebar-border" style={{ width: widthPx ?? 208 }}>
      {projects ? <div className="p-2 max-h-[40%] overflow-y-auto shrink-0" style={{ borderBottom: '1px solid hsl(var(--sidebar-border))' }}>{projects}</div> : null}

      {/* Header */}
      <div className="p-3 pb-0">
        <h3
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: 'hsl(var(--foreground))' }}
        >
          Design
        </h3>
      </div>

      {/* Tab bar */}
      <div className="flex px-2 pt-2 gap-1" style={{ borderBottom: '1px solid hsl(var(--sidebar-border))' }}>
        <button
          onClick={() => setActiveTab('decisions')}
          className="flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors"
          style={{
            color: activeTab === 'decisions' ? 'hsl(var(--foreground))' : 'hsl(var(--muted-foreground))',
            borderBottom: activeTab === 'decisions' ? '2px solid hsl(var(--accent))' : '2px solid transparent',
            marginBottom: '-1px',
          }}
        >
          Decisions
          {activeCount > 0 && (
            <span
              className="text-[9px] min-w-[14px] h-3.5 flex items-center justify-center rounded-full px-1 tabular-nums"
              style={{
                background: 'hsl(var(--accent) / 0.15)',
                color: 'hsl(var(--accent))',
              }}
            >
              {activeCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('research')}
          className="flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors"
          style={{
            color: activeTab === 'research' ? 'hsl(var(--foreground))' : 'hsl(var(--muted-foreground))',
            borderBottom: activeTab === 'research' ? '2px solid hsl(var(--accent))' : '2px solid transparent',
            marginBottom: '-1px',
          }}
        >
          Research
          {researchItems.length > 0 && (
            <span
              className="text-[9px] min-w-[14px] h-3.5 flex items-center justify-center rounded-full px-1 tabular-nums"
              style={{
                background: 'hsl(var(--accent) / 0.15)',
                color: 'hsl(var(--accent))',
              }}
            >
              {researchItems.length}
            </span>
          )}
        </button>
      </div>

      {/* Tab content */}
      {activeTab === 'decisions' && (
        <ScrollArea className="flex-1">
          {decisions.length === 0 ? (
            <div
              className="px-3 py-6 text-center text-[11px]"
              style={{ color: 'hsl(var(--muted-foreground))' }}
            >
              No decisions yet
            </div>
          ) : (
            <div className="px-2 pb-2 pt-1">
              {decisions.map((decision, i) => (
                <div
                  key={i}
                  ref={placeOf(i)}
                  tabIndex={-1}
                  data-testid="design-decision"
                  className={`flex flex-col items-start [&>*]:max-w-full gap-0.5 w-full px-2 py-1.5 text-[11px] leading-snug ${FOLLOW_TARGET}`}
                >
                  {decision.question && decision.question !== 'pending' && <span className="text-muted-foreground">{decision.question}</span>}
                  <span className={`font-medium ${decision.superseded ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                    {decisionTitle(decision)}
                  </span>
                  {decision.comment && <span className="text-muted-foreground">{decision.comment}</span>}
                  <DecisionFollows decisions={decisions} index={i} goTo={goTo} open={!sessionComplete} />
                  {!decision.superseded && !sessionComplete && (
                    <button
                      type="button"
                      onClick={() => onReviseDecision?.(i)}
                      aria-label={`Change this decision: ${decisionTitle(decision)}`}
                      className="min-h-[24px] rounded border border-border px-2 text-foreground hover:bg-sidebar-accent/50 cursor-pointer"
                    >
                      Change
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      {activeTab === 'research' && (
        <ResearchTab researchItems={researchItems} topicOutline={topicOutline} />
      )}
    </aside>
  );
}
