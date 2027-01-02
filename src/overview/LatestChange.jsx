// COMP-ROOM-ROADMAP, flow 118: the last roadmap change that counts, on the Overview's home page. Read-only.
// The reading comes from the History tab's own route (useHistory.js); the visit mark is neither read nor moved here.
import React, { useMemo } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { isRemoteMode } from '../lib/wsUrl.js';
import { noRoadmapYet, NO_CHANGES_YET } from '../lib/roadmapStart.js';
import { RULE, changesIn, latestChange, when } from '../components/roadmap/reader/latestChange.js';
import { openHistory } from '../components/roadmap/reader/historyLinks.js';
import { useHistory } from '../components/roadmap/reader/useHistory.js';
import { linkWords } from '../lib/markdownPlain.js';
import { pushUrl } from './place.js';
import './latest-change.css';

const found = (history) => changesIn(history).length > 0;

/** Read while the home page is shown, and again with the page's Refresh. The roadmap reader is local only. */
export function useLatestChange(workspaceId, shown) {
  const reading = useHistory(workspaceId, { enabled: !!shown && !isRemoteMode(), enough: found });
  return workspaceId && !isRemoteMode() ? reading : null;
}

export function LatestChange({ roadmap, workspaceId, onNavigate }) {
  const change = useMemo(() => (roadmap?.history ? latestChange(roadmap.history, roadmap.features) : null), [roadmap?.history, roadmap?.features]);
  if (!roadmap) return null;
  const open = (target) => openHistory({ workspace: workspaceId, ...target }, onNavigate, pushUrl);
  const others = change && [...change.others, ...(change.more ? [change.more + ' more'] : [])];
  return (
    <section className="latestChange" aria-label="Last roadmap change" data-testid="overview-latest-change">
      <div className="sectionHead">
        <h2>Last roadmap change</h2>
        {onNavigate && roadmap.status === 'ready' && (
          <button className="ghost" data-focus="roadmap-history" data-testid="overview-roadmap-history" onClick={() => open({})}>
            All changes <ArrowRight />
          </button>
        )}
      </div>
      {roadmap.status === 'reading' && <p className="muted" role="status">Reading recorded roadmap changes…</p>}
      {noRoadmapYet(roadmap.error) && <p className="muted">{NO_CHANGES_YET}</p>}
      {roadmap.error && !noRoadmapYet(roadmap.error) && (
        <p className="caution" role="alert">
          Recorded roadmap changes could not be read{change ? ' again. The last reading is shown' : ''}.{' '}
          <button className="ghost" onClick={roadmap.refresh}><RefreshCw /> Retry</button>
        </p>
      )}
      {roadmap.status === 'ready' && !change && (
        <p className="muted">
          No change that counts is recorded in what was read{roadmap.more ? '. Older plan versions were not read' : ''}. Edits outside the record can be missing.
        </p>
      )}
      {change && (
        <button
          className="latestRow"
          data-focus="latest-roadmap-change"
          data-testid="latest-roadmap-change"
          title={RULE}
          disabled={!onNavigate}
          onClick={() => open({ period: { from: change.day, to: change.day }, event: change.key })}
        >
          <time dateTime={change.ts}>{when(change.ts)}</time>
          <span>
            <strong>{linkWords(change.title)}</strong>
            <span>{linkWords(change.sentence)}</span>
            {others.length > 0 && <small>Same step also changed: {others.map(linkWords).join(', ')}</small>}
            {change.waiting > 0 && <small>{change.waiting} open {change.waiting === 1 ? 'item needs' : 'items need'} it first</small>}
          </span>
          <span className="latestOpen">Open in History <ArrowRight /></span>
        </button>
      )}
    </section>
  );
}
