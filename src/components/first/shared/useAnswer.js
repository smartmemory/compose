// Keep the request locked through reconciliation. Only the authoritative writer
// or its exact saved receipt can remove the question.
import { useRef, useState } from 'react';
import { answerOwner, useSendingAnswer } from '../../cockpit/notify/useNotifyState.js';
import { displayAnswer, readReceipt } from '../../../overview/decisionReceipt.js';

export function refusedBeforeWrite(status) {
  return status === 401 || status === 403;
}

export function useAnswer({ row, task, action, blocked, saved }) {
  const resolve = action.kind === 'resolve';
  const [phase, setPhase] = useState(null);
  const [pending, confirm] = useState(null);
  const [draft, setDraft] = useState('');
  const lock = useRef(false);
  const sending = useSendingAnswer(task);
  const busy = sending || phase?.phase === 'sending' || phase?.phase === 'accepted' || phase?.phase === 'checking';
  const uncertain = phase?.phase === 'error' && !refusedBeforeWrite(phase.status);
  const off = blocked || busy || uncertain || phase?.phase === 'conflict' || phase?.changed;

  // A network error can follow a successful write. Check the original posting
  // before offering another send, and never retry a write in the background.
  const check = async () => {
    if (lock.current) return;
    lock.current = true;
    setPhase({ phase: 'checking' });
    try {
      const result = await readReceipt(row);
      if (result.status === 'closed' && result.outcome === 'answered' && result.answered) {
        saved(row, displayAnswer(result.answered));
      } else if (result.status === 'open') {
        setPhase({ phase: 'open' });
      } else {
        setPhase({ phase: 'conflict' });
      }
    } catch (err) {
      setPhase({ phase: 'error', reason: err.message });
    } finally { lock.current = false; }
  };
  const send = async option => {
    if (off || lock.current) return;
    lock.current = true;
    confirm(null);
    setPhase({ phase: 'sending', label: option.label });
    const payload = {
      version: row.version, ...(row.unit && { unit: row.unit }), ...(task && { task }),
      ...(option.value != null ? { choice: option.value } : { text: option.label, ...(resolve && { resolve: true }) }),
    };
    const reply = await answerOwner(row.id, payload, { answerText: option.label });
    lock.current = false;
    if (reply?.phase === 'accepted' && reply.version && reply.version === row.version && reply.answer) {
      saved(row, displayAnswer(reply.answer));
      return;
    }
    if (row.version && (reply?.phase === 'conflict' || (reply?.phase === 'error' && !refusedBeforeWrite(reply.status)))) {
      await check();
      return;
    }
    setPhase({ ...(reply ?? { phase: 'error' }), label: option.label, changed: /changed/i.test(reply?.reason ?? '') });
  };
  const offer = option => action.confirm === false ? send(option) : confirm(option);
  return { resolve, busy, uncertain, off, phase, draft, setDraft, pending, confirm, check, send, offer };
}
