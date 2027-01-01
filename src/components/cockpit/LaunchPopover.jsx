import { useBuildReview, buildOutcome } from '../build/BuildReview.jsx';
import { useStartWindow } from '../build/useStartWindow.js';
import { notify } from './NotificationBar.jsx';
import React, { useState } from 'react';
import { startBuild } from '../../lib/startBuild.js';
import { buildLaunchPayload } from './launchPopoverState.js';
import LaunchUnitsPanel from './LaunchUnitsPanel.jsx';
import { interruptedBuilds } from '../vision/homeSectionsState.js';
import { useVisionStore } from '../vision/useVisionStore.js';

// Re-exported so the blueprint's named-export contract holds for JSX-aware
// consumers; the pure logic lives in launchPopoverState.js so node --test can
// import it without a JSX transform.
export { buildLaunchPayload };

/**
 * LaunchPopover — top-level cockpit launcher for the fix and new lifecycles
 * plus going on with a fix that was cut off (COMP-PARITY-2). Item-independent: unlike
 * StartBuildPopover it does not require an existing vision item.
 *
 *  - Fix:    POST /api/build/start { featureCode: <bug code>, mode:'bug', description }
 *  - New:    POST /api/build/start { mode:'new', description: <intent> }   (no featureCode)
 *  - Resume: POST /api/build/start { featureCode: <active bug code>, mode:'bug', resume:true }
 *            offered only for a fix whose program is gone, the latest or one beside it: one that was stopped, failed or is complete has nothing to go on with.
 *
 * Dispatches via the shared startBuild helper (src/lib/startBuild.js) so it
 * needs no new prop threaded through the parent surface.
 *
 * @param {{ activeBuild: object|null, onClose: () => void, inline?: boolean }} props `inline` puts the popover in flow
 * (the phone overflow menu, COMP-COCKPIT-PHONE-HEADER-1) instead of absolutely under its trigger.
 */
