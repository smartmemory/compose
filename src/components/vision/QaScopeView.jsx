/**
 * QaScopeView — QA Scope cockpit view (COMP-PARITY-10).
 *
 * Surfaces `compose qa-scope <CODE>` (COMP-QA diff-to-route mapping) for the
 * active feature: changed files → affected / adjacent routes + unmapped files.
 * Backed by GET /api/qa-scope?featureCode=…; read-only, degrades, never throws.
 *
 * Props:
 *   featureCode {string|null}  the active feature code (from CockpitView)
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import EntityLink from '../shared/EntityLink.jsx';
import { isDocPath } from '../../lib/entityParts.js';
import { lostWords, notLoadedWords } from '../../lib/sourceWords.js';

// COMP-UI-LINKS-2: a `files` row that is a markdown doc opens in the wiki (it opens documents, not source files); route rows are
// app URLs with no page in the cockpit.
function RouteList({ testid, label, routes, empty, files = false }) {
  return (
    <div className="mt-3 first:mt-0" data-testid={testid}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
        {label} ({routes.length})
      </div>
      {routes.length === 0 ? (
        <div className="text-[11px] text-muted-foreground italic">{empty}</div>
      ) : (
        <ul className="text-[12px] font-mono space-y-0.5">
          {routes.map(r => (
            <li key={r} title={files && isDocPath(r) ? undefined : files ? 'No target: the wiki opens documents, not source files' : 'No target: an app route has no page in the cockpit'}>
              {files && isDocPath(r) ? <EntityLink kind="file" id={r} className="text-[12px]" /> : r}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A list nobody filled: no count and no "none", which would both claim it was looked for. */
function NotChecked({ testid, label, hasAffected }) {
  return (
    <div className="mt-3" data-testid={testid}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">{label}</div>
      <div className="text-[11px] text-muted-foreground italic">Not checked. {hasAffected ? 'No route list is available for this project.' : 'No changed page was identified.'}</div>
    </div>
  );
}

/** Which commits the files come from. Without a version handed in for review or landing nobody recorded them. */
function Compared({ rows }) {
  if (!rows) return <p className="text-xs text-muted-foreground mb-3" data-testid="qa-scope-compared">The compared commits are not recorded.</p>;
  return (
    <ul className="text-xs text-muted-foreground mb-3 space-y-0.5" data-testid="qa-scope-compared">
      {rows.map(({ work, repository, from, to, files, of }) => (
        <li key={`${work} ${repository}`}>
          {work}, {repository}: commit <span className="font-mono" title={from}>{from.slice(0, 8)}</span> to <span className="font-mono" title={to}>{to.slice(0, 8)}</span>.
          {files === null ? ' Git does not confirm them, so their files are unknown.' : files < of ? ` Only ${files} of ${of} changed files are listed.` : files === 0 ? ' No file differs.' : ''}
        </li>
      ))}
    </ul>
  );
}

