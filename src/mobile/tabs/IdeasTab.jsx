import React, { useMemo, useState } from 'react';
import { isDeferred, needsTriage } from '../../components/vision/ideaMetrics.js';
import { searchIdeas, matchedField } from '../../components/shared/ideaSearch.js';
import { useIdeas } from '../hooks/useIdeas.js';
import IdeaSourceReview from '../../components/shared/IdeaSourceReview.jsx';
import IdeaPromotion from '../../components/shared/IdeaPromotion.jsx';
import IdeaCard from '../components/IdeaCard.jsx';
import CaptureSheet from '../components/CaptureSheet.jsx';
import { useProjectDraft } from '../../components/shared/IdeaCapture.jsx';
import IdeaDetailSheet from '../components/IdeaDetailSheet.jsx';
import { whyWords } from '../../lib/sourceWords.js';
import Refusal from '../../components/shared/Refusal.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'P0', label: 'P0' },
  { id: 'P1', label: 'P1' },
  { id: 'P2', label: 'P2' },
  { id: 'untriaged', label: 'Untriaged' },
];

const PRIORITY_RANK = { 'P0': 3, 'P1': 2, 'P2': 1 };

function sortIdeas(ideas) {
  return [...ideas].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] || 0;
    const pb = PRIORITY_RANK[b.priority] || 0;
    if (pa !== pb) return pb - pa;
    // recency: prefer higher num (later additions first)
    const na = typeof a.num === 'number' ? a.num : 0;
    const nb = typeof b.num === 'number' ? b.num : 0;
    return nb - na;
  });
}

export default function IdeasTab() {
  const {
    ideas,
    loading, sourceReview, workspace, refetch, error,
    toasts,
    dismissToast,
    createIdea, addDiscussion,
    roadmap, previewPromotion, promoteIdea,
    kill,
    setPriority,
  } = useIdeas();

  // The first read naming the project must not rebuild a capture sheet being typed in.
  const { turn, draft } = useProjectDraft('phone', workspace);
  const [query, setQuery] = useState({ workspace: null, text: '' });
  const search = query.workspace === workspace ? query.text : '';
  const [filter, setFilter] = useState('all');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [promotion, setPromotion] = useState(null);
  const detailIdea = detail && detail.workspace === workspace ? ideas.find(i => i.id === detail.idea.id) : null;

  function openReview(idea) {
    setDetail(null);
    setPromotion({ idea, workspace });
  }

  const visibleIdeas = useMemo(() => {
    let list = searchIdeas(ideas, search);
    if (filter === 'untriaged') {
      list = list.filter(needsTriage);
    } else if (filter !== 'all') {
      list = list.filter(i => i.priority === filter && !isDeferred(i));
    }
    return sortIdeas(list);
  }, [ideas, filter, search]);

  const existingClusters = useMemo(() => {
    const seen = new Set();
    for (const i of ideas) if (i.cluster) seen.add(i.cluster);
    return [...seen];
  }, [ideas]);

  return (
    <section className="m-ideas-tab" data-testid="mobile-tab-ideas">
      {error && <p role="alert">Could not load ideas. {whyWords(error)} <button onClick={refetch}>Retry</button></p>}
      {sourceReview && <IdeaSourceReview key={JSON.stringify([sourceReview.workspace, sourceReview.revision])} workspace={sourceReview.workspace} review={sourceReview} refresh={refetch} />}
      {!sourceReview?.blocked && <div className="m-ideas-toolbar">
        <div className="m-idea-search">
          <button
            type="button"
            className="m-sheet-btn m-sheet-btn-primary m-capture-btn"
            onClick={() => setCaptureOpen(true)}
            data-testid="open-capture"
            aria-label="Capture new idea"
          >+ Capture</button>
          {!sourceReview && <input type="search" value={search} className="m-sheet-input"
            onChange={e => setQuery({ workspace, text: e.target.value })}
            aria-label="Search ideas" placeholder="Ideas, sources, comments…" />}
        </div>
        {!sourceReview && <div className="m-filter-chips" role="tablist" aria-label="Priority filter">
          {FILTERS.map(f => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-pressed={filter === f.id ? 'true' : 'false'}
              aria-selected={filter === f.id ? 'true' : 'false'}
              className="m-filter-chip"
              onClick={() => setFilter(f.id)}
              data-testid={`filter-${f.id}`}
            >{f.label}</button>
          ))}
        </div>}
      </div>}

      {sourceReview || (error && !ideas.length) ? null : loading ? (
        <div className="m-ideas-list" data-testid="ideas-loading">
          {[0, 1, 2].map(i => (
            <div key={i} className="m-idea-skeleton" aria-hidden="true" />
          ))}
        </div>
      ) : visibleIdeas.length === 0 ? (
        <div className="m-empty-state" data-testid="ideas-empty">
          <div className="m-empty-title">
            {ideas.length === 0 ? 'No ideas yet' : 'Nothing matches this filter'}
          </div>
          <div className="m-empty-body">
            {ideas.length === 0
              ? 'Tap Capture to add your first idea.'
              : <button className="m-sheet-btn" onClick={() => {
                setFilter('all');
                setQuery({ workspace, text: '' });
              }}>Clear filters</button>}
          </div>
        </div>
      ) : (
        <div className="m-ideas-list" data-testid="ideas-list">
          {visibleIdeas.map(idea => (
            <IdeaCard
              key={idea.id}
              idea={idea}
              match={matchedField(idea, search)}
              onTap={(idea) => setDetail({ idea, workspace })}
              onSwipeLeft={i => kill(i).catch(() => {})}
              onSwipeRight={openReview}
            />
          ))}
        </div>
      )}

      <CaptureSheet key={turn} workspace={workspace} typed={draft}
        open={captureOpen && !sourceReview?.blocked}
        onClose={() => setCaptureOpen(false)}
        onSubmit={createIdea}
        existingClusters={existingClusters}
      />

      {promotion && promotion.workspace === workspace && !sourceReview && (
        <IdeaPromotion mobile idea={promotion.idea} roadmap={roadmap}
          previewPromotion={previewPromotion} promoteIdea={promoteIdea}
          onClose={() => setPromotion(null)} />
      )}

      <IdeaDetailSheet key={JSON.stringify([workspace, detailIdea?.id])} workspace={workspace}
        onAddDiscussion={addDiscussion}
        idea={detailIdea}
        open={!!detailIdea && !promotion && !sourceReview}
        onClose={() => setDetail(null)}
        onPromote={() => openReview(detailIdea)}
        onKill={() => kill(detailIdea)}
        onSetPriority={setPriority}
      />

      <div className="m-toast-stack" aria-live="polite" data-testid="toasts">
        {toasts.map(t => (
          <div
            key={t.id}
            className="m-toast"
            data-kind={t.kind === 'error' ? 'error' : 'ok'}
            role={t.kind === 'error' ? 'alert' : 'status'}
            onClick={() => dismissToast(t.id)}
          ><Refusal text={t.message} /></div>
        ))}
      </div>
    </section>
  );
}
