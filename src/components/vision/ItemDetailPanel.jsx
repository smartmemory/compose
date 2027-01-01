import { gateClosure, isPendingGate } from '../../../lib/gate-state.js';
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { runVisionMutation } from './shared/visionMutation.js';
import { fieldsOf, refusedForChange } from '../../lib/itemEdit.js';
import { DescriptionLabel, ItemDescriptionEditor } from './ItemDescriptionEditor.jsx';
import ItemGroupEditor from './ItemGroupEditor.jsx';
import { X, Link2, Pencil, Trash2, ChevronRight, ChevronDown, Search, Zap, Play } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { TYPE_COLORS, STATUS_COLORS, PHASES, PHASE_LABELS, STATUSES, CONFIDENCE_LABELS, LIFECYCLE_PHASE_LABELS, LIFECYCLE_PHASE_ARTIFACTS, gateLabel } from './constants.js';
import ConnectionGraph from './ConnectionGraph.jsx';
import ConfidenceBar from './shared/ConfidenceBar.jsx';
import CompletionBadge from './shared/CompletionBadge.jsx';
import EvidenceChip from './shared/EvidenceChip.jsx';
import BranchComparePanel from './BranchComparePanel.jsx';
import BudgetPanel from './BudgetPanel.jsx';
import DriftRibbon from './DriftRibbon.jsx';
import LifecycleHistory, { useCurrentVersion } from './LifecycleHistory.jsx';
import StartBuildPopover from './StartBuildPopover.jsx';
import EntityLink, { canOpenFile, LinkedText, noTargetReason } from '../shared/EntityLink.jsx';
import GateChange from '../shared/GateChange.jsx';
import RecordDiscussions from '../shared/RecordDiscussions.jsx';
import { useNavigation } from '../../lib/navigation.jsx';
import { useVisionStore } from './useVisionStore.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { useConfirm } from '@/components/ui/DialogProvider.jsx';
import MarkdownViewer from './shared/MarkdownViewer.jsx';
import useFeatureSessions from './useFeatureSessions.js';
import { useShownGateScope, captureGateRef, refusalNow, decisionOpts } from './shared/gateDecision.js';
import { gateCommentSlot, pendingGateDrafts, readDraft, saveDraft as saveComment } from '../../lib/formDraft.js';
import { codeBeside, itemCode, itemPriority, itemTitle, NOT_HERE_KEPT, notHereWords } from '../../../lib/item-record.js';
import { versionWords } from '../../../lib/work-version-words.js';
import { shownStatus } from '../../../lib/shown-status.js';
import { itemStatusWord, statusWord } from '../../lib/statusWord.js';
import { notLoadedWords } from '../../lib/sourceWords.js';
import { gatesOfItem } from '../roadmap/reader/decisionPaths.js';
// COMP-PROJECT-GRAPH-DOC-PANEL-1 r2: a description is markdown. Its links are relative to the item's own repo, so they
// show as styled text with the target on hover instead of navigating the cockpit to a path it cannot serve.
const DESC_MD = { a: ({ href, children }) => <span className="text-accent" title={href}>{children}</span> };
export function DescriptionMarkdown({ text }) {
  return <MarkdownViewer content={text} className="prose prose-invert prose-xs max-w-none text-xs text-muted-foreground [&_h1]:text-xs [&_h2]:text-xs [&_h3]:text-xs [&_h1]:my-1 [&_h2]:my-1 [&_h3]:my-1 [&_p]:my-1 [&_ul]:my-1" components={DESC_MD} />;
}

function ConfidenceControl({ level, onChange }) {
  const colors = ['hsl(var(--muted-foreground))', 'hsl(var(--destructive))', 'hsl(var(--accent))', 'hsl(var(--success))', 'hsl(var(--success))'];
  const color = colors[level] || colors[0];

  return (
    <button
      onClick={() => onChange((level + 1) % 5)}
      className="flex items-center gap-2 px-2 py-1 rounded-md bg-muted hover:bg-muted/80 transition-colors"
      title="Click to cycle confidence"
    >
      <span className="text-xs text-muted-foreground">{CONFIDENCE_LABELS[level]}</span>
      <div className="flex items-center gap-0.5">
        {[0, 1, 2, 3].map(i => (
          <div
            key={i}
            className="rounded-full transition-all"
            style={{
              width: 6,
              height: 6,
              background: i < level ? color : 'transparent',
              border: `1.5px solid ${i < level ? color : 'hsl(var(--border))'}`,
            }}
          />
        ))}
      </div>
    </button>
  );
}

