import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { useIdeaCapture, CaptureDetails, CaptureRecovery, CaptureAside, useStillHere } from '../shared/IdeaCapture.jsx';

// ---------------------------------------------------------------------------
// NewIdeaForm (COMP-UI-AUDIT-FIXES-1, F6): the desktop way to capture an idea.
// Same route as the phone's Capture sheet: POST /api/ideabox/ideas via the store's addIdea.
// addIdea throws on a refused request, so the error stays on screen and the text is kept.
// ---------------------------------------------------------------------------

export default function NewIdeaForm({ onAdd, onClose, workspace, typed, owner }) {
  const capture = useIdeaCapture(workspace, typed, owner);
  // These are this draft's own words. An unconfirmed save is shown over them and never written into them.
  const [title, setTitle] = useState(typed?.title ?? '');
  const [description, setDescription] = useState(typed?.description ?? '');
  // The room can rebuild this form when the first read changes its layout; the words live in `typed`.
  useEffect(() => {
    if (typed) Object.assign(typed, { title, description, source: capture.source, author: capture.author, uncertainty: capture.uncertainty });
  });
  const newer = () => capture.newer({ title, description });
  const fill = (words) => { setTitle(words.title ?? ''); setDescription(words.description ?? ''); };
  // Closing over an unconfirmed save keeps the words behind it. Cancel still discards.
  // Cancel over a refused draft drops that one and shows the newer draft kept behind it.
  const restore = () => {
    const restored = capture.restore({ fill });
    if (restored) setError(null);
    return restored;
  };
  const close = () => { if (capture.pending || !restore()) onClose(!!capture.pending); };
  const here = useStillHere();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const t = title.trim();
    // No project yet: nothing is sent and nothing typed is touched.
    if ((!t && !capture.pending) || saving || !workspace) return;
    const keep = newer();
    setSaving(true);
    setError(null);
    try {
      const sent = { title: t, description: description.trim(), source: 'ui' };
      if (await capture.send(onAdd, sent, { words: { title, description }, fill }) === true && !keep && here.current) onClose();
    } catch (err) {
      setError(err?.message || 'Could not save the idea.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
      className="mt-2 flex flex-col gap-1.5 rounded border border-border p-2"
      data-testid="new-idea-form"
      aria-label="New idea"
    >
      {!saving && <CaptureRecovery capture={capture} onDiscard={() => { if (!restore() && !newer()) onClose(); }} />}
      <fieldset disabled={saving || !!capture.pending} className="flex min-w-0 flex-col gap-1.5">
        <input
          autoFocus
          type="text"
          value={capture.pending ? capture.pending.title : title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Idea title"
          aria-label="Idea title"
          className="text-xs bg-background text-foreground px-2 py-1 rounded border border-input"
        />
        <textarea
          value={capture.pending ? capture.pending.description ?? '' : description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Why it matters (optional)"
          aria-label="Idea description"
          rows={2}
          className="text-xs bg-background text-foreground px-2 py-1 rounded border border-input resize-y"
        />
        <CaptureDetails capture={capture} />
      </fieldset>
      <CaptureAside capture={capture} />
      {error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
      <div className="flex items-center gap-2 justify-end">
        <Button type="button" size="sm" variant="ghost" className="h-6 text-[11px]" onClick={close}>{capture.pending ? 'Close' : 'Cancel'}</Button>
        <Button type="submit" size="sm" className="h-6 text-[11px]" disabled={(!capture.pending && !title.trim()) || saving || !workspace}>
          {saving ? 'Saving…' : capture.pending ? 'Retry save' : 'Add idea'}
        </Button>
      </div>
    </form>
  );
}
