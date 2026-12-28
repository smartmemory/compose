import React, { useState, useCallback, useContext, useMemo, useEffect, useRef } from 'react';
import { X, Zap, Loader2, Check, XCircle, MessageSquare, Send } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { withComposeToken } from '@/lib/compose-api.js';
import { Button } from '@/components/ui/button.jsx';
import { PHASES, TYPE_COLORS } from './constants.js';
import { VisionChangesContext } from './VisionChangesContext.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { agentServerUrl } from '../../lib/agentServer.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { itemCode, itemRevision, itemTitle } from '../../../lib/item-record.js';

/** Whether a question still fits the item it was made for. `made`: the wording it was made for, `now`: the one of today. */
function madeFor(made, now) {
  if (!now || made === now) return null;
  return made ? 'Made for an earlier version of this item. The item has changed since.' : 'Not recorded which version of this item it was made for.';
}

export function ChallengeRow({ item, onUpdate, made, now }) {
  const { newIds, changedIds } = useContext(VisionChangesContext);
  const animClass = newIds.has(item.id) ? 'vision-entering' : changedIds.has(item.id) ? 'vision-updated' : '';

  const [resolving, setResolving] = useState(false);
  const [resolveText, setResolveText] = useState('');
  const [saving, setSaving] = useState(false);

  const isResolved = item.status === 'complete' || item.status === 'killed';

  // Parse resolution note from description (after "---\nResolution:")
  const { baseDesc, resolution } = useMemo(() => {
    if (!item.description) return { baseDesc: '', resolution: '' };
    const marker = '\n\n---\nResolution:';
    const idx = item.description.indexOf(marker);
    if (idx === -1) return { baseDesc: item.description, resolution: '' };
    return {
      baseDesc: item.description.slice(0, idx).trim(),
      resolution: item.description.slice(idx + marker.length).trim(),
    };
  }, [item.description]);

  const handleDiscuss = useCallback(async () => {
    const desc = item.description || itemTitle(item);
    const text = `Be brief. Summarize, give your recommendation, refine the decision wording based on the resolution if needed: ${desc}\n`;
    try {
      // COMP-COCKPIT-11: post to the live agent-server message route. The old
      // /api/terminal/inject route died with terminal-server.js; /api/agent/message
      // (body { prompt }) is its modern equivalent — it resumes the session and
      // sends the prompt to the agent. (COMP-COCKPIT-2: hostname-portable URL.)
      const res = await wsFetch(agentServerUrl('/api/agent/message'), {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prompt: text, featureCode: itemCode(item) ?? undefined }),
      });
      if (!res.ok) {
        notify(`Could not send to terminal (${res.status})`, 'error');
        return;
      }
      const xtermTextarea = document.querySelector('.xterm-helper-textarea');
      if (xtermTextarea) xtermTextarea.focus();
    } catch (err) {
      console.error('Failed to inject into terminal:', err);
      notify(`Could not send to terminal: ${err.message}`, 'error');
    }
  }, [item]);

  const handleResolve = useCallback(async () => {
    if (saving) return;
    const desc = resolveText.trim()
      ? `${item.description || ''}\n\n---\nResolution: ${resolveText.trim()}`
      : item.description;
    setSaving(true);
    const answer = await onUpdate(item.id, { status: 'complete', description: desc });
    setSaving(false);
    if (answer?.error) return; // the store said why, and the note stays
    setResolving(false);
    setResolveText('');
  }, [item.id, item.description, resolveText, onUpdate, saving]);

  const handleDismiss = useCallback(() => {
    onUpdate(item.id, { status: 'killed' });
  }, [item.id, onUpdate]);

  return (
    <div className={cn(
      'rounded-lg border p-3 space-y-2 transition-all',
      isResolved
        ? 'border-border/50 bg-muted/20 opacity-60'
        : 'border-border bg-muted/30',
      animClass,
    )}>
      {/* Question title */}
      <div className="flex items-start gap-2">
        <div
          className="w-2 h-2 rounded-full shrink-0 mt-1.5"
          style={{ background: isResolved ? 'hsl(var(--muted-foreground))' : TYPE_COLORS.question }}
        />
        <p className={cn(
          'text-sm font-medium leading-snug flex-1',
          isResolved ? 'text-muted-foreground line-through' : 'text-foreground',
        )}>
          {itemTitle(item)}
        </p>
      </div>

      {madeFor(made, now) && <p className="pl-4 text-[10px] text-amber-500">{madeFor(made, now)}</p>}

      {/* Description */}
      {baseDesc && (
        <p className="text-xs text-muted-foreground leading-relaxed pl-4">
          {baseDesc}
        </p>
      )}

      {/* Resolution note */}
      {resolution && (
        <div className={cn('ml-4 pl-3 border-l-2 border-success/40 py-1', changedIds.has(item.id) && 'resolution-sparkle')}>
          <p className="text-[10px] font-medium uppercase tracking-wider text-success mb-0.5">Resolution</p>
          <p className="text-xs text-foreground leading-relaxed">{resolution}</p>
        </div>
      )}

      {/* Resolve text box */}
      {resolving && (
        <div className="ml-4 flex items-center gap-1.5">
          <input
            className="flex-1 text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none focus:border-ring"
            placeholder="Resolution note (optional)..."
            value={resolveText}
            disabled={saving}
            onChange={(e) => setResolveText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleResolve();
              if (e.key === 'Escape') setResolving(false);
            }}
            autoFocus
          />
          <Button variant="ghost" size="icon" className="h-7 w-7 text-success" disabled={saving} onClick={handleResolve}>
            <Send className="h-3 w-3" />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" disabled={saving} onClick={() => setResolving(false)}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      )}

      {/* Actions */}
      {!isResolved && !resolving && (
        <div className="flex items-center gap-1.5 pl-4">
          <button
            onClick={handleDiscuss}
            className="text-[10px] px-2 py-0.5 rounded-md text-accent hover:bg-accent/10 flex items-center gap-1 transition-colors"
          >
            <MessageSquare className="h-2.5 w-2.5" /> Discuss
          </button>
          <button
            onClick={() => setResolving(true)}
            className="text-[10px] px-2 py-0.5 rounded-md text-success hover:bg-success/10 flex items-center gap-1 transition-colors"
          >
            <Check className="h-2.5 w-2.5" /> Resolve
          </button>
          <button
            onClick={handleDismiss}
            className="text-[10px] px-2 py-0.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex items-center gap-1 transition-colors"
          >
            <XCircle className="h-2.5 w-2.5" /> Dismiss
          </button>
        </div>
      )}

      {/* Resolved status */}
      {isResolved && (
        <div className="pl-4">
          <span className={cn(
            'text-[10px] px-1.5 py-0.5 rounded-full',
            item.status === 'complete'
              ? 'bg-success/10 text-success'
              : 'bg-muted text-muted-foreground',
          )}>
            {item.status === 'complete' ? 'Resolved' : 'Dismissed'}
          </span>
        </div>
      )}
    </div>
  );
}

