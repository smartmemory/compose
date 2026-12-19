/**
 * IdeaboxMatrixView — impact and effort matrix for ideas (Item 187).
 *
 * X-axis: effort (S / M / L)
 * Y-axis: impact (low / medium / high)
 * Quadrants:
 *   high impact + S effort  → Quick Wins
 *   high impact + L effort  → Big Bets
 *   low  impact + S effort  → Fill-ins
 *   low  impact + L effort  → Money Pits
 *
 * Ideas without effort/impact are shown in the "Unassigned" tray below the matrix.
 * Click a dot → selects the idea (opens detail panel).
 * Click an unassigned idea → inline form to assign effort/impact.
 */

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import UnscoredIdeas from './UnscoredIdeas.jsx';
import { cn } from '@/lib/utils.js';


// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const EFFORT_LEVELS = ['S', 'M', 'L'];
const IMPACT_LEVELS = ['high', 'medium', 'low']; // top to bottom on Y axis

const QUADRANT_LABELS = {
  'high-S': 'Quick Wins',
  'high-M': 'Quick Wins',
  'high-L': 'Big Bets',
  'medium-S': 'Fill-ins',
  'medium-M': 'Fill-ins',
  'medium-L': 'Money Pits',
  'low-S': 'Fill-ins',
  'low-M': 'Fill-ins',
  'low-L': 'Money Pits',
};

// Color by quadrant type
const QUADRANT_BG = {
  'Quick Wins': 'bg-emerald-400/8 border-emerald-400/20',
  'Big Bets': 'bg-blue-400/8 border-blue-400/20',
  'Fill-ins': 'bg-amber-400/8 border-amber-400/20',
  'Money Pits': 'bg-red-400/8 border-red-400/20',
};

// Dot colors by cluster index (cycle through)
const CLUSTER_COLORS = [
  'bg-blue-400',
  'bg-violet-400',
  'bg-emerald-400',
  'bg-amber-400',
  'bg-rose-400',
  'bg-cyan-400',
  'bg-orange-400',
  'bg-pink-400',
];

// ---------------------------------------------------------------------------
// EffortImpactForm — inline form to assign effort + impact to an idea
// ---------------------------------------------------------------------------

