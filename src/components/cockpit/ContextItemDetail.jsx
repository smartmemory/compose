/**
 * ContextItemDetail — renders item detail with tabbed sections inside the cockpit ContextPanel.
 *
 * Pulls all data from useVisionStore() so App.jsx doesn't need to thread the entire store.
 * COMP-UX-1b: Added DetailTabs with Overview/Pipeline/Sessions/Errors/Files sections.
 *
 * Props:
 *   itemId   {string}  the vision item ID to display
 *   onSelect {fn}      called when user navigates to a related item (updates contextSelection)
 *   onClose  {fn}      called to clear contextSelection
 *   onOpenFile {fn}    called when user clicks a file (lands on Library > Wiki)
 *   focusedFeature {string?} the focused feature code (COMP-AUDIT-17)
 *   onFocusFeature {fn?}     called with the item when Focus is clicked
 *   wikiWorkspace {string?}  the wiki's served workspace (COMP-SUBAPP-CONTEXT-1; not the Compose workspace)
 *   availability {{stratum,cadence,wiki}?} each yes|no|unknown; `no` shows "<source> not connected" and skips the read
 *   sourceClients {{stratum,cadence,wiki}?} injectable data clients (tests)
 *   external {{item, items, connections}?} COMP-PROJECT-GRAPH-DOC-PANEL-1 r2: a project graph item that is not in the
 *            bound workspace's store. It shows read-only (ItemDetailPanel `readOnly`), Overview only (the other tabs and
 *            the sources read the bound workspace by feature code), with no Focus and no View in Graph/Tree.
 *   doc      {object?} the item's design doc from a project graph double-click ({loading}|{error}|{text,path}, plus
 *            `requestedAt`); adds a Doc tab, which opens on each new request
 */
import React, { useState, useMemo, useEffect } from 'react';
import { useVisionStore } from '../vision/useVisionStore.js';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import ItemDetailPanel from '../vision/ItemDetailPanel.jsx';
import ChallengeModal from '../vision/ChallengeModal.jsx';
import DetailTabs from './DetailTabs.jsx';
import ContextPipelineDots from '../vision/ContextPipelineDots.jsx';
import ContextSessionsTable from '../vision/ContextSessionsTable.jsx';
import ContextErrorLog from '../vision/ContextErrorLog.jsx';
import useFeatureSessions from '../vision/useFeatureSessions.js';
import { featureErrors as errorsOfFeature } from '../../lib/sessionErrors.js';
import ContextFilesTab from '../vision/ContextFilesTab.jsx';
import RecallTab from './RecallTab.jsx';
import useRecallEnabled from './useRecallEnabled.js';
import { DETAIL_TABS } from './contextPanelState.js';
import { itemFeatureCode } from './focusedFeature.js';
import ContextSources from './ContextSources.jsx';
import ContextDocTab from './ContextDocTab.jsx';

const DOC_TAB = { id: 'doc', label: 'Doc' };

