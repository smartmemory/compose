import React, { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { newRequestKey } from './ideaReviewRequests.js';
import Refusal from './Refusal.jsx';

function savedComment(slot, workspace) {
  try {
    const item = JSON.parse(sessionStorage.getItem(slot));
    if (item?.workspace === workspace && item?.requestKey && typeof item.text === 'string') return item;
  } catch { /* A blocked storage policy still allows an in-memory retry. */ }
  return null;
}

// Both parents key this form by workspace and idea. A late receipt can clear
// only its own draft, even if the user has already returned and posted again.
export default function IdeaComment({ workspace, id, onSubmit, mobile = false }) {
  const slot = 'compose:comment:' + JSON.stringify([workspace, id]);
  const [pending, setPending] = useState(() => savedComment(slot, workspace));
  const [text, setText] = useState(pending?.text ?? '');
  const [warning, setWarning] = useState('');
  const [stored, setStored] = useState(!!pending);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  function clear(key) {
    if (savedComment(slot, workspace)?.requestKey === key) {
      try { sessionStorage.removeItem(slot); } catch { /* Replays are safe. */ }
    }
    setPending(null);
  }

  async function submit(event) {
    event.preventDefault();
    if (sending.current || !text.trim()) return;
    const message = pending ?? { workspace, text: text.trim(), author: 'human', requestKey: newRequestKey() };
    sending.current = true;
    setBusy(true);
    setPending(message);
    setWarning('');
    try {
      sessionStorage.setItem(slot, JSON.stringify(message));
      setStored(true);
    } catch { setStored(false); }
    try {
      const result = await onSubmit(id, message);
      clear(message.requestKey);
      setText('');
      if (result.projectionStale) setWarning('Posted. Refresh the Markdown copy.');
    } catch (error) {
      if (error.status === 400) clear(message.requestKey);
      setWarning(error.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="text-xs space-y-1.5">
      <div className="flex gap-1.5 items-center">
        <input aria-label="Comment" placeholder="Add comment…" value={text} required
          onChange={e => setText(e.target.value)} readOnly={!!pending}
          className={mobile ? 'm-sheet-input min-w-0 flex-1' : 'min-w-0 flex-1 text-xs bg-muted px-2 py-1.5 rounded border border-border'} />
        <button type="submit" aria-label={pending ? 'Retry comment' : 'Post comment'}
          disabled={busy || !workspace || !text.trim()}
          style={mobile ? { flex: '0 0 auto', minWidth: 44 } : undefined}
          className={mobile ? 'm-sheet-btn m-sheet-btn-primary' : 'p-2 rounded border disabled:opacity-40'}>
          {busy ? 'Posting…' : pending ? 'Retry' : <Send size={16} />}
        </button>
      </div>
      {warning && <p role="alert"><Refusal text={warning} /></p>}
      {pending && !busy && <div role="status">
        Comment unconfirmed. Retry to check or post once. {!stored && 'Keep this form open.'}
        <button type="button" className="underline p-1" onClick={() => {
          clear(pending.requestKey);
          setText('');
          setWarning('');
        }}>Discard local draft</button>
      </div>}
    </form>
  );
}
