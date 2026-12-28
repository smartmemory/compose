/**
 * VisionTracker — standalone vision surface used by PopoutView for `vision://` popout windows.
 * Main app uses CockpitView in App.jsx instead. This file exists only for PopoutView compatibility.
 */
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';

import { VisionChangesContext } from './VisionChangesContext.js';
import { useVisionStore } from './useVisionStore.js';
import AttentionQueueSidebar from './AttentionQueueSidebar.jsx';
import TreeView from './TreeView.jsx';
import GraphView from './GraphView.jsx';
import GateToast from './GateToast.jsx';

import ChallengeModal from './ChallengeModal.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import PipelineView from './PipelineView.jsx';
import SessionsView from './SessionsView.jsx';
import CommandPalette      from './shared/CommandPalette.jsx';
import ItemFormDialog      from './shared/ItemFormDialog.jsx';
import SettingsModal       from './shared/SettingsModal.jsx';
import NotificationBar from '../cockpit/NotificationBar.jsx';
import GateNotificationBar from './shared/GateNotificationBar.jsx';
import DecisionTimelineStrip from './DecisionTimelineStrip.jsx';
import StatusBand from './StatusBand.jsx';
import { wsFetch } from '../../lib/wsFetch.js';
import { updateWindowSelection } from '../WindowHistory.jsx';
import { popoutView } from './popoutViews.js';
import useKeptFilter from '../../lib/useKeptFilter.js';