export default function ContextItemDetail({ itemId, onSelect, onClose, onOpenFile, onViewInGraph, onViewInTree, focusedFeature, onFocusFeature, wikiWorkspace, availability, sourceClients, external = null, doc = null, budgetRequest = null, onBudgetBack }) {
  const {
    items, connections, gates, updateItem, deleteItem,
    createConnection, deleteConnection, resolveGate,
    activeBuild, otherBuilds, buildHistory, agentErrors,
  } = useVisionStore(useShallow(s => ({
    items: s.items, connections: s.connections, gates: s.gates,
    updateItem: s.updateItem, deleteItem: s.deleteItem,
    createConnection: s.createConnection, deleteConnection: s.deleteConnection,
    resolveGate: s.resolveGate, activeBuild: s.activeBuild, otherBuilds: s.otherBuilds, buildHistory: s.buildHistory,
    agentErrors: s.agentErrors,
  })));

  const readOnly = !!external;
  const item = external ? external.item : (items.find(i => i.id === itemId) || null);
  const shownItems = external ? external.items : items;
  const shownConnections = external ? external.connections : connections;
  const [activeDetailTab, setActiveDetailTab] = useState('overview');
  const [challengeOpen, setChallengeOpen] = useState(false);

  // Resolve canonical feature code — lifecycle is the authoritative source
  const featureCode = item?.lifecycle?.featureCode || item?.featureCode || item?.feature_code || '';
  // A10 F6: the errors stored with the feature's sessions count too, not only those that arrived in this window.
  const storedSessions = useFeatureSessions(readOnly ? '' : featureCode, activeDetailTab === 'errors');
  const featureErrors = useMemo(
    () => errorsOfFeature({ featureCode, live: agentErrors, sessions: storedSessions.sessions ?? [], items }),
    [agentErrors, featureCode, storedSessions.sessions, items],
  );

  // COMP-SMARTMEMORY-RECALL: Recall tab is gated on a workspace-keyed
  // memoized `enabled` probe AND a resolvable feature code (non-feature
  // items never grow a Recall tab).
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? workspace?.root ?? null;
  const recallEnabled = useRecallEnabled(workspaceId);
  const showRecall = recallEnabled === true && !!featureCode;
  const hasDoc = !!doc;
  const visibleTabs = useMemo(() => {
    const base = readOnly ? DETAIL_TABS.filter(t => t.id === 'overview')
      : (showRecall ? DETAIL_TABS : DETAIL_TABS.filter(t => t.id !== 'recall'));
    return hasDoc ? [base[0], DOC_TAB, ...base.slice(1)] : base;
  }, [showRecall, readOnly, hasDoc]);
  // A new doc request (each double-click) opens the Doc tab; a plain click carries no doc and so drops the tab.
  const docRequest = doc?.requestedAt ?? null;
  useEffect(() => {
    if (docRequest != null) setActiveDetailTab('doc');
  }, [docRequest]);
  // A warning about the budget leads to the Overview, where the budget stands.
  const budgetAsked = budgetRequest?.requestedAt ?? null;
  useEffect(() => {
    if (budgetAsked != null) setActiveDetailTab('overview');
  }, [budgetAsked]);
  // Active-tab reset rule: whenever the visible-tab set is computed and the
  // active tab is not in it, reset to overview — derived at render so a
  // hidden tab never renders its body for even one frame, and persisted into
  // state so it survives further re-renders.
  const effectiveTab = visibleTabs.some(t => t.id === activeDetailTab) ? activeDetailTab : 'overview';
  useEffect(() => {
    if (effectiveTab !== activeDetailTab) setActiveDetailTab('overview');
  }, [effectiveTab, activeDetailTab]);

  if (!item) {
    return (
      <div className="p-3 text-[11px] text-muted-foreground italic">
        Item not found.
      </div>
    );
  }

  // COMP-AUDIT-17: Focus sets the feature every filter and status display follows. Only items with a code get it.
  const focusCode = itemFeatureCode(item);
  const isFocused = !!focusCode && focusCode === focusedFeature;

  return (
    <div className="h-full flex flex-col">
      {!readOnly && focusCode && onFocusFeature && (
        <div className="flex items-center justify-end px-3 py-1 shrink-0" style={{ borderBottom: '1px solid hsl(var(--border))' }}>
          <button
            data-testid="focus-feature"
            disabled={isFocused}
            onClick={() => onFocusFeature(item)}
            title="Filter project views to this feature (clear it with the × on the Feature chip)"
            className="text-[11px] px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-60 disabled:cursor-default"
          >
            {isFocused ? `Focused: ${focusCode}` : `Focus ${focusCode}`}
          </button>
        </div>
      )}
      <DetailTabs
        activeTab={effectiveTab}
        tabs={visibleTabs}
        onTabChange={setActiveDetailTab}
        errorCount={featureErrors.length}
        errorsUnread={!!storedSessions.error}
      />
      <div className="flex-1 min-h-0 overflow-auto">
        {effectiveTab === 'overview' && (
          <>
            {readOnly ? (
              <ItemDetailPanel
                item={item}
                items={shownItems}
                connections={shownConnections}
                gates={[]}
                onSelect={onSelect}
                onClose={onClose}
                readOnly
              />
            ) : (
            <>
            <ItemDetailPanel
              key={item.id}
              item={item}
              items={items}
              connections={connections}
              gates={gates}
              onUpdate={(id, data, was) => updateItem(id, data, was)}
              onDelete={deleteItem}
              onCreateConnection={createConnection}
              onDeleteConnection={deleteConnection}
              onSelect={onSelect}
              onClose={onClose}
              onPressureTest={() => setChallengeOpen(true)}
              onResolveGate={resolveGate}
              onOpenFile={onOpenFile}
              budgetRequest={budgetRequest}
              onBudgetBack={onBudgetBack}
            />
            <ContextSources featureCode={featureCode} item={item} availability={availability} wikiWorkspace={wikiWorkspace} clients={sourceClients} builds={{ activeBuild, otherBuilds, buildHistory }} />
            {challengeOpen && (
              <ChallengeModal
                item={item}
                items={items}
                connections={connections}
                onUpdate={updateItem}
                onClose={() => setChallengeOpen(false)}
              />
            )}
            </>
            )}
            {/* COMP-UX-1e: View in Graph / View in Tree navigation links */}
            {!readOnly && (
            <div
              className="flex items-center gap-3 px-4 py-2 mt-1"
              style={{ borderTop: '1px solid hsl(var(--border))' }}
            >
              {onViewInGraph && (
                <button
                  onClick={() => onViewInGraph(itemId)}
                  className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <span style={{ fontSize: 10 }}>{'\u2191'}</span> View in Graph
                </button>
              )}
              {onViewInTree && (
                <button
                  onClick={() => onViewInTree(itemId)}
                  className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <span style={{ fontSize: 10 }}>{'\u2193'}</span> View in Tree
                </button>
              )}
            </div>
            )}
          </>
        )}
        {effectiveTab === 'doc' && <ContextDocTab doc={doc} />}
        {effectiveTab === 'pipeline' && (
          <ContextPipelineDots item={item} activeBuild={activeBuild} />
        )}
        {effectiveTab === 'sessions' && (
          <ContextSessionsTable featureCode={featureCode} />
        )}
        {effectiveTab === 'errors' && (
          <ContextErrorLog featureCode={featureCode} errors={agentErrors} items={items} stored={storedSessions} />
        )}
        {effectiveTab === 'files' && (
          <ContextFilesTab key={JSON.stringify([workspaceId, featureCode])} featureCode={featureCode} onOpenFile={onOpenFile} />
        )}
        {effectiveTab === 'recall' && (
          <RecallTab featureCode={featureCode} workspaceId={workspaceId} />
        )}
      </div>
    </div>
  );
}
