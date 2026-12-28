import IdeaHistory from '../../components/shared/IdeaHistory.jsx';
import IdeaComment from '../../components/shared/IdeaComment.jsx';
import React, { useState } from 'react';
import PrioritySelector from './PrioritySelector.jsx';
import { UNTRIAGED } from '../hooks/useIdeas.js';
import Refusal from '../../components/shared/Refusal.jsx';

export default function IdeaDetailSheet({
  idea,
  open,
  onClose,
  onPromote,
  onKill,
  onSetPriority, onAddDiscussion, workspace,
}) {
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open || !idea) return null;

  const tags = Array.isArray(idea.tags) ? idea.tags : [];
  const priority = idea.priority || UNTRIAGED;

  async function withBusy(fn, closeAfter = true) {
    setWarning('');
    setBusy(true);
    try {
      await fn();
      if (closeAfter) onClose?.();
    } catch (error) {
      setWarning(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="m-sheet-overlay"
      data-testid="idea-detail-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={`Idea ${idea.id}`}
      onClick={(ev) => { if (ev.target === ev.currentTarget) onClose?.(); }}
    >
      <div className="m-sheet">
        <header className="m-sheet-header">
          <button
            type="button"
            className="m-sheet-close"
            aria-label="Close detail"
            onClick={onClose}
            disabled={busy}
          >×</button>
          <div className="m-sheet-title-row">
            <div className="m-sheet-title">{idea.title}</div>
          </div>
          <div className="m-detail-meta">
            <span className="m-detail-meta-id">{idea.id}</span>
            <span className="m-detail-meta-status">{idea.status || 'NEW'}</span>
            {idea.cluster ? <span className="m-detail-meta-cluster">{idea.cluster}</span> : null}
          </div>
        </header>

        <div className="m-sheet-body">
          <IdeaHistory idea={idea} />
          {idea.duplicateOf && <p className="m-sheet-desc">Duplicate of {idea.duplicateOf}</p>}
          {idea.duplicates && <p className="m-sheet-desc">Same idea, recorded again · {idea.duplicates.join(', ')}</p>}
          {idea.mapsTo && <p className="m-sheet-desc">Belongs to · {idea.mapsTo}</p>}
          {idea.description ? (
            <div className="m-sheet-section">
              <div className="m-sheet-label">Description</div>
              <p className="m-sheet-desc">{idea.description}</p>
            </div>
          ) : null}

          {idea.author && <p className="m-sheet-desc">Suggested by {idea.author}</p>}
          {idea.uncertainty && <p className="m-sheet-desc">Open questions · {idea.uncertainty}</p>}
          {idea.source ? (
            <div className="m-sheet-section">
              <div className="m-sheet-label">Source</div>
              <p className="m-sheet-desc">{idea.source}</p>
            </div>
          ) : null}

          {tags.length > 0 ? (
            <div className="m-sheet-section">
              <div className="m-sheet-label">Tags</div>
              <div className="m-idea-tags">
                {tags.map(t => <span key={t} className="m-idea-tag">{t}</span>)}
              </div>
            </div>
          ) : null}

          <div className="m-sheet-section">
            <div className="m-sheet-label">Priority</div>
            <PrioritySelector
              value={priority}
              disabled={busy}
              onChange={(p) => withBusy(() => onSetPriority?.(idea, p), false)}
            />
            {warning && <p role="alert"><Refusal text={warning} /></p>}
          </div>
          <div className="m-sheet-section">
            <div className="m-sheet-label">Discussion</div>
            {idea.discussion?.map((entry, index) => (
              <div key={index} style={{ overflowWrap: 'anywhere' }}>
                <small>{entry.author} · {entry.date}</small>
                <p>{entry.text}</p>
              </div>
            ))}
            <IdeaComment mobile id={idea.id} workspace={workspace} onSubmit={onAddDiscussion} />
          </div>
        </div>

        <footer className="m-sheet-footer">
          <button
            type="button"
            className="m-sheet-btn m-sheet-btn-secondary"
            data-testid="detail-kill"
            disabled={busy}
            onClick={() => withBusy(() => onKill?.(idea.id))}
          >Kill</button>
          <button
            type="button"
            className="m-sheet-btn m-sheet-btn-primary"
            data-testid="detail-promote"
            disabled={busy || !!idea.setAside}
            onClick={() => withBusy(() => onPromote?.(idea.id))}
          >Promote</button>
        </footer>
      </div>
    </div>
  );
}
