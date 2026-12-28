/**
 * LifecycleHistory.jsx: the recorded steps of a feature, each with the version it was about (COMP-V2-GAPS-WAVE-1, B-LC1).
 * The steps come with the item. Where the work stands now is asked from GET /api/vision/items/:id, so an old
 * "reviewed" is marked once the work has moved on. Without an answer nothing is claimed about it.
 */
import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils.js';
import { LIFECYCLE_PHASE_LABELS } from './constants.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { changedSince, versionWords } from '../../../lib/work-version-words.js';

/** null while asking, { version, recordStatus, keptByFiles } or { failed: true } after. Refreshes on changes and focus. */
export function useCurrentVersion(itemId, steps, skip) {
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    setAnswer(null);
    if (skip) return undefined;
    let latest = 0;
    const ask = async () => {
      const request = ++latest;
      try {
        const res = await wsFetch(`/api/vision/items/${encodeURIComponent(itemId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { version, recordStatus, keptByFiles } = await res.json();
        if (request === latest) setAnswer({ version: version ?? null, recordStatus: recordStatus ?? null, keptByFiles: keptByFiles === true });
      } catch (err) {
        console.warn('[LifecycleHistory] the current version could not be read:', err.message);
        if (request === latest) setAnswer({ failed: true });
      }
    };
    ask();
    window.addEventListener('focus', ask);
    return () => { latest++; window.removeEventListener('focus', ask); };
  }, [itemId, steps, skip]);
  return answer;
}

export default function LifecycleHistory({ item, readOnly = false }) {
  const lifecycle = item.lifecycle;
  const history = Array.isArray(lifecycle?.phaseHistory) ? lifecycle.phaseHistory : [];
  const now = useCurrentVersion(item.id, history.length, readOnly || history.length === 0);
  if (history.length === 0) return null;
  return (
    <div className="px-2 py-1 rounded bg-muted/30" data-testid="lifecycle-history">
      <p className="text-[10px] text-muted-foreground mb-0.5">History</p>
      <ol className="space-y-1">
        {history.map((entry, i) => {
          const at = Date.parse(entry.timestamp ?? entry.enteredAt);
          const changed = changedSince(entry.version, now?.version);
          return (
            <li key={i} className="text-[10px] text-muted-foreground break-words">
              <span title="No target: a phase has no page of its own (the Event Timeline lists its events)"
                className={cn(entry.phase === lifecycle.currentPhase && 'text-foreground font-medium')}>
                {LIFECYCLE_PHASE_LABELS[entry.phase] ?? entry.phase}
                {entry.outcome && entry.outcome !== 'approved' && (
                  <span className="text-amber-400"> ({entry.outcome})</span>
                )}
              </span>
              {(entry.origin ?? 'live') === 'backfill' && (
                <span className="ml-1 rounded bg-muted px-1 py-px text-[8px] text-muted-foreground">Backfilled</span>
              )}
              <span>
                {Number.isFinite(at) && ` · ${new Date(at).toLocaleString()}`}
                {` · ${versionWords(entry.version)}`}
              </span>
              {changed.length > 0 && (
                <span className="block text-amber-400">About an older version: {changed.join(', ')}.</span>
              )}
            </li>
          );
        })}
      </ol>
      {now?.failed && (
        <p className="mt-1 text-[10px] text-muted-foreground">Could not check whether the work has changed since.</p>
      )}
    </div>
  );
}
