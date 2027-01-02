import React, { useCallback, useEffect, useRef, useState } from 'react';
import EntityLink, { LinkedText } from '../shared/EntityLink.jsx';
import { ShieldCheck } from 'lucide-react';
import { wsFetch } from '../../lib/wsFetch.js';
import useKeptFilter from '../../lib/useKeptFilter.js';
import EmptyState from './shared/EmptyState.jsx';
import ReviewEvidence from './ReviewEvidence.jsx';
import ReleaseRecord from '../build/ReleaseRecord.jsx';
import { versionWords } from '../../../lib/work-version-words.js';
import { Skeleton } from '@/components/ui/skeleton.jsx';
import { lostWords, notLoadedWords } from '../../lib/sourceWords.js';

const SEV_COLOR = {
  error:   'hsl(var(--destructive))',
  warning: 'hsl(var(--warning))',
  info:    'hsl(var(--muted-foreground))',
};
const SEV_ORDER = ['error', 'warning', 'info'];

/**
 * ValidateView — read-only `compose validate` findings surface (COMP-PARITY-6).
 *
 * Fetches GET /api/validate for the current scope (project by default; feature
 * when a feature is focused), groups findings by severity. Mirrors the
 * EnvironmentHealthPanel fetch pattern: monotonic request token, manual refresh,
 * degrades — never throws.
 *
 * Props:
 *   featureCode — active feature code (enables feature-scope toggle); from App.
 */
