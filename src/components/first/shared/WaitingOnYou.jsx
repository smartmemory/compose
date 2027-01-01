// The task link selects one posting. A later posting with the same short ID
// starts with a blank editor and cannot inherit a draft or a confirmation.
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, MessageSquareText } from 'lucide-react';
import { requestKey } from '../../../../lib/decision-place.js';
import { stripTag } from '../../../../lib/owner-queue-class.js';
import { useAnswer, refusedBeforeWrite } from './useAnswer.js';
import PairLink from '../../shared/PairLink.jsx';
import { changeIdOf, useEffortsContext } from './EffortsContext.js';
import AskFacts from '../../shared/AskFacts.jsx';
import Rewrite from './Rewrite.jsx';
import SourceCite from './SourceCite.jsx';

export { refusedBeforeWrite };

const describe = row => stripTag(row.title || row.id);
const keyOf = (workspace, row) => JSON.stringify([workspace, requestKey(row), row.step, row.effort]);
const direct = (row) => row.action ?? (row.src === 'owner-queue' && row.options?.length
  ? { kind: 'choose', confirm: true } : { kind: 'inspect', reason: 'Open the source to review this request.' });

export default function WaitingOnYou({ waiting = [], empty = 'Nothing waits on you.', workspace, decision, blocked, workElsewhere, onRecorded, bindTask }) {
  const project = workspace === 'none' ? undefined : workspace;
  const [receipt, setReceipt] = useState(null);
  const note = useRef(null);
  const selected = decision && waiting.find(r => requestKey(r) === requestKey(decision)
    && r.effort === decision.effort && r.step === decision.step);
  const byProject = workElsewhere
    ? [...waiting.filter(r => r.src === 'records'), ...waiting.filter(r => r.src !== 'records')]
    : waiting;
  const order = selected ? [selected, ...byProject.filter(r => r !== selected)] : byProject;
  const rows = order.filter(r => keyOf(workspace, r) !== receipt?.key);
  // Keep the receipt in place of the answered row until its refreshed source
  // catches up. A new posting, including one with the same ID, has its own editor.
  const awaitingRefresh = rows.length !== order.length;
  const elsewhere = workElsewhere ? rows.filter(row => row.src === 'owner-queue').length : 0;
  const here = workElsewhere ? rows.filter(row => row.src === 'records').length : rows.length;
  const saved = (row, answer) => {
    setReceipt({ key: keyOf(workspace, row), title: describe(row), answer, row });
    onRecorded?.();
  };
  useEffect(() => { note.current?.focus({ preventScroll: true }); }, [receipt]);
  return (
    <section aria-label="Waiting on you" data-testid="waiting-on-you" className="decision-list">
      <h2>Questions <span>{elsewhere && here + elsewhere === rows.length ?
        here + ' here · ' + elsewhere + ' elsewhere' : rows.length}</span></h2>
      {receipt && <div role="status" className="recorded-answer" tabIndex={-1} ref={note}
        data-testid={awaitingRefresh ? 'ask-' + receipt.row.id : 'decision-receipt'}>
        <CheckCircle2 /><div><b>Decision recorded</b> · {receipt.title}<br />{receipt.answer}
          {blocked ? <p>Other questions could not be verified. Refresh to check what still waits.</p> :
            <AskFacts project={project} row={receipt.row} answered others={rows} />}
        </div>
      </div>}
      {decision && !selected && !receipt && !blocked && <p role="status">
        The original question changed or closed. Return to the task to check the outcome.
      </p>}
      {!rows.length && !receipt && !decision && <p className="muted">{empty}</p>}
      {rows.map(row => {
        const task = row === selected ? decision : bindTask?.(row);
        // Rechecking the same posting preserves the draft. A new attempt starts empty.
        const key = JSON.stringify([keyOf(workspace, row), task?.run, task?.runStep, task?.number, task?.at]);
        return <Request key={key} {...{ row, task, saved, workElsewhere, project }} selected={row === selected}
          blocked={blocked || (decision && !selected && decision.id === row.id)} />;
      })}
    </section>
  );
}

