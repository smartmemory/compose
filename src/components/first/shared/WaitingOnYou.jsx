/** WaitingOnYou.jsx — COMP-EFFORTS-UNFOLD-1 (N5): every open owner ask with its options as buttons, answered through the existing owner-answer route. */
import { useState } from 'react';
import { answerOwner } from '../../cockpit/notify/useNotifyState.js';
import { changeIdOf, useEffortsContext } from './EffortsContext.js';
import Rewrite from './Rewrite.jsx';
import SourceCite from './SourceCite.jsx';

export default function WaitingOnYou({ waiting = [] }) {
  const ctx = useEffortsContext();
  const [phase, setPhase] = useState({});
  const send = async (a, o) => {
    setPhase((p) => ({ ...p, [a.id]: { phase: 'sending', label: o.label } }));
    const r = await answerOwner(a.id, { choice: o.value }, { answerText: o.label });
    setPhase((p) => ({ ...p, [a.id]: { ...(r ?? { phase: 'error', reason: 'no reply' }), label: o.label } }));
  };
  return (
    <section aria-label="Waiting on you" data-testid="waiting-on-you" className="space-y-1">
      <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground">Waiting on you</h3>
      {waiting.length === 0 && <p className="text-[13px] text-muted-foreground">Nothing waits on you.</p>}
      {waiting.map((a) => {
        const ph = phase[a.id];
        const busy = ph?.phase === 'sending' || ph?.phase === 'accepted';
        return (
          <div key={a.id} data-testid={'ask-' + a.id} className="flex items-start gap-3 rounded border border-amber-500/40 bg-amber-500/5 p-2">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">{a.title}</div>
              <Rewrite changeId={changeIdOf(ctx, 'ask:' + a.id)} className="text-[12px] text-muted-foreground"><SourceCite text={a.line?.text ?? ''} cites={a.line?.cites ?? []} /></Rewrite>
              <div className="mt-1 flex flex-wrap gap-1">
                {(a.options ?? []).map((o) => (
                  <button key={o.value} type="button" disabled={busy} onClick={() => send(a, o)}
                    className="rounded border border-border px-2 py-0.5 text-[12px] hover:bg-muted disabled:opacity-50">{o.label}</button>
                ))}
                {(a.options ?? []).length === 0 && <span className="text-[12px] text-muted-foreground">No options listed: answer it in the notify inbox.</span>}
              </div>
              {ph && <p role="status" className="mt-1 text-[11px] text-muted-foreground">
                {ph.phase === 'sending' && 'Sending "' + ph.label + '"…'}
                {ph.phase === 'accepted' && 'Sent "' + ph.label + '". It leaves this list on the next refresh.'}
                {ph.phase === 'conflict' && 'Already answered elsewhere' + (ph.winning ? ': "' + ph.winning + '"' : '') + '.'}
                {ph.phase === 'rejected' && 'The answer was rejected: ' + ph.reason + '.'}
                {ph.phase === 'error' && 'The answer did not go through: ' + ph.reason + '.'}
              </p>}
            </div>
            <div data-slot="sketch" aria-hidden="true" className="h-10 w-16 shrink-0" />
          </div>
        );
      })}
    </section>
  );
}