export default function ValidateView({ featureCode }) {
  const [scope, setScope] = useKeptFilter(['validate', 'scope'], 'project');
  const [reading, setReading] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const reqIdRef = useRef(0);
  const [limit, expand] = useState({});

  // A feature-scope request needs a code; fall back to project if none.
  const effectiveScope = scope === 'feature' && featureCode ? 'feature' : 'project';

  const target = effectiveScope === 'project' ? 'project' : 'feature/' + featureCode;
  const [query, filter] = useKeptFilter(['validate', 'search', target]);
  const data = reading?.target === target ? reading.data : null;
  const fetchFindings = useCallback(async () => {
    const myId = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const qs = effectiveScope === 'feature'
        ? `?scope=feature&featureCode=${encodeURIComponent(featureCode)}`
        : '?scope=project';
      const r = await wsFetch(`/api/validate${qs}`);
      const json = await r.json();
      if (myId !== reqIdRef.current) return;
      // Older project reads can still surface findings. Never infer a clean
      // scope, or attach a feature result to the project, from missing fields.
      const unscoped = effectiveScope === 'project' && json?.scope == null &&
        !json?.feature_code && json?.findings?.length > 0;
      if (!r.ok || (!json?.unavailable && (json?.error || !Array.isArray(json?.findings) ||
          (json.scope !== effectiveScope && !unscoped) || (effectiveScope === 'feature' && json.feature_code !== featureCode)))) {
        throw Error(json?.error || 'The response did not match this validation scope.');
      }
      setReading({ target, data: json });
      setError(null);
    } catch (e) {
      if (myId !== reqIdRef.current) return;
      setReading(null);
      setError(e?.message || 'unavailable');
    } finally {
      if (myId === reqIdRef.current) setLoading(false);
    }
  }, [effectiveScope, featureCode, target]);

  useEffect(() => { fetchFindings(); return () => { reqIdRef.current++; }; }, [fetchFindings]);

  const findings = Array.isArray(data?.findings) ? data.findings : [];
  const needle = query.trim().toLowerCase();
  const matches = !needle ? findings : findings.filter(f =>
    [f.kind, f.detail, f.feature_code, f.severity].some(value => String(value ?? '').toLowerCase().includes(needle)));
  const grouped = SEV_ORDER.map((sev) => [sev, matches.filter((f) => f.severity === sev)]);
  useEffect(() => { expand({}); }, [target]);

  return (
    <div className="flex-1 min-h-0 overflow-auto" data-testid="validate-view">
      <ReviewEvidence featureCode={featureCode || null} />
      <ReleaseRecord />
      <h3 className="px-3 pt-2 text-sm font-semibold">Project records</h3>
      {/* Toolbar: scope toggle + counts + refresh */}
      <div data-testid="validate-toolbar" className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border shrink-0">
        <select
          data-testid="validate-scope"
          value={effectiveScope}
          onChange={(e) => setScope(e.target.value)}
          className="text-xs px-1.5 py-0.5 h-6 rounded bg-muted text-foreground border border-border cursor-pointer"
        >
          <option value="project">Project</option>
          <option value="feature" disabled={!featureCode}>
            {featureCode ? `Feature: ${featureCode}` : 'Feature (none focused)'}
          </option>
        </select>
        {SEV_ORDER.map((sev) => (
          <span key={sev} className="flex items-center gap-1 text-[10px]">
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEV_COLOR[sev], display: 'inline-block' }} />
            <span className="text-muted-foreground">{data && !data.unavailable ? (data.bySeverity?.[sev] ?? findings.filter(f => f.severity === sev).length) : '…'} {sev}</span>
          </span>
        ))}
        {!!findings.length && <input type="search" className="min-w-0 max-w-full rounded border border-border bg-background px-2 py-1 text-xs"
          aria-label="Search all findings" placeholder="Search all findings" value={query}
          onChange={e => { filter(e.target.value); expand({}); }} />}
        <button
          data-testid="validate-refresh"
          className="ml-auto text-[11px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
          onClick={fetchFindings}
          disabled={loading}
          title="Refresh"
          aria-label="Refresh validation findings"
        >
          ↻
        </button>
      </div>

      {/* Body */}
      <div>
        {data && !data.unavailable && <div className="px-3 py-2 text-xs text-muted-foreground">
          {data.scope ? (data.feature_code || 'Project') : 'Scope unconfirmed'} · {Number.isFinite(Date.parse(data.validated_at))
            ? new Date(data.validated_at).toLocaleString('en-US') : 'Time unavailable'}
          <span className="block">Checked{data.composeVersion ? ` by Compose ${data.composeVersion}` : ''} on {versionWords(data.version)}. Only the records of the project were checked here.</span>
        </div>}
        {error && <div className="px-3 py-2 text-destructive text-xs">{lostWords('The check', error)}</div>}
        {data?.unavailable && !error && (
          <div className="px-3 py-2 text-muted-foreground text-xs">{notLoadedWords('Validation unavailable.', data.error)}</div>
        )}
        {/* SOURCE-FAULTS-1 (RULE-FRESH M2): a rerun over earlier findings still says it is validating, and marks them stale. */}
        {!error && !data?.unavailable && findings.length > 0 && loading && (
          <div className="px-3 py-2 text-xs text-muted-foreground" data-testid="validate-loading" role="status">
            Validating… the findings below are from the previous run.
          </div>
        )}
        {!error && !data?.unavailable && findings.length === 0 && loading && (
          <div className="flex flex-col gap-2 px-3 py-4" data-testid="validate-loading">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
            <span className="text-muted-foreground text-xs">Validating…</span>
          </div>
        )}
        {!error && !data?.unavailable && findings.length === 0 && !loading && data && (
          <EmptyState
            icon={ShieldCheck}
            title="No findings"
            description="Cross-artifact validation found no issues for this scope"
            className="py-8"
          />
        )}
        {!!findings.length && needle && <p role="status" className="px-3 py-2 text-xs">{matches.length} of {findings.length} findings match</p>}
        <div data-testid="validate-findings" data-stale={loading && findings.length > 0 ? 'true' : 'false'} className={loading && findings.length > 0 ? 'opacity-60' : undefined}>
        {grouped.map(([sev, rows]) => rows.length > 0 && (
          <div key={sev} data-testid={`validate-group-${sev}`}>
            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sticky top-0 bg-background">
              {sev} ({rows.length})
            </div>
            {rows.slice(0, limit[sev] ?? 50).map((f, i) => (
              <div
                key={`${sev}-${i}`}
                data-testid={`validate-finding-${sev}`}
                className="flex items-start gap-2 px-3 py-2 border-b border-border/50 hover:bg-muted/30 transition-colors"
              >
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEV_COLOR[sev], display: 'inline-block', marginTop: 4, flexShrink: 0 }} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-foreground">{f.kind}</span>
                    {f.feature_code && (
                      <EntityLink kind="feature" id={f.feature_code} className="text-[10px]" />
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground"><LinkedText text={f.detail} /></p>
                </div>
              </div>
            ))}
            {rows.length > (limit[sev] ?? 50) && <button type="button"
              className="m-2 rounded border border-border p-2 text-xs"
              onClick={() => expand(prev => ({ ...prev, [sev]: (prev[sev] ?? 50) + 50 }))}>
              Show more {sev} findings · {rows.length - (limit[sev] ?? 50)} remaining
            </button>}
          </div>
        ))}
        </div>
      </div>
    </div>
  );
}
