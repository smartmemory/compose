import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { runVisionMutation } from '../vision/shared/visionMutation.js';
import { useVisionStore } from '../vision/useVisionStore.js';
import { captureGateRef, decisionOpts } from '../vision/shared/gateDecision.js';
import { useShallow } from 'zustand/react/shallow';
import OpsStripEntry from './OpsStripEntry.jsx';
import { deriveEntries } from './opsStripLogic.js';
import { endedUnfinished } from '../../lib/pipeline-steps.js';
import { formatBudgetCompact } from './stepDetailLogic.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { useFleet } from '../../lib/fleetPoller.js';
import SourceNote from './SourceNote.jsx';
import { fleetPills } from './fleetLogic.js';

/**
 * OpsStrip — Persistent 36px bar surfacing active builds, pending gates, and recent errors.
 *
 * Sits between the main workspace and any future agent bar.
 * Hidden when there is nothing to show. The "All ▸" link at its right end opens Home (COMP-AUDIT-18). Self-contained: calls useVisionStore internally.
 */

export default function OpsStrip({ onSelectFeature, onOpenFleet, onOpenHome }) {
  const { activeBuild, gates, items, recentErrors, resolveGate, iterationStates, snapshotWorkspace } = useVisionStore(
    useShallow(s => ({ activeBuild: s.activeBuild, gates: s.gates, items: s.items, recentErrors: s.recentErrors, resolveGate: s.resolveGate, iterationStates: s.iterationStates, snapshotWorkspace: s.snapshotWorkspace }))
  );

  // COMP-COCKPIT-12: Fleet pills (sessions over 250K, disk under 100 GB); hidden when sm_status is down. The owner-question
  // number is the WHAT line's alone (COMP-UI-GATES-IN-DRAWER-1, N1).
  const fleet = useFleet();
  const fleetEntries = useMemo(() => fleetPills(fleet.data), [fleet.data]);

  // Animation state per entry key
  const [animStates, setAnimStates] = useState(new Map());
  const prevEntriesRef = useRef([]);
  const dismissedRef = useRef(new Set());
  const completedRef = useRef(new Set());

  // COMP-OBS-STEPDETAIL: budget snapshot for the active feature (compact pill)
  const [budget, setBudget] = useState(null);
  const budgetFeatureRef = useRef(null);
  const activeFeatureCode = activeBuild?.featureCode ?? null;

  useEffect(() => {
    if (!activeFeatureCode) { setBudget(null); budgetFeatureRef.current = null; return; }
    if (activeFeatureCode === budgetFeatureRef.current) return;
    budgetFeatureRef.current = activeFeatureCode;
    wsFetch(`/api/lifecycle/budget?featureCode=${encodeURIComponent(activeFeatureCode)}`)
      .then(r => r.json())
      .then(data => setBudget(data))
      .catch(() => {});
  }, [activeFeatureCode]);

  // Refetch budget when an iteration completes (iterationStates changes)
  const iterCountRef = useRef(0);
  useEffect(() => {
    if (!activeFeatureCode) return;
    const currentCount = iterationStates ? [...iterationStates.values()].reduce((n, i) => n + (i.count ?? 0), 0) : 0;
    if (currentCount !== iterCountRef.current) {
      iterCountRef.current = currentCount;
      wsFetch(`/api/lifecycle/budget?featureCode=${encodeURIComponent(activeFeatureCode)}`)
        .then(r => r.json())
        .then(data => setBudget(data))
        .catch(() => {});
    }
  }, [iterationStates, activeFeatureCode]);

  // COMP-STATE-3: Keep last completed build in memory for flash animation.
  // When activeBuild transitions from non-null to null (poll clears it),
  // we inject a synthetic 'done' build so the flash can fire.
  const prevBuildRef = useRef(activeBuild);
  const [completedBuild, setCompletedBuild] = useState(null);
  useEffect(() => {
    const prev = prevBuildRef.current;
    if (prev && prev.featureCode && !activeBuild && !endedUnfinished(prev.status)) {
      // Build just disappeared — synthesize a 'done' entry for 3s
      setCompletedBuild({ ...prev, status: 'complete' });
      const timer = setTimeout(() => setCompletedBuild(null), 3000);
      prevBuildRef.current = activeBuild;
      return () => clearTimeout(timer);
    }
    prevBuildRef.current = activeBuild;
  }, [activeBuild]);

  const effectiveBuild = activeBuild || completedBuild;

  // COMP-OBS-SURFACE-4: tick `now` every second when iterations are running so elapsed counters update live.
  const [now, setNow] = useState(() => Date.now());
  const hasRunningIter = iterationStates && [...iterationStates.values()].some(i => i.status === 'running');
  useEffect(() => {
    if (!hasRunningIter) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunningIter]);

  const entries = useMemo(
    () => deriveEntries({ activeBuild: effectiveBuild, gates, items, recentErrors, iterationStates, now }),
    [effectiveBuild, gates, items, recentErrors, iterationStates, now],
  );

  // Filter out dismissed entries. `animStates` changes with every dismissal: without it a faded entry came back and stayed.
  const visibleEntries = useMemo(
    () => entries.filter(e => !dismissedRef.current.has(e.key)),
    [entries, animStates],
  );

  // Manage enter animations for new entries
  useEffect(() => {
    const prevKeys = new Set(prevEntriesRef.current.map(e => e.key));
    const newKeys = visibleEntries.filter(e => !prevKeys.has(e.key)).map(e => e.key);

    if (newKeys.length > 0) {
      setAnimStates(prev => {
        const next = new Map(prev);
        for (const key of newKeys) {
          next.set(key, 'enter');
        }
        return next;
      });

      // Transition to steady after animation
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setAnimStates(prev => {
            const next = new Map(prev);
            for (const key of newKeys) {
              if (next.get(key) === 'enter') next.set(key, 'steady');
            }
            return next;
          });
        });
      });
    }

    // Detect completed builds (was 'build', now 'done')
    for (const entry of visibleEntries) {
      if (entry.type === 'done' && !completedRef.current.has(entry.key)) {
        completedRef.current.add(entry.key);
        setAnimStates(prev => {
          const next = new Map(prev);
          next.set(entry.key, 'flash');
          return next;
        });
        // After 2s flash, fade out
        setTimeout(() => {
          setAnimStates(prev => {
            const next = new Map(prev);
            next.set(entry.key, 'exit');
            return next;
          });
          // Remove after fade
          setTimeout(() => {
            dismissedRef.current.add(entry.key);
            setAnimStates(prev => {
              const next = new Map(prev);
              next.delete(entry.key);
              return next;
            });
          }, 500);
        }, 2000);
      }
    }

    prevEntriesRef.current = visibleEntries;
  }, [visibleEntries]);

  const handleDismiss = useCallback((key) => {
    setAnimStates(prev => {
      const next = new Map(prev);
      next.set(key, 'exit');
      return next;
    });
    setTimeout(() => {
      dismissedRef.current.add(key);
      setAnimStates(prev => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
    }, 200);
  }, []);

  // Fix r3 (delta 2 H1): one click opens and sends; it names the workspace of the gates this strip is showing.
  const handleApprove = useCallback((gateId) => {
    if (resolveGate) {
      const ref = captureGateRef(snapshotWorkspace, gateId);
      return runVisionMutation('Approve gate', () => resolveGate(gateId, 'approve', 'Approved from ops strip', decisionOpts(ref)));
    }
  }, [resolveGate, snapshotWorkspace]);

  // Hidden when there are no entries. SOURCE-FAULTS-1: a failed fleet refresh is shown too, since the pills beside it
  // are then the last good read, not the current one.
  if (visibleEntries.length === 0 && fleetEntries.length === 0 && !fleet.error) {
    return null;
  }

  // COMP-OBS-STEPDETAIL: compact budget pill
  const budgetPill = formatBudgetCompact(budget);

  return (
    <div
      className="ops-strip"
      style={{
        height: '36px',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '0 12px',
        overflowX: 'auto',
        overflowY: 'hidden',
        borderTop: '1px solid hsl(var(--border))',
        background: 'hsl(var(--background))',
        flexShrink: 0,
      }}
    >
      {fleet.error && <SourceNote source="Fleet" state={fleet} compact />}
      {fleetEntries.map(pill => (
        <OpsStripEntry
          key={pill.key}
          id={pill.key}
          type={pill.tone === 'red' ? 'fleet-red' : 'fleet-amber'}
          label={pill.label}
          onClick={onOpenFleet && (() => onOpenFleet({ kind: 'warning', source: pill.key, label: pill.label }))}
        />
      ))}
      {visibleEntries.map(entry => (
        <OpsStripEntry
          key={entry.key}
          type={entry.type}
          label={entry.label}
          retries={entry.retries}
          animationState={animStates.get(entry.key) || 'steady'}
          onClick={onSelectFeature ? () => onSelectFeature(entry.featureCode) : undefined}
          onApprove={entry.type === 'gate' && entry.gateId ? () => handleApprove(entry.gateId) : undefined}
          onDismiss={entry.type === 'error' ? () => handleDismiss(entry.key) : undefined}
        />
      ))}
      {budgetPill && (
        <span
          className="ml-auto text-[9px] text-muted-foreground font-mono shrink-0 opacity-70"
          title="Cumulative budget usage: review / coverage"
        >
          {budgetPill}
        </span>
      )}
      {/* COMP-AUDIT-18: the strip's entries select a feature; this link opens Home. */}
      {onOpenHome && (
        <button
          type="button"
          onClick={onOpenHome}
          className={`${budgetPill ? '' : 'ml-auto '}shrink-0 text-[10px] text-muted-foreground hover:text-foreground transition-colors`}
          title="Open Home: everything that needs you, in one place"
          data-testid="ops-strip-all"
        >
          All ▸
        </button>
      )}
    </div>
  );
}
