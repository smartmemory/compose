/**
 * ContextErrorLog — the errors of one feature: the live ones of this window and those stored with its sessions.
 *
 * Props:
 *   featureCode {string}  feature code to filter errors by
 *   errors      {array}   all agentErrors from useVisionStore
 *   items       {array}   all items (to match feature code to item ids)
 *   stored      {{sessions: array|null, error: string|null}?}  the feature's stored sessions (useFeatureSessions).
 *               "No errors" is said only when they were read (A10 F6).
 */
import React, { useState, useMemo } from 'react';
import EntityLink from '../shared/EntityLink.jsx';
import { isDocPath } from '../../lib/entityParts.js';
import { CheckCircle } from 'lucide-react';
import { errorText, featureErrors } from '../../lib/sessionErrors.js';
import { SESSIONS_READ } from './useFeatureSessions.js';
import { notLoadedWords } from '../../lib/sourceWords.js';

function relativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

const MAX_DISPLAY = 10;

export default function ContextErrorLog({ featureCode, errors = [], items = [], stored = { sessions: [], error: null } }) {
  const [expandedIdx, setExpandedIdx] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(
    () => featureErrors({ featureCode, live: errors, sessions: stored.sessions ?? [], items }),
    [errors, featureCode, items, stored.sessions],
  );
  const unread = stored.error ? (
    <div role="alert" className="p-3 text-[11px] text-destructive">
      {notLoadedWords('Could not read the errors of earlier sessions.', stored.error, 'Close this item and open it again to try again.')}
    </div>
  ) : null;

  if (filtered.length === 0) {
    if (!featureCode) return <div className="p-3 text-[11px] text-muted-foreground italic">This item has no feature code, so no errors are linked to it.</div>;
    if (unread) return unread;
    if (!stored.sessions) return <div className="p-3 text-[11px] text-muted-foreground">Loading errors…</div>;
    return (
      <div className="p-3 flex flex-col items-center gap-2 text-muted-foreground">
        <CheckCircle style={{ width: 20, height: 20, color: 'hsl(var(--success, 160 60% 45%))' }} />
        <span className="text-[11px] italic">
          {stored.sessions.length < SESSIONS_READ ? 'No errors for this feature.' : `No errors in the latest ${SESSIONS_READ} sessions of this feature.`}
        </span>
      </div>
    );
  }

  const displayErrors = showAll ? filtered : filtered.slice(0, MAX_DISPLAY);

  return (
    <div className="p-2 space-y-0.5">
      {unread}
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground px-1 mb-1">
        Errors ({filtered.length})
      </p>
      {displayErrors.map((e, i) => {
        const isExpanded = expandedIdx === i;
        return (
          <React.Fragment key={i}>
          <button
            onClick={() => setExpandedIdx(isExpanded ? null : i)}
            className="flex flex-col w-full px-2 py-1.5 text-left rounded hover:bg-destructive/5 transition-colors"
          >
            <div className="flex items-center gap-2 w-full">
              <span className="text-[10px] text-destructive shrink-0">✕</span>
              <span className="text-[10px] font-mono text-muted-foreground shrink-0 w-16 truncate">
                {e.tool || e.toolName || 'unknown'}
              </span>
              <span className={`text-[10px] text-foreground flex-1 ${isExpanded ? '' : 'line-clamp-2'} truncate`}>
                {errorText(e)}
              </span>
              <span className="text-[9px] text-muted-foreground shrink-0 ml-auto">
                {relativeTime(e.timestamp || e.createdAt)}
              </span>
            </div>
            {isExpanded && (
              <div className="mt-1.5 px-5 py-1.5 text-[10px] text-foreground font-mono bg-muted/10 rounded whitespace-pre-wrap break-all">
                {e.message || e.error || e.stack || errorText(e)}
              </div>
            )}
          </button>
          {isExpanded && (
            // COMP-UI-LINKS-2: outside the row button (a button cannot hold a button); the file only when the error names a markdown doc (the wiki opens documents, not source files)
            <div className="flex items-center gap-3 px-7 pb-1" data-testid="context-error-links">
              {isDocPath(e.file || e.path) && <EntityLink kind="file" id={e.file || e.path} className="text-[10px]" />}
              <EntityLink kind="view" id="sessions" label="Open in Sessions" className="text-[10px]" />
            </div>
          )}
          </React.Fragment>
        );
      })}
      {!showAll && filtered.length > MAX_DISPLAY && (
        <button
          onClick={() => setShowAll(true)}
          className="w-full text-center text-[10px] text-accent hover:underline py-1"
        >
          Show {filtered.length - MAX_DISPLAY} more
        </button>
      )}
    </div>
  );
}
