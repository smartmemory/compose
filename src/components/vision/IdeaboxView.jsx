import IdeaHistory from '../shared/IdeaHistory.jsx';
import IdeaComment from '../shared/IdeaComment.jsx';
import ExpandVisual from '../ExpandVisual.jsx';
/**
 * IdeaboxView — main view for the ideabox feature.
 *
 * Layout:
 *   Header: digest summary + Triage button
 *   Filter bar: tag, status, priority dropdowns + search
 *   Body: ideas grouped by cluster, sorted by priority
 *   Each idea = a card: ID badge, title, tags, priority badge, source, status dot
 *   Graveyard: collapsible killed ideas section with resurrect button
 *   Drag-and-drop between priority lanes (P0/P1/P2/untriaged) — HTML5 drag API
 *   Click card → opens context panel with full details
 */

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Lightbulb, Filter, Search, ChevronDown, ChevronRight, RefreshCw, LayoutGrid, Grid2X2, MessageSquare, Plus } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { useIdeaboxStore } from './useIdeaboxStore.js';
import './ideabox.css';
import { useIdeaCapture, CaptureDetails, CaptureRecovery } from '../shared/IdeaCapture.jsx';
import IdeaSourceReview from '../shared/IdeaSourceReview.jsx';
import { featureHref } from './ideaLinks.js';
import EntityLink, { LinkedText } from '../shared/EntityLink.jsx';
import { namesDocument } from '../../lib/entityParts.js';

// COMP-UI-LINKS-2: the feature a promoted idea became, from its status (`PROMOTED (→ FEAT-X)`); null for any other status.
export const promotedFeature = (status) => /^PROMOTED\s*\(\s*(?:→|->)?\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\s*\)/.exec(status || '')?.[1] ?? null;

// A record keeps its own word; what follows from its notes or its pause is shown beside it.
function plainStatus(idea) {
  const state = ideaState(idea);
  if (['NEW', 'DEFERRED'].includes(idea.status) || state === 'Other') return state === 'Other' ? idea.status : state;
  return state.toUpperCase() === idea.status ? state : `${state} · ${idea.status}`;
}

function Destination({ idea, detail = false }) {
  const roadmap = useIdeaboxStore(state => state.roadmap);
  const code = idea.promotedTo || promotedFeature(idea.status);
  if (!code) return detail ? plainStatus(idea) : null;
  const href = featureHref(roadmap, code, idea.promotedProject);
  return <>
    {detail && (idea.status.startsWith('PROMOTED') ? 'PROMOTED → ' : idea.status + ' · ')}
    {href ? <a href={href} className="underline" onClick={event => event.stopPropagation()}>{code}</a>
      : roadmap?.portfolio ? <span>{code} · Project unverified</span>
      : <EntityLink kind="feature" id={code} />}
  </>;
}