export default function ChallengeModal({ item, items, connections, onUpdate, onClose }) {
  const [agentId, setAgentId] = useState(null);
  const [agentStatus, setAgentStatus] = useState(null);
  const [agentOutput, setAgentOutput] = useState('');
  const pollRef = useRef(null);
  const before = useRef(0);

  const challenges = useMemo(() => {
    const itemMap = new Map(items.map(i => [i.id, i]));
    const result = [];
    for (const conn of connections) {
      if (conn.type !== 'contradicts') continue;
      if (conn.toId === item.id) {
        const source = itemMap.get(conn.fromId);
        if (source) result.push({ question: source, made: conn.revision });
      }
      if (conn.fromId === item.id) {
        const target = itemMap.get(conn.toId);
        if (target) result.push({ question: target, made: conn.revision });
      }
    }
    result.sort((a, b) => {
      const ta = new Date(a.question.createdAt || 0).getTime();
      const tb = new Date(b.question.createdAt || 0).getTime();
      return tb - ta;
    });
    return result;
  }, [item.id, items, connections]);

  const openCount = challenges.filter(({ question: c }) => c.status !== 'complete' && c.status !== 'killed').length;
  const revision = itemRevision(item);

  useEffect(() => {
    if (!agentId || agentStatus !== 'running') return;
    pollRef.current = setInterval(async () => {
      try {
        // COMP-COCKPIT-2: relative → same-origin orchestrator API (4001).
        const res = await wsFetch(`/api/agent/${agentId}`);
        if (!res.ok && res.status !== 404) return;
        const data = res.ok ? await res.json() : { status: 'failed', stderr: 'this server does not know the agent any more' };
        if (data.status !== 'running') {
          if (data.status !== 'complete') {
            console.error('[pressure test] the agent ended:', data.status, data.exitCode, data.stderr);
            setAgentOutput('The agent stopped before it was done. Questions it had already written are below. You can run it again.');
          }
          setAgentStatus(data.status);
          clearInterval(pollRef.current);
        }
      } catch { /* tolerate transient poll failures — one-shot status is set by handleRun */ }
    }, 1500);
    return () => clearInterval(pollRef.current);
  }, [agentId, agentStatus]);

  const handleRun = useCallback(async () => {
    if (agentStatus === 'running') return;

    const desc = item.description ? `\nDescription: ${item.description}` : '';
    const prompt = [
      `Challenge the assumptions of this item and create counter-questions.`,
      ``,
      `Item: "${itemTitle(item)}" (type: ${item.type}, status: ${item.status})${desc}`,
      ``,
      `Create 2-3 challenging questions that probe weaknesses, missing considerations, or alternative approaches. For each question, run:`,
      `node "$COMPOSE_TRACK" create "<your question>" --type question --phase ${PHASES.includes(item.phase) ? item.phase : 'vision'} --description "<why this matters>" --connects-to ${item.id}:contradicts --revision ${itemRevision(item)}`,
      ``,
      `Be specific and constructive. Challenge the idea, not the person.`,
      `Only run the commands above, exactly as they are written. COMPOSE_TRACK is already set. Do not do anything else.`,
    ].join('\n');

    setAgentStatus('running');
    setAgentOutput('');
    before.current = challenges.length;

    try {
      // COMP-COCKPIT-2: relative → same-origin orchestrator API (4001).
      const res = await wsFetch('/api/agent/spawn', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prompt }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setAgentStatus('failed');
        setAgentOutput(err.error || 'Failed to spawn agent');
        notify(`Could not start challenge agent (${res.status})`, 'error');
        return;
      }
      const data = await res.json();
      setAgentId(data.agentId);
    } catch (err) {
      setAgentStatus('failed');
      setAgentOutput(err.message);
      notify(`Could not start challenge agent: ${err.message}`, 'error');
    }
  }, [item, agentStatus, challenges.length]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      <div className="relative w-full max-w-lg max-h-[80vh] flex flex-col rounded-xl border border-border bg-card shadow-2xl mx-4">
        {/* Header */}
        <div className="flex items-start gap-3 p-4 pb-3 border-b border-border shrink-0">
          <Zap className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-foreground">Pressure Test</h2>
            <p className="text-xs text-muted-foreground truncate mt-0.5">{itemTitle(item)}</p>
          </div>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 space-y-3">
          {agentStatus === 'running' && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent/10 border border-accent/20">
              <Loader2 className="h-3.5 w-3.5 text-accent animate-spin" />
              <span className="text-xs text-accent">Generating challenges...</span>
            </div>
          )}

          {agentStatus === 'complete' && challenges.length <= before.current && (
            <p role="status" className="text-xs text-muted-foreground">The agent is done and wrote no new question. You can run it again.</p>
          )}

          {(agentStatus === 'failed' || agentStatus === 'killed') && (
            <div className="px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/20">
              <span className="text-xs text-destructive">Failed: {agentOutput}</span>
            </div>
          )}

          {challenges.length === 0 && !agentStatus ? (
            <div className="text-center py-8">
              <p className="text-sm text-muted-foreground">No challenges yet.</p>
              <p className="text-xs text-muted-foreground mt-1">Run a pressure test to generate counter-questions.</p>
            </div>
          ) : (
            challenges.map(({ question, made }) => (
              <ChallengeRow key={question.id} item={question} onUpdate={onUpdate} made={made} now={revision} />
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-4 pt-3 border-t border-border shrink-0">
          <span className="text-[10px] text-muted-foreground">
            {openCount > 0
              ? `${openCount} open / ${challenges.length} total`
              : challenges.length > 0
                ? `${challenges.length} resolved`
                : 'No challenges'
            }
          </span>
          <Button
            size="sm"
            className={cn('h-8 text-xs gap-1.5', agentStatus === 'running' && 'opacity-50 pointer-events-none')}
            onClick={handleRun}
          >
            <Zap className="h-3.5 w-3.5" />
            {agentStatus === 'running' ? 'Generating...' : 'Run Pressure Test'}
          </Button>
        </div>
      </div>
    </div>
  );
}
