/**
 * CompletionBadge — read-only recorded-completion view (COMP-PARITY-5).
 *
 * Shows the latest commit-SHA-bound completion (short SHA + tests-pass/failed
 * chip + relative time) next to the status control, and flags divergence vs the
 * vision-state status via computeDivergence. Read-only: never mutates.
 *
 * Self-fetching: mirrors the SessionHistory sub-component (wsFetch +
 * AbortController, keyed on featureCode). A monotonic token guards against a
 * stale in-flight response overwriting a newer one when featureCode changes.
 * Renders null for items with no lifecycle.featureCode (free ideabox items).
 *
 * Read again when the item changed (`status`, `revision`): a completion is stored while the item is open. Until the answer is
 * here, and when the list could not be read, nothing is claimed about a completion.
 *
 * Props: { featureCode: string|null, status: string|null, revision?: any }
 */
import React, { useState, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import RelativeTime from './RelativeTime.jsx';
import { completionSha, completionTests, computeDivergence } from './completionDivergence.js';

const TEST_TONES = {
  good: 'bg-emerald-500/15 text-emerald-400',
  bad: 'bg-rose-500/15 text-rose-400',
  unknown: 'bg-amber-400/10 text-amber-400',
};

export default function CompletionBadge({ featureCode, status, revision }) {
  const [latest, setLatest] = useState(undefined); // undefined=loading, null=none
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const shownCode = useRef(null); // the feature the answer on the page is about
  const tokenRef = useRef(0);

  useEffect(() => {
    if (!featureCode) {
      setLatest(null);
      setLoading(false);
      return;
    }
    const token = ++tokenRef.current;
    const controller = new AbortController();
    setLoading(true);
    wsFetch(
      `/api/completions?featureCode=${encodeURIComponent(featureCode)}&limit=1`,
      { signal: controller.signal },
    )
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (token !== tokenRef.current) return; // superseded by a newer fetch
        const c = Array.isArray(data?.completions) ? data.completions[0] : null;
        shownCode.current = featureCode;
        setFailed(false);
        setLatest(c || null);
      })
      .catch((err) => {
        if (token !== tokenRef.current || controller.signal.aborted) return;
        console.warn('[CompletionBadge] the completions could not be read:', err.message);
        shownCode.current = featureCode;
        setFailed(true);
      })
      .finally(() => {
        if (token === tokenRef.current) setLoading(false);
      });
    return () => controller.abort();
  }, [featureCode, status, revision]);

  if (!featureCode || (loading && shownCode.current !== featureCode)) return null;

  const unsure = loading || failed;
  const div = unsure ? { diverged: false } : computeDivergence(status, latest);
  const tests = latest && completionTests(latest);

  return (
    <div className="space-y-1" data-testid="completion-badge">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        Recorded Completion
      </p>
      {failed && !loading ? (
        <p className="text-[10px] text-muted-foreground/70 italic" data-testid="completion-unread">
          Could not be read.
        </p>
      ) : loading && !latest ? (
        <p className="text-[10px] text-muted-foreground/70 italic">Being read again.</p>
      ) : !latest ? (
        <p className="text-[10px] text-muted-foreground/70 italic" data-testid="completion-none">
          No recorded completion.
        </p>
      ) : (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-muted text-foreground"
            data-testid="completion-sha"
          >
            {completionSha(latest) ?? 'no commit by this build'}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium',
              TEST_TONES[tests.tone],
            )}
            data-testid="completion-tests"
          >
            {tests.text}
          </span>
          <RelativeTime date={latest.recorded_at} className="text-[10px]" />
        </div>
      )}
      {div.diverged && (
        <div
          className="flex items-start gap-1.5 px-2 py-1 rounded bg-amber-400/10 border border-amber-400/20"
          data-testid="completion-divergence"
        >
          <span className="text-[10px] text-amber-400 leading-relaxed">⚠ {div.message}</span>
        </div>
      )}
    </div>
  );
}
