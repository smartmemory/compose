import React, { useEffect } from 'react';
import Refusal, { needsPairing } from '../../components/shared/Refusal.jsx';

export default function Toast({ message, kind = 'error', durationMs = 3000, onDismiss }) {
  useEffect(() => {
    if (!message) return undefined;
    // With a link in it, it stays long enough to be read and tapped.
    const t = setTimeout(() => onDismiss?.(), needsPairing(message) ? 10_000 : durationMs);
    return () => clearTimeout(t);
  }, [message, durationMs, onDismiss]);
  if (!message) return null;
  return (
    <div className="m-toast" role="status" data-kind={kind} data-testid="mobile-toast" onClick={() => onDismiss?.()}>
      {typeof message === 'string' ? <Refusal text={message} /> : message}
    </div>
  );
}