export default function VisionTracker({ workspaceId, projectName, onContextSelect, sidebarOpen = true, onToggleSidebar }) {
  const {
    items, connections, connected, recentChanges, snapshotWorkspace,
    createItem, updateItem, deleteItem, createConnection, deleteConnection,
    agentActivity, agentErrors, sessionState, registerSnapshotProvider,
    gates, gateEvent, resolveGate,
    settings, updateSettings, resetSettings, saveSettingsDraft, applySettingsDraft, discardSettingsDraft,
    activeBuild,
    refreshBuilds,
    pipelineDraft,
    sessions,
    // Global phase filter (managed by the store — affects all views)
    selectedPhase, setSelectedPhase,
    // COMP-OBS-TIMELINE
    decisionEvents,
    // COMP-OBS-STATUS
    statusSnapshots, setStatusSnapshot,
  } = useVisionStore();

  const initial = useMemo(() => new URLSearchParams(location.search), []);
  const viewKey = 'vision-activeView:' + workspaceId;
  const itemKey = 'vision-selectedItemId:' + workspaceId;
  const explicitView = initial.get('view');
  const [selectedItemId, setSelectedItemId] = useState(() => initial.has('item')
    ? initial.get('item') : explicitView ? null : sessionStorage.getItem(itemKey) || null);
  // The item this window was opened for. Only its absence is worth a sentence, and only from this project's own records.
  const [openedFor] = useState(selectedItemId);
  const itemMissing = !!openedFor && selectedItemId === openedFor && connected && snapshotWorkspace === workspaceId
    && !items.some(i => i.id === openedFor);
  const hadSessionView = useRef(!!explicitView || !!sessionStorage.getItem(viewKey));
  const [activeView, setActiveView] = useState(() => popoutView(explicitView || sessionStorage.getItem(viewKey)));
  useEffect(() => {
    if (workspaceId) updateWindowSelection({ view: activeView, item: selectedItemId, workspace:workspaceId });
  }, [workspaceId, activeView, selectedItemId]);
  const [sessionsPane, setSessionsPane] = useState('sessions');
  const [focusedSessionId, setFocusedSessionId] = useState(null);
  useEffect(() => {
    if (activeView !== 'sessions' || sessionsPane !== 'sessions') setFocusedSessionId(null);
  }, [activeView, sessionsPane]);
  // selectedPhase is now global in useVisionStore — persisted there automatically
  const [searchQuery, setSearchQuery] = useKeptFilter(['item window', 'search']);
  const [challengeItemId, setChallengeItemId] = useState(null);
  // COMP-UI-5: interaction component state
  const [paletteOpen,  setPaletteOpen]  = useState(false);
  const [createOpen,   setCreateOpen]   = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Persist local UI state to sessionStorage
  useEffect(() => { sessionStorage.setItem(viewKey, activeView); }, [activeView, viewKey]);
  useEffect(() => {
    if (selectedItemId) sessionStorage.setItem(itemKey, selectedItemId);
    else sessionStorage.removeItem(itemKey);
  }, [selectedItemId, itemKey]);

  // Apply settings defaultView on first WS connect (only on fresh sessions)
  const defaultViewApplied = useRef(false);
  useEffect(() => {
    if (settings?.ui?.defaultView && !defaultViewApplied.current && !hadSessionView.current) {
      setActiveView(popoutView(settings.ui.defaultView));
      defaultViewApplied.current = true;
    }
  }, [settings]);


  // COMP-UI-5: Global keyboard shortcuts (Cmd+K, Cmd+N, comma)
  useEffect(() => {
    const isInputFocused = () =>
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setPaletteOpen(v => !v); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); setCreateOpen(true); }
      if (e.key === ',' && !e.metaKey && !e.ctrlKey && !isInputFocused()) { setSettingsOpen(true); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Filter items by phase + search
  const filteredItems = useMemo(() => {
    let result = items;
    if (selectedPhase) result = result.filter(i => i.phase === selectedPhase);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(i =>
        i.title.toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q)
      );
    }
    return result;
  }, [items, selectedPhase, searchQuery]);

  const phaseFilteredItems = useMemo(() => {
    if (!selectedPhase) return items;
    return items.filter(i => i.phase === selectedPhase);
  }, [items, selectedPhase]);

  // Filter connections to match filtered items
  const filteredConnections = useMemo(() => {
    if (!selectedPhase && !searchQuery) return connections;
    const ids = new Set(filteredItems.map(i => i.id));
    return connections.filter(c => ids.has(c.fromId) && ids.has(c.toId));
  }, [connections, filteredItems, selectedPhase, searchQuery]);
  const wholeMap = useMemo(() => ({ items, connections }), [items, connections]);

  // Register snapshot provider so the store can capture UI state on demand
  useEffect(() => {
    registerSnapshotProvider(() => ({
      activeView,
      selectedPhase,
      searchQuery,
      selectedItemId,
      totalItems: items.length,
      filteredCount: filteredItems.length,
      connected,
    }));
  }, [registerSnapshotProvider, activeView, selectedPhase, searchQuery, selectedItemId, items.length, filteredItems.length, connected]);

  const handleSelect = useCallback((id) => {
    setSelectedItemId(id);
    if (onContextSelect) {
      onContextSelect({ type: 'item', id });
    }
  }, [onContextSelect]);

  const handleUpdate = useCallback((id, data, was) => updateItem(id, data, was), [updateItem]);

  const handleCreate = useCallback(async () => {
    const phase = selectedPhase || 'vision';
    const result = await createItem({
      type: 'task',
      title: 'New item',
      description: '',
      status: 'planned',
      confidence: 0,
      phase,
    });
    if (result && result.id) {
      setSelectedItemId(result.id);
    }
  }, [createItem, selectedPhase]);

  const handleDelete = useCallback(async (id) => {
    const result = await deleteItem(id);
    if (result?.error) return;
    if (selectedItemId === id) {
      setSelectedItemId(null);
      if (onContextSelect) onContextSelect(null);
    }
  }, [deleteItem, selectedItemId, onContextSelect]);

  // Open gate's parent item in context panel (preserves current view)
  const handleOpenGate = useCallback((gateId) => {
    const gate = gates.find(g => g.id === gateId);
    if (!gate) return;
    setSelectedItemId(gate.itemId);
    if (onContextSelect) {
      onContextSelect({ type: 'item', id: gate.itemId });
    }
  }, [gates, onContextSelect]);

  const handleCreateConnection = useCallback(async (data) => {
    return createConnection(data);
  }, [createConnection]);

  const handleDeleteConnection = useCallback(async (id) => {
    return deleteConnection(id);
  }, [deleteConnection]);

  const handleRefreshBuild = refreshBuilds;

  const handleSelectStep = useCallback((stepId, target) => {
    if (onContextSelect) {
      onContextSelect(stepId ? { type: 'step', id: stepId, target } : null);
    }
  }, [onContextSelect]);

  // Derive currentFeatureCode from the selected item's lifecycle, if any
  const currentFeatureCode = useMemo(() => {
    if (!selectedItemId) return null;
    const item = items.find(i => i.id === selectedItemId);
    return item?.lifecycle?.featureCode || null;
  }, [selectedItemId, items]);

  // COMP-OBS-STATUS: hydrate status snapshot on feature selection change
  // Only fetches if the snapshot is absent for this featureCode.
  useEffect(() => {
    if (!currentFeatureCode) return;
    if (statusSnapshots && statusSnapshots[currentFeatureCode]) return;
    wsFetch(`/api/lifecycle/status?featureCode=${encodeURIComponent(currentFeatureCode)}`)
      .then(r => r.json())
      .then(data => {
        if (data.snapshot && setStatusSnapshot) {
          setStatusSnapshot(currentFeatureCode, data.snapshot);
        }
      })
      .catch(() => {}); // non-fatal — WS push will fill in shortly
  }, [currentFeatureCode]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <VisionChangesContext.Provider value={recentChanges}>
    <div className="h-full flex flex-col bg-background" data-snapshot-root>
      {/* COMP-OBS-STATUS: Status band — sticky top: 0, 32px, full-width (region ①) */}
      <StatusBand
        featureCode={currentFeatureCode}
        snapshot={currentFeatureCode ? (statusSnapshots?.[currentFeatureCode] ?? null) : null}
      />
      {/* COMP-OBS-TIMELINE: Decision timeline strip — sticky top: 32px, 72px, full-width (region ②) */}
      {currentFeatureCode && (
        <DecisionTimelineStrip
          events={decisionEvents}
          currentFeatureCode={currentFeatureCode}
        />
      )}
      <div className="flex-1 flex min-h-0">
      {/* Sidebar — cockpit-controlled toggle + attention-queue content (COMP-UI-2) */}
      <div className="flex h-full shrink-0" style={{ borderRight: '1px solid hsl(var(--border))' }}>
        {/* Toggle tab — always visible */}
        {onToggleSidebar && (
          <button
            className="w-4 h-full flex items-center justify-center text-[10px] text-muted-foreground hover:text-foreground transition-colors select-none"
            onClick={onToggleSidebar}
            title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-expanded={sidebarOpen}
            aria-label="Toggle sidebar"
            style={{ background: 'hsl(var(--muted) / 0.3)' }}
          >
            {sidebarOpen ? '\u2039' : '\u203A'}
          </button>
        )}
        {/* Sidebar content — hidden when collapsed */}
        {sidebarOpen && (
          <AttentionQueueSidebar
            items={items}
            gates={gates}
            activeView={activeView}
            onViewChange={(v) => setActiveView(popoutView(v))}
            selectedPhase={selectedPhase}
            onPhaseSelect={setSelectedPhase}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            connected={connected}
            agentActivity={agentActivity}
            agentErrors={agentErrors}
            sessionState={sessionState}
            onSelectItem={handleSelect}
          />
        )}
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Connection warning */}
        {!connected && (
          <div className="text-center text-[10px] py-0.5 bg-destructive text-destructive-foreground">
            Disconnected — reconnecting...
          </div>
        )}

        {itemMissing && (
          <p role="alert" className="px-3 py-2 text-xs text-foreground border-b border-border">
            The item this window was opened for is not in {projectName || 'this project'}. It may have been removed, or the link belongs to another project. Choose another item here.
          </p>
        )}

        {/* View content */}
        {activeView === 'tree' && (
          <TreeView
            items={filteredItems}
            connections={filteredConnections}
            selectedItemId={selectedItemId}
            onSelect={handleSelect}
          />
        )}
        {activeView === 'graph' && (
          <GraphView
            items={filteredItems}
            connections={filteredConnections}
            wholeMap={wholeMap}
            selectedItemId={selectedItemId}
            onSelect={handleSelect}
            onUpdate={handleUpdate}
          />
        )}
        {activeView === 'pipeline' && (
          <PipelineView
            activeBuild={activeBuild}
            pipelineDraft={pipelineDraft}
            onSelectStep={handleSelectStep}
            onRefresh={handleRefreshBuild}
          />
        )}
        {activeView === 'sessions' && (
          <SessionsView
            sessions={sessions}
            items={items}
            onSelectItem={handleSelect}
            pane={sessionsPane}
            onPaneChange={setSessionsPane}
            focusedSessionId={focusedSessionId}
            onClearSessionFocus={() => setFocusedSessionId(null)}
          />
        )}
        {activeView === 'settings' && (
          <SettingsPanel
            settings={settings}
            items={items}
            onSettingsChange={updateSettings}
            onReset={resetSettings}
            onSaveDraft={saveSettingsDraft}
            onApplyDraft={applySettingsDraft}
            onDiscardDraft={discardSettingsDraft}
          />
        )}
        <NotificationBar />
      </div>

      {/* COMP-UI-5: Gate notification bar — persistent bottom bar above detail panel */}
      <GateNotificationBar onOpenGate={handleOpenGate} />

      {/* Detail panel — now rendered in cockpit ContextPanel via ContextItemDetail */}

      {/* Challenge modal */}
      {challengeItemId && (() => {
        const challengeItem = items.find(i => i.id === challengeItemId);
        if (!challengeItem) return null;
        return (
          <ChallengeModal
            item={challengeItem}
            items={items}
            connections={connections}
            onUpdate={handleUpdate}
            onClose={() => setChallengeItemId(null)}
          />
        );
      })()}
      {/* Fix r1 (L2): the Gates view is retired; the toast opens the gate's item. */}
      <GateToast
        event={gateEvent}
        items={items}
        onNavigate={() => { if (gateEvent?.gateId) handleOpenGate(gateEvent.gateId); }}
      />
      {/* COMP-UI-5: Interaction components */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectItem={(id) => { handleSelect(id); setPaletteOpen(false); }}
        onSelectGate={(gateId) => { handleOpenGate(gateId); setPaletteOpen(false); }}
        onSelectSession={(id) => {
          setFocusedSessionId(id);
          setSessionsPane('sessions');
          setActiveView('sessions');
          setPaletteOpen(false);
        }}
      />
      <ItemFormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettingsChange={updateSettings}
      />
      </div>{/* end flex-1 inner wrapper */}
    </div>
    </VisionChangesContext.Provider>
  );
}
