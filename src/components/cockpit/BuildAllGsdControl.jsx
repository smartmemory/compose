/**
 * BuildAllGsdControl — header control for the two batch-grade build verbs that
 * had no UI trigger (COMP-PARITY-8): `compose build --all` and `compose gsd
 * <CODE>`.
 *
 * Self-contained: a header icon button toggles an absolutely-positioned popover
 * with two actions, both dispatched through the shared `startBuild` helper (the
 * one POST /api/build/start seam) — no new fetch path, no shared launcher.
 *
 *   - Build all → the service says what it would build, one question via useConfirm()
 *     shows that list, then startBuild({ mode: 'all', features }) sends exactly it.
 *   - GSD <CODE>        → the service checks the code, then the same question, then
 *     startBuild({ featureCode, mode: 'gsd' }).
 *
 * Mirrors EnvironmentHealthPanel's header-button + outside-click/escape popover
 * pattern and StartBuildPopover's styling + testid conventions. Pure dispatch
 * shaping lives in buildAllGsdControlState.js so it is testable without JSX.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { checkBuildAll, checkGsd, startBuild } from '../../lib/startBuild.js';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { fetchWorkStart } from '../../lib/buildWork.js';
import { StartCopy } from '../build/StartCopy.jsx';
import { useStartWindow } from '../build/useStartWindow.js';
import { StartReceipts } from '../LaunchRecovery.jsx';
import { notify } from './NotificationBar.jsx';
import { useConfirm } from '../ui/DialogProvider.jsx';
import {
  buildAllConfirm,
  buildAllPayload,
  buildAllRemark,
  canSubmitGsd,
  gsdConfirm,
  gsdPayload,
  nothingToBuild,
} from './buildAllGsdControlState.js';

/** The body of the question: what is built, in which order, and what is left out and why. Long lists scroll. */
function BuildAllList({ order, leftOut, intro, approvals, start, policy }) {
  return (
    <span className="block space-y-2">
      <span className="block">{intro}</span>
      {policy === 'legacy-order' && <span className="block">No readable dependencies declared. Builds follow table order. If one fails, later builds stop.</span>}
      {policy === 'declared' && <span className="block">Prerequisites come first. Independent items can continue if a build fails. A feature section, an empty dependency list or an advisory link also turns off table order. Only required links block a start.</span>}
      <span className="block max-h-[40vh] overflow-y-auto space-y-2" tabIndex={0} data-testid="build-all-list">
        <span className="block" role="list" aria-label="Features to build">
          {order.map((row, i) => (
            <span key={row.code} role="listitem" className="block text-foreground">
              {i + 1}. {row.code}{row.title ? ` ${row.title}` : ''}
              {buildAllRemark(row) ? <span className="text-muted-foreground"> ({buildAllRemark(row)})</span> : null}
              {policy === 'declared' && !!row.prerequisites?.length &&
                <span className="block pl-4 text-muted-foreground">Depends on {row.prerequisites.join(', ')}</span>}
            </span>
          ))}
        </span>
        {leftOut.length > 0 ? (
          <span className="block" role="list" aria-label="Left out">
            <span className="block">Left out:</span>
            {leftOut.map((row) => <span key={row.code} role="listitem" className="block">{row.code}: {row.why}</span>)}
          </span>
        ) : null}
      </span>
      <span className="block" data-testid="build-all-approvals">{approvals}</span>
      <StartCopy start={start} each={order.length !== 1} code={order.length === 1 ? order[0].code : null} />
    </span>
  );
}

/** What a start would use now. A reading that fails is said in the question: the start itself checks once more. */
const readStart = (mode) => fetchWorkStart(mode).catch((error) => {
  console.warn('[build] what a start would use could not be read:', error.message);
  return { state: 'unknown' };
});