export default function QaScopeView({ featureCode }) {
  const [activeFeatureCode, setActiveFeatureCode] = useState(null);
  const [resolvingBuild, setResolvingBuild] = useState(!featureCode);
  const [buildFault, setBuildFault] = useState(null); // why the current build could not be read: not the same as no build
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const reqIdRef = useRef(0);
  const scopeFeatureCode = featureCode || activeFeatureCode;

  // A QA Scope view can be opened without selecting a roadmap item. Resolve
  // the active build so the existing read-only route still has a feature code.
  useEffect(() => {
    if (featureCode) {
      setActiveFeatureCode(null);
      setResolvingBuild(false);
      return undefined;
    }

    let cancelled = false;
    setResolvingBuild(true);
    setBuildFault(null);
    const timer = setTimeout(() => {
      Promise.resolve(wsFetch('/api/build/state'))
        .then(async r => {
          const json = await r?.json?.();
          if (r?.ok === false) throw new Error(json?.error || `The build state request failed (${r.status})`);
          if (!cancelled) setActiveFeatureCode(json?.state?.featureCode || null);
        })
        .catch((e) => {
          if (cancelled) return;
          setActiveFeatureCode(null);
          setBuildFault(e?.message || 'unavailable');
        })
        .finally(() => {
          if (!cancelled) setResolvingBuild(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [featureCode]);

  const fetchScope = useCallback(async () => {
    if (!scopeFeatureCode) return;
    // Monotonic request token: ignore any response that is not the latest
    // in-flight request, so a slow older fetch (e.g. a feature switch overlapping
    // an in-flight load) can't overwrite newer state with stale data.
    const myId = ++reqIdRef.current;
    setLoading(true);
    try {
      const r = await wsFetch(`/api/qa-scope?featureCode=${encodeURIComponent(scopeFeatureCode)}`);
      const json = await r.json();
      if (myId !== reqIdRef.current) return;
      if (r.ok === false) throw new Error(json.error || `QA scope request failed (${r.status})`);
      setData(json);
      setError(null);
    } catch (e) {
      if (myId !== reqIdRef.current) return;
      setData(null);
      setError(e?.message || 'unavailable');
    } finally {
      if (myId === reqIdRef.current) setLoading(false);
    }
  }, [scopeFeatureCode]);

  // Clear stale scope when the active feature changes so the old payload does
  // not keep rendering under the new feature's header while its fetch is in
  // flight. Keyed on featureCode (not fetchScope) so a manual ↻ refresh does
  // not blank the panel.
  useEffect(() => { setData(null); setError(null); }, [scopeFeatureCode]);

  useEffect(() => { fetchScope(); }, [fetchScope]);

  if (!scopeFeatureCode) {
    return (
      <div data-testid="qa-scope-empty" className="flex-1 flex items-center justify-center text-[12px] text-muted-foreground italic">
        {resolvingBuild ? 'Finding active build…'
          : buildFault ? `${lostWords('The current build', buildFault)} Select a feature to see its QA scope.`
          : 'No active build. Select a feature to see its QA scope.'}
      </div>
    );
  }

  return (
    <div data-testid="qa-scope-view" className="flex-1 overflow-auto p-4 text-foreground">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-semibold">QA Scope · <span className="font-mono">{scopeFeatureCode}</span></h2>
        <button
          data-testid="qa-scope-refresh"
          className="text-[11px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
          onClick={fetchScope}
          disabled={loading}
          title="Refresh"
        >↻</button>
      </div>

      {error && <div data-testid="qa-scope-error" className="text-destructive text-[12px]">{lostWords('The scope', error)}</div>}
      {!data && !error && (
        <div className="text-muted-foreground text-[12px]">{loading ? 'Analyzing…' : 'No data'}</div>
      )}

      {data?.unavailable && (
        <div data-testid="qa-scope-unavailable" role="status" className="text-muted-foreground text-[12px]">
          {notLoadedWords('Scope unavailable.', data.error)}
        </div>
      )}

      {data && !data.unavailable && data.found === false && (
        <div data-testid="qa-scope-not-found" className="text-muted-foreground text-[12px]">
          No feature found for <span className="font-mono">{scopeFeatureCode}</span>.
        </div>
      )}

      {data && !data.unavailable && data.found && data.error && (
        <div data-testid="qa-scope-degraded" className="text-destructive text-[12px]">
          {notLoadedWords('The scope could not be worked out.', data.error)}
        </div>
      )}

      {data && data.found && !data.error && data.emptyDiff && (
        <div data-testid="qa-scope-empty-diff" className="text-muted-foreground text-[12px]">
          {data.compared ? <Compared rows={data.compared} />
            : <>No filesChanged recorded for {scopeFeatureCode}. Run a build first so the pipeline tracks touched files.</>}
        </div>
      )}

      {data && data.found && !data.error && !data.emptyDiff && (
        <>
          <div className="text-[11px] text-muted-foreground mb-2">
            Framework: <span className="font-mono">{data.framework}</span>
            {data.docsOnly ? ' · docs-only' : ''}
          </div>
          <p className="text-xs text-muted-foreground mb-3" data-testid="qa-scope-evidence">
            {data.filesChanged?.length ?? 'Unknown number of'} changed {data.filesChanged?.length === 1 ? 'file' : 'files'}.
            Route mapping suggests what to check. Test runs and outcomes are unverified here.
          </p>
          <Compared rows={data.compared} />
          <RouteList testid="qa-scope-affected" label="Affected routes" routes={data.affected || []} empty="(none — no code files mapped to known routes)" />
          {data.adjacentChecked !== true && !data.adjacent?.length ? <NotChecked testid="qa-scope-adjacent" label="Adjacent routes" hasAffected={data.affected?.length} />
            : <RouteList testid="qa-scope-adjacent" label="Adjacent routes" routes={data.adjacent || []} empty="No adjacent pages in the configured routes." />}
            {data.adjacentChecked && data.adjacent?.length > 0 && <p className="text-[11px] text-muted-foreground">Checked against configured routes only.</p>}
          <RouteList testid="qa-scope-unmapped" label="Unmapped files" files routes={data.unmappedFiles || []} empty="(none)" />
        </>
      )}
    </div>
  );
}
