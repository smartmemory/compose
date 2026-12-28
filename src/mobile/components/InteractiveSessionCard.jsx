import React, { useCallback, useState } from 'react';
import { whyWords } from '../../lib/sourceWords.js';
import Refusal from '../../components/shared/Refusal.jsx';

export default function InteractiveSessionCard({ session }) {
  const { active, sessionId, sending, sendMessage } = session;
  const unavailable = !!session.error || session.loading;
  const [text, setText] = useState('');
  const [error, setError] = useState(null);

  const handleSend = useCallback(async (e) => {
    e?.preventDefault();
    if (unavailable || sending || !text.trim()) return;
    setError(null);
    try {
      await sendMessage(text);
      setText('');
    } catch (err) {
      setError(err.message);
    }
  }, [text, sendMessage, unavailable, sending]);

  return (
    <div className="m-session-card" data-testid="mobile-interactive-session">
      <div className="m-session-card-row">
        <div className="m-session-card-title">Interactive session</div>
        <span
          className="m-status-pill"
          data-status={unavailable ? 'unknown' : active ? 'in_progress' : 'planned'}
        >
          {session.error ? 'unavailable' : session.loading ? 'checking' : active ? 'active' : 'ready'}
        </span>
      </div>
      <div className="m-session-card-id">
        {session.error ? <span role="status">Could not load the session. {whyWords(session.error)} <button type="button" className="underline" onClick={session.refresh}>Retry</button></span>
          : session.loading ? 'Checking session…' : sessionId ? `id: ${sessionId}` : 'No active session'}
      </div>
      <form className="m-session-card-form" onSubmit={handleSend}>
        <input
          type="text"
          className="m-input"
          placeholder={unavailable ? 'Waiting for session status…' : sessionId ? 'Message Claude…' : 'Start a new session…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          data-testid="mobile-interactive-session-input"
          disabled={unavailable || sending}
        />
        <button
          type="submit"
          className="m-btn m-btn-primary m-btn-sm"
          disabled={unavailable || sending || !text.trim()}
          data-testid="mobile-interactive-session-send"
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
      </form>
      {error && <div className="m-agent-card-error"><Refusal text={error} /></div>}
    </div>
  );
}