function Request({ row, selected, task, blocked, saved, workElsewhere, project }) {
  const ctx = useEffortsContext();
  const heading = useRef(null);
  const action = direct(row);
  const { resolve, uncertain, off, phase, draft, setDraft, pending, confirm, check, send, offer } =
    useAnswer({ row, task, action, blocked, saved });
  const repeats = !row.line?.text || row.line.text === row.title || row.line.text.startsWith(row.title + ' (holds ');
  const label = describe(row);
  const change = changeIdOf(ctx, 'ask:' + row.id);
  useEffect(() => { if (selected) heading.current?.focus({ preventScroll: true }); }, [selected]);

  return (
    <article className="decision-request" data-selected={selected || undefined} data-testid={'ask-' + row.id}>
      <div className="decision-copy">
        {workElsewhere && <small>{row.src === 'records' ? 'This project' :
          row.src === 'owner-queue' ? 'Another project' : 'Project unconfirmed'}</small>}
        <h3 ref={heading} tabIndex={-1} data-request={requestKey(row)}>
          {repeats ? <Rewrite changeId={change}><SourceCite text={label} cites={row.line?.cites ?? []} /></Rewrite> : label}
        </h3>
        {!repeats && <Rewrite changeId={change}><SourceCite text={row.line.text} cites={row.line.cites ?? []} /></Rewrite>}
        <AskFacts project={project} elsewhere={workElsewhere && row.src !== 'records'}
          row={{ ...row, holds: row.unit ? row.holds : null, default: row.recommended }}
          unknown={row.effort ? 'No task ID was recorded' : undefined} />
        {!task && row.unit && !workElsewhere && <small>No single attempt is linked. A reply resolves only this request.</small>}
        {row.text && stripTag(row.text) !== label && <details>
          <summary>Full request</summary><p>{row.text}</p>
        </details>}
      </div>
      <div className="decision-action">
        {resolve && <small>Record a resolution only after completing the work. This closes the alert.</small>}
        {action.kind === 'inspect' && <span className="muted">{action.reason}</span>}
        {action.kind === 'choose' && <div className="answer-options">
          {row.options.map(o => (
            <button key={o.value} type="button" disabled={off || !!pending} aria-pressed={pending?.value === o.value}
              onClick={() => offer(o)}>{o.label}</button>
          ))}
        </div>}
        {(action.kind === 'reply' || resolve) && (
          <div className="answer-inline">
            <textarea rows={2} disabled={off || !!pending} aria-label={'Answer ' + label}
              maxLength={resolve ? 300 : 1000} placeholder={resolve ? 'How was this resolved?' : 'Your reply'}
              value={draft} onChange={e => setDraft(e.target.value)} />
            <button type="button" disabled={off || !!pending || !draft.trim()} onClick={() => offer({ label: draft.trim() })}>
              <MessageSquareText /> {resolve ? 'Resolve' : 'Send'}
            </button>
          </div>
        )}
        {pending && <div role="group" aria-label={'Confirm your answer to ' + label} data-testid={'ask-confirm-' + row.id} className="answer-confirm">
          <span>Send "{pending.label}" as your answer?</span>
          <button type="button" disabled={off} data-testid="ask-confirm-send" onClick={() => send(pending)}>Send</button>
          <button type="button" data-testid="ask-confirm-cancel" onClick={() => confirm(null)}>Cancel</button>
        </div>}
        {phase && <AnswerStatus {...{ phase, row, uncertain, check }} />}
      </div>
    </article>
  );
}

function AnswerStatus({ phase, row, uncertain, check }) {
  return (
    <>
        <p role="status">
          {phase.phase === 'sending' && 'Sending "' + phase.label + '"…'}
          {phase.phase === 'checking' && 'Checking the original question…'}
          {phase.phase === 'open' && 'The question is still open. Review your reply before sending again.'}
          {phase.phase === 'accepted' && 'Sent "' + phase.label + '". It leaves this list on the next refresh.'}
          {phase.phase === 'conflict' && 'Already closed elsewhere' + (phase.winning ? ': "' + phase.winning + '"' : '') + '.'}
          {phase.phase === 'rejected' && 'The answer was rejected. ' + phase.reason}
          {phase.phase === 'error' && (refusedBeforeWrite(phase.status)
            ? 'The answer did not go through: ' + phase.reason + '. Nothing was recorded.'
            : "Couldn't confirm your answer. Refresh Decisions before trying again.")}
        </p>
        {uncertain && row.version && <button type="button" onClick={check}>Check answer</button>}
        {phase?.status === 401 && <p data-testid={'ask-signin-' + row.id}>
          This browser is not signed in to answer. <PairLink words={false} /> (run <code>compose remote pair</code> for a pairing link), then answer again.
        </p>}
    </>
  );
}
