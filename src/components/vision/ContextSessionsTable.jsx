/**
 * ContextSessionsTable — sessions table filtered to a specific feature.
 *
 * Props:
 *   featureCode {string}  feature code; sessions come from GET /api/session/history
 */
import React, { useState, useEffect } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import EntityLink from '../shared/EntityLink.jsx';

function relativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

function formatDuration(ms) {
  if (!ms) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(0)}s`;
  return `${(ms / 60000).toFixed(1)}m`;
}

export default function ContextSessionsTable({ featureCode }) {
  const [expandedId, setExpandedId] = useState(null);
  // COMP-UI-AUDIT-FIXES-1 (row 22): the stored relation is session.featureCode, served by
  // GET /api/session/history?featureCode= (server/session-routes.js readSessionsByFeature).
  // It replaces a browser-side guess that showed the 20 latest sessions of any feature
  // when no item carried the code, and counted sessions whose summary mentioned the code.
  const [filtered, setFiltered] = useState([]);
  const [loading, setLoading] = useState(Boolean(featureCode));
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!featureCode) { setFiltered([]); setLoading(false); setError(null); return undefined; }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    wsFetch(`/api/session/history?featureCode=${encodeURIComponent(featureCode)}&limit=20`, { signal: controller.signal })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
        return data;
      })
      .then((data) => { if (!controller.signal.aborted) setFiltered(Array.isArray(data.sessions) ? data.sessions : []); })
      .catch((e) => {
        if (controller.signal.aborted) return;
        console.warn('[ContextSessionsTable] session history unreadable:', e?.message);
        setFiltered([]);
        setError(e?.message || 'unreadable');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [featureCode]);

  if (!featureCode) {
    return (
      <div className="p-3 text-[11px] text-muted-foreground italic">
        This item has no feature code, so no sessions are linked to it.
      </div>
    );
  }
  if (loading) {
    return <div className="p-3 text-[11px] text-muted-foreground">Loading sessions…</div>;
  }
  if (error) {
    return (
      <div role="alert" className="p-3 text-[11px] text-destructive">
        Could not load sessions: {error}
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div className="p-3 text-[11px] text-muted-foreground italic">
        No sessions for this feature.
      </div>
    );
  }

  return (
    <div className="p-2 space-y-0.5">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground px-1 mb-1">
        Sessions ({filtered.length})
      </p>
      {filtered.map(s => {
        const isExpanded = expandedId === s.id;
        return (
          <div key={s.id}>
            <button
              onClick={() => setExpandedId(isExpanded ? null : s.id)}
              className="flex items-center gap-2 w-full px-2 py-1.5 text-left rounded hover:bg-muted/30 transition-colors"
            >
              {/* Agent source */}
              <span className="text-[10px] font-mono text-accent shrink-0 w-12 truncate">
                {s.source || 'agent'}
              </span>
              {/* Work type */}
              <span className="text-[10px] text-muted-foreground shrink-0 w-16 truncate">
                {s.classification || s.workType || '—'}
              </span>
              {/* Stats */}
              <span className="text-[9px] text-muted-foreground tabular-nums flex gap-1.5 shrink-0">
                <span title="reads">{s.reads || 0}r</span>
                <span title="writes">{s.writes || 0}w</span>
                <span title="errors" style={s.errors > 0 ? { color: 'hsl(var(--destructive))' } : {}}>{s.errors || 0}e</span>
              </span>
              {/* Duration */}
              <span className="text-[9px] text-muted-foreground tabular-nums shrink-0">
                {formatDuration(s.durationMs)}
              </span>
              {/* Time */}
              <span className="text-[9px] text-muted-foreground ml-auto shrink-0">
                {relativeTime(s.startedAt || s.createdAt)}
              </span>
            </button>
            {isExpanded && (
              <div className="px-3 py-1.5 text-[10px] text-muted-foreground bg-muted/10 rounded mx-1 mb-1 flex items-center gap-2" data-testid="context-session-detail">
                {s.summary && <span className="flex-1 min-w-0">{s.summary}</span>}
                {/* COMP-UI-LINKS-2: the session list lives in the Sessions view */}
                <EntityLink kind="view" id="sessions" label="Open in Sessions" className="text-[10px] shrink-0" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
