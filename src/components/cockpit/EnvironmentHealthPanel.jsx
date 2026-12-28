/**
 * EnvironmentHealthPanel — header health-dot + popover (COMP-PARITY-3).
 *
 * Surfaces `compose doctor` (external-dep presence + version drift) and
 * `compose hooks status` (git-hook drift) from GET /api/environment-health.
 * The always-visible dot is the passive signal that kills "silent drift with
 * zero UI signal"; the popover holds the detail.
 *
 * Fetch cadence: on workspace resolve, on resolved-workspace change (in-app
 * project switch — keyed on {id, root}, not id alone since two roots can share
 * a basename-derived id), and on manual ↻ refresh (forces a fresh version
 * check). The hook also reads again by itself (useEnvironmentHealth.js).
 * Read-only; degrades, never throws.
 *
 * Remediation (COMP-PARITY-3-1): the ONLY action executed server-side is the
 * local, idempotent git-hook repair (POST /api/environment-health/repair-hooks).
 * Dependency installs and `compose update` are surfaced as copyable command
 * TEXT only — never executed from the panel. A foreign-hook repair needs
 * `force:true`, gated behind a window.confirm before the POST.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useEnvironmentHealth } from '../../hooks/useEnvironmentHealth.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { pairLinkBackTo, wsFetch } from '../../lib/wsFetch.js';
import { lostWords } from '../../lib/sourceWords.js';

const SUMMARY_COLOR = {
  ok: 'hsl(var(--success))',
  warn: 'hsl(var(--warning))',
  error: 'hsl(var(--destructive))',
};
const NEUTRAL = 'hsl(var(--muted-foreground))';

const HOOK_COLOR = {
  'installed-current': 'hsl(var(--success))',
  absent: 'hsl(var(--warning))',
  foreign: 'hsl(var(--destructive))',
  unreadable: 'hsl(var(--warning))',
  'installed-stale': 'hsl(var(--warning))',
  'workspace-unverified': 'hsl(var(--warning))',
  unavailable: 'hsl(var(--muted-foreground))',
};

const NOT_SIGNED_IN = 'This browser is not signed in to repair hooks.';

function Dot({ color }) {
  return (
    <span
      style={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block', flexShrink: 0 }}
    />
  );
}

function Section({ title, children }) {
  return (
    <div className="mt-2 first:mt-0">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">{title}</div>
      {children}
    </div>
  );
}

function depColor(dep) {
  return dep.optional ? 'hsl(var(--warning))' : 'hsl(var(--destructive))';
}

/** Best-effort clipboard write; degrades silently (panel must never throw). */
async function copyText(text) {
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copy-to-clipboard button for a command string. We never execute the command;
 * dependency installs and `compose update` are user-run, this just copies the
 * text. Shows a transient "copied" tick. `testid` is the stable data-testid.
 */
function CopyButton({ command, testid, label = 'copy' }) {
  const [copied, setCopied] = useState(false);
  if (!command) return null;
  return (
    <button
      data-testid={testid}
      className="text-[10px] text-muted-foreground hover:text-foreground transition-colors shrink-0"
      title={`Copy: ${command}`}
      aria-label={`Copy command: ${command}`}
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyText(command);
        if (ok) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }
      }}
    >
      {copied ? '✓ copied' : label}
    </button>
  );
}

export default function EnvironmentHealthPanel() {
  const { loading: wsLoading, workspace } = useWorkspace() || {};
  const ready = !wsLoading && !!workspace;
  return <WorkspaceHealth key={ready ? JSON.stringify([workspace.id, workspace.root]) : 'pending'} ready={ready} />;
}