export default function BuildAllGsdControl({ inline = false }) {
  const confirm = useConfirm();
  const { rows, held } = useStartReceipts();
  const [open, setOpen] = useState(false);
  const [featureCode, setFeatureCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState(null);
  const rootRef = useRef(null);
  const openRef = useRef(false);
  openRef.current = open;
  const shut = useCallback(() => { setOpen(false); setFeatureCode(''); setSubmitting(false); }, []);
  const sending = useStartWindow(shut, open);

  // A click in the question closes this popover (and the menu around it), so a refusal after it also goes where it is seen.
  function refuse(message) {
    setErr(message);
    setSubmitting(false);
    if (!openRef.current || !rootRef.current) notify(message, 'error');
  }

  // Outside-click / Escape closes the popover (mirrors EnvironmentHealthPanel).
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function reset() {
    setErr(null);
    setSubmitting(false);
  }

  async function dispatch(payload) {
    const waits = sending();
    setSubmitting(true);
    setErr(null);
    try {
      await startBuild(payload);
      if (waits()) shut();
    } catch (e) {
      // Error carries .status (e.g. 409 = a build is already active); surface
      // it and keep the popover open (mirrors StartBuildPopover).
      refuse(e.message || 'Failed to start build');
    }
  }

  async function handleBuildAll() {
    setSubmitting(true);
    setErr(null);
    let plan;
    try {
      plan = await checkBuildAll();
    } catch (e) {
      refuse(e.message || 'The list could not be read, nothing was started');
      return;
    }
    if (plan.order.length === 0) {
      refuse(nothingToBuild(plan));
      return;
    }
    const start = await readStart('all');
    if (start.state === 'held') {
      refuse(start.why);
      return;
    }
    setSubmitting(false);
    // Roadmap-wide and expensive → confirm first (COMP-PARITY-8 design).
    const { title, ...words } = buildAllConfirm(plan);
    if (!await confirm({ title, body: <BuildAllList {...plan} {...words} start={start} /> })) return;
    await dispatch(buildAllPayload(plan));
  }

  async function handleGsd(ev) {
    ev?.preventDefault();
    const payload = gsdPayload(featureCode);
    if (!payload) {
      setErr('Feature code is required');
      return;
    }
    setSubmitting(true);
    setErr(null);
    let feature;
    try {
      feature = await checkGsd(payload.featureCode);
    } catch (e) {
      refuse(e.message || 'The code could not be checked, nothing was started');
      return;
    }
    const start = await readStart('gsd');
    if (start.state === 'held') {
      refuse(start.why);
      return;
    }
    setSubmitting(false);
    const { title, body } = gsdConfirm(feature);
    const details = (
      <span className="block max-h-[60vh] space-y-2 overflow-y-auto" tabIndex={0}>
        <span className="block">{body}</span>
        {!!feature.prerequisites?.length && <span className="block">Depends on {feature.prerequisites.join(', ')}</span>}
        <StartCopy start={start} code={feature.featureCode} />
      </span>
    );
    if (!await confirm({ title, body: details })) return;
    await dispatch(feature.sourceRevision === undefined ? payload : { ...payload, sourceRevision: feature.sourceRevision });
  }

  return (
    <div ref={rootRef} className={inline ? 'relative flex flex-col items-stretch w-full' : 'relative flex items-center shrink-0'}>
      <button
        type="button"
        data-testid="build-all-gsd-trigger"
        className={inline ? 'compose-btn-icon w-full justify-start' : 'compose-btn-icon'}
        onClick={() => { setOpen((v) => !v); reset(); }}
        title="Batch builds: build all open features or run GSD on one feature"
        aria-label="Batch builds"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {/* Stacked-bars glyph — "build everything" */}
        <span aria-hidden="true" className="text-[13px] leading-none">≣</span>
        <span className="ml-1 text-[11px]">Batch build</span>
      </button>

      {open && (
        <div
          data-testid="build-all-gsd-popover"
          role="dialog"
          aria-label="Batch builds"
          className={`${inline ? 'static w-full' : 'absolute top-full right-0 w-64 z-50'} mt-1 max-h-[75vh] overflow-y-auto rounded-md border border-border bg-popover shadow-lg`}
        >
          <div className="p-2 space-y-3">
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Build all
              </div>
              <button
                type="button"
                data-testid="build-all-submit"
                className="w-full text-[10px] px-2 py-1.5 rounded border border-accent bg-accent/10 text-foreground disabled:opacity-50"
                disabled={submitting || held({ mode: 'all' })}
                onClick={handleBuildAll}
              >
                {submitting ? 'One moment…' : 'Build all open features'}
              </button>
            </div>

            <form className="space-y-1" onSubmit={handleGsd}>
              <label
                className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
                htmlFor="build-gsd-feature"
              >
                GSD
              </label>
              <input
                id="build-gsd-feature"
              disabled={submitting}
                type="text"
                className="w-full text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none"
                placeholder="FEATURE-CODE"
                value={featureCode}
                onChange={(e) => setFeatureCode(e.target.value)}
                data-testid="build-gsd-feature-input"
              />
              <button
                type="submit"
                data-testid="build-gsd-submit"
                className="w-full text-[10px] px-2 py-1.5 rounded border border-accent bg-accent/10 text-foreground disabled:opacity-50"
                disabled={submitting || !canSubmitGsd(featureCode) || held({ featureCode: featureCode.trim(), mode: 'gsd' })}
              >
                {submitting ? 'Starting…' : 'Run GSD'}
              </button>
            </form>

            <StartReceipts rows={rows} />
            {err ? (
              <div className="max-h-[40vh] overflow-y-auto break-words text-xs text-destructive" tabIndex={0} role="alert" data-testid="build-all-gsd-error">
                {err}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