export default function LaunchPopover({ activeBuild, onClose, inline = false, unitsApi }) {
  const otherBuilds = useVisionStore((s) => s.otherBuilds);
  const cutOff = interruptedBuilds(activeBuild, otherBuilds).filter((build) => build.mode === 'bug' && build.featureCode);
  const [picked, setPicked] = useState(null); // the fix to go on with, when there is more than one
  const resumable = cutOff.find((build) => build.featureCode === picked) ?? cutOff[0];
  const resumableCode = resumable?.featureCode ?? '';
  const [lifecycle, setLifecycle] = useState('fix'); // 'fix' | 'new' | 'resume'
  const [bugCode, setBugCode] = useState('');
  const [intent, setIntent] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState(null);

  function handleSubmit(ev) {
    ev?.preventDefault();
    if (submitting) return;
    setErr(null);
    const result = buildLaunchPayload(lifecycle, { bugCode, intent, description, resumableCode });
    if (result.error) { setErr(result.error); return; }
    if (lifecycle === 'resume' && !resumable?.flowId) {
      setErr('Run ID unavailable. Refresh the current fix before resuming.');
      return;
    }
    review(lifecycle === 'resume' ? { ...result.args, expectedFlowId: resumable.flowId } : result.args);
  }

  const sending = useStartWindow(onClose);
  const { review, dialog, held, receipts } = useBuildReview(async request => {
    const waits = sending();
    setSubmitting(true);
    setErr(null);
    try {
      const result = await startBuild(request);
      const code = request.featureCode || result?.featureCode || 'new feature';
      const outcome = buildOutcome(result, code, 'Build started for ' + code);
      notify(outcome.message, outcome.failed ? 'error' : 'info');
      if (waits()) onClose?.();
    } catch (e) {
      // Closed since: what went wrong is told where it is seen. A lost answer keeps its receipt, which says so.
      if (!waits()) { if (!e.lost) notify(e.message || 'Failed to launch', 'error'); return; }
      setErr(e.message || 'Failed to launch');
      setSubmitting(false);
    }
  });

  const submitDisabled =
    submitting ||
    held(buildLaunchPayload(lifecycle, { bugCode, intent, description, resumableCode }).args ?? {}) ||
    (lifecycle === 'fix' && !bugCode.trim()) ||
    (lifecycle === 'new' && !intent.trim()) ||
    (lifecycle === 'resume' && !resumableCode);

  return (
    <div
      className={`${inline ? 'static w-full' : 'absolute top-full right-0 w-96 max-w-[calc(100vw-1.5rem)] z-50'} mt-1 rounded-md border border-border bg-popover shadow-lg max-h-[80vh] overflow-y-auto`}
      data-testid="launch-popover"
    >
      {/* COMP-LAUNCH-SCOPE-1: filed units and wave steps go through the ops launcher; the lifecycle form below is its own group. */}
      <section className="p-2 space-y-1.5 border-b border-border" aria-label="Filed units and wave steps" data-testid="launch-group-units">
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Filed units and wave steps</div>
        <LaunchUnitsPanel onClose={onClose} {...(unitsApi ? { api: unitsApi } : {})} />
      </section>
      {dialog}
      {/* ov-plain: inside the Overview header its button and input rules would strip the marked choice and the field outlines. */}
      <form className="ov-plain p-2 space-y-2" onSubmit={handleSubmit} aria-label="Start a Compose feature lifecycle" data-testid="launch-group-lifecycle">
        <div className="text-[11px] font-medium text-foreground">Start a Compose feature lifecycle</div>
        <div className="space-y-1">
          <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Lifecycle</div>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Launch lifecycle">
            <button
              type="button"
              role="radio"
              aria-checked={lifecycle === 'fix'}
              className={`text-[10px] px-2 py-1 rounded border cursor-pointer ${lifecycle === 'fix' ? 'bg-accent/10 border-accent text-foreground' : 'bg-muted border-border text-muted-foreground'}`}
              data-testid="launch-mode-fix"
              onClick={() => setLifecycle('fix')}
            >Fix</button>
            <button
              type="button"
              role="radio"
              aria-checked={lifecycle === 'new'}
              className={`text-[10px] px-2 py-1 rounded border cursor-pointer ${lifecycle === 'new' ? 'bg-accent/10 border-accent text-foreground' : 'bg-muted border-border text-muted-foreground'}`}
              data-testid="launch-mode-new"
              onClick={() => setLifecycle('new')}
            >New</button>
            <button
              type="button"
              role="radio"
              aria-checked={lifecycle === 'resume'}
              aria-disabled={!resumableCode}
              disabled={!resumableCode}
              className={`text-[10px] px-2 py-1 rounded border ${!resumableCode ? 'bg-muted border-border text-muted-foreground opacity-50 cursor-not-allowed' : lifecycle === 'resume' ? 'bg-accent/10 border-accent text-foreground cursor-pointer' : 'bg-muted border-border text-muted-foreground cursor-pointer'}`}
              data-testid="launch-mode-resume"
              onClick={() => { if (resumableCode) setLifecycle('resume'); }}
            >Resume</button>
          </div>
        </div>

        {lifecycle === 'new' ? (
          <div className="space-y-1">
            <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground" htmlFor="launch-intent">
              Product intent
            </label>
            <textarea
              id="launch-intent"
              disabled={submitting}
              className="w-full text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none resize-none"
              rows={3}
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              data-testid="launch-intent-input"
              autoFocus
            />
          </div>
        ) : lifecycle === 'resume' ? (
          <div className="text-[10px] text-muted-foreground" data-testid="launch-resume-target">
            {cutOff.length > 1
              ? (
                <label>
                  Resume fix:{' '}
                  <select
                    className="text-xs bg-muted text-foreground px-2 py-1 rounded border border-border"
                    disabled={submitting}
                    value={resumableCode}
                    onChange={(e) => setPicked(e.target.value)}
                  >
                    {cutOff.map((build) => <option key={build.featureCode}>{build.featureCode}</option>)}
                  </select>
                </label>
              )
              : resumableCode
              ? <>Resume active fix: <span className="text-foreground">{resumableCode}</span></>
              : 'No active fix to resume.'}
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground" htmlFor="launch-bugcode">
                Bug code
              </label>
              <input
                id="launch-bugcode"
              disabled={submitting}
                type="text"
                className="w-full text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none"
                value={bugCode}
                onChange={(e) => setBugCode(e.target.value)}
                data-testid="launch-bugcode-input"
                autoFocus
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground" htmlFor="launch-desc">
                Description (optional)
              </label>
              <textarea
                id="launch-desc"
              disabled={submitting}
                className="w-full text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none resize-none"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                data-testid="launch-description"
              />
            </div>
          </>
        )}

        {receipts}
        {err ? <div className="text-[10px] text-destructive" role="alert">{err}</div> : null}

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            className="text-[10px] px-2 py-1 rounded border border-border text-muted-foreground hover:bg-muted/50"
            onClick={() => onClose?.()}
            data-testid="launch-cancel"
          >{submitting ? 'Close' : 'Cancel'}</button>
          <button
            type="submit"
            className="text-[10px] px-2 py-1 rounded border border-accent bg-accent/10 text-foreground disabled:opacity-50"
            disabled={submitDisabled}
            data-testid="launch-submit"
          >{submitting ? 'Launching…' : 'Review launch'}</button>
        </div>
      </form>
    </div>
  );
}