/** The item's docs (`item.files`, repo-relative paths) as links. Nothing renders for an item with none. */
export function ItemFiles({ files, onOpenFile }) {
  const list = Array.isArray(files) ? files.filter((f) => typeof f === 'string' && f) : [];
  // COMP-UI-LINKS-3: the same rule as EntityLink's file links: with no Wiki tab to open it (canNavigate says so) the file is text with the reason.
  const nav = useNavigation();
  if (list.length === 0) return null;
  return (
    <div data-testid="item-files">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">Files ({list.length})</p>
      <ul className="space-y-0.5">
        {list.map((path) => (
          <li key={path}>
            {canOpenFile(nav, path) ? (
              <button
                type="button"
                title={path}
                onClick={() => onOpenFile?.(path)}
                className="w-full text-left text-xs font-mono text-accent hover:underline truncate px-2 py-0.5 rounded hover:bg-muted/50"
              >
                {path.split('/').pop()}
              </button>
            ) : (
              <span
                title={noTargetReason({ openFile: onOpenFile }, 'file', path)}
                data-no-target=""
                className="block w-full text-xs font-mono text-muted-foreground truncate px-2 py-0.5"
              >
                {path.split('/').pop()}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A pending gate's artifact (`design.md`, ...) by name; with the feature code and `onOpenFile` it opens that doc
 *  (`docs/features/<CODE>/<artifact>`) as ItemFiles does (COMP-WIKI-GRAPH-DOC-LINKS-1). */
export function GateArtifact({ name, featureCode, onOpenFile }) {
  const nav = useNavigation();
  if (!name) return null;
  if (!featureCode || !onOpenFile) return <span className="font-mono">{name}</span>;
  const path = `docs/features/${featureCode}/${name}`;
  if (!canOpenFile(nav, path)) return <span className="font-mono text-muted-foreground" title={noTargetReason({ openFile: onOpenFile }, 'file', path)} data-no-target="">{name}</span>;
  return (
    <button type="button" title={path} onClick={() => onOpenFile(path)} data-testid="gate-artifact-link" className="font-mono text-accent hover:underline">
      {name}
    </button>
  );
}

function RelatedItems({ item, connections, items, onSelect, onDeleteConnection }) {
  const itemMap = new Map(items.map(i => [i.id, i]));
  const related = [];

  for (const conn of connections) {
    if (conn.type === 'contradicts') continue; // shown in Pressure Test modal
    if (conn.fromId === item.id) {
      const target = itemMap.get(conn.toId);
      if (target) related.push({ item: target, type: conn.type, direction: 'outgoing', connId: conn.id });
    }
    if (conn.toId === item.id) {
      const source = itemMap.get(conn.fromId);
      if (source) related.push({ item: source, type: conn.type, direction: 'incoming', connId: conn.id });
    }
  }

  if (related.length === 0) return null;

  // Group by connection type
  const groups = {};
  for (const r of related) {
    const key = `${r.type}-${r.direction}`;
    if (!groups[key]) groups[key] = { type: r.type, direction: r.direction, items: [] };
    groups[key].items.push({ item: r.item, connId: r.connId });
  }

  return (
    <div className="space-y-2">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Connections</p>
      {Object.values(groups).map(group => (
        <div key={`${group.type}-${group.direction}`}>
          <p className="text-[10px] text-muted-foreground mb-1">
            {group.direction === 'incoming' ? `${group.type} from` : `${group.type} to`}
          </p>
          <div className="space-y-0.5">
            {group.items.map(({ item: relItem, connId }) => (
              <div
                key={connId}
                className="flex w-full items-center gap-2 px-2 py-1 rounded text-left hover:bg-muted/50 transition-colors group/conn"
              >
                <button
                  onClick={() => onSelect(relItem.id)}
                  className="flex flex-1 items-center gap-2 min-w-0"
                >
                  <div
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: STATUS_COLORS[relItem.status] || STATUS_COLORS.planned }}
                  />
                  <span className="text-xs text-foreground truncate">{itemTitle(relItem)}</span>
                  <span className="text-[10px] ml-auto shrink-0" style={{ color: TYPE_COLORS[relItem.type] }}>
                    {relItem.type}
                  </span>
                </button>
                {onDeleteConnection && (
                  <button
                    onClick={() => runVisionMutation('Remove connection', () => onDeleteConnection(connId))}
                    className="opacity-0 group-hover/conn:opacity-100 p-0.5 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-all shrink-0"
                    title="Remove connection"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function formatTimestamp(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' +
    d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}


function BranchComparePanelMount({ featureCode, lineage }) {
  const selectedBranches = useVisionStore(s => s.selectedBranches);
  const setSelectedBranches = useVisionStore(s => s.setSelectedBranches);
  return (
    <BranchComparePanel
      lineage={lineage}
      selectedPair={selectedBranches?.[featureCode] || []}
      onSelectPair={(pair) => setSelectedBranches(featureCode, pair)}
    />
  );
}


function SessionHistory({ featureCode, revision }) {
  const { sessions: read, error } = useFeatureSessions(featureCode, false, revision);
  if (error) return <div role="alert" className="text-xs text-destructive">{notLoadedWords('Could not load sessions.', error, 'Close this item and open it again to try again.')}</div>;
  const sessions = (read ?? []).slice(0, 10);
  if (sessions.length === 0) return null;
  const minutes = (s) => {
    const ms = s.startedAt && s.endedAt ? new Date(s.endedAt) - new Date(s.startedAt) : NaN;
    return Number.isFinite(ms) && ms >= 0 ? `${Math.round(ms / 60000)}m` : 'time unknown';
  };

  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">
        Sessions ({sessions.length})
        {/* COMP-UI-LINKS-2 */}
        <EntityLink kind="view" id="sessions" label="Open in Sessions" className="ml-2 normal-case tracking-normal text-[10px]" />
      </div>
      <div className="space-y-2">
        {sessions.map(s => (
          <div key={s.id} className="text-xs text-muted-foreground border-l-2 border-border pl-2">
            <div className="font-medium text-foreground">
              {s.phaseAtBind?.replace(/_/g, ' ') || '—'}
              {s.phaseAtEnd && s.phaseAtEnd !== s.phaseAtBind && ` → ${s.phaseAtEnd.replace(/_/g, ' ')}`}
            </div>
            <div>{s.toolCount ?? 'unknown'} tools · {minutes(s)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A build turned down at an approval leaves its feature planned. Said beside the status, so "Not started" does not hide that build. */
function LastBuildTurnedDown({ item }) {
  const code = itemCode(item);
  const turnedDown = useVisionStore((s) => s.snapshotWorkspace != null && s.buildHistoryWorkspace === s.snapshotWorkspace
    && s.buildHistory.find((row) => row.featureCode === code)?.status === 'killed');
  if (!code || !turnedDown || item.status === 'in_progress') return null;
  return <p className="mt-1 text-[10px] text-muted-foreground" data-testid="last-build-turned-down">The last build was turned down</p>;
}

const CONNECTION_TYPES = ['informs', 'supports', 'blocks', 'contradicts'];

function ConnectPopover({ item, items, onCreateConnection, onDismiss }) {
  const [search, setSearch] = useState('');
  const [connType, setConnType] = useState('informs');
  const [connecting, setConnecting] = useState(false);

  const candidates = items.filter(i => {
    if (i.id === item.id) return false;
    if (!search) return true;
    return i.title.toLowerCase().includes(search.toLowerCase());
  }).slice(0, 8);

  const handlePick = useCallback(async (targetId) => {
    if (connecting) return;
    setConnecting(true);
    const created = await runVisionMutation('Add connection', () => onCreateConnection({ fromId: item.id, toId: targetId, type: connType }));
    setConnecting(false);
    if (created) onDismiss();
  }, [connecting, item.id, connType, onCreateConnection, onDismiss]);

  return (
    <div className="absolute bottom-full left-0 mb-1 w-64 rounded-md border border-border bg-popover shadow-lg z-50">
      <div className="p-2 space-y-2">
        <div className="flex items-center gap-1.5">
          <select
            className="text-[10px] px-1.5 py-1 rounded bg-muted text-foreground border border-border cursor-pointer"
            value={connType}
            onChange={(e) => setConnType(e.target.value)}
          >
            {CONNECTION_TYPES.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <span className="text-[10px] text-muted-foreground">to...</span>
        </div>
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <input
            className="w-full text-xs bg-muted text-foreground pl-7 pr-2 py-1.5 rounded border border-border outline-none"
            placeholder="Search items..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
        </div>
        <div className="max-h-40 overflow-auto space-y-0.5">
          {candidates.length === 0 ? (
            <p className="text-[10px] text-muted-foreground text-center py-2">No items found</p>
          ) : (
            candidates.map(c => (
              <button
                key={c.id}
                disabled={connecting}
                onClick={() => handlePick(c.id)}
                className="flex w-full items-center gap-2 px-2 py-1 rounded text-left hover:bg-muted/50 transition-colors"
              >
                <div
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: STATUS_COLORS[c.status] || STATUS_COLORS.planned }}
                />
                <span className="text-xs text-foreground truncate">{c.title}</span>
                <span className="text-[10px] ml-auto shrink-0" style={{ color: TYPE_COLORS[c.type] }}>
                  {c.type}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// Fix r3 (delta 2 H1): Revise and Kill capture the shown gate's scoped reference when their form OPENS, Approve when it is
// clicked; a submit after a project switch is refused with the message shown and the typed reason kept (gateDecision.js).
export function GateBannerActions({ gate, onResolveGate }) {
  const shown = useShownGateScope();
  const [expanded, setExpanded] = useState(null); // 'revise' | 'kill' | null
  const [comment, setComment] = useState('');
  const [openedRef, setOpenedRef] = useState(null);
  const [refusal, setRefusal] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const submit = async (outcome, reason, ref) => {
    if (submitting || (outcome !== 'approved' && !reason.trim())) return;
    const refused = refusalNow(ref) || (ref?.gateId !== gate.id && 'The approval changed. Open it again before submitting.');
    if (refused) { setRefusal(refused); return; } // the form and its reason stay
    setRefusal(null);
    setSubmitting(true);
    const clearSent = pendingGateDrafts(ref.workspaceId, ref.gateId);
    const resolved = await runVisionMutation('Resolve gate', () => onResolveGate(gate.id, outcome, reason, decisionOpts(ref)));
    setSubmitting(false);
    if (resolved) {
      clearSent();
      setExpanded(null);
      setComment('');
    }
  };
  const openForm = (mode) => {
    const ref = captureGateRef(shown, gate.id);
    setExpanded(expanded === mode ? null : mode);
    setComment(expanded === mode ? '' : readDraft(gateCommentSlot(ref?.workspaceId, gate.id, mode)) ?? '');
    setRefusal(null);
    setOpenedRef(ref);
  };
  const handleRevise = () => submit('revised', comment, openedRef);
  const handleKill = () => submit('killed', comment, openedRef);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline" size="sm"
          className="h-6 text-[10px] gap-1 text-success border-success/30 hover:bg-success/10"
          disabled={submitting}
          onClick={() => submit('approved', undefined, captureGateRef(shown, gate.id))}
        >
          Approve
        </Button>
        <Button
          variant="outline" size="sm"
          className={cn(
            'h-6 text-[10px] gap-1 text-amber-400 border-amber-400/30 hover:bg-amber-400/10',
            expanded === 'revise' && 'bg-amber-400/10',
          )}
          disabled={submitting}
          onClick={() => openForm('revise')}
        >
          Revise
        </Button>
        <Button
          variant="outline" size="sm"
          className={cn(
            'h-6 text-[10px] gap-1 text-destructive border-destructive/30 hover:bg-destructive/10',
            expanded === 'kill' && 'bg-destructive/10',
          )}
          disabled={submitting}
          onClick={() => openForm('kill')}
        >
          Kill
        </Button>
      </div>
      {expanded && (
        <div className="flex items-center gap-1.5">
          <input
            className="flex-1 text-xs bg-muted text-foreground px-2 py-1 rounded border border-border outline-none"
            placeholder={expanded === 'revise' ? 'What should change? (required)' : 'Kill reason (required)...'}
            disabled={submitting}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
              saveComment(gateCommentSlot(openedRef?.workspaceId, openedRef?.gateId, expanded), e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (expanded === 'revise') handleRevise();
                else handleKill();
              }
              if (e.key === 'Escape') setExpanded(null);
            }}
            autoFocus
          />
          <Button
            variant="outline" size="sm"
            className="h-6 text-[10px]"
            disabled={submitting || !comment.trim()}
            onClick={expanded === 'revise' ? handleRevise : handleKill}
          >
            {expanded === 'revise' ? 'Submit' : 'Confirm Kill'}
          </Button>
        </div>
      )}
      {refusal && <p role="alert" className="text-[10px] text-destructive" data-testid="gate-banner-refusal">{refusal}</p>}
    </div>
  );
}

/** The code, the priority and the version the work stands at, under the title. Nothing recorded reads "unknown". */
function ItemRecord({ item, readOnly, now }) {
  if (!itemCode(item)) return null;
  const line = readOnly ? null : now === null ? 'version is being read' : now.failed ? 'version could not be read' : versionWords(now.version);
  return (
    <p className="mt-0.5 text-[11px] text-muted-foreground break-words" data-testid="item-detail-record">
      {[codeBeside(item), `priority ${itemPriority(item) ?? 'unknown'}`, line].filter(Boolean).join(' · ')}
    </p>
  );
}

/**
 * readOnly (COMP-PROJECT-GRAPH-DOC-PANEL-1 r2): an item from a project graph that is not in the bound workspace's store.
 * Nothing can be edited, connected, started, killed or deleted, and nothing is read from the bound workspace by the
 * item's feature code (drift, branch compare, evidence, completion, sessions would describe another repo's feature).
 */
export default function ItemDetailPanel({ item, items, connections, gates, onUpdate, onDelete, onCreateConnection, onDeleteConnection, onSelect, onClose, onPressureTest, onResolveGate, onOpenFile, readOnly = false, budgetRequest = null, onBudgetBack }) {
  const confirm = useConfirm(); // COMP-COCKPIT-1
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const editWas = useRef({}); // the title and the description as they were when their editor opened
  const shownId = useRef(null);
  shownId.current = item?.id;
  const checkFiles = Boolean(itemCode(item) || item?.type === 'track');
  const now = useCurrentVersion(item?.id, item?.updatedAt, readOnly || !checkFiles);
  const [connectOpen, setConnectOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);

  const saveItem = useCallback(
    (data) => runVisionMutation('Save item', () => onUpdate(item.id, data)),
    [item?.id, onUpdate],
  );

  // Save what was typed. Refused, or not sent: the editor opens again with the text, and the next save starts from the item as it is now.
  const saveDraft = useCallback(async (key, value, reopen) => {
    let answer;
    const was = editWas.current[key];
    const saved = await runVisionMutation('Save item', async () => (answer = await onUpdate(item.id, { [key]: value }, was)));
    if (saved || shownId.current !== item.id) return;
    if (refusedForChange(answer)) {
      editWas.current[key] = fieldsOf(answer.item, { [key]: value });
    }
    reopen(true);
  }, [item?.id, onUpdate]);

  const startEditTitle = useCallback(() => {
    setTitleDraft(itemTitle(item));
    editWas.current.title = fieldsOf(item, { title: null });
    setEditingTitle(true);
  }, [item]);

  const commitTitle = useCallback(() => {
    if (titleDraft.trim() && titleDraft !== itemTitle(item)) {
      saveDraft('title', titleDraft.trim(), setEditingTitle);
    }
    setEditingTitle(false);
  }, [titleDraft, item, saveDraft]);

  const startEditDesc = useCallback(() => {
    setDescDraft(item.description || '');
    editWas.current.description = fieldsOf(item, { description: null });
    setEditingDesc(true);
  }, [item]);

  const commitDesc = useCallback((reviewedDescription) => {
    if (reviewedDescription !== undefined) editWas.current.description.reviewedDescription = reviewedDescription;
    if (reviewedDescription !== undefined || descDraft !== (item.description || '')) {
      saveDraft('description', descDraft, setEditingDesc);
    }
    setEditingDesc(false);
  }, [descDraft, item?.description, saveDraft]);

  const challengeCount = useMemo(() => {
    if (!item) return 0;
    let count = 0;
    for (const conn of connections) {
      if (conn.type === 'contradicts' && (conn.fromId === item.id || conn.toId === item.id)) count++;
    }
    return count;
  }, [item?.id, connections]);

  if (!item) return null;

  const typeColor = TYPE_COLORS[item.type] || TYPE_COLORS.task;

  return (
    <div className="w-full bg-card flex flex-col h-full">
      {/* Header */}
      <div className="p-3 pb-2 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {/* Type + Phase badges */}
          <div className="flex items-center gap-1.5 mb-1.5">
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4" style={{ color: typeColor, borderColor: typeColor }}>
              {item.type}
            </Badge>
            {item.phase && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">
                {PHASE_LABELS[item.phase] || item.phase}
              </Badge>
            )}
          </div>

          {/* Title */}
          {editingTitle ? (
            <input
              className="w-full text-sm font-semibold bg-muted text-foreground px-1.5 py-0.5 rounded border border-ring outline-none"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') setEditingTitle(false);
              }}
              autoFocus
            />
          ) : (
            <h3
              className="text-sm font-semibold text-foreground cursor-pointer hover:text-accent transition-colors"
              onDoubleClick={readOnly ? undefined : startEditTitle}
              title={readOnly ? undefined : 'Double-click to edit'}
              data-testid="item-detail-title"
            >
              {itemTitle(item)}
            </h3>
          )}
          <ItemRecord item={item} readOnly={readOnly} now={now} />
          {item.notHere && <p className="mt-1 text-xs text-foreground break-words" role="status" data-testid="item-not-here">{notHereWords(itemCode(item))} {NOT_HERE_KEPT}</p>}
        </div>
        <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label="Close" onClick={() => onClose?.()}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <Separator />

      {/* Scrollable body */}
      <ScrollArea className="flex-1">
        <div className="p-3 space-y-4">
          {/* COMP-OBS-DRIFT: per-feature drift alert ribbon (region ⑥) — FIRST child */}
          {!readOnly && <DriftRibbon item={item} />}

          {/* COMP-OBS-BRANCH: per-feature branch compare panel (region ⑤) */}
          {!readOnly && item.lifecycle?.featureCode && (
            <BranchComparePanelMount featureCode={item.lifecycle.featureCode} lineage={item.lifecycle.lifecycle_ext?.branch_lineage} />
          )}

          {readOnly ? (
            <div className="flex items-end gap-3 flex-wrap" data-testid="item-detail-readonly">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">Status</p>
                <p className="text-xs text-foreground" data-testid="item-detail-status">{itemStatusWord(item.status)}</p>
              </div>
              {item.module && (
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">Module</p>
                  <p className="text-xs text-foreground">{item.module}</p>
                </div>
              )}
              <p className="text-[10px] text-muted-foreground">Read-only: this item lives in another workspace</p>
            </div>
          ) : (
          <>
          {/* Status + Confidence row (COMP-AUDIT-18: labelled so the three models read apart) */}
          <div className="flex items-end gap-3 flex-wrap">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1" data-testid="status-label">Status</p>
              <div className="flex items-center gap-1.5">
                <select
                  className="text-xs px-2 py-1 rounded-md bg-muted text-foreground border border-border cursor-pointer"
                  value={item.status || 'planned'}
                  onChange={(e) => saveItem({ status: e.target.value })}
                  title="The status of this item, here and in the roadmap"
                  aria-label="Status"
                >
                  {STATUSES.map(s => (
                    <option key={s} value={s}>{itemStatusWord(s)}</option>
                  ))}
                </select>
                {/* COMP-DOGFOOD-EVIDENCE-GATE-1: the receipt behind this state, or "no receipt" */}
                <EvidenceChip featureCode={item.lifecycle?.featureCode} status={item.status} />
              </div>
              {/* The Roadmap shows the status of the record; the list there names the one of the item the same way. */}
              {now?.recordStatus && statusWord(shownStatus(now.recordStatus, item.status)) !== itemStatusWord(item.status) && (
                <p className="mt-1 text-[10px] text-muted-foreground" data-testid="status-in-roadmap">The roadmap says {statusWord(now.recordStatus)}</p>
              )}
              <LastBuildTurnedDown item={item} />
            </div>

            <div>
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1" data-testid="confidence-label">Your confidence</p>
              <ConfidenceControl
                level={item.confidence || 0}
                onChange={(c) => saveItem({ confidence: c })}
              />
            </div>
          </div>

          {/* COMP-UI-5: ConfidenceBar — read-only visual display (4-bar with color + label) */}
          <ConfidenceBar level={item.confidence || 0} />

          {/* PARITY-5: recorded-completion vs status divergence badge */}
          <CompletionBadge featureCode={item.lifecycle?.featureCode} status={item.status} revision={item.updatedAt} />
          </>
          )}

          {/* Phase: read-only when `compose build` owns it (lifecycle.currentPhase), else the legacy selector */}
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">Phase</p>
            {readOnly && !item.lifecycle?.currentPhase ? (
              <p className="text-xs text-foreground">{item.phase ? (PHASE_LABELS[item.phase] || item.phase) : 'No phase'}</p>
            ) : item.lifecycle?.currentPhase ? (
              <p className="text-xs text-foreground" data-testid="phase-readonly">
                {LIFECYCLE_PHASE_LABELS[item.lifecycle.currentPhase] ?? item.lifecycle.currentPhase}
                <span className="ml-2 text-[10px] text-muted-foreground">set by compose build</span>
              </p>
            ) : (
              <select
                className="text-xs px-2 py-1 rounded-md bg-muted text-foreground border border-border cursor-pointer w-full"
                value={item.phase || ''}
                onChange={(e) => saveItem({ phase: e.target.value || null })}
              >
                <option value="">No phase</option>
                {PHASES.map(p => (
                  <option key={p} value={p}>{PHASE_LABELS[p]}</option>
                ))}
              </select>
            )}
          </div>

          {/* Group — free-text, persists to feature.json on save */}
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">Group</p>
            {readOnly ? <p className="text-xs text-foreground">{item.group || '(none)'}</p> : (
              <ItemGroupEditor key={item.id} item={item} onUpdate={onUpdate} />
            )}
          </div>

          {/* Description */}
          <div>
            <DescriptionLabel item={item} />
            {editingDesc ? (
              <ItemDescriptionEditor item={item} value={descDraft} change={setDescDraft}
                commit={commitDesc} cancel={() => setEditingDesc(false)} />
            ) : (
              <div
                className={cn(
                  'text-xs leading-relaxed rounded px-2 py-1.5 transition-colors',
                  !readOnly && 'cursor-pointer hover:bg-muted/50',
                  item.description ? 'text-muted-foreground' : 'text-muted-foreground/50 italic'
                )}
                onClick={readOnly ? undefined : startEditDesc}
                data-testid="item-detail-description"
              >
                {item.description
                  ? <DescriptionMarkdown text={item.description} />
                  : (readOnly ? 'No description' : 'Click to add description...')}
              </div>
            )}
          </div>

          {/* COMP-ROADMAP-DOC-LINKS-1: the item's docs; a click opens that doc in the wiki pane */}
          <ItemFiles files={item.files} onOpenFile={onOpenFile} />
          {itemCode(item) && Array.isArray(item.files) && !item.files.length && <p className="text-xs text-muted-foreground" data-testid="no-document">No document is linked to this feature.</p>}

          {/* Related items */}
          <RelatedItems
            item={item}
            connections={connections}
            items={items}
            onSelect={onSelect}
            onDeleteConnection={onDeleteConnection}
          />

          {/* Connection sub-graph */}
          <ConnectionGraph
            item={item}
            items={items}
            connections={connections}
            onSelect={onSelect}
          />

          {/* The budget of the feature: spend, limit and calls without a price, and apart from them rounds and time */}
          {!readOnly && item.lifecycle?.featureCode && (
            <BudgetPanel featureCode={item.lifecycle.featureCode} request={budgetRequest} onBack={onBudgetBack} />
          )}

          {/* Session history for lifecycle-bound items */}
          {!readOnly && item.lifecycle?.featureCode && (
            <SessionHistory featureCode={item.lifecycle.featureCode} revision={item.updatedAt} />
          )}

          {/* Lifecycle section — shows context even without gates */}
          {(item.lifecycle || gatesOfItem(item, items, gates).length > 0) && (() => {
            const lc = item.lifecycle;
            const itemGates = gatesOfItem(item, items, gates);
            const pending = itemGates.filter(isPendingGate);
            const resolved = itemGates.filter(g => !isPendingGate(g));
            return (
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">Lifecycle</p>
                <div className="space-y-1.5">
                  {/* Current phase + feature code */}
                  {lc && (
                    <div className="flex items-center gap-2 px-2 py-1 rounded bg-muted/30">
                      <span className="text-[10px] text-muted-foreground">Phase:</span>
                      <span className="text-[10px] text-foreground font-medium">
                        {LIFECYCLE_PHASE_LABELS[lc.currentPhase] ?? lc.currentPhase}
                      </span>
                      {lc.featureCode && (
                        <span className="text-[10px] text-muted-foreground ml-auto font-mono">{lc.featureCode}</span>
                      )}
                    </div>
                  )}
                  <LifecycleHistory item={item} readOnly={readOnly} />
                  {/* Pending gates */}
                  {pending.map(gate => {
                    const assessment = gate.artifactAssessment;
                    const artifactName = LIFECYCLE_PHASE_ARTIFACTS[gate.fromPhase];
                    return (
                      <div key={gate.id} className="rounded bg-amber-400/10 border border-amber-400/20 px-2 py-1.5">
                        <p className="text-[10px] text-amber-400 font-medium mb-1">
                          Pending:{' '}
                          <EntityLink
                            kind="gate"
                            id={gate.id}
                            label={gateLabel(gate)}
                            className="text-[10px]"
                          />
                        </p>
                        {assessment && assessment.exists && (
                          <p className="text-[10px] text-muted-foreground mb-1">
                            <GateArtifact name={artifactName} featureCode={lc?.featureCode} onOpenFile={onOpenFile} />
                            {artifactName && ': '}
                            {Math.round(assessment.completeness * 100)}% complete
                            {' · '}{assessment.wordCount} words
                            {assessment.sections?.missing?.length > 0 && (
                              <span className="text-amber-400"> (missing: {assessment.sections.missing.join(', ')})</span>
                            )}
                            {!assessment.meetsMinWordCount && (
                              <span className="text-amber-400"> (below min word count)</span>
                            )}
                          </p>
                        )}
                        {assessment && !assessment.exists && (
                          <p className="text-[10px] text-muted-foreground mb-1">
                            {artifactName ?? 'Artifact'} not found
                          </p>
                        )}
                        <GateChange gate={gate} />
                        {onResolveGate && <GateBannerActions gate={gate} onResolveGate={onResolveGate} />}
                      </div>
                    );
                  })}
                  {/* Resolved gates */}
                  {resolved.map(gate => {
                    const closed = gateClosure(gate);
                    const outcomeColors = { approved: 'text-success', revised: 'text-amber-400', killed: 'text-destructive' };
                    return (
                      <div key={gate.id} className="flex flex-wrap items-center gap-2 px-2 py-1 rounded bg-muted/30">
                        <span className="text-[10px] text-muted-foreground">
                          {gateLabel(gate)}
                        </span>
                        <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 h-4 ml-auto', !closed && outcomeColors[gate.outcome])}>
                          {closed ?? gate.outcome}
                        </Badge>
                        {gate.artifact && <div className="w-full"><GateChange gate={gate} closed /></div>}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Evidence: Stratum ensure violations (T3-8 blocker evidence) */}
          {item.evidence?.stratumViolations?.length > 0 && (
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wider text-destructive mb-1.5">
                Blocked — Ensure Violations
                {item.evidence.violatedAt && (
                  <span className="ml-2 font-normal normal-case text-muted-foreground">{formatTimestamp(item.evidence.violatedAt)}</span>
                )}
              </p>
              <div className="space-y-0.5">
                {item.evidence.stratumViolations.map((msg, i) => (
                  <div key={i} className="flex items-start gap-2 px-2 py-1 rounded bg-destructive/10">
                    <div className="w-1.5 h-1.5 rounded-full shrink-0 mt-1" style={{ background: 'hsl(var(--destructive))' }} />
                    <span className="text-[10px] text-destructive leading-relaxed"><LinkedText text={msg} /></span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Evidence: Stratum audit trace (T3-9) */}
          {item.evidence?.stratumTrace && (
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">
                Stratum Trace
                {item.evidence.tracedAt && (
                  <span className="ml-2 font-normal normal-case">{formatTimestamp(item.evidence.tracedAt)}</span>
                )}
              </p>
              <div className="space-y-0.5">
                {(item.evidence.stratumTrace.trace || []).map((step) => (
                  <div key={step.step_id} className="flex items-center gap-2 px-2 py-1 rounded bg-muted/30">
                    <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: 'hsl(var(--success))' }} />
                    {/* COMP-UI-LINKS-2: the step opens in the Stratum room when the item knows its flow (run id); else text with the reason */}
                    <span className="text-[10px] font-mono text-foreground truncate flex-1">
                      {item.stratumFlowId
                        ? <EntityLink kind="step" id={`${item.stratumFlowId}#${step.step_id}`} label={step.step_id} />
                        : <span title="No target: this item records no Stratum flow id">{step.step_id}</span>}
                    </span>
                    {step.attempts > 1 && (
                      <span className="text-[10px] text-amber-400 shrink-0">{step.attempts}x</span>
                    )}
                    {step.duration_ms != null && (
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {step.duration_ms < 1000 ? `${step.duration_ms}ms` : `${(step.duration_ms / 1000).toFixed(1)}s`}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!readOnly && <RecordDiscussions kind="item" id={item.id} revision={item.updatedAt} />}

          {/* Timestamps */}
          <div className="space-y-0.5">
            <p className="text-[10px] text-muted-foreground">
              Created {formatTimestamp(item.createdAt)}
            </p>
            <p className="text-[10px] text-muted-foreground">
              Updated {formatTimestamp(item.updatedAt)}
            </p>
          </div>

          {/* An item that Compose already follows: say how its build is started in the terminal (A07-X12) */}
          {!readOnly && !item.notHere && item.lifecycle?.featureCode && item.type !== 'question' && !['complete', 'killed', 'superseded', 'parked'].includes(item.status) && (
            <p className="text-[10px] text-muted-foreground" data-testid="item-start-terminal">
              It can also be started or continued in the terminal: /compose {item.type === 'bug' ? 'fix' : 'build'} {item.lifecycle.featureCode}
            </p>
          )}

          {/* Actions (none on a read-only item) */}
          {!readOnly && (
          <div className="flex items-center gap-1.5 flex-wrap" data-testid="item-detail-actions">
            {!item.notHere && (!item.lifecycle || item.lifecycle.featureCode) && !['complete', 'killed', 'superseded', 'parked'].includes(item.status) && item.type !== 'question' && (
              <div className="relative">
                <Button
                  variant="outline"
                  size="sm"
                  className={cn('h-7 text-xs gap-1', startOpen && 'bg-accent/10 border-accent')}
                  onClick={() => setStartOpen(!startOpen)}
                  data-testid="item-start-build"
                  title="Start the build/bug-fix lifecycle for this item"
                >
                  <Play className="h-3 w-3" /> Start
                </Button>
                {startOpen && (
                  <StartBuildPopover item={item} onClose={() => setStartOpen(false)} />
                )}
              </div>
            )}
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                className={cn('h-7 text-xs gap-1', connectOpen && 'bg-accent/10 border-accent')}
                onClick={() => setConnectOpen(!connectOpen)}
              >
                <Link2 className="h-3 w-3" /> Connect
              </Button>
              {connectOpen && (
                <ConnectPopover
                  item={item}
                  items={items}
                  onCreateConnection={onCreateConnection}
                  onDismiss={() => setConnectOpen(false)}
                />
              )}
            </div>
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={startEditTitle}>
              <Pencil className="h-3 w-3" /> Rename
            </Button>
            {item.type !== 'question' && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={() => onPressureTest(item.id)}
                title="Challenge this item's assumptions"
              >
                <Zap className="h-3 w-3" /> Pressure Test
                {challengeCount > 0 && (
                  <span className="ml-0.5 text-[10px] px-1 py-0 rounded-full bg-amber-500/20 text-amber-400">{challengeCount}</span>
                )}
              </Button>
            )}
            {item.status !== 'killed' && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 text-destructive border-destructive/30 hover:bg-destructive/10"
                onClick={async () => {
                  if (item.lifecycle) {
                    // Use lifecycle kill path to properly update phase state and resolve pending gates
                    try {
                      const res = await wsFetch(`/api/vision/items/${item.id}/lifecycle/kill`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ reason: 'Killed via UI' }),
                      });
                      if (!res.ok) {
                        const data = await res.json().catch(() => ({}));
                        console.error('[vision] Lifecycle kill failed:', data.error);
                        notify(data.code === 'KILL_BESIDE_BUILD' ? data.error : `Kill failed: ${data.error || res.status}`, 'error');
                      }
                    } catch (err) {
                      console.error('[vision] Lifecycle kill failed:', err.message);
                      notify(`Kill failed: ${err.message}`, 'error');
                    }
                  } else {
                    saveItem({ status: 'killed' });
                  }
                }}
              >
                <Trash2 className="h-3 w-3" /> Kill
              </Button>
            )}
            {onDelete && !item.notHere && (now?.keptByFiles ? (
              <span className="text-xs text-muted-foreground">Kept by project files. {item.status !== 'killed' && 'Use Kill to set this item aside.'}</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={checkFiles && (!now || now.failed)}
                className="h-7 text-xs gap-1 text-destructive border-destructive/30 hover:bg-destructive/10"
                onClick={async () => {
                  if (await confirm({
                    title: 'Delete from the tracker?',
                    body: `This will permanently remove "${itemTitle(item)}" and its links. Items kept by project files cannot be deleted.`,
                    destructive: true,
                  })) {
                    const deleted = await runVisionMutation('Delete item', () => onDelete(item.id));
                    if (deleted) onClose?.(item.id);
                  }
                }}
                title="Delete this item from the tracker"
              >
                <Trash2 className="h-3 w-3" /> Delete
              </Button>
            ))}
          </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
