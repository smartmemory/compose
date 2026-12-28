/**
 * RecallTab — ranked prior-context lookup from SmartMemory (COMP-SMARTMEMORY-RECALL S03).
 *
 * Fetch-on-open, no streaming: mirrors ContextFilesTab's useEffect([featureCode])
 * + AbortController pattern. States: loading skeleton → ranked list → empty
 * ("no prior context") → no answer, with the reason in plain words. A value a hit does not carry is "unknown".
 *
 * Props:
 *   featureCode {string}       canonical feature code to query recall for
 *   workspaceId {string|null}  current workspace identity; included in the
 *     fetch effect's deps so an in-app workspace switch (same featureCode)
 *     refetches instead of leaving the previous workspace's stale hits/
 *     project-badge context on screen
 */
import React, { useEffect, useState } from 'react';
import { Brain } from 'lucide-react';
import { wsFetch } from '../../lib/wsFetch.js';
import EntityLink from '../shared/EntityLink.jsx';
import { isDocPath } from '../../lib/entityParts.js';

function relativeTime(ts) {
  const diff = ts ? Date.now() - new Date(ts).getTime() : NaN;
  if (!Number.isFinite(diff)) return '';
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

/** Why there is no answer, in plain words. `error` is the route's text (lib/smartmemory-client.js). */
export function noAnswerReason(error) {
  const text = String(error || '');
  if (/project name unknown/.test(text)) return 'Compose does not know the name of this project, so it did not search.';
  if (/missing api key/.test(text)) return 'No SmartMemory key is set on this computer. Set it and start Compose again.';
  const status = Number(text.match(/HTTP (\d{3})/)?.[1]);
  if (status === 401 || status === 403) return 'SmartMemory refused the key.';
  if (/malformed|non-JSON|body missing/.test(text)) return 'SmartMemory gave an answer Compose cannot read.';
  if (status) return `SmartMemory answered with an error (${status}).`;
  return 'SmartMemory did not answer.';
}

/** Where a hit comes from: Compose stores `compose/<project>/<path in that project>` (sourcePathFor). */
function Source({ path, currentProject }) {
  if (typeof path !== 'string' || !path) return <span>source unknown</span>;
  const own = path.match(/^compose\/([^/]+)\/(.+)$/);
  const inProject = own ? own[2] : path;
  if (inProject.startsWith('.compose/')) return <span>source: a record kept by Compose</span>;
  if (own && own[1] === currentProject && isDocPath(inProject)) return <span>source: <EntityLink kind="file" id={inProject} className="text-[9px]" /></span>;
  return <span className="break-all">source: {inProject}</span>;
}

/** What was asked and where it was looked for, with and without hits. */
function Asked({ query, project }) {
  if (!query) return null;
  return (
    <div data-testid="recall-asked" className="px-1 text-[10px] text-muted-foreground" style={{ overflowWrap: 'anywhere' }}>
      <div title={query}>Asked: “{query.length > 200 ? `${query.slice(0, 200)}…` : query}”</div>
      {project && <div>Looked in: the notes of this project ({project}) in SmartMemory</div>}
    </div>
  );
}

export default function RecallTab({ featureCode, workspaceId = null }) {
  const [state, setState] = useState('loading'); // 'loading' | 'unreachable' | 'results'
  const [results, setResults] = useState([]);
  const [currentProject, setCurrentProject] = useState(null);
  const [reason, setReason] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');

    wsFetch(`/api/smartmemory/recall?featureCode=${encodeURIComponent(featureCode)}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (controller.signal.aborted) return;
        setQuery(data?.query || '');
        setCurrentProject(data?.project ?? null);
        if (data?.available === false) {
          setReason(noAnswerReason(data.error));
          setState('unreachable');
          return;
        }
        setResults(data?.results || []);
        setState('results');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setQuery('');
        setReason('Compose could not ask SmartMemory.');
        setState('unreachable');
      });

    return () => controller.abort();
  }, [featureCode, workspaceId]);

  if (state === 'loading') {
    return (
      <div data-testid="recall-loading" className="p-3 text-[11px] text-muted-foreground italic">
        Loading recall...
      </div>
    );
  }

  if (state === 'unreachable') {
    return (
      <div data-testid="recall-unreachable" className="p-3 flex flex-col items-center gap-2 text-muted-foreground">
        <Brain style={{ width: 20, height: 20, opacity: 0.5 }} />
        <span className="text-[11px] italic text-center">{reason}</span>
        <Asked query={query} />
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div data-testid="recall-empty" className="p-3 flex flex-col items-center gap-2 text-muted-foreground">
        <Brain style={{ width: 20, height: 20, opacity: 0.5 }} />
        <span className="text-[11px] italic">No prior context.</span>
        <Asked query={query} project={currentProject} />
      </div>
    );
  }

  return (
    <div className="p-2 space-y-1">
      <Asked query={query} project={currentProject} />
      {results.map((row) => {
        const scorePct = typeof row.score === 'number' ? Math.max(0, Math.min(100, Math.round(row.score * 100))) : null;
        const showProjectBadge = row.project && row.project !== currentProject;
        return (
          <div
            key={row.id}
            data-testid={`recall-row-${row.id}`}
            className="p-2 rounded"
            style={{ border: '1px solid hsl(var(--border))' }}
          >
            <p className="text-xs text-foreground">{row.snippet}</p>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {scorePct != null ? (
                <div
                  data-testid={`recall-score-${row.id}`}
                  title={`score ${row.score}`}
                  style={{ width: 40, height: 4, borderRadius: 2, background: 'hsl(var(--muted))', overflow: 'hidden' }}
                >
                  <div style={{ width: `${scorePct}%`, height: '100%', background: 'hsl(var(--accent))' }} />
                </div>
              ) : null}
              <span className="text-[9px] text-muted-foreground">{scorePct != null ? `score ${Number(row.score.toPrecision(2))}` : 'score unknown'}</span>
              {row.memoryType && (
                <span className="text-[9px] uppercase tracking-wider text-muted-foreground">
                  {row.memoryType}
                </span>
              )}
              <span className="text-[9px] text-muted-foreground">{relativeTime(row.ts) || 'age unknown'}</span>
              {showProjectBadge && (
                <span
                  data-testid={`recall-project-${row.id}`}
                  className="text-[9px] px-1 rounded"
                  style={{ background: 'hsl(var(--accent) / 0.15)', color: 'hsl(var(--accent))' }}
                >
                  {row.project}
                </span>
              )}
              {!row.project && <span className="text-[9px] text-muted-foreground">project unknown</span>}
              <span className="text-[9px] text-muted-foreground"><Source path={row.source} currentProject={currentProject} /></span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
