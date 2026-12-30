/**
 * GateControls.jsx — COMP-UI-GATES-IN-DRAWER-1 (#62): a pending Compose gate is resolved from its alert drawer row.
 * Approve, Revise (optional comment) and Kill (reason required) call the vision store's `resolveGate`, the one request
 * a decision sends: POST /api/vision/gates/:id/resolve {outcome, comment}. App hands it
 * over through the navigation context (`resolveGate`, `gateOf`), so the notify modules never import the store; with no
 * provider (tests, the mobile shell) there is nothing to resolve with and nothing renders.
 * The gate's document can be read inline: the text captured at gate creation, or, when the file changed since, the text
 * the service read with this review version, with a line that says so (lib/gateFile.js).
 * A Stratum flow gate merged into a Compose row (`stratumRunId`) resolves the same way: Compose holds that gate.
 * Fix r1: a row names its workspace (`scope`); `gateOf(gateId, scope)` (gatePublishers.js `gateStateFor`) says whether the
 * gate may be decided here and now, and the request carries that workspace (H1). One send per gate (M2), a reply that was
 * not applied is shown, never read as success (M1, M2), Escape closes only the form (L1), and the last round's revise
 * instructions and artifact diff come with the returning gate (M4).
 */
import React from 'react';
import { useNavigation } from '../../../lib/navigation.jsx';
import MarkdownViewer from '../../vision/shared/MarkdownViewer.jsx';
import ArtifactDiff from '../../shared/ArtifactDiff.jsx';
import GateChange from '../../shared/GateChange.jsx';
import { gateFileNote, gateText } from '../../../lib/gateFile.js';
import { answeredFirstLine } from '../../../lib/gateAnswered.js';
import { approvalResult } from '../../../lib/gateReceipt.js';
import { notify } from '../NotificationBar.jsx';
import { gateCommentSlot, pendingGateDrafts, readDraft, saveDraft } from '../../../lib/formDraft.js';

const BTN = 'shrink-0 rounded border px-1.5 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50';

/** The words for a reply that did not apply this decision, or null when it did. */
export function notAppliedLine(res, outcome) {
  if (res?.error) return `Not resolved: ${String(res.error)}`;
  if (res?.alreadyResolved) {
    if (res.closeReason) return answeredFirstLine(res);
    if (res.status === 'expired') return `Not applied: this gate expired, so your ${outcome} was not recorded.`;
    return `Not applied: this gate was already decided${res.gateOutcome ? ` (${res.gateOutcome})` : ''}, so your ${outcome} was not recorded.`;
  }
  return null;
}