function WorkspaceHealth({ ready }) {
  const { data, loading, error, fetchedAt, refresh: fetchHealth } = useEnvironmentHealth(ready);
  const [open, setOpen] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairError, setRepairError] = useState(null);
  const rootRef = useRef(null);
  // Guarded local remediation: POST the hook-repair endpoint, then refetch so
  // the panel reflects the new on-disk hook state. `force` is required to
  // overwrite a foreign hook; the caller gates that behind a window.confirm.
  const repairHooks = useCallback(async (force) => {
    setRepairing(true);
    setRepairError(null);
    try {
      const r = await wsFetch('/api/environment-health/repair-hooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: !!force }),
      });
      const json = await r.json().catch(() => null);
      // wsFetch does NOT throw on HTTP 401/503 (guarded route) — treat the POST
      // as successful ONLY on an explicit { ok: true }. An auth/error body like
      // { error: 'Unauthorized' } has no `ok` field and must surface as failure.
      if (!r.ok || json?.ok !== true) {
        console.warn('[hook repair]', r.status, json?.error, json?.stderr);
        setRepairError(r.status === 401 || r.status === 403 ? NOT_SIGNED_IN
          : json?.reason || 'The repair did not work. The details are in the browser console.');
      }
    } catch (e) {
      console.warn('[hook repair]', e);
      setRepairError('Compose did not answer. Try again when it is running.');
    } finally {
      setRepairing(false);
      // Always refetch — even on failure the on-disk state may have changed.
      fetchHealth(false);
    }
  }, [fetchHealth]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        rootRef.current?.querySelector('button')?.focus();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const summary = error ? null : data?.summary;
  const dotColor = summary ? SUMMARY_COLOR[summary] : NEUTRAL;

  return (
    <div ref={rootRef} className="relative flex items-center shrink-0">
      <button
        type="button"
        data-testid="env-health-dot"
        className="compose-btn-icon"
        onClick={() => setOpen((v) => !v)}
        title={`Environment health: ${error ? 'unavailable' : summary || (loading ? 'checking…' : 'unknown')}`}
        aria-label="Environment health"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Dot color={dotColor} />
      </button>

      {open && (
        <div
          data-testid="env-health-panel"
          role="dialog"
          aria-label="Environment health"
          className="absolute top-full right-0 mt-1 z-50 p-2 rounded-md shadow-lg text-xs max-sm:fixed max-sm:inset-x-2 max-sm:top-16 overflow-auto max-h-[calc(100dvh-5rem)] [overflow-wrap:anywhere]"
          style={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', minWidth: 'min(280px, calc(100vw - 1rem))', maxWidth: 'min(360px, calc(100vw - 1rem))' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Environment Health
            </span>
            <button type="button" className="ml-auto p-1 text-xs underline"
              onClick={() => {
                setOpen(false);
                rootRef.current?.querySelector('button')?.focus();
              }}>Close</button>
            <button type="button"
              data-testid="env-health-refresh"
              className="text-[11px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              onClick={() => fetchHealth(true)}
              disabled={loading || !ready || repairing}
              title="Refresh"
              aria-label="Refresh environment health"
            >
              {'↻'}
            </button>
          </div>

          {fetchedAt && <div role="status" className="mt-1 text-muted-foreground">
            {error ? 'Last successful read' : 'Read'} · {new Date(fetchedAt).toLocaleString()}
          </div>}
          {error && <div role="alert" className="mt-1 text-destructive">{lostWords('The check of the environment', error)}</div>}
          {!data && !error && (
            <div className="mt-1 text-muted-foreground">{loading ? 'Checking…' : 'No data'}</div>
          )}

          {data && (
            <>
              <Section title="Dependencies">
                {renderDeps(data.dependencies, 'dependency')}
                {renderDeps(data.binaries, 'binary')}
              </Section>

              <Section title="Version">
                <div data-testid="env-health-version" className="flex items-center gap-1.5">
                  {!data.version ? (
                    <>
                      <Dot color="hsl(var(--warning))" />
                      <span className="text-muted-foreground">{data.installed ? `${data.installed} (version check unavailable)` : 'version check unavailable'}</span>
                    </>
                  ) : data.version.behind ? (
                    <>
                      <Dot color="hsl(var(--warning))" />
                      <span className="flex-1">
                        {data.version.current} → {data.version.latest} (behind — run <code>compose update</code>)
                      </span>
                      <CopyButton command="compose update" testid="env-health-copy-version" />
                    </>
                  ) : (
                    <>
                      <Dot color="hsl(var(--success))" />
                      <span>{data.version.current} (up to date)</span>
                    </>
                  )}
                </div>
              </Section>

              <Section title="Git Hooks">
                {Object.entries(data.hooks || {})
                  .filter(([k]) => k !== 'unavailable')
                  .map(([type, h]) => (
                    <div
                      key={type}
                      data-testid={`env-health-hook-${type}`}
                      className="flex items-center gap-1.5"
                    >
                      <Dot color={HOOK_COLOR[h.state] || NEUTRAL} />
                      <span className="font-mono">{type}</span>
                      <span className="text-muted-foreground">
                        {h.state === 'unreadable' ? 'cannot be read' : h.state}
                        {h.reason ? ` (${h.reason})` : ''}
                      </span>
                    </div>
                  ))}
                {data.hooks?.unavailable && (
                  <div className="flex items-center gap-1.5">
                    <Dot color={NEUTRAL} />
                    <span className="text-muted-foreground">hook status unavailable</span>
                  </div>
                )}
                {(() => {
                  const entries = Object.entries(data.hooks || {}).filter(([k]) => k !== 'unavailable');
                  const repairable = ['installed-stale', 'absent', 'foreign', 'unreadable'];
                  const needsRepair = entries.some(([, h]) => repairable.includes(h?.state));
                  const hasForeign = entries.some(([, h]) => h?.state === 'foreign');
                  const hasUnreadable = entries.some(([, h]) => h?.state === 'unreadable');
                  if (!needsRepair) return null;
                  return (
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        data-testid="env-health-repair-hooks"
                        className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-accent/30 transition-colors disabled:opacity-50"
                        disabled={repairing || loading || !!error}
                        onClick={() => {
                          // force is needed ONLY to overwrite a foreign or unreadable hook;
                          // gate that destructive case behind a confirm.
                          if (hasForeign || hasUnreadable) {
                            if (!window.confirm(
                              hasForeign
                                ? 'A foreign git hook exists. Overwrite it with the Compose hook?'
                                : 'A git hook of this project cannot be read. Replace it with the Compose hook?'
                            )) return;
                            repairHooks(true);
                          } else {
                            repairHooks(false);
                          }
                        }}
                        title="Install / refresh Compose git hooks for this workspace"
                      >
                        {repairing ? 'Repairing…' : 'Repair hooks'}
                      </button>
                      {repairError && (
                        <span className="text-destructive text-[10px]">
                          {repairError}
                          {repairError === NOT_SIGNED_IN && <> <a className="underline" href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair this browser</a></>}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </Section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function renderDeps(section, kind) {
  if (!section || section.unavailable) {
    return (
      <div className="flex items-center gap-1.5">
        <Dot color="hsl(var(--warning))" />
        <span className="text-muted-foreground">{kind === 'binary' ? 'binaries' : 'skills'} unavailable</span>
      </div>
    );
  }
  const missing = section.missing || [];
  const presentCount = (section.present || []).length;
  return (
    <>
      {missing.map((d) => (
        <div key={d.id} data-testid={`env-health-${kind}-${d.id}`} className="flex items-center gap-1.5">
          <Dot color={depColor(d)} />
          <span className="font-mono truncate">{d.id}</span>
          <span className="text-muted-foreground flex-1">missing{d.optional ? ' (optional)' : ''}</span>
          <CopyButton command={d.install} testid={`env-health-copy-${d.id}`} label="copy install" />
        </div>
      ))}
      {missing.length === 0 && (
        <div className="flex items-center gap-1.5">
          <Dot color="hsl(var(--success))" />
          <span className="text-muted-foreground">
            {presentCount} {kind === 'binary' ? 'binaries' : 'skills'} present
          </span>
        </div>
      )}
    </>
  );
}
