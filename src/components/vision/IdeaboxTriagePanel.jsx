/**
 * IdeaboxTriagePanel — modal-style triage flow for untriaged ideas.
 *
 * Shows untriaged ideas one at a time.
 * Actions: P0 / P1 / P2 / Promote / Kill / Skip
 * Progress: "5 of 12 untriaged ideas"
 * Summary on completion: "Triaged 8 ideas: 2 P0, 3 P1, 3 P2"
 *
 * Similar ideas (v1): match by tag overlap with other ideas in the same session.
 */

import React, { useState, useMemo, useEffect } from 'react';
import IdeaboxPromoteDialog from './IdeaboxPromoteDialog.jsx';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.jsx';
import { Lightbulb, SkipForward } from 'lucide-react';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { useIdeaboxStore } from './useIdeaboxStore.js';
import { ideasUnread } from './ideaMetrics.js';

import { readTriage, saveTriage, startTriage, recordDecision } from './triageSession.js';
import { ideaHref } from './ideaLinks.js';
import TriageResults from './TriageResults.jsx';

export default function IdeaboxTriagePanel({ workspace, ideas }) {
  const store = useIdeaboxStore();
  const { ideas: allIdeas, loading, error } = store;
  const [saved, setSaved] = useState(() => readTriage(workspace));
  const [open, setOpen] = useState(false);
  const resume = saved.state;
  const checkpoint = state => setSaved(saveTriage(workspace, state));
  const finished = resume && resume.entries.length === resume.results.length;

  return <>
    <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1"
      disabled={loading || !!error || (!resume && !ideas.length)}
      onClick={() => {
        if (!resume) checkpoint(startTriage(workspace, ideas, allIdeas));
        setOpen(true);
      }}>
      {finished ? 'Triage results' : resume
        ? `Resume triage (${resume.results.length + 1} of ${resume.entries.length})`
        : ideasUnread(store) ? 'Triage' : `Triage (${ideas.length})`}
    </Button>
    {!open && saved.warning && <span role="alert" className="text-xs">{saved.warning}</span>}
    {open && resume && <Review state={resume} warning={saved.warning} checkpoint={checkpoint}
      onClose={() => setOpen(false)} finish={() => { checkpoint(null); setOpen(false); }} />}
  </>;
}