export default function GateControls({ gateId, scope, confirmApproval = false, onResult, unconfirmed = false }) {
  const nav = useNavigation();
  const resolveGate = typeof nav?.resolveGate === 'function' ? nav.resolveGate : null;
  const state = typeof nav?.gateOf === 'function' ? nav.gateOf(gateId, scope) : null;
  const gate = state?.gate ?? null;
  const [mode, setMode] = React.useState(null); // null | 'approve' | 'revise' | 'kill'
  const [comment, setComment] = React.useState('');
  // A typed comment is kept for this gate of this project, one for Revise and one for Kill, until it is sent or emptied.
  const slotOf = (m) => gateCommentSlot(scope, gateId, m);
  const [busy, setBusy] = React.useState(false);
  const [reviewed, setReviewed] = React.useState(gate?.reviewVersion);
  const changed = reviewed && reviewed !== gate?.reviewVersion;
  React.useEffect(() => {
    if (!reviewed && gate?.reviewVersion) setReviewed(gate.reviewVersion);
  }, [reviewed, gate?.reviewVersion]);
  const sending = React.useRef(false); // synchronous: a second Enter in the same tick sees it
  const [error, setError] = React.useState(null);
  const [showArtifact, setShowArtifact] = React.useState(false);
  const [reading, setReading] = React.useState(null);
  const needsDocument = Boolean(confirmApproval && gate?.artifact);
  const sameDocument = !!reading && reading.gateId === gateId && reading.reviewVersion === reviewed;

  // 1. Send one resolution; the row leaves the drawer when the store's gate stops being pending. A reply that did not
  //    apply this decision keeps the form and the typed comment, and says so.
  const send = async (outcome, text) => {
    if (unconfirmed || changed || sending.current || !state?.actionable || (needsDocument && !sameDocument)) return;
    sending.current = true;
    const clearSent = pendingGateDrafts(scope, gateId);
    setBusy(true);
    setError(null);
    const res = await resolveGate(gateId, outcome, text, { workspaceId: scope, ...(reviewed && { reviewVersion: reviewed }) });
    sending.current = false;
    setBusy(false);
    if (onResult) {
      const receipt = approvalResult(res, gateId, reviewed, outcome);
      if (receipt) onResult({ ...receipt, workspace: scope, title: gate?.summary || gate?.stepId || gateId });
    }
    const line = notAppliedLine(res, outcome === 'approved' ? 'approval' : outcome === 'revised' ? 'revise' : 'kill');
    // The row goes away with an approval that was answered elsewhere: these words must outlive it.
    if (res?.alreadyResolved) notify(answeredFirstLine(res), 'warn', 12_000);
    if (line) { setError(line); return; }
    clearSent();
    setMode(null);
    setComment('');
  };

  // 2. Revise sends its comment or none; Kill needs a reason.
  const submit = () => {
    if (mode === 'kill') { if (comment.trim()) send('killed', comment); }
    else if (mode === 'revise') send('revised', comment || undefined);
  };
  const toggle = (m) => { setMode(mode === m ? null : m); setComment(mode === m ? '' : readDraft(slotOf(m)) ?? ''); setError(null); };
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMode(null); setComment(''); }
  };

  if (!resolveGate) return null;
  const off = unconfirmed || busy || changed || !state?.actionable || (confirmApproval && !reviewed) || (needsDocument && !sameDocument);
  const prior = state?.prior;
  // A linked file outside the design folder has no embedded snapshot.
  // Show only the text returned for the exact version under review.
  const text = needsDocument ? (sameDocument && reading.after?.text) : gateText(gate);
  const fileNote = gateFileNote(gate);
  return (
    <div className="flex flex-col gap-1" data-testid="gate-controls" data-gate-id={gateId} data-actionable={state?.actionable ? 'true' : 'false'}>
      {confirmApproval && !reviewed && state?.actionable && <p role="alert">The review version is unavailable. Refresh before deciding.</p>}
      {gate?.reviewVersion && <p className="break-all text-muted-foreground" title={gate.reviewVersion}>Review version · {gate.reviewVersion.slice(0, 12)}</p>}
      {changed && state?.actionable && gate?.reviewVersion && <div role="alert">
        The gate changed. Review the new evidence before deciding.
        <button type="button" className={BTN} onClick={() => {
          setReviewed(gate.reviewVersion);
          setMode(null);
          setShowArtifact(true);
          setError(null);
        }}>Review latest version</button>
      </div>}
      {state && !state.actionable && state.why ? <div className="text-muted-foreground" data-testid="gate-unavailable">{state.why}</div> : null}
      {fileNote ? <div className="text-amber-400" data-testid="gate-file-note">{fileNote}</div> : null}
      {prior ? (
        <div className="flex flex-col gap-1" data-testid="gate-prior-revision">
          <div className="rounded border border-amber-400/20 bg-amber-400/10 px-1.5 py-0.5 text-amber-400">Last round asked: {prior.comment}</div>
          {prior.priorSnapshot && prior.currentSnapshot ? <ArtifactDiff oldText={prior.priorSnapshot} newText={gate?.artifactNow ?? prior.currentSnapshot} /> : null}
        </div>
      ) : null}
      {gate && <GateChange gate={gate} onReading={needsDocument ? setReading : undefined} />}
      {needsDocument && reading && !sameDocument && !changed && <div role="alert">
        The file changed. Reload the gate to review the new version.
        <button className={BTN} type="button" onClick={() => window.location.reload()}>Reload gate</button>
      </div>}
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={`${BTN} text-success border-success/30`} data-action="approve" data-testid="gate-approve"
          disabled={off} onClick={() => confirmApproval ? setMode(mode === 'approve' ? null : 'approve') : send('approved')}>Approve</button>
        <button type="button" className={`${BTN} text-amber-400 border-amber-400/30`} data-action="revise" data-testid="gate-revise"
          aria-expanded={mode === 'revise'} disabled={off} onClick={() => toggle('revise')}>Revise</button>
        <button type="button" className={`${BTN} text-destructive border-destructive/30`} data-action="kill" data-testid="gate-kill"
          aria-expanded={mode === 'kill'} disabled={off} onClick={() => toggle('kill')}>Kill</button>
        {text ? (
          <button type="button" className="shrink-0 underline underline-offset-2 hover:no-underline" data-testid="gate-artifact-toggle"
            onClick={() => setShowArtifact((v) => !v)}>{showArtifact ? 'Hide artifact' : 'View artifact'}</button>
        ) : null}
      </div>
      {mode === 'approve' && !changed && <div data-testid="gate-confirm" className="flex flex-wrap items-center gap-2">
        <span className="break-all">Approve this revision and allow the workflow to continue? {reviewed}</span>
        <button type="button" className={BTN} disabled={off} onClick={() => send('approved')}>Confirm approval</button>
        <button type="button" className={BTN} disabled={busy} onClick={() => setMode(null)}>Cancel</button>
      </div>}
      {(mode === 'revise' || mode === 'kill') && (
        <div className="flex items-center gap-1.5">
          <input
            data-testid="gate-comment"
            disabled={busy}
            autoFocus
            className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
            placeholder={mode === 'kill' ? 'Reason (required)' : 'What should change? (optional)'}
            value={comment}
            onChange={(e) => { setComment(e.target.value); saveDraft(slotOf(mode), e.target.value); }}
            onKeyDown={onKey}
          />
          <button type="button" className={BTN} data-testid="gate-submit" disabled={off || (mode === 'kill' && !comment.trim())}
            onClick={submit}>{mode === 'kill' ? 'Kill gate' : 'Send revise'}</button>
        </div>
      )}
      {error && <div role="alert" className="text-destructive" data-testid="gate-error">{error}</div>}
      {showArtifact && text && (
        <div className="max-h-64 overflow-auto rounded border border-border bg-muted/40 p-1.5" data-testid="gate-artifact-body">
          {needsDocument && !gateText(gate)
            ? <pre className="whitespace-pre-wrap break-words">{text}</pre>
            : <MarkdownViewer content={text} />}
        </div>
      )}
    </div>
  );
}