function EffortImpactForm({ idea, onSubmit, onCancel }) {
  const [effort, setEffort] = useState(idea.effort || '');
  const [impact, setImpact] = useState(idea.impact || '');

  const form = useRef(null);
  useEffect(() => { form.current?.scrollIntoView?.({ block: 'nearest' }); }, []);

  return (
    <div ref={form} role="group" aria-label="Score idea" className="max-w-md p-3 bg-card border border-border rounded-lg [&_button]:min-h-8">
      <p className="text-xs mb-2 break-words font-medium">{idea.id}: {idea.title}</p>

      <div className="mb-2">
        <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">Effort</p>
        <div className="flex gap-1">
          {EFFORT_LEVELS.map(e => (
            <button
              key={e}
              aria-pressed={effort === e} onClick={() => setEffort(e)}
              className={cn(
                'flex-1 text-[10px] py-0.5 rounded border transition-colors',
                effort === e
                  ? 'bg-primary/20 border-primary/50 text-primary'
                  : 'border-border/40 text-muted-foreground hover:border-border',
              )}
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-2.5">
        <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">Impact</p>
        <div className="flex gap-1">
          {['high', 'medium', 'low'].map(i => (
            <button
              key={i}
              aria-pressed={impact === i} onClick={() => setImpact(i)}
              className={cn(
                'flex-1 text-[9px] py-0.5 rounded border transition-colors capitalize',
                impact === i
                  ? 'bg-primary/20 border-primary/50 text-primary'
                  : 'border-border/40 text-muted-foreground hover:border-border',
              )}
            >
              {i}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-1">
        <button
          onClick={onCancel}
          className="flex-1 text-[10px] py-1 rounded border border-border/40 text-muted-foreground hover:border-border transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={() => effort && impact && onSubmit(idea.id, { effort, impact })}
          disabled={!effort || !impact}
          className="flex-1 text-[10px] py-1 rounded border border-primary/50 bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-40 transition-colors"
        >
          Save
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// IdeaboxMatrixView
// ---------------------------------------------------------------------------

export default function IdeaboxMatrixView({ ideas: all, selectedIdeaId, onSelectIdea, onUpdateIdea }) {
  const [group, setGroup] = useState('');
  const groups = useMemo(() => {
    const options = new Map();
    for (const idea of all) options.set(idea.clusterHandle ?? '-', idea.cluster || 'Ungrouped');
    return [...options].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const ideas = useMemo(() => group ? all.filter(i => (i.clusterHandle ?? '-') === group) : all, [all, group]);
  const selected = ideas.find(i => i.id === selectedIdeaId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [assigningIdea, setAssigningIdea] = useState(null);

  // Build cluster color map for consistent dot coloring
  const clusterColorMap = useMemo(() => {
    const clusters = [...new Set(ideas.map(i => i.cluster || '__none__'))];
    const map = {};
    clusters.forEach((c, i) => { map[c] = CLUSTER_COLORS[i % CLUSTER_COLORS.length]; });
    return map;
  }, [ideas]);

  const placed = useMemo(
    () => ideas.filter(i => i.effort && i.impact),
    [ideas],
  );

  const unassigned = useMemo(
    () => ideas.filter(i => !i.effort || !i.impact),
    [ideas],
  );

  const handleUpdateIdea = useCallback(async (ideaId, fields) => {
    if (saving || assigningIdea?.id !== ideaId) return;
    setSaving(true);
    setError('');
    try {
      await onUpdateIdea(assigningIdea, fields);
      setAssigningIdea(null);
    } catch (err) {
      setError(err.message);
      if (err.status === 409) setAssigningIdea(null);
    } finally {
      setSaving(false);
    }
  }, [onUpdateIdea, assigningIdea, saving]);

  return (
    <div className="flex flex-col gap-4">
      {error && <p role="alert" className="text-xs">{error}</p>}
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
        <strong>Impact by effort</strong>
        {(groups.length > 1 || group) && (
          <select aria-label="Matrix group" value={group} disabled={saving}
            className="w-full max-w-xs rounded bg-card border p-1.5" onChange={e => {
              setGroup(e.target.value);
              setAssigningIdea(null);
              setError('');
            }}>
            <option value="">All groups</option>
            {group && !groups.some(([id]) => id === group) && <option value={group}>Group outside filters</option>}
            {groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        )}
        <span className="text-muted-foreground">{placed.length} scored · {unassigned.length} unscored</span>
      </div>
      {selected && (
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="break-words">{selected.id} · {selected.title} · {selected.impact && selected.effort ? selected.impact + ' impact · ' + selected.effort + ' effort' : 'Unscored'}</span>
          <button disabled={saving} className="underline py-1" onClick={() => setAssigningIdea(selected)}>{selected.effort && selected.impact ? 'Edit score' : 'Assign score'}</button>
        </div>
      )}
      {/* Matrix grid */}
      <div>
        {/* Column headers (effort) */}
        <div className="flex mb-1">
          <span className="w-12 text-xs text-muted-foreground">Impact</span>
          {EFFORT_LEVELS.map(e => (
            <div key={e} className="flex-1 text-center text-[10px] text-muted-foreground font-medium uppercase tracking-wider">
              {{ S: 'Small', M: 'Medium', L: 'Large' }[e]}
            </div>
          ))}
        </div>

        {/* Row headers (impact) + cells */}
        {IMPACT_LEVELS.map(impact => (
          <div key={impact} className="flex mb-1">
            {/* Row label */}
            <div className="w-12 shrink-0 flex items-center justify-end pr-2">
              <span className="text-[9px] text-muted-foreground capitalize">{impact}</span>
            </div>
            {/* Cells */}
            {EFFORT_LEVELS.map(effort => {
              const key = `${impact}-${effort}`;
              const label = QUADRANT_LABELS[key];
              const cellIdeas = placed.filter(i => i.impact === impact && i.effort === effort);
              return (
                <div
                  key={effort}
                  className={cn(
                    'min-w-0 flex-1 rounded border p-1.5 mr-1 relative transition-colors',
                    placed.length ? 'min-h-[90px]' : 'min-h-12',
                    QUADRANT_BG[label] || 'border-border/30',
                  )}
                >
                  {/* Quadrant label — top corner */}
                  <span className="block text-right text-[10px] text-muted-foreground">
                    {label}
                  </span>

                  {/* Idea dots */}
                  <div className="flex flex-wrap gap-1 pt-1">
                    {cellIdeas.map(idea => {
                      const dotColor = clusterColorMap[idea.cluster || '__none__'] || 'bg-muted-foreground';
                      const isSelected = idea.id === selectedIdeaId;
                      return (
                        <button
                          key={idea.id}
                          onClick={() => onSelectIdea?.(idea.id)}
                          aria-label={`${idea.id} · ${idea.title} · ${impact} impact · ${effort} effort`}
                          aria-pressed={isSelected}
                          title={`${idea.id}: ${idea.title}`}
                          className={cn(
                            'w-5 h-5 rounded-full border-2 transition-all hover:scale-110 flex items-center justify-center',
                            dotColor,
                            isSelected ? 'border-foreground ring-1 ring-foreground' : 'border-transparent',
                          )}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        {/* X-axis label */}
        <div className="flex ml-12">
          <div className="flex-1 text-center text-[11px] text-muted-foreground mt-0.5">
            Effort (S = small, M = medium, L = large)
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-3 text-[10px]">
        {Object.entries(QUADRANT_BG).map(([name, cls]) => (
          <div key={name} className="flex items-center gap-1">
            <div className={cn('w-2.5 h-2.5 rounded-sm border', cls)} />
            <span className="text-muted-foreground">{name}</span>
          </div>
        ))}
      </div>

      {assigningIdea && (
        <fieldset disabled={saving} className="min-w-0">
          <EffortImpactForm key={assigningIdea.id} idea={assigningIdea} onSubmit={handleUpdateIdea}
            onCancel={() => setAssigningIdea(null)} />
        </fieldset>
      )}

      <UnscoredIdeas key={group} ideas={unassigned} active={assigningIdea?.id} disabled={saving}
        onScore={idea => setAssigningIdea(assigningIdea?.id === idea.id ? null : idea)} />
    </div>
  );
}