function Review({ state, warning, checkpoint, onClose, finish }) {
  const { setPriority, killIdea, ideas, killed, hydrate, loading, error } = useIdeaboxStore();
  const records = useMemo(() => new Map([...ideas, ...killed].map(i => [i.id, i])), [ideas, killed]);
  const { entries: queue, results, pending } = state;
  const currentIndex = results.length;
  const row = queue[currentIndex];
  const done = !row;
  const currentIdea = records.get(row?.id);
  const available = currentIdea && currentIdea.status !== 'KILLED' && !currentIdea.setAside && !currentIdea.promotedTo &&
    !currentIdea.status?.startsWith('PROMOTED');
  const changed = row && currentIdea?.revision !== row.revision;
  const similarIdeas = (row?.related ?? []).map(id => records.get(id) ?? { id, title: 'Unavailable' });
  const [killReason, setKillReason] = useState('');
  const [showKillInput, setShowKillInput] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [processing, setProcessing] = useState(false);
  const [ending, setEnding] = useState(false);
  const [promoting, setPromoting] = useState(null);
  const paused = pending || !available || changed || error;
  const busy = processing || loading;

  function advance(decision) {
    checkpoint(recordDecision(state, row.id, decision));
    setShowKillInput(false);
    setKillReason('');
    setSaveError('');
  }

  function acceptLatest() {
    const entries = queue.slice();
    entries[currentIndex] = { ...row, revision: currentIdea.revision };
    checkpoint({ ...state, pending: null, entries });
    setShowKillInput(false);
    setSaveError('');
  }

  async function failed(err, refreshed = false) {
    setPromoting(null);
    setShowKillInput(false);
    setSaveError(err.message);
    if (!refreshed) await hydrate();
  }

  async function decide(decision) {
    if (busy || paused || !row) return;
    if (decision === 'skip') return advance(decision);
    setProcessing(true);
    checkpoint({ ...state, pending: decision });
    try {
      if (decision === 'kill') await killIdea(currentIdea, killReason);
      else await setPriority(currentIdea, decision);
      advance(decision);
    } catch (err) {
      await failed(err, decision === 'kill' || err.status === 409);
    } finally {
      setProcessing(false);
    }
  }

  useEffect(() => {
    if (promoting || ending || done || busy || paused || showKillInput) return;
    function handler(e) {
      if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
          e.target.closest?.('input,textarea,select,[contenteditable]')) return;
      if (['0', '1', '2'].includes(e.key)) decide('P' + e.key);
      if (e.key === 's' || e.key === 'ArrowRight') decide('skip');
      // The reason box takes focus as it opens: without this the key that opened it is typed into it.
      if (e.key === 'k') { e.preventDefault(); setShowKillInput(true); }
    }
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  return (
    <Dialog open onOpenChange={open => { if (!open && !processing && !promoting) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-auto [overflow-wrap:anywhere]" aria-describedby={undefined}
        onEscapeKeyDown={event => {
          if (ending) {
            event.preventDefault();
            setEnding(false);
          } else if (showKillInput) {
            event.preventDefault();
            setShowKillInput(false);
          }
        }}>
        {/* Header */}
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
          <DialogTitle className="text-sm font-semibold text-foreground">Triage</DialogTitle>
          {!done && (
            <span className="text-[11px] text-muted-foreground ml-1">
              {currentIndex + 1} of {queue.length} in this review
            </span>
          )}
          <div className="flex-1" />
        </div>

        {/* Progress bar */}
        {!done && (
          <div className="h-1 bg-muted">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${Math.round((currentIndex / queue.length) * 100)}%` }}
            />
          </div>
        )}

        {/* Body */}
        <div className="flex-1 p-4">
          {warning && <p role="alert" className="text-xs">{warning}</p>}
          {!done && !ending && <div className="flex flex-wrap items-center gap-2 justify-between mb-3 text-xs">
            <span className="text-muted-foreground">Close to pause. Resume in this tab.</span>
            <button className="underline" disabled={busy} onClick={() => setEnding(true)}>End review</button>
          </div>}
          {ending && <div className="space-y-3">
            <TriageResults state={state} records={records} />
            <p className="text-xs">Ending clears this tab’s queue and summary. Saved changes stay in Ideas.
              {pending && ' The current save is unconfirmed. Check the board before trying again.'}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setEnding(false)}>Continue review</Button>
              <Button size="sm" onClick={finish}>End and clear review</Button>
            </div>
          </div>}
          {!done && !ending && paused && !processing && !promoting && (
            <section className="text-xs mb-3 space-y-2">
              <p role="alert">
                {saveError || error || (pending ? 'Save unconfirmed. Check the current record.' : 'This idea changed.')}
                {' '}{row.id} · {currentIdea ? currentIdea.status + ' · Current priority · ' + currentIdea.priority : 'Unavailable'}
                {currentIdea?.promotedTo && ' · ' + currentIdea.promotedTo}
                {pending && ' · Requested · ' + (pending === 'kill' ? 'Kill' : pending === 'promote' ? 'Promote' : pending)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={hydrate}>Refresh</Button>
                {available && !error && <Button size="sm" disabled={busy} onClick={acceptLatest}>Review current version</Button>}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => advance('review')}>Leave for review</Button>
              </div>
            </section>
          )}
          {ending ? null : done ? (
            <TriageResults state={state} records={records} finish={finish} complete />
          ) : currentIdea ? (
            <div className="space-y-4">
              {/* Idea card */}
              <div className="rounded-lg border border-border bg-muted/30 p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 font-mono">
                    {currentIdea.id}
                  </Badge>
                  {currentIdea.cluster && (
                    <span className="text-[10px] text-muted-foreground/60">{currentIdea.cluster}</span>
                  )}
                </div>

                <h3 className="text-[14px] text-foreground font-semibold leading-snug mb-2">
                  {currentIdea.title}
                </h3>

                {currentIdea.priorityLabel && (
                  <p className="mb-2 text-xs break-words">Source priority · {currentIdea.priorityLabel}</p>
                )}
                {currentIdea.description && (
                  <p className="text-[12px] text-muted-foreground leading-relaxed mb-2">
                    {currentIdea.description}
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5 mt-2">
                  {(currentIdea.tags || []).map(tag => (
                    <span key={tag} className="text-[10px] bg-muted px-1.5 py-0.5 rounded font-mono text-muted-foreground">
                      {tag}
                    </span>
                  ))}
                </div>

                {currentIdea.source && (
                  <p className="text-xs text-muted-foreground mt-2">
                    Source · {currentIdea.source}
                  </p>
                )}
              </div>

              {currentIdea.killedReason && <p className="text-xs">Reason · {currentIdea.killedReason}</p>}
              {/* Similar ideas */}
              {similarIdeas.length > 0 && (
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                    Related by tag when review began
                  </p>
                  <div className="space-y-1">
                    {similarIdeas.map(sim => {
                      const common = sim.tags?.filter(tag => currentIdea.tags?.includes(tag));
                      return (
                        <div key={sim.id} className="text-xs px-2 py-2 rounded bg-muted/30 border border-border/40">
                          {sim.status ? <>
                            <a className="underline" href={ideaHref(state.workspace, sim.id)}>{sim.id} · {sim.title}</a>
                            <p className="mt-1 text-muted-foreground">
                              {sim.status} · {sim.priority} · {common?.length ? 'Shared tags · ' + common.join(', ') : 'Tags changed'}
                            </p>
                          </> : <span>{sim.id} · Unavailable</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Kill reason input */}
              {showKillInput && !paused && (
                <div className="space-y-2">
                  <input
                    autoFocus
                    type="text"
                    disabled={busy}
                    placeholder="Reason for killing (optional)…"
                    value={killReason}
                    onChange={e => setKillReason(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') decide('kill'); if (e.key === 'Escape') setShowKillInput(false); }}
                    className="w-full text-[12px] bg-muted text-foreground px-3 py-2 rounded border border-border outline-none focus:border-ring"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 h-7 text-[11px]"
                      onClick={() => { setShowKillInput(false); setKillReason(''); }}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 h-7 text-[11px] bg-destructive/80 hover:bg-destructive text-destructive-foreground"
                      onClick={() => decide('kill')}
                      disabled={busy}
                    >
                      Confirm Kill
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground text-center py-8">The original idea is unavailable.</p>
          )}
        </div>

        {!done && !ending && results.length > 0 && <details className="px-4 text-xs">
          <summary className="cursor-pointer py-2">Decisions ({results.length})</summary>
          <TriageResults state={state} records={records} />
        </details>}
        {/* Actions */}
        {!done && !ending && !paused && !showKillInput && (
          <div className="px-4 pb-4 space-y-2">
            {/* Priority row */}
            <div className="grid grid-cols-3 gap-2">
              <Button
                size="sm"
                className="h-9 text-[12px] bg-red-500/80 hover:bg-red-500 text-white border-0"
                onClick={() => decide('P0')}
                disabled={busy}
                title="Press 0"
              >
                P0 <kbd className="ml-1 text-[9px] opacity-60 font-mono">0</kbd>
              </Button>
              <Button
                size="sm"
                className="h-9 text-[12px] bg-amber-500/80 hover:bg-amber-500 text-white border-0"
                onClick={() => decide('P1')}
                disabled={busy}
                title="Press 1"
              >
                P1 <kbd className="ml-1 text-[9px] opacity-60 font-mono">1</kbd>
              </Button>
              <Button
                size="sm"
                className="h-9 text-[12px] bg-blue-500/80 hover:bg-blue-500 text-white border-0"
                onClick={() => decide('P2')}
                disabled={busy}
                title="Press 2"
              >
                P2 <kbd className="ml-1 text-[9px] opacity-60 font-mono">2</kbd>
              </Button>
            </div>

            {/* Secondary actions */}
            <div className="grid grid-cols-3 gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-9 text-xs text-emerald-400 border-emerald-400/30 hover:bg-emerald-400/10"
                onClick={() => setPromoting(currentIdea)}
                disabled={busy}
              >
                Promote
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-9 text-xs text-destructive border-destructive/30 hover:bg-destructive/10"
                disabled={busy} onClick={() => setShowKillInput(true)}
                title="Press k"
              >
                Kill <kbd className="ml-1 text-[9px] opacity-60 font-mono">k</kbd>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-9 text-xs text-muted-foreground gap-1"
                disabled={busy} onClick={() => decide('skip')}
                title="Press s or →"
              >
                <SkipForward className="w-3 h-3" />
                Skip <kbd className="ml-1 text-[9px] opacity-60 font-mono">s</kbd>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
      {promoting && <IdeaboxPromoteDialog idea={promoting}
        onClose={() => setPromoting(null)}
        onSaving={() => checkpoint({ ...state, pending: 'promote' })}
        onSaved={() => advance('promote')}
        onUnconfirmed={failed}
      />}
    </Dialog>
  );
}
