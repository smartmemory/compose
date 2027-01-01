import React, { useEffect, useMemo, useRef, useState } from 'react';
import { scrollBehavior } from '../../lib/motion.js';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { gateLabel } from './constants.js';
import { itemTitle } from '../../../lib/item-record.js';
import { gateClosure, isPastGate, isPendingGate } from '../../../lib/gate-state.js';
import { gateItemFinder } from '../roadmap/reader/decisionPaths.js';

/**
 * Review > Approvals (`?view=gates`): every decided approval of the project, the ones linked to no feature included. Reading
 * only: a waiting approval is decided in the alerts drawer (GateControls.jsx), which this page opens and never repeats.
 */

const APPROVED = { word: 'Approved', tone: 'text-success border-success/30' };
const REVISED = { word: 'Revised', tone: 'text-amber-400 border-amber-400/30' };
const KILLED = { word: 'Killed', tone: 'text-destructive border-destructive/30' };
const OUTCOMES = { approved: APPROVED, approve: APPROVED, revised: REVISED, revise: REVISED, killed: KILLED, kill: KILLED };
const DECIDED = { word: 'Decided', tone: 'text-muted-foreground' };
const lastTime = gate => Date.parse(gate.resolvedAt || gate.createdAt) || 0;
const DECIDED_BY = { system: 'Decided by a rule', agent: 'Decided by an agent' };

function relativeTime(isoString) {
  const mins = Math.floor((Date.now() - new Date(isoString).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function DecidedRow({ gate, item, gone }) {
  const inactive = gateClosure(gate);
  const outcome = inactive ? { ...DECIDED, word: inactive } : OUTCOMES[gate.outcome] ?? DECIDED;
  const when = gate.resolvedAt || gate.createdAt;
  const about = gate.deletedItem ? (gate.deletedItem.title || 'Item') + ' (deleted)' : item ? itemTitle(item) : gone ? 'A feature no longer on the board' : 'Not linked to a feature';
  return (
    <>
      <div className="flex items-center gap-2">
        <span className={cn('flex-1 text-sm truncate', item ? 'text-foreground' : 'text-muted-foreground')}>{about}</span>
        <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 h-4', outcome.tone)}>{outcome.word}</Badge>
        {Number.isFinite(Date.parse(when)) && <time
          dateTime={when}
          title={new Date(when).toLocaleString()}
          className="text-[10px] text-muted-foreground tabular-nums shrink-0"
        >
          {!gate.resolvedAt && 'Opened '}{relativeTime(when)}
        </time>}
      </div>
      <p className="text-[10px] text-muted-foreground mt-0.5">
        {gateLabel(gate)}{!inactive && DECIDED_BY[gate.resolvedBy] ? ` · ${DECIDED_BY[gate.resolvedBy]}` : ''}
      </p>
      {gate.deletedItem && item && <p className="text-[10px] text-muted-foreground mt-0.5 break-words">Same design reused for {itemTitle(item)}</p>}
      {gate.comment && <p className="text-[10px] text-muted-foreground mt-0.5 italic break-words">{gate.comment}</p>}
    </>
  );
}

export default function GateView({ gates, items, backLabel, onBack, onOpenWaiting, focusedGateId, onFocusHandled }) {
  const { waiting, decided } = useMemo(() => ({
    waiting: gates.filter(isPendingGate).length,
    decided: gates.filter(isPastGate).sort((a, b) => lastTime(b) - lastTime(a)),
  }), [gates]);
  const itemOf = useMemo(() => gateItemFinder(items), [items]);
  const held = useMemo(() => new Set(items.map((i) => i.id)), [items]);

  // A jump to one decided approval scrolls to its row and marks it briefly, then reports back so App clears the request.
  const rowRefs = useRef(new Map());
  const [marked, setMarked] = useState(null);
  useEffect(() => {
    const el = focusedGateId && rowRefs.current.get(focusedGateId);
    if (!el) return; // not in the list (yet): wait for the next update
    el.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
    setMarked(focusedGateId);
    onFocusHandled?.();
  }, [focusedGateId, decided, onFocusHandled]);
  useEffect(() => {
    if (!marked) return undefined;
    const timer = setTimeout(() => setMarked(null), 1600);
    return () => clearTimeout(timer);
  }, [marked]);

  return (
    <section className="flex-1 min-h-0 overflow-auto" data-testid="approvals-history" aria-label="Decided approvals">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b border-border">
        <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={onBack}>Back to {backLabel}</Button>
        <h2 className="text-xs font-medium text-foreground">{decided.some(gateClosure) ? 'Approval history' : 'Decided approvals'}</h2>
        <span className="text-[10px] text-muted-foreground">{decided.length}</span>
      </div>
      {waiting > 0 && (
        <p className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground border-b border-border">
          {waiting === 1 ? '1 approval is waiting' : `${waiting} approvals are waiting`} for a decision.
          <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={onOpenWaiting}>Open waiting approvals</Button>
        </p>
      )}
      {decided.length === 0 && (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">No approval has been decided in this project yet.</p>
      )}
      <ul>
        {decided.map((gate) => (
          <li
            key={gate.id}
            ref={(el) => { if (el) rowRefs.current.set(gate.id, el); else rowRefs.current.delete(gate.id); }}
            data-testid="decided-approval"
            data-highlighted={marked === gate.id ? 'true' : undefined}
            className={cn('px-3 py-2 transition-colors', marked === gate.id && 'bg-accent/10 ring-1 ring-accent rounded')}
          >
            <DecidedRow gate={gate} item={itemOf(gate)} gone={Boolean(gate.itemId) && !held.has(gate.itemId)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
