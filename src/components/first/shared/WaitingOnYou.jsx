/**
 * WaitingOnYou.jsx — COMP-EFFORTS-UNFOLD-1 (N5): every open owner ask with its options as buttons, answered through the existing owner-answer route.
 * COMP-OVERVIEW-4: an option is confirmed before anything is sent (Cancel sends nothing); a refusal says nothing was recorded,
 * and a 401 offers the browser's sign-in (device pairing, /m/pair, which brings the tab back here).
 */
import { useState } from 'react';
import { answerOwner } from '../../cockpit/notify/useNotifyState.js';
import { pairLinkBackTo } from '../../../lib/wsFetch.js';
import { changeIdOf, useEffortsContext } from './EffortsContext.js';
import AskFacts from '../../shared/AskFacts.jsx';
import Rewrite from './Rewrite.jsx';
import SourceCite from './SourceCite.jsx';

/**
 * COMP-OVERVIEW-4 (Astra r3): only a sign-in refusal (401, 403) is answered by the auth gate before the answer route runs,
 * so only then can the page promise that nothing was recorded. A 500, a lost response or an unreadable reply may follow a
 * write, so the page says it could not confirm the answer instead.
 */
export function refusedBeforeWrite(status) {
  return status === 401 || status === 403;
}

export default function WaitingOnYou({ waiting = [], empty = 'Nothing waits on you.' }) {
  const ctx = useEffortsContext();
  const [phase, setPhase] = useState({});
  const [pending, setPending] = useState({});
  const revision = a => JSON.stringify([a.id, a.version]);
  const ask = (a, o) => setPending((p) => ({ ...p, [revision(a)]: o }));
  const cancel = (a) => setPending((p) => { const n = { ...p }; delete n[revision(a)]; return n; });
  const send = async (a, o) => {
    cancel(a);
    setPhase((p) => ({ ...p, [revision(a)]: { phase: 'sending', label: o.label } }));
    const r = await answerOwner(a.id, { version: a.version, choice: o.value }, { answerText: o.label });
    setPhase((p) => ({ ...p, [revision(a)]: { ...(r ?? { phase: 'error', reason: 'no reply' }), label: o.label } }));
  };
  return (
    <section aria-label="Waiting on you" data-testid="waiting-on-you" className="space-y-1">
      <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground">Waiting on you</h3>
      {waiting.length === 0 && <p className="text-[13px] text-muted-foreground">{empty}</p>}
      {waiting.map((a) => {
        const ph = phase[revision(a)];
        const busy = ph?.phase === 'sending' || ph?.phase === 'accepted';
        const sure = pending[revision(a)];
        const repeats = !a.line?.text || a.line.text === a.title || a.line.text.startsWith(a.title + ' (holds ');
        return (
          <div key={revision(a)} data-testid={'ask-' + a.id} className="flex items-start gap-3 rounded border border-amber-500/40 bg-amber-500/5 p-2">
            <div className="min-w-0 flex-1">
              {/* 007: the reading's line repeats the question; it stands once, and carries the source itself */}
              {repeats
                ? <Rewrite changeId={changeIdOf(ctx, 'ask:' + a.id)} className="text-[13px] font-medium text-foreground"><SourceCite text={a.title} cites={a.line?.cites ?? []} /></Rewrite>
                : <><div className="text-[13px] font-medium text-foreground">{a.title}</div>
                  <Rewrite changeId={changeIdOf(ctx, 'ask:' + a.id)} className="text-[12px] text-muted-foreground"><SourceCite text={a.line.text} cites={a.line.cites ?? []} /></Rewrite></>}
              <AskFacts row={{ ...a, default: a.recommended }} answered={ph?.phase === 'accepted' || ph?.phase === 'conflict'} others={waiting} />
              <div className="mt-1 flex flex-wrap gap-1">
                {(a.options ?? []).map((o) => (
                  <button key={o.value} type="button" disabled={busy || !!sure} aria-pressed={sure?.value === o.value} onClick={() => ask(a, o)}
                    className="rounded border border-border px-2 py-0.5 text-[12px] hover:bg-muted disabled:opacity-50">{o.label}</button>
                ))}
                {(a.options ?? []).length === 0 && <span className="text-[12px] text-muted-foreground">No options listed: answer it in the notify inbox.</span>}
              </div>
              {sure && <div role="group" aria-label={'Confirm your answer to ' + a.title} data-testid={'ask-confirm-' + a.id} className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
                <span>Send "{sure.label}" as your answer?</span>
                <button type="button" data-testid="ask-confirm-send" onClick={() => send(a, sure)}
                  className="rounded border border-amber-500/60 bg-amber-500/10 px-2 py-0.5 font-medium hover:bg-amber-500/20">Send</button>
                <button type="button" data-testid="ask-confirm-cancel" onClick={() => cancel(a)}
                  className="rounded border border-border px-2 py-0.5 hover:bg-muted">Cancel</button>
              </div>}
              {ph && <p role="status" className="mt-1 text-[11px] text-muted-foreground">
                {ph.phase === 'sending' && 'Sending "' + ph.label + '"…'}
                {ph.phase === 'accepted' && 'Sent "' + ph.label + '". It leaves this list on the next refresh.'}
                {ph.phase === 'conflict' && 'Already answered elsewhere' + (ph.winning ? ': "' + ph.winning + '"' : '') + '.'}
                {ph.phase === 'rejected' && 'The answer was rejected: ' + ph.reason + '.'}
                {ph.phase === 'error' && (refusedBeforeWrite(ph.status)
                  ? 'The answer did not go through: ' + ph.reason + '. Nothing was recorded.'
                  : "Couldn't confirm your answer. Refresh Decisions before trying again.")}
              </p>}
              {ph?.phase === 'error' && ph.status === 401 && <p className="mt-1 text-[11px]" data-testid={'ask-signin-' + a.id}>
                This browser is not signed in to answer. <a className="underline" href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair this browser</a> (run <code>compose remote pair</code> for a pairing link), then answer again.
              </p>}
            </div>
            <div data-slot="sketch" aria-hidden="true" className="h-10 w-16 shrink-0" />
          </div>
        );
      })}
    </section>
  );
}
