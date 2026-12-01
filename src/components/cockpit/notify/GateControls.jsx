/**
 * GateControls.jsx — COMP-UI-GATES-IN-DRAWER-1 (#62): a pending Compose gate is resolved from its alert drawer row.
 * Approve, Revise (optional comment) and Kill (reason required) call the vision store's `resolveGate`, the one request
 * Review > Gates (GateView) sent before it was removed: POST /api/vision/gates/:id/resolve {outcome, comment}. App hands it
 * over through the navigation context (`resolveGate`, `gateOf`), so the notify modules never import the store; with no
 * provider (tests, the mobile shell) there is nothing to resolve with and nothing renders.
 * The gate's artifact snapshot (captured at gate creation, never a live file) can be read inline, as GateView allowed.
 * A Stratum flow gate merged into a Compose row (`stratumRunId`) resolves the same way: Compose holds that gate.
 */
import React from 'react';
import { useNavigation } from '../../../lib/navigation.jsx';
import MarkdownViewer from '../../vision/shared/MarkdownViewer.jsx';

const BTN = 'shrink-0 rounded border px-1.5 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50';

export default function GateControls({ gateId }) {
  const nav = useNavigation();
  const resolveGate = typeof nav?.resolveGate === 'function' ? nav.resolveGate : null;
  const gate = typeof nav?.gateOf === 'function' ? nav.gateOf(gateId) : null;
  const [mode, setMode] = React.useState(null); // null | 'revise' | 'kill'
  const [comment, setComment] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [showArtifact, setShowArtifact] = React.useState(false);

  // 1. Send one resolution; the row leaves the drawer when the store's gate stops being pending.
  const send = async (outcome, text) => {
    setBusy(true);
    setError(null);
    const res = await resolveGate(gateId, outcome, text);
    setBusy(false);
    if (res?.error) { setError(String(res.error)); return; }
    setMode(null);
    setComment('');
  };

  // 2. Revise sends its comment or none; Kill needs a reason (GateView's rule).
  const submit = () => {
    if (mode === 'kill') { if (comment.trim()) send('killed', comment); }
    else if (mode === 'revise') send('revised', comment || undefined);
  };
  const toggle = (m) => { setMode((cur) => (cur === m ? null : m)); setComment(''); setError(null); };

  if (!resolveGate) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="gate-controls" data-gate-id={gateId}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={`${BTN} text-success border-success/30`} data-action="approve" data-testid="gate-approve"
          disabled={busy} onClick={() => send('approved')}>Approve</button>
        <button type="button" className={`${BTN} text-amber-400 border-amber-400/30`} data-action="revise" data-testid="gate-revise"
          aria-expanded={mode === 'revise'} disabled={busy} onClick={() => toggle('revise')}>Revise</button>
        <button type="button" className={`${BTN} text-destructive border-destructive/30`} data-action="kill" data-testid="gate-kill"
          aria-expanded={mode === 'kill'} disabled={busy} onClick={() => toggle('kill')}>Kill</button>
        {gate?.artifactSnapshot ? (
          <button type="button" className="shrink-0 underline underline-offset-2 hover:no-underline" data-testid="gate-artifact-toggle"
            onClick={() => setShowArtifact((v) => !v)}>{showArtifact ? 'Hide artifact' : 'View artifact'}</button>
        ) : null}
      </div>
      {mode && (
        <div className="flex items-center gap-1.5">
          <input
            data-testid="gate-comment"
            className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
            placeholder={mode === 'kill' ? 'Reason (required)' : 'What should change? (optional)'}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
          />
          <button type="button" className={BTN} data-testid="gate-submit" disabled={busy || (mode === 'kill' && !comment.trim())}
            onClick={submit}>{mode === 'kill' ? 'Kill gate' : 'Send revise'}</button>
        </div>
      )}
      {error && <div role="alert" className="text-destructive" data-testid="gate-error">Not resolved: {error}</div>}
      {showArtifact && gate?.artifactSnapshot && (
        <div className="max-h-64 overflow-auto rounded border border-border bg-muted/40 p-1.5" data-testid="gate-artifact-body">
          <MarkdownViewer content={gate.artifactSnapshot} />
        </div>
      )}
    </div>
  );
}
