import React, { useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { useIdeaboxStore } from './useIdeaboxStore.js';

/**
 * Set an idea aside with a reason, or bring it back. The form keeps the idea
 * that was on screen when it opened, so a change made meanwhile is refused.
 */
export default function IdeaPause({ idea }) {
  const { setIdeaAside, reopenIdea } = useIdeaboxStore();
  const [shown, setShown] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(change) {
    setBusy(true);
    setError('');
    try {
      await change();
      setReason('');
    } catch (err) {
      setError(err.message);
    } finally {
      setShown(null);
      setBusy(false);
    }
  }
  const save = event => {
    event.preventDefault();
    if (reason.trim() && !busy) run(() => setIdeaAside(shown, reason.trim()));
  };

  return <div className="space-y-1.5">
    {error && <p role="alert" className="text-xs">{error}</p>}
    {idea.setAside ? (
      <Button size="sm" className="w-full h-7 text-[11px]" disabled={busy}
        onClick={() => run(() => reopenIdea(idea))}>Reopen idea</Button>
    ) : !shown ? (
      <Button size="sm" variant="outline" className="w-full h-7 text-[11px]"
        onClick={() => setShown(idea)}>Set aside</Button>
    ) : (
      <form className="space-y-1.5" onSubmit={save}>
        <input autoFocus type="text" maxLength={2000} disabled={busy} aria-label="Why set it aside"
          placeholder="Why set it aside…" value={reason} onChange={event => setReason(event.target.value)}
          className="w-full text-[11px] bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none focus:border-ring" />
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="outline" className="flex-1 h-7 text-[10px]" disabled={busy}
            onClick={() => { setShown(null); setReason(''); }}>Cancel</Button>
          <Button type="submit" size="sm" className="flex-1 h-7 text-[10px]" disabled={busy || !reason.trim()}>
            Save as set aside</Button>
        </div>
      </form>
    )}
  </div>;
}