// Keep Back/Forward and reload tied to the same workspace, including killed ideas.
function useIdeaAddress(roadmap, select) {
  const workspace = roadmap?.workspace;
  const [other, setOther] = useState('');
  useEffect(() => {
    const restore = () => {
      const query = new URLSearchParams(location.search);
      const owner = query.get('ideaWorkspace');
      const mismatch = owner && owner !== workspace;
      setOther(mismatch && workspace ? owner : '');
      select(owner && !mismatch ? query.get('idea') : null);
    };
    if (workspace) restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [workspace, select]);
  const selectIdea = id => {
    if (workspace) {
      const url = new URL(location.href);
      url.searchParams.delete('discussion');
      if (id) {
        url.searchParams.set('ideaWorkspace', workspace);
        url.searchParams.set('idea', id);
      } else {
        url.searchParams.delete('ideaWorkspace');
        url.searchParams.delete('idea');
      }
      if (url.href !== location.href) history.pushState(history.state, '', url);
    }
    setOther('');
    select(id);
  };
  return [selectIdea, other];
}

const filterTag = (tag) => useIdeaboxStore.getState().updateFilters({ tag });
const TAG_BTN = 'cursor-pointer hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent';
import IdeaPause from './IdeaPause.jsx';
import RecordDiscussions from '../shared/RecordDiscussions.jsx';
import IdeaConnections from './IdeaConnections.jsx';
import QuestionsView from './research/QuestionsView.jsx';
import { CompareScope, IdeaResearch, useCompared } from './research/QuestionIdeas.jsx';
import { useResearchAddress } from './research/useResearch.js';
import { isRemoteMode } from '../../lib/wsUrl.js';
import IdeaboxTriagePanel from './IdeaboxTriagePanel.jsx';
import IdeaboxPromoteDialog from './IdeaboxPromoteDialog.jsx';
import IdeaboxMatrixView from './IdeaboxMatrixView.jsx';
import { searchIdeas, matchedField } from '../shared/ideaSearch.js';
import { ideaStatusKey, statusOptions, ideaState, matrixRows, needsTriage, isDeferred } from './ideaMetrics.js';
import IdeaboxAnalytics from './IdeaboxAnalytics.jsx';
import { notLoadedWords } from '../../lib/sourceWords.js';

// ---------------------------------------------------------------------------
// Priority lane config
// ---------------------------------------------------------------------------

const PRIORITY_LANES = [
  { key: '—',  label: 'Untriaged', color: 'text-muted-foreground', bg: 'bg-muted/20', border: 'border-border/50' },
  { key: 'P0', label: 'P0', color: 'text-red-400', bg: 'bg-red-400/10', border: 'border-red-400/30' },
  { key: 'P1', label: 'P1', color: 'text-amber-400', bg: 'bg-amber-400/10', border: 'border-amber-400/30' },
  { key: 'P2', label: 'P2', color: 'text-blue-400', bg: 'bg-blue-400/10', border: 'border-blue-400/30' },
];

function priorityOrder(p) {
  if (p === 'P0') return 0;
  if (p === 'P1') return 1;
  if (p === 'P2') return 2;
  return 3;
}

// ---------------------------------------------------------------------------
// Status dot
// ---------------------------------------------------------------------------

function StatusDot({ status }) {
  const cls = status === 'NEW'
    ? 'bg-emerald-400'
    : status === 'DISCUSSING'
    ? 'bg-amber-400'
    : status?.startsWith('PROMOTED')
    ? 'bg-blue-400'
    : 'bg-muted-foreground/40';
  return <span className={cn('inline-block w-2 h-2 rounded-full shrink-0', cls)} title={status} />;
}

// ---------------------------------------------------------------------------
// Priority badge
// ---------------------------------------------------------------------------

function PriorityBadge({ idea }) {
  const { priority } = idea;
  if (isDeferred(idea) || !priority || priority === '—') {
    if (!isDeferred(idea) && !needsTriage(idea)) return null;
    return (
      <span className="text-[9px] px-1 py-0.5 rounded border border-border/40 text-muted-foreground/60">
        {isDeferred(idea) ? 'deferred' : 'untriaged'}
      </span>
    );
  }
  const colorMap = {
    P0: 'bg-red-400/15 text-red-400 border-red-400/30',
    P1: 'bg-amber-400/15 text-amber-400 border-amber-400/30',
    P2: 'bg-blue-400/15 text-blue-400 border-blue-400/30',
  };
  return (
    <span className={cn('text-[9px] px-1.5 py-0.5 rounded border font-mono font-semibold', colorMap[priority] || 'border-border/40 text-muted-foreground')}>
      {priority}
    </span>
  );
}

// ---------------------------------------------------------------------------
// IdeaCard
// ---------------------------------------------------------------------------

function IdeaCard({ idea, match, selected, onClick, onDragStart, onDragEnd }) {
  return (
    <div
      draggable
      onDragStart={(e) => onDragStart?.(e, idea)}
      onDragEnd={onDragEnd}
      onClick={() => onClick?.(idea.id)}
      className={cn(
        'group px-3 py-2.5 rounded border cursor-pointer transition-colors select-none',
        'hover:border-accent/50',
        selected
          ? 'border-accent/60 bg-accent/5'
          : 'border-border/50 bg-card/60',
      )}
    >
      {/* Top row: ID badge + status dot + priority */}
      <div className="flex items-center gap-1.5 mb-1">
        <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 font-mono shrink-0">
          {idea.id}
        </Badge>
        <StatusDot status={idea.status} />
        <div className="flex-1" />
        <PriorityBadge idea={idea} />
      </div>

      {/* Title */}
      <button type="button" className="text-left text-[13px] text-foreground font-medium leading-snug mb-1 line-clamp-2">
        {idea.title}
      </button>
      {idea.duplicateOf && <p className="text-xs text-muted-foreground">Duplicate of {idea.duplicateOf}</p>}
      {match && match !== 'title' && <p className="text-xs text-muted-foreground">Matched in {match}</p>}
      {idea.priorityLabel && <div className="mb-1 text-xs break-words">Source priority · {idea.priorityLabel}</div>}
      {(idea.promotedTo || promotedFeature(idea.status)) &&
        <div className="mb-1 text-xs text-muted-foreground">Feature · <Destination idea={idea} /></div>}

      {/* Tags */}
      {idea.tags?.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-1">
          {idea.tags.slice(0, 4).map(tag => (
            <button key={tag} type="button" title={`Show ideas tagged ${tag}`} data-testid="idea-tag"
              onClick={(e) => { e.stopPropagation(); filterTag(tag); }}
              className={cn('text-[9px] text-muted-foreground/70 font-mono', TAG_BTN)}>
              {tag}
            </button>
          ))}
          {idea.tags.length > 4 && (
            <span className="text-[9px] text-muted-foreground/50">+{idea.tags.length - 4}</span>
          )}
        </div>
      )}

      {/* Source */}
      {idea.source && (
        <p className="text-[10px] text-muted-foreground/60 truncate">
          <LinkedText text={idea.source} />
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// IdeaDetailPanel (side panel shown on card click)
// ---------------------------------------------------------------------------

function IdeaDetailPanel({ workspace, idea, onSelect, onClose, onPromote, onKill, onSetPriority, onAddDiscussion, onQuestion }) {
  const [killReason, setKillReason] = useState('');
  const [killSelection, setKillSelection] = useState(null);
  const [removing, setRemoving] = useState(false);
  const [removalError, setRemovalError] = useState('');
  async function confirmKill() {
    setRemoving(true);
    setRemovalError('');
    try {
      await onKill(killSelection, killReason);
      setKillReason('');
    } catch (error) {
      setRemovalError(error.message);
    } finally {
      setKillSelection(null);
      setRemoving(false);
    }
  }
  const [promoting, setPromoting] = useState(false);
  const [priorityError, setPriorityError] = useState('');
  const [savingPriority, setSavingPriority] = useState(false);

  async function choosePriority(priority) {
    setSavingPriority(true);
    setPriorityError('');
    try { await onSetPriority(idea, priority); }
    catch (error) { setPriorityError(error.message); }
    finally { setSavingPriority(false); }
  }

  if (!idea) return null;

  return (
    <div className="idea-detail [overflow-wrap:anywhere] w-80 border-l border-border flex flex-col shrink-0 overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border flex items-center gap-2">
        <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 font-mono">
          {idea.id}
        </Badge>
        <StatusDot status={idea.status} />
        <span className="text-[11px] text-muted-foreground flex-1 min-w-0 [overflow-wrap:anywhere]" data-testid="idea-status">
          <Destination idea={idea} detail />
        </span>
        <button
          onClick={onClose} aria-label="Close idea"
          className="text-muted-foreground/60 hover:text-foreground text-sm p-2"
        >
          x
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-3 space-y-3">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Title</p>
          <p className="text-[13px] text-foreground font-medium leading-snug">{idea.title}</p>
        </div>

        {idea.description && (
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Description</p>
            <p className="text-[11px] text-muted-foreground leading-relaxed"><LinkedText text={idea.description} /></p>
          </div>
        )}

        <IdeaHistory idea={idea} />
        {idea.author && <p className="text-xs">Suggested by {idea.author}</p>}
        {idea.uncertainty && <p className="text-xs">Open questions · {idea.uncertainty}</p>}
        {idea.source && (
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Source</p>
            <p className="text-[11px] text-muted-foreground"><LinkedText text={idea.source} /></p>
          </div>
        )}
        {!namesDocument(idea.source, idea.description) && <p className="text-xs text-muted-foreground" data-testid="no-document">No document is linked to this idea.</p>}

        {idea.cluster && (
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Cluster</p>
            <button type="button" title={`Show ideas in ${idea.cluster}`} data-testid="idea-cluster"
              onClick={() => useIdeaboxStore.getState().updateFilters({ search: idea.cluster })}
              className={cn('text-[11px] text-muted-foreground', TAG_BTN)}>{idea.cluster}</button>
          </div>
        )}

        {idea.tags?.length > 0 && (
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Tags</p>
            <div className="flex flex-wrap gap-1">
              {idea.tags.map(tag => (
                <button key={tag} type="button" title={`Show ideas tagged ${tag}`} data-testid="idea-detail-tag" onClick={() => filterTag(tag)}
                  className={cn('text-[10px] bg-muted/50 px-1.5 py-0.5 rounded font-mono text-muted-foreground', TAG_BTN)}>
                  {tag}
                </button>
              ))}
            </div>
          </div>
        )}

        <IdeaConnections idea={idea} workspace={workspace} onSelect={onSelect} />

        {/* Discussion thread */}
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5 flex items-center gap-1">
            <MessageSquare className="w-3 h-3" />
            Discussion
            {idea.discussion?.length > 0 && (
              <span className="text-muted-foreground/50">({idea.discussion.length})</span>
            )}
          </p>
          {idea.discussion?.length > 0 && (
            <div className="space-y-1.5 mb-2">
              {idea.discussion.map((entry, i) => (
                <div key={i} className="px-2 py-1.5 rounded bg-muted/30 border border-border/30">
                  <div className="flex items-center gap-1 mb-0.5">
                    <span className={cn(
                      'text-[9px] font-mono font-semibold',
                      entry.author === 'agent' ? 'text-blue-400' : 'text-emerald-400'
                    )}>
                      {entry.author}
                    </span>
                    <span className="text-[9px] text-muted-foreground/50">{entry.date}</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-relaxed"><LinkedText text={entry.text} /></p>
                </div>
              ))}
            </div>
          )}
          <IdeaComment id={idea.id} workspace={workspace} onSubmit={onAddDiscussion} />
        </div>
        <RecordDiscussions kind="idea" id={idea.id} revision={idea.revision} />
        {workspace && !isRemoteMode() && <IdeaResearch {...{ workspace, idea, onQuestion }} />}

        {removalError && <p role="alert" className="text-xs">{removalError}</p>}
        {priorityError && <p role="alert" className="text-xs">{priorityError}</p>}
        {/* Priority selector */}
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">Priority</p>
          <div className="flex gap-1.5">
            {['P0', 'P1', 'P2', '—'].map(p => (
              <button
                key={p}
                disabled={savingPriority}
                onClick={() => choosePriority(p)}
                className={cn(
                  'flex-1 text-[10px] px-1.5 py-1 rounded border transition-colors',
                  idea.priority === p
                    ? p === 'P0' ? 'bg-red-400/20 text-red-400 border-red-400/50'
                    : p === 'P1' ? 'bg-amber-400/20 text-amber-400 border-amber-400/50'
                    : p === 'P2' ? 'bg-blue-400/20 text-blue-400 border-blue-400/50'
                    : 'bg-muted text-muted-foreground border-border'
                    : 'border-border/40 text-muted-foreground hover:border-border',
                )}
              >
                {p === '—' ? 'none' : p}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Actions */}
      {!idea.status?.startsWith('PROMOTED') && idea.status !== 'KILLED' && (
        <div className="p-3 border-t border-border space-y-2">
          {!idea.setAside && <Button
            size="sm"
            className="w-full h-7 text-[11px]"
            onClick={() => onPromote(idea)}
          >
            Add to backlog
          </Button>}
          <IdeaPause idea={idea} />

          {!killSelection ? (
            <Button
              size="sm"
              variant="outline"
              className="w-full h-7 text-[11px] text-destructive border-destructive/30 hover:bg-destructive/10"
              onClick={() => setKillSelection(idea)}
            >
              Kill
            </Button>
          ) : (
            <div className="space-y-1.5">
              <input
                autoFocus
                type="text"
                disabled={removing}
                placeholder="Reason for killing…"
                value={killReason}
                onChange={e => setKillReason(e.target.value)}
                className="w-full text-[11px] bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none focus:border-ring"
              />
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1 h-7 text-[10px]"
                  disabled={removing} onClick={() => { setKillSelection(null); setKillReason(''); }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="flex-1 h-7 text-[10px] bg-destructive/80 hover:bg-destructive text-destructive-foreground"
                  disabled={removing} onClick={confirmKill}
                >
                  Confirm Kill
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GraveyardSection
// ---------------------------------------------------------------------------

function GraveyardSection({ killed, onResurrect, onSelect }) {
  const [open, setOpen] = useState(false);

  const [restoring, setRestoring] = useState(null);
  const [error, setError] = useState('');
  async function restore(idea) {
    setRestoring(idea.id);
    setError('');
    try { await onResurrect(idea); }
    catch (err) { setError(err.message); }
    finally { setRestoring(null); }
  }
  if (killed.length === 0 && !error) return null;

  return (
    <div className="mt-4 border border-border/40 rounded-lg overflow-hidden">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 px-4 py-2.5 bg-muted/30 hover:bg-muted/50 transition-colors text-left"
      >
        {open ? <ChevronDown className="w-3 h-3 text-muted-foreground" /> : <ChevronRight className="w-3 h-3 text-muted-foreground" />}
        <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
          Graveyard
        </span>
        <span className="text-[10px] text-muted-foreground/60 ml-1">({killed.length})</span>
      </button>

      {open && (
        <div className="p-3 grid grid-cols-1 gap-2 bg-muted/10">
          {error && <p role="alert" className="text-xs">{error}</p>}
          {killed.map(idea => (
            <div key={idea.id} className="px-3 py-2 rounded border border-border/40 bg-card/40">
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 font-mono shrink-0 opacity-60">
                      {idea.id}
                    </Badge>
                    <button type="button" onClick={() => onSelect?.(idea.id)} title="Open this idea" data-testid="killed-idea-open"
                      className={cn('text-[11px] text-muted-foreground/70 line-clamp-1 font-medium text-left', TAG_BTN)}>
                      {idea.title}
                    </button>
                  </div>
                  {(idea.killedDate || idea.killedReason) && (
                    <p className="text-[10px] text-muted-foreground/50">
                      Killed {idea.killedDate || 'date unknown'}{idea.killedReason ? ` · ${idea.killedReason}` : ''}
                    </p>
                  )}
                </div>
                <button
                  disabled={!!restoring} onClick={() => restore(idea)}
                  className="shrink-0 text-[10px] text-muted-foreground/60 hover:text-foreground border border-border/40 px-1.5 py-0.5 rounded transition-colors"
                  title="Resurrect"
                >
                  Resurrect
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NewIdeaForm (COMP-UI-AUDIT-FIXES-1, F6): the desktop way to capture an idea.
// Same route as the phone's Capture sheet: POST /api/ideabox/ideas via the store's addIdea.
// addIdea throws on a refused request, so the error stays on screen and the text is kept.
// ---------------------------------------------------------------------------

function NewIdeaForm({ onAdd, onClose, workspace }) {
  const capture = useIdeaCapture(workspace);
  const [title, setTitle] = useState(capture.pending?.title ?? '');
  const [description, setDescription] = useState(capture.pending?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const t = title.trim();
    if (!t || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (await capture.send(onAdd, { title: t, description: description.trim(), source: 'ui' })) onClose();
    } catch (err) {
      setError(err?.message || 'Could not save the idea.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      className="mt-2 flex flex-col gap-1.5 rounded border border-border p-2"
      data-testid="new-idea-form"
      aria-label="New idea"
    >
      {!saving && <CaptureRecovery capture={capture} onDiscard={onClose} />}
      <fieldset disabled={saving || !!capture.pending} className="flex min-w-0 flex-col gap-1.5">
        <input
          autoFocus
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Idea title"
          aria-label="Idea title"
          className="text-xs bg-background text-foreground px-2 py-1 rounded border border-input"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Why it matters (optional)"
          aria-label="Idea description"
          rows={2}
          className="text-xs bg-background text-foreground px-2 py-1 rounded border border-input resize-y"
        />
        <CaptureDetails capture={capture} />
      </fieldset>
      {error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
      <div className="flex items-center gap-2 justify-end">
        <Button type="button" size="sm" variant="ghost" className="h-6 text-[11px]" onClick={onClose}>{capture.pending ? 'Close' : 'Cancel'}</Button>
        <Button type="submit" size="sm" className="h-6 text-[11px]" disabled={!title.trim() || saving}>
          {saving ? 'Saving…' : capture.pending ? 'Retry save' : 'Add idea'}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// IdeaboxView
// ---------------------------------------------------------------------------

export default function IdeaboxView() {
  const {
    ideas, killed, loading, error, selectedIdeaId, filters,
    hydrate, setPriority, killIdea, resurrectIdea,
    unreadable, roadmap, sourceReview, setSelectedIdea: select, updateFilters, addDiscussion, updateIdea, addIdea,
  } = useIdeaboxStore();
  const [setSelectedIdea, other] = useIdeaAddress(roadmap, select);
  const [newIdeaOpen, setNewIdeaOpen] = useState(false);

  const [promoteIdea, setPromoteIdea] = useState(null); // idea to promote
  const [moveError, setMoveError] = useState('');
  const [dragIdea, setDragIdea] = useState(null);
  const [dragOverLane, setDragOverLane] = useState(null);
  const [group, setGroup] = useState('');
  const [chosenMode, setChosenMode] = useState('cards');
  const research = useResearchAddress(roadmap?.workspace);
  const withQuestions = !!roadmap?.workspace && !isRemoteMode();
  const viewMode = !withQuestions || research.question === null ? chosenMode : research.compare === null ? 'questions' : 'matrix'; // 'cards' | 'matrix' | 'questions'
  const setViewMode = (mode) => { setChosenMode(mode); if (withQuestions) research.go({}); };
  const compared = useCompared(withQuestions ? roadmap.workspace : null, research);

  // ── Digest summary ────────────────────────────────────────────────────────

  const digest = useMemo(() => {
    const newCount = ideas.filter(i => ideaState(i) === 'New').length;
    const untriaged = ideas.filter(needsTriage).length;
    const active = ideas.filter(i => !isDeferred(i));
    const p0Count = active.filter(i => i.priority === 'P0').length;

    // Top P0 cluster (by count)
    const clusterCounts = new Map();
    active.filter(i => i.priority === 'P0' && i.cluster).forEach(i => {
      clusterCounts.set(i.cluster, (clusterCounts.get(i.cluster) || 0) + 1);
    });
    const topCluster = [...clusterCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    return { newCount, untriaged, p0Count, topCluster, onBoard: active.length };
  }, [ideas]);

  // ── All available tags (for filter dropdown) ──────────────────────────────

  const allTags = useMemo(() => {
    const set = new Set();
    ideas.forEach(i => (i.tags || []).forEach(t => set.add(t)));
    return [...set].sort();
  }, [ideas]);

  // ── Filtered ideas ────────────────────────────────────────────────────────

  const filteredIdeas = useMemo(() => {
    return searchIdeas(ideas, filters.search).filter(idea =>
      (!filters.tag || idea.tags?.includes(filters.tag)) &&
      (!filters.status || ideaStatusKey(idea) === filters.status) &&
      (!filters.priority || idea.priority === filters.priority)
    );
  }, [ideas, filters]);

  // ── Group by cluster, then sort by priority within each cluster ───────────

  const matrix = useMemo(() => viewMode === 'matrix' ? matrixRows(compared ? filteredIdeas.filter(idea => compared.includes(idea.id)) : filteredIdeas, group) : null,
    [viewMode, filteredIdeas, group, compared]);
  useEffect(() => { setGroup(''); }, [roadmap?.workspace]);

  // C9-G03-1: the lanes are the active list. A set-aside idea is not in it, and neither is a promoted one
  // without a priority, which is not "untriaged".
  const aside = useMemo(() => filteredIdeas.filter(isDeferred), [filteredIdeas]);
  const promoted = useMemo(() => filteredIdeas.filter(i => !isDeferred(i) && i.priority === '—' && !needsTriage(i)), [filteredIdeas]);

  const grouped = useMemo(() => {
    const clusterMap = new Map();
    const unclustered = [];

    filteredIdeas.filter(i => !isDeferred(i) && !promoted.includes(i)).forEach(idea => {
      if (idea.cluster) {
        if (!clusterMap.has(idea.cluster)) clusterMap.set(idea.cluster, []);
        clusterMap.get(idea.cluster).push(idea);
      } else {
        unclustered.push(idea);
      }
    });

    const sortByPriority = (arr) => [...arr].sort((a, b) => priorityOrder(a.priority) - priorityOrder(b.priority));

    const result = [];
    for (const [cluster, clusterIdeas] of clusterMap) {
      result.push({ cluster, ideas: sortByPriority(clusterIdeas) });
    }
    if (unclustered.length > 0) {
      result.push({ cluster: null, ideas: sortByPriority(unclustered) });
    }
    return result;
  }, [filteredIdeas, promoted]);

  // ── Selected idea object ──────────────────────────────────────────────────

  const selectedIdea = useMemo(
    () => ideas.find(i => i.id === selectedIdeaId) || killed.find(i => i.id === selectedIdeaId) || null,
    [ideas, killed, selectedIdeaId],
  );

  // ── Drag-and-drop handlers ────────────────────────────────────────────────

  const handleDragStart = useCallback((e, idea) => {
    setMoveError('');
    setDragIdea(idea);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDragEnd = useCallback(() => {
    setDragIdea(null);
    setDragOverLane(null);
  }, []);

  const handleDragOver = useCallback((e, laneKey) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverLane(laneKey);
  }, []);

  const handleDrop = useCallback(async (e, laneKey) => {
    e.preventDefault();
    if (dragIdea) {
      try { await setPriority(dragIdea, laneKey); }
      catch (error) { setMoveError(error.message); }
    }
    setDragIdea(null);
    setDragOverLane(null);
  }, [dragIdea, setPriority]);

  // ── Render ────────────────────────────────────────────────────────────────

  const unreadNote = unreadable > 0 && (
    <p role="status" data-testid="ideas-unreadable" className="mb-3 text-xs">
      {unreadable === 1 ? '1 idea could not be read and is not shown.' : `${unreadable} ideas could not be read and are not shown.`}
    </p>
  );

  if (sourceReview && viewMode === 'questions') return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4">
      <Button type="button" size="sm" variant="outline" className="mb-3" onClick={() => research.go({})}>‹ Back to the source review</Button>
      <QuestionsView key={roadmap.workspace} workspace={roadmap.workspace} address={research} revision={ideas} onSelect={setSelectedIdea} CaptureForm={NewIdeaForm} />
    </div>
  );

  if (sourceReview) return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4">
      {other && <p role="alert">Open workspace {other} to inspect this idea.</p>}
      {unreadNote}
      {error && <p role="alert">{notLoadedWords('Refresh failed. Showing the last reading.', error)}</p>}
      {newIdeaOpen && !sourceReview.blocked && <NewIdeaForm key={roadmap?.workspace} workspace={roadmap?.workspace} onAdd={addIdea} onClose={() => setNewIdeaOpen(false)} />}
      <IdeaSourceReview key={JSON.stringify([roadmap?.workspace, sourceReview.revision, selectedIdeaId])}
        workspace={roadmap?.workspace} review={sourceReview} refresh={hydrate} initialId={selectedIdeaId}>
        {!sourceReview.blocked && <button onClick={() => setNewIdeaOpen(true)}>New idea</button>}
        {withQuestions && <button type="button" onClick={() => research.go({ question: '' })}>Questions</button>}
      </IdeaSourceReview>
    </div>
  );

  return (
    <div data-visual="panel" className="ideas-room min-w-0 flex-1 flex flex-row overflow-hidden">
      {/* Main content */}
      <div className="ideas-board flex-1 flex flex-col overflow-hidden min-w-0">
        {/* Header */}
        <div className="ideas-tools px-4 py-2.5 border-b border-border shrink-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-semibold text-foreground">Ideabox</h2>
            {loading && (
              <RefreshCw className="w-3 h-3 text-muted-foreground animate-spin" />
            )}
            <div className="flex-1" />
            <ExpandVisual name="Ideabox" />
            {/* View mode toggle */}
            <div className="flex items-center gap-0.5 border border-border/50 rounded-md p-0.5">
              <button
                onClick={() => setViewMode('cards')}
                className={cn(
                  'text-[10px] px-2 py-0.5 rounded transition-colors',
                  viewMode === 'cards'
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Cards
              </button>
              <button
                onClick={() => setViewMode('matrix')}
                className={cn(
                  'text-[10px] px-2 py-0.5 rounded transition-colors',
                  viewMode === 'matrix'
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Matrix
              </button>
              {withQuestions && <button aria-pressed={viewMode === 'questions'}
                onClick={() => research.go({ question: '' })}
                className={cn(
                  'text-[10px] px-2 py-0.5 rounded transition-colors',
                  viewMode === 'questions'
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Questions
              </button>}
            </div>
            <button
              onClick={() => hydrate()}
              className="text-[10px] text-muted-foreground/60 hover:text-muted-foreground transition-colors"
              title="Refresh"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] gap-1"
              onClick={() => setNewIdeaOpen(true)}
              data-testid="new-idea-button"
            >
              <Plus className="w-3 h-3" /> New idea
            </Button>
            {roadmap?.workspace && <IdeaboxTriagePanel key={roadmap.workspace}
              workspace={roadmap.workspace} ideas={ideas.filter(needsTriage)} />}
          </div>

          {newIdeaOpen && <NewIdeaForm key={roadmap?.workspace} workspace={roadmap?.workspace} onAdd={addIdea} onClose={() => setNewIdeaOpen(false)} />}

          {/* Digest */}
          <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
            {digest.newCount > 0 && (
              <span className="text-emerald-400">{digest.newCount} new</span>
            )}
            <span>{digest.untriaged} untriaged</span>
            {digest.p0Count > 0 && (
              <span className="text-red-400">{digest.p0Count} P0</span>
            )}
            {digest.topCluster && (
              <span>top cluster: <span className="text-foreground">{digest.topCluster}</span></span>
            )}
            <span className="text-muted-foreground/40">{digest.onBoard} on board</span>
          </div>

          {/* Analytics section (collapsible) */}
          <IdeaboxAnalytics roadmap={roadmap} ideas={ideas} killed={killed} matrix={matrix} />
        </div>

        {/* Filter bar */}
        {viewMode !== 'questions' && <div className="px-4 py-2 border-b border-border shrink-0 flex items-center gap-2 flex-wrap">
          <Filter className="w-3 h-3 text-muted-foreground/60 shrink-0" />

          {/* Tag filter */}
          <select
            aria-label="Filter by tag"
            value={filters.tag}
            onChange={e => updateFilters({ tag: e.target.value })}
            className="text-[11px] bg-muted text-foreground px-2 py-1 rounded border border-border/50 cursor-pointer h-6"
          >
            <option value="">All tags</option>
            {allTags.map(t => <option key={t} value={t}>{t}</option>)}
          </select>

          {/* Status filter */}
          <select
            aria-label="Filter by status"
            value={filters.status}
            onChange={e => updateFilters({ status: e.target.value })}
            className="text-[11px] bg-muted text-foreground px-2 py-1 rounded border border-border/50 cursor-pointer h-6"
          >
            <option value="">All statuses</option>
            {statusOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>

          {/* Priority filter */}
          <select
            aria-label="Filter by priority"
            value={filters.priority}
            onChange={e => updateFilters({ priority: e.target.value })}
            className="text-[11px] bg-muted text-foreground px-2 py-1 rounded border border-border/50 cursor-pointer h-6"
          >
            <option value="">All priorities</option>
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
            <option value="—">Untriaged</option>
          </select>

          {/* Search */}
          <div className="flex items-center gap-1 flex-1 min-w-[120px]">
            <Search className="w-3 h-3 text-muted-foreground/60 shrink-0" />
            <input
              type="text"
              aria-label="Search ideas" placeholder="Ideas, sources, comments…"
              value={filters.search}
              onChange={e => updateFilters({ search: e.target.value })}
              className="flex-1 text-[11px] bg-transparent text-foreground outline-none placeholder:text-muted-foreground/40 min-w-0"
            />
          </div>

          {/* Clear */}
          {(filters.tag || filters.status || filters.priority || filters.search || (viewMode === 'matrix' && group)) && (
            <button
              onClick={() => { useIdeaboxStore.getState().clearFilters(); setGroup(''); }}
              className="text-[10px] text-muted-foreground/60 hover:text-foreground transition-colors"
            >
              Clear
            </button>
          )}
        </div>}

        {/* Body */}
        <div className="flex-1 overflow-auto p-4">
          {other && <p role="alert">Open workspace {other} to inspect this idea.</p>}
          {selectedIdeaId && !selectedIdea && !loading && !error &&
            <p role="alert">Idea {selectedIdeaId} is unavailable in this workspace.</p>}
          {error && (
            <div className="mb-4 px-3 py-2 rounded border border-destructive/30 bg-destructive/10">
              <p role="alert" className="text-[11px] text-destructive">{notLoadedWords('Could not load the ideas.', error)}{' '}
                <button type="button" className="underline" onClick={() => hydrate()}>Try again</button></p>
            </div>
          )}
          {unreadNote}

          {moveError && <p role="alert" className="text-xs">{moveError}</p>}
          {viewMode === 'questions' && <QuestionsView key={roadmap.workspace} workspace={roadmap.workspace} address={research} revision={ideas} onSelect={setSelectedIdea} CaptureForm={NewIdeaForm} />}
          {viewMode === 'matrix' && withQuestions && <CompareScope workspace={roadmap.workspace}
            address={{ ...research, go: (next) => { setChosenMode('matrix'); research.go(next); } }} />}
          {/* Matrix view */}
          {viewMode === 'matrix' && (
            <IdeaboxMatrixView key={roadmap?.workspace}
              all={filteredIdeas} ideas={matrix} group={group} setGroup={setGroup}
              selectedIdeaId={selectedIdeaId}
              onSelectIdea={setSelectedIdea}
              onUpdateIdea={updateIdea}
            />
          )}

          {viewMode === 'cards' && ideas.length > 0 && !filteredIdeas.length && !loading && !error && (
            <p role="status" className="text-sm text-center py-8">No ideas match. Clear the filters to see all {ideas.length} on the board.</p>
          )}
          {viewMode === 'cards' && !ideas.length && !loading && !error && (
            <div className="flex flex-col items-center justify-center py-16 text-center gap-2">
              <Lightbulb className="w-8 h-8 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">No ideas yet.</p>
              <p className="text-[11px] text-muted-foreground">
                Use <span className="font-medium">New idea</span> above, or the CLI: <span className="font-mono">compose idea "Your idea title"</span>
              </p>
            </div>
          )}

          {viewMode === 'cards' && grouped.map(({ cluster, ideas: clusterIdeas }) => (
            <div key={cluster || '__unclustered__'} className="mb-6">
              {cluster && (
                <h3 className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-3 flex items-center gap-2">
                  <span>{cluster}</span>
                  <span className="text-muted-foreground/40 normal-case tracking-normal font-normal">({clusterIdeas.length})</span>
                </h3>
              )}

              {/* Priority lanes */}
              <div className="ideas-jump" role="group" aria-label="Go to priority">
                {PRIORITY_LANES.map((lane, index) =>
                  <button key={lane.key} className={cn('border rounded', lane.border, lane.color)}
                    onClick={event => {
                      const target = event.currentTarget.parentElement.nextElementSibling.children[index];
                      target.focus({ preventScroll: true });
                      target.scrollIntoView({ inline: 'start', block: 'nearest' });
                    }}>{lane.label}</button>)}
              </div>
              <div className="ideas-lanes gap-3">
                {PRIORITY_LANES.map(lane => {
                  const laneIdeas = clusterIdeas.filter(i => i.priority === lane.key);
                  const isDragTarget = dragOverLane === lane.key && dragIdea;
                  return (
                    <div
                      key={lane.key} tabIndex={-1} role="group" aria-label={lane.label}
                      className={cn(
                        'rounded-lg border p-2 min-h-[80px] transition-colors',
                        lane.bg, lane.border,
                        isDragTarget && 'ring-1 ring-accent',
                      )}
                      onDragOver={(e) => handleDragOver(e, lane.key)}
                      onDrop={(e) => handleDrop(e, lane.key)}
                    >
                      <div className="flex items-center gap-1.5 mb-2">
                        <span className={cn('text-[10px] font-semibold uppercase tracking-wider', lane.color)}>
                          {lane.label}
                        </span>
                        <span className="text-[9px] text-muted-foreground/50">({laneIdeas.length})</span>
                      </div>
                      <div className="space-y-1.5">
                        {laneIdeas.map(idea => (
                          <IdeaCard
                            key={idea.id}
                            idea={idea}
                            match={matchedField(idea, filters.search)}
                            selected={selectedIdeaId === idea.id}
                            onClick={setSelectedIdea}
                            onDragStart={handleDragStart}
                            onDragEnd={handleDragEnd}
                          />
                        ))}
                        {laneIdeas.length === 0 && (
                          <p className="text-[10px] text-muted-foreground/30 text-center py-2">
                            Drop here
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {viewMode === 'cards' && [
            ['ideas-promoted', 'Promoted, no priority', promoted, true],
            ['ideas-deferred', 'Deferred', aside, !!(filters.status || filters.search)],
          ].map(([testId, label, list, open]) => list.length > 0 && (
            <details key={testId + open} data-testid={testId} open={open || undefined} className="mb-4">
              <summary className="cursor-pointer text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-2">
                {label} ({list.length})
              </summary>
              <div className="space-y-1.5">
                {list.map(idea => (
                  <IdeaCard key={idea.id} idea={idea} match={matchedField(idea, filters.search)}
                    selected={selectedIdeaId === idea.id} onClick={setSelectedIdea} />
                ))}
              </div>
            </details>
          ))}

          {/* Graveyard — cards mode only */}
          {viewMode === 'cards' && (
            <GraveyardSection killed={killed} onResurrect={resurrectIdea} onSelect={setSelectedIdea} />
          )}
        </div>
      </div>

      {/* Detail panel */}
      {selectedIdea && (
        <IdeaDetailPanel key={JSON.stringify([roadmap?.workspace, selectedIdea.id])} workspace={roadmap?.workspace}
          idea={selectedIdea}
          onSelect={setSelectedIdea}
          onClose={() => setSelectedIdea(null)}
          onPromote={(idea) => setPromoteIdea(idea)}
          onKill={killIdea}
          onSetPriority={setPriority}
          onAddDiscussion={addDiscussion}
          onQuestion={(question) => { setSelectedIdea(null); research.go({ question }); }}
        />
      )}

      {/* Promote dialog */}
      {promoteIdea && (
        <IdeaboxPromoteDialog
          idea={promoteIdea}
          onClose={() => setPromoteIdea(null)}
        />
      )}
    </div>
  );
}
