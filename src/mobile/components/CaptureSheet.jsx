import React, { useEffect, useState, useMemo, useId } from 'react';

import { useIdeaCapture, CaptureDetails, CaptureRecovery, CaptureAside, useStillHere } from '../../components/shared/IdeaCapture.jsx';
import Refusal from '../../components/shared/Refusal.jsx';

export default function CaptureSheet({ open, onClose, onSubmit, existingClusters = [], workspace, typed }) {
  const capture = useIdeaCapture(workspace, typed);
  // These are this draft's own words. An unconfirmed save is shown over them and never written into them.
  const [title, setTitle] = useState(typed?.title ?? '');
  const [description, setDescription] = useState(typed?.description ?? '');
  const [tagDraft, setTagDraft] = useState(typed?.tagDraft ?? '');
  const [tags, setTags] = useState(typed?.tags ?? []);
  const [cluster, setCluster] = useState(typed?.cluster ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState(null);
  const clusterListId = useId();
  const here = useStillHere();

  // A project switch or another tab rebuilds the sheet; the words live in `typed`.
  useEffect(() => {
    if (typed) Object.assign(typed, { title, description, tagDraft, tags, cluster,
      source: capture.source, author: capture.author, uncertainty: capture.uncertainty });
  });

  const dedupClusters = useMemo(() => {
    const set = new Set();
    for (const c of existingClusters) {
      if (c && typeof c === 'string') set.add(c);
    }
    return [...set].sort();
  }, [existingClusters]);

  if (!open) return null;

  const shownTags = capture.pending ? capture.pending.tags ?? [] : tags;

  function fill(words) {
    setTitle(words.title ?? '');
    setDescription(words.description ?? '');
    setTagDraft(words.tagDraft ?? '');
    setTags(words.tags ?? []);
    setCluster(words.cluster ?? '');
  }

  function reset() {
    fill({});
    setErr(null);
    setSubmitting(false);
  }

  // The newer draft kept behind a refused one returns in its place.
  function restore() {
    const restored = capture.restore({ fill });
    if (restored) setErr(null);
    return restored;
  }

  function close(forceReset = false) {
    // Cancel over a refused draft drops that one and shows the newer draft.
    if (forceReset !== true && !capture.pending && restore()) return;
    if (!capture.pending || forceReset === true) {
      reset();
      capture.reset();
    }
    onClose?.();
  }

  const words = { title, description, tagDraft, tags, cluster };
  const newer = () => capture.newer(words);

  function commitTagDraft() {
    const t = tagDraft.trim();
    if (!t) return;
    if (!tags.includes(t)) setTags([...tags, t]);
    setTagDraft('');
  }

  async function handleSubmit(ev) {
    ev.preventDefault();
    // No project yet: nothing is sent and nothing typed is touched.
    if (!workspace) return;
    if (!capture.pending && !title.trim()) {
      setErr('Title is required');
      return;
    }
    const keep = newer();
    setSubmitting(true);
    setErr(null);
    try {
      const sent = await capture.send(onSubmit, {
        title: title.trim(),
        description: description.trim() || undefined,
        tags: tags.length ? tags : undefined,
        cluster: cluster.trim() || undefined,
      }, { words, fill });
      if (sent) {
        if (keep || sent === 'restored') setSubmitting(false);
        else if (here.current) close(true);
      }
    } catch (e) {
      setErr(e.message || 'Failed to capture');
      setSubmitting(false);
    }
  }

  return (
    <div
      className="m-sheet-overlay"
      data-testid="capture-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Capture idea"
      onClick={(ev) => { if (ev.target === ev.currentTarget) close(); }}
    >
      <div className="m-sheet">
        <header className="m-sheet-header">
          <button
            type="button"
            className="m-sheet-close"
            aria-label="Close capture"
            onClick={close}
            disabled={submitting}
          >×</button>
          <div className="m-sheet-title-row">
            <div className="m-sheet-title">Capture idea</div>
          </div>
        </header>

        <form className="m-sheet-body" onSubmit={handleSubmit}>
          {!submitting && <CaptureRecovery capture={capture} onDiscard={() => { if (!restore() && !newer()) close(true); }} />}
          <fieldset style={{ margin: 0, padding: 0, border: 0, minWidth: 0, display: 'grid', gap: 16 }} disabled={submitting || !!capture.pending}>
            <div className="m-sheet-section">
              <label className="m-sheet-label" htmlFor="m-capture-title">Title</label>
              <input
                id="m-capture-title"
                type="text"
                className="m-sheet-input"
                value={capture.pending ? capture.pending.title : title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="What's the idea?"
                data-testid="capture-title"
                autoFocus
                required
              />
            </div>

            <div className="m-sheet-section">
              <label className="m-sheet-label" htmlFor="m-capture-desc">Description (optional)</label>
              <textarea
                id="m-capture-desc"
                className="m-sheet-input m-textarea"
                value={capture.pending ? capture.pending.description ?? '' : description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                data-testid="capture-description"
              />
            </div>

            <div className="m-sheet-section">
              <label className="m-sheet-label" htmlFor="m-capture-tag">Tags (optional)</label>
              <div className="m-tag-input-row">
                <input
                  id="m-capture-tag"
                  type="text"
                  className="m-sheet-input"
                  value={capture.pending ? '' : tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      commitTagDraft();
                    }
                  }}
                  placeholder="Add tag and press Enter"
                  data-testid="capture-tag-input"
                />
                <button
                  type="button"
                  className="m-sheet-btn m-sheet-btn-secondary m-tag-add"
                  onClick={commitTagDraft}
                >Add</button>
              </div>
              {shownTags.length > 0 ? (
                <div className="m-idea-tags" data-testid="capture-tags">
                  {shownTags.map(t => (
                    <span key={t} className="m-idea-tag">
                      {t}
                      <button
                        type="button"
                        className="m-tag-remove"
                        aria-label={`Remove tag ${t}`}
                        onClick={() => setTags(tags.filter(x => x !== t))}
                      >×</button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="m-sheet-section">
              <label className="m-sheet-label" htmlFor="m-capture-cluster">Cluster (optional)</label>
              <input
                id="m-capture-cluster"
                type="text"
                className="m-sheet-input"
                value={capture.pending ? capture.pending.cluster ?? '' : cluster}
                onChange={(e) => setCluster(e.target.value)}
                list={clusterListId}
                placeholder="Group into a theme"
                data-testid="capture-cluster"
              />
              <datalist id={clusterListId}>
                {dedupClusters.map(c => <option key={c} value={c} />)}
              </datalist>
            </div>

            <CaptureDetails capture={capture} mobile />
          </fieldset>
          {err ? <div className="m-form-error" role="alert"><Refusal text={err} /></div> : null}
        </form>

        <CaptureAside capture={capture} mobile />

        <footer className="m-sheet-footer">
          <button
            type="button"
            className="m-sheet-btn m-sheet-btn-secondary"
            onClick={close}
            disabled={submitting}
            data-testid="capture-cancel"
          >{capture.pending ? 'Close' : 'Cancel'}</button>
          <button
            type="button"
            className="m-sheet-btn m-sheet-btn-primary"
            disabled={submitting || !workspace || (!capture.pending && !title.trim())}
            data-testid="capture-submit"
            onClick={handleSubmit}
          >{submitting ? 'Saving…' : capture.pending ? 'Retry save' : 'Capture'}</button>
        </footer>
      </div>
    </div>
  );
}
