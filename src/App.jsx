import PanelErrorBoundary from './components/PanelErrorBoundary.jsx';
import React, { Activity, useState, useCallback, useEffect, useMemo, useRef, useReducer } from 'react';
import AgentStream from './components/AgentStream';
import PopoutView from './components/PopoutView';
import ProjectSwitchPopover from './components/ProjectSwitchPopover.jsx';

// Cockpit shell components
import DayView from './components/ribbon/DayView.jsx';
import FirstScreen, { requestOverviewPage } from './components/first/FirstScreen.jsx';
import { requestOverviewOpen } from './overview/searchBridge.js';
import AllRooms from './components/first/AllRooms.jsx';
import { ItemsPanel, RoomFrame, SwitchScreen, ToolGate, menuOpen, toolState, useMenuManners } from './overview/RoomFrame.jsx';
import { parseHash as parseRibbonHash, isRibbonHash } from './components/ribbon/rangeLogic.js';
import { parseUrl, buildUrl, sameUrlState } from '../lib/url-state.js';
import { clearMonitor } from '../lib/monitor-location.js';
import { itemTrack } from './lib/itemTrack.js';
import { itemFeatureCode, featureCodeResolves, resolveFeatureContext, filterFeatureCode, focusReducer, parseStoredFocus, FOCUS_STORAGE_KEY } from './components/cockpit/focusedFeature.js';
import StratumView from './components/cockpit/StratumView.jsx';
import CadenceView from './components/cockpit/CadenceView.jsx';
import WikiView, { wikiUnavailableMessage } from './components/cockpit/WikiView.jsx';
import OpsView from './components/cockpit/OpsView.jsx';
import UsageView from './components/usage/UsageView.jsx';
import ProcessView from './components/cockpit/ProcessView.jsx';
import { useOpsStatusIndexState } from './components/cockpit/useOpsStatusIndex.js';
import { useStratumUiAvailability, stratumUiBuilt } from './components/cockpit/useStratumUiAvailable.js';
import { useCadenceUiAvailability } from './components/cockpit/useCadenceUiAvailable.js';
import { useWikiTabState } from './components/cockpit/useWikiTab.js';
import ColleaguePanel from './components/colleague/ColleaguePanel.jsx';
import useMayaStatus from './components/colleague/useMayaStatus.js';
import { useIdeaboxStore } from './components/vision/useIdeaboxStore.js';
import { ideasUnread, needsTriage } from './components/vision/ideaMetrics.js';
import ContextPanel from './components/cockpit/ContextPanel.jsx';
import ContextItemDetail from './components/cockpit/ContextItemDetail.jsx';
import { projectItemSelection } from './lib/projectItemSelection.js';
import ContextStepDetail from './components/cockpit/ContextStepDetail.jsx';
import DesignDocPanel from './components/cockpit/DesignDocPanel.jsx';
import NotificationBar, { notify } from './components/cockpit/NotificationBar.jsx';
import PairDeviceModal from './components/cockpit/PairDeviceModal.jsx';
import ConnectionNotice from './components/cockpit/ConnectionNotice.jsx';
import ProjectNotice from './components/shared/ProjectNotice.jsx';
import UnknownLinkNotice from './components/cockpit/UnknownLinkNotice.jsx';
import OpsStrip from './components/cockpit/OpsStrip.jsx';
import { HeaderControls } from './components/cockpit/HeaderOverflowMenu.jsx';
import { AgentStatusPill, StatusControl } from './components/cockpit/HeaderStatus.jsx';
import NotifyChip, { focusGateRow, openAlertsTray } from './components/cockpit/notify/NotifyChip.jsx';
import { gateStateFor, isPendingGate, pendingFlowGate } from './components/cockpit/notify/gatePublishers.js';
import { isPastGate } from '../lib/gate-state.js';
import SecurityBanner from './components/cockpit/notify/SecurityBanner.jsx';

// Pure state-logic modules
import {
  loadContextOpen,
  saveContextOpen,
} from './components/cockpit/panelState.js';
import {
  CONTEXT_HIDDEN_VIEWS,
} from './components/cockpit/contextPanelState.js';

// Vision surface — views, sidebar, modals, store
import { FIRST_TAB_STORAGE, VIEW_KEYS, VIEW_LABELS, viewTrailLabel, isViewKey, canonicalView, locateView, reachableViews, resolveStoredView, resolveDefaultView, viewFromQuery, migrateNavState, LEGACY_NAV_STORAGE_KEYS, hasRibbonHash, escapeTarget } from '../lib/view-keys.js';
import { enterDestination } from './overview/destinations.js';
import { NavigationContext } from './lib/navigation.jsx';
import { VisionChangesContext } from './components/vision/VisionChangesContext.js';
import { useVisionStore } from './components/vision/useVisionStore.js';
import { useShallow } from 'zustand/react/shallow';
import AgentPanel from './components/vision/AgentPanel.jsx';
import StatusBand from './components/vision/StatusBand.jsx';
import TreeView from './components/vision/TreeView.jsx';
import useBudgetLimits from './components/vision/BudgetLimits.jsx';
import { loopRefusal } from './components/vision/openLoopsPanelLogic.js';
import RoadmapRoom from './components/roadmap/reader/RoadmapRoom.jsx';
import { gatesForPhase } from './components/roadmap/reader/decisionPaths.js';
import { primaryDocPath } from './components/vision/ContextFilesTab.jsx';
import DocumentReader, { readsDocument } from './components/vision/DocumentReader.jsx';
import GraphView from './components/vision/GraphView.jsx';
import SettingsPanel from './components/vision/SettingsPanel.jsx';
import PipelineView from './components/vision/PipelineView.jsx';
import { useHistoryAfterBuild } from './hooks/useHistoryAfterBuild.js';
import PipelineEditor from './components/vision/PipelineEditor.jsx';
import SessionsView from './components/vision/SessionsView.jsx';
import PastBuildsView from './components/vision/PastBuildsView.jsx';
import GateView from './components/vision/GateView.jsx';
import DashboardView from './components/vision/DashboardView.jsx';
import IdeaboxView from './components/vision/IdeaboxView.jsx';
import ValidateView from './components/vision/ValidateView.jsx';
import QaScopeView from './components/vision/QaScopeView.jsx';
import DecisionsPane from './components/cockpit/DecisionsPane.jsx';
import NewFeatureDialog from './components/vision/NewFeatureDialog.jsx';
import JournalView from './components/vision/JournalView.jsx';
import DesignView from './components/vision/DesignView.jsx';
import DesignReview from './design-review/DesignReview.jsx';
import DesignSidebar from './components/vision/DesignSidebar.jsx';
import FleetProjectsSection, { NoComposeProject } from './components/vision/FleetProjectsSection.jsx';
import ProjectsHome from './components/vision/ProjectsHome.jsx';
import ProjectGraphView from './components/vision/ProjectGraphView.jsx';
import { closeProjectGraph, useProjectFocus, useProjectModel } from './lib/fleetProjects.js';
import { projectsModeFor, selectProjectRow } from './lib/fleetProjects.js';
import OpenLoopsPanel from './components/vision/OpenLoopsPanel.jsx';
import { useDesignStore } from './components/vision/useDesignStore.js';
import { runVisionMutation } from './components/vision/shared/visionMutation.js';
import CommandPalette from './components/vision/shared/CommandPalette.jsx';
import { openRoadmapMatch } from './lib/roadmapFind.js';
import ItemFormDialog from './components/vision/shared/ItemFormDialog.jsx';
import { computeBuildStateMap, computeAgentOverlay } from './components/vision/graphOpsOverlays.js';
import { getSensitiveToken, withComposeToken } from './lib/compose-api.js';
import { wsFetch, getAuthMode, getWorkspaceId, localDesktop, watchDesktop } from './lib/wsFetch.js';
import { openLocalFile } from './lib/openLocalFile.js';
import { isSafeLocalPath } from './lib/entityParts.js';
import { buildSubappHost, attentionSink, opsLaneOf } from './components/cockpit/subappHost.js';
import { useGatePublishers } from './components/cockpit/notify/useNotifySources.js';
import { createStratumDataClient } from './lib/clients/stratum.js';
import { rememberRoom, returningTo, withoutRoomReturn } from './components/cockpit/roomReturn.js';
import { requestRoomFocus } from './components/cockpit/roomFocus.js';
import UnitRecordPanel from './components/shared/UnitRecordPanel.jsx';
import { useWorkspace } from './contexts/WorkspaceContext.jsx';
import { useProjectDisplay } from './lib/projectDisplay.js';
import useKeptFilter from './lib/useKeptFilter.js';
import SavedViews from './components/cockpit/SavedViews.jsx';
import useSavedViews from './components/cockpit/useSavedViews.js';
import useRoadmapNames from './lib/useRoadmapNames.js';
import { featureHref } from './components/vision/ideaLinks.js';

/** The track an item is listed and filtered under, by the Graph's own rule: an item with no group goes by its type. */
const trackName = (item) => itemTrack(item) || item.type || 'other';

/*
 * COMP-UI-1 — Cockpit shell (flat layout)
 *
 * Layout (top -> bottom, left -> right):
 *
 *   +-----------------------------------------------------+
 *   | SECURITY BANNER (only when there is one)             |
 *   +------+----------------------------------------------+
 *   |      | HEADER: search, status, alerts, More         |
 *   | RAIL +-----------------------------------+----------+
 *   |      | place, view selector, side panel  | CONTEXT  |
 *   |      | MAIN AREA (the view itself)       |  PANEL   |
 *   +------+-----------------------------------+----------+
 *   |  AGENT BAR  (collapsed | expanded | maximized)       |
 *   +-----------------------------------------------------+
 *   |  NOTIFICATION BAR                                    |
 *   +-----------------------------------------------------+
 *
 * The rail, header and view selector are one frame for every room (overview/RoomFrame.jsx, COMP-OVERVIEW-2); the Overview
 * draws the same rail and header itself. Views are direct children of the content area — no Canvas/VisionTracker
 * nesting. The vision surface is the primary interface; agent chat is a
 * collapsible bottom panel.
 */

// ---------------------------------------------------------------------------
// Error boundaries
// ---------------------------------------------------------------------------

export class SafeModeBoundary extends React.Component {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch(error, info) {
    console.error('[compose] the page stopped working:', error, info?.componentStack);
  }

  render() {
    return this.state.broken ? <BrokenPage /> : this.props.children;
  }
}

/** In place of a page that cannot be drawn: which project, what happened, and two ways on. The agent stays usable below. */
function BrokenPage() {
  const { workspace } = useWorkspace();
  const button = 'rounded border border-border px-2 py-0.5';
  return (
    <div className="h-screen w-screen flex flex-col bg-background text-foreground">
      <div role="alert" className="shrink-0 flex flex-wrap items-center gap-2 border-b border-border bg-muted px-4 py-2 text-sm">
        {workspace?.root && <strong>{projectNameOf(workspace.root)}</strong>}
        <span>This page stopped working. Nothing that was saved is lost.</span>
        <button type="button" className={button} onClick={() => window.location.reload()}>Load the page again</button>
        <a className={button} href="/?view=first">Go to {VIEW_LABELS.first}</a>
      </div>
      <div className="flex-1 min-h-0">
        <AgentStream />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// App root
// ---------------------------------------------------------------------------

const POPOUT_PATH = new URLSearchParams(window.location.search).get('popout');

export default function App() {
  if (POPOUT_PATH) {
    return <PopoutView path={POPOUT_PATH} />;
  }
  return (
    <SafeModeBoundary>
      <AppInner />
    </SafeModeBoundary>
  );
}

// ---------------------------------------------------------------------------
// CockpitView — pure render function, no hooks
// ---------------------------------------------------------------------------

const SWITCH_WAIT_MS = 15_000;
/** Take the record picked in a roadmap room out of the address; the rest of the place stays. */
function forgetRoadmapPick() {
  const params = new URLSearchParams(window.location.search);
  const had = params.toString();
  for (const name of ['rm_item', 'rm_watch', 'rm_feature', 'rm_target']) params.delete(name);
  if (params.get('node')?.startsWith('feature:')) params.delete('node');
  if (params.toString() === had) return;
  const q = params.toString().replace(/%3A/gi, ':');
  window.history.replaceState(window.history.state, '', window.location.pathname + (q ? '?' + q : '') + window.location.hash);
}
const projectNameOf = (path) => String(path ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? 'the project';

function CockpitView({
  activeView, onRoadmapSwitch,
  // data
  items, filteredItems, phaseFilteredItems, phaseFilteredGates,
  connections, filteredConnections, sessions, sessionsConfirmed, activeBuild, pipelineDraft,
  buildHistory, buildHistoryDamaged, buildHistoryLoading, buildHistoryError, fetchBuildHistory,
  gates, settings, selectedPhase, selectedItemId, selectedCode, picked, onPick,
  buildStateMap, agentOverlay, spawnedAgents, agentRelays,
  // graph filtering
  visibleTracks, hiddenGroups, onToggleGroup,
  // callbacks
  onSelect, onUpdate, onCreate, onCreateFeature, isEmptyProject, onDelete, onOpenGate,
  onCreateConnection, onDeleteConnection, onRefreshBuild, onSelectStep,
  onResolveGate, onUpdateSettings, onResetSettings, settingsActions,
  projectRoot,
  // COMP-UX-2a: Feature focus
  featureCode, filterCode,
  // COMP-UX-7: Live metrics
  sessionState, agentActivity,
  // COMP-UX-9: Iteration progress
  iterationStates,
  // COMP-WIKI-GATEVIEW-DOC-LINK-1: the one open-doc function (navigateToWiki), for a gate's artifact name
  onOpenFile,
  // COMP-COCKPIT-12: Sessions tab pane (agent sessions | fleet)
  sessionsPane, onSessionsPaneChange, focusedSessionId, onClearSessionFocus,
  // COMPOSE-WIKI-TAB-1: {workspace, frameBase} from useWikiTab
  wikiTab,
  // COMP-ROADMAP-DOC-LINKS-1: the doc the wiki opens on ({path}) and the double-click handler for tree rows and graph nodes
  // COMP-WIKI-DOC-PATH-LINKS-1: onOpenFile(path) opens any repo doc path in the wiki (navigateToWiki); it is the one
  // destructured above for COMP-WIKI-GATEVIEW-DOC-LINK-1, and a second binding is a syntax error that blanked the cockpit.
  wikiDoc, onOpenDoc,
  // COMP-UI-LINKS-3: the Wiki pane named in the URL, and the callback that reports the pane showing
  wikiPane, onWikiPaneChange,
  // COMP-AUDIT-18: Home
  agentErrors, onStopAgent, untriagedIdeas, cadenceAvailable, onJumpToGate, onNavigate, onOpenFleet, onOpenRoom,
  // COMP-AUDIT-17: view keys reachable by clicks (Settings default-view picker)
  reachableViewKeys,
  // COMP-COCKPIT-PROJECT-MODEL-1: the open project graph ({project, lane} | null) and the project model
  projectFocus, projectModel, onProjectItemSelect,
  // COMP-SUBAPP-HOST-1: the host object for the mounted sub-apps (subappHost.js)
  subappHost,
  // Review > Approvals: the view the person came from, and the one decided approval a jump asked for
  gatesFrom, focusedGateId, onGateFocused,
}) {
  switch (activeView) {
    case 'first':
      return null; // the Overview is kept beside this switch, so that a room can open and close over it
    case 'day':
      // COMP-COCKPIT-RIBBON-TOP-1: the front page. Home moved one layer down (`dashboard`, "Project home").
      return <DayView onOpenFleet={onOpenFleet} onNavigate={onNavigate} active />;
    case 'dashboard':
      return (
        <div className="flex h-full min-h-0 flex-col overflow-auto">
        <ProjectsHome focus={projectFocus} projectRoot={projectRoot} onSwitch={onRoadmapSwitch} />
        <DashboardView
          items={phaseFilteredItems}
          gates={phaseFilteredGates}
          allItems={items}
          allGates={gates}
          sessions={sessions}
          activeBuild={activeBuild}
          spawnedAgents={spawnedAgents}
          featureCode={featureCode}
          sessionState={sessionState}
          agentActivity={agentActivity}
          iterationStates={iterationStates}
          buildHistory={buildHistory}
          buildHistoryLoading={buildHistoryLoading}
          buildHistoryError={buildHistoryError}
          buildHistoryDamaged={buildHistoryDamaged}
          agentErrors={agentErrors}
          untriagedIdeas={untriagedIdeas}
          cadenceAvailable={cadenceAvailable}
          onSelect={onSelect}
          onResolveGate={onResolveGate}
          onOpenGate={onOpenGate}
          onJumpToGate={onJumpToGate}
          onStopAgent={onStopAgent}
          onNavigate={onNavigate}
          onOpenFleet={onOpenFleet}
          onCreateFeature={onCreateFeature}
          isEmptyProject={isEmptyProject}
        />
        </div>
      );
    case 'tree': {
      const tracker = (
        <TreeView
          items={filteredItems}
          connections={filteredConnections}
          selectedItemId={selectedItemId}
          onSelect={onSelect}
          onOpenDoc={onOpenDoc}
          onCreate={onCreate}
          onCreateFeature={onCreateFeature}
          isEmptyProject={isEmptyProject}
          featureCode={filterCode}
          focusActive={!!filterCode}
        />
      );
      if (filterCode) return tracker;
      return <RoadmapRoom entry={activeView} listTools={tracker} listEmpty={isEmptyProject} onRoadmapSwitch={onRoadmapSwitch} selection={picked} onPick={onPick} />;
    }
    case 'roadmap-map':
    case 'graph': {
      if (activeView === 'graph' && projectFocus?.project) return <ProjectGraphView project={projectFocus.project} lane={projectFocus.lane} model={projectModel} onSelectItem={onProjectItemSelect} />;
      const tools = (
        <GraphView
          items={items}
          connections={connections}
          onUpdate={onUpdate}
          selectedItemId={selectedItemId}
          onSelect={onSelect}
          onOpenDoc={onOpenDoc}
          onCreateFeature={onCreateFeature}
          isEmptyProject={isEmptyProject}
          visibleTracks={visibleTracks}
          hiddenGroups={hiddenGroups}
          onToggleGroup={onToggleGroup}
          buildStateMap={buildStateMap}
          resolveGate={onResolveGate}
          gates={gates}
          spawnedAgents={spawnedAgents}
          agentRelays={agentRelays}
          agentOverlay={agentOverlay}
          featureCode={filterCode}
          focusActive={!!filterCode}
        />
      );
      // Keep explicit workspace feature focus and project-specific deep links intact.
      if (activeView === 'graph' && filterCode) return tools;
      return <RoadmapRoom onRoadmapSwitch={onRoadmapSwitch} entry={activeView} graphTools={tools} selection={picked} onPick={onPick} />;
    }
    case 'pipeline':
      return (
        <PipelineView
          activeBuild={activeBuild}
          pipelineDraft={pipelineDraft}
          onRefreshDraft={useVisionStore.getState().refreshPipelineDraft}
          onSelectStep={onSelectStep}
          onRefresh={onRefreshBuild}
        />
      );
    case 'pipeline-editor':
      return <PipelineEditor />;
    case 'sessions':
      return (
        <SessionsView
          confirmed={sessionsConfirmed}
          sessions={sessions}
          items={items}
          onSelectItem={onSelect}
          featureCode={filterCode}
          focusActive={!!filterCode}
          pane={sessionsPane}
          onPaneChange={onSessionsPaneChange}
          focusedSessionId={focusedSessionId}
          onClearSessionFocus={onClearSessionFocus}
        />
      );
    case 'build-history':
      return (
        <PastBuildsView
          onRefresh={fetchBuildHistory}
          builds={buildHistory}
          loading={buildHistoryLoading}
          error={buildHistoryError}
          damaged={buildHistoryDamaged}
          items={items}
          onSelectItem={onSelect}
          featureFilter={filterCode}
        />
      );
    case 'validate':
      return <ValidateView featureCode={featureCode} />;
    case 'design':
      return <DesignView key={projectRoot} />;
    case 'design-review':
      return <DesignReview featureCode={selectedCode || featureCode} items={items} />;
    case 'ideabox':
      return <IdeaboxView />;
    case 'ops':
      return <OpsView />;
    case 'usage':
      return <UsageView />;
    case 'process':
      return <ProcessView />;
    case 'stratum':
      return <StratumView host={subappHost} />;
    case 'cadence':
      return <CadenceView host={subappHost} />;
    case 'wiki': {
      // The selected item's feature wins over the session's (COMPOSE-WIKI-TAB-1).
      const code = selectedCode || featureCode || '';
      return <WikiView featureCode={code} host={subappHost} workspace={wikiTab?.workspace} frameBase={wikiTab?.frameBase} docOpen={wikiDoc} availability={wikiTab?.availability} recheckFailed={wikiTab?.recheckFailed} urlPane={wikiPane} onPaneChange={onWikiPaneChange} />;
    }
    case 'qa-scope':
      return <QaScopeView featureCode={featureCode} />;
    case 'decisions':
      return <DecisionsPane projectRoot={projectRoot} onOpenFile={onOpenFile} />;
    case 'gates':
      return (
        <GateView
          gates={gates} items={items}
          backLabel={viewTrailLabel(gatesFrom)} onBack={() => onNavigate(gatesFrom)}
          onOpenWaiting={() => openAlertsTray({ includeEarlier: true })}
          focusedGateId={focusedGateId} onFocusHandled={onGateFocused}
        />
      );
    case 'journal':
      return <JournalView />;
    case 'settings':
      return (
        <SettingsPanel
          settings={settings}
          items={items}
          onSettingsChange={onUpdateSettings}
          onReset={onResetSettings}
          views={reachableViewKeys}
          {...settingsActions}
        />
      );
    default:
      return (
        <div className="flex-1 flex items-center justify-center text-[12px] text-muted-foreground italic">
          View &ldquo;{activeView}&rdquo; not found.
        </div>
      );
  }
}

// ---------------------------------------------------------------------------
// AppInner — cockpit shell with absorbed VisionTracker logic
// ---------------------------------------------------------------------------

/**
 * COMP-AUDIT-17 §2.7: every stored navigation value, read once on load (a pure read: the retired keys are removed in an effect).
 * COMP-COCKPIT-RULE-DEFAULT-1 supersedes §2.7 "restore at root": only the TAB's own sessionStorage view decides the landing
 * view (a reload keeps its room); the shared localStorage view no longer does, it feeds the palette's "Back to" row.
 */
function readStoredNav() {
  let nav;
  try {
    nav = migrateNavState({
      activeViewRaw: sessionStorage.getItem('compose:activeView'),
      activeTabRaw: localStorage.getItem('compose:activeTab'),
      tabsRaw: localStorage.getItem('compose:mainTabs'),
      focusRaw: localStorage.getItem(FOCUS_STORAGE_KEY),
      items: null,
      available: {},
    });
    nav.hadStored = !!(sessionStorage.getItem('compose:activeView') || localStorage.getItem('compose:activeTab'));
    nav.lastRoomView = localStorage.getItem('compose:activeView');
  } catch {
    nav = migrateNavState({});
  }
  return nav;
}

function AppInner() {
  const [navAtLoad] = useState(readStoredNav);
  // The retired keys go after the first commit: a suspended first render re-runs the initializer above, which must see them again.
  useEffect(() => {
    // COMP-OVERVIEW-1: the retired landing's remembered tab goes too (the Overview always opens on its home).
    try { for (const k of [...LEGACY_NAV_STORAGE_KEYS, FIRST_TAB_STORAGE]) localStorage.removeItem(k); } catch { /* ignore */ }
  }, []);
  // ── Workspace context (for refresh after project switch) ────────────────
  const { refresh: refreshWorkspace, workspace: composeWorkspace, error: workspaceError } = useWorkspace();
  // COMP-SUBAPP-HOST-WORKSPACE-1: a failed workspace fetch leaves the host with no workspace (never an invented id); say so once.
  useEffect(() => {
    if (workspaceError) console.warn(`[subapp-host] no workspace in the host (the rooms are not re-scoped on a switch): ${workspaceError.message || workspaceError}`);
  }, [workspaceError]);

  // ── Design store ────────────────────────────────────────────────────────
  const designDecisions = useDesignStore(s => s.decisions);
  const designStatus = useDesignStore(s => s.status);

  // ── Persistent UI state ─────────────────────────────────────────────────

  // COMP-AUDIT-17: availability is three-valued (unknown | yes | no). A view is
  // dropped only on `no`; while a check is in flight the view shows its own
  // loading or empty state.
  const { availability: opsAvail } = useOpsStatusIndexState();
  const stratumAvail = useStratumUiAvailability();
  const cadenceAvail = useCadenceUiAvailability();
  const wikiTab = useWikiTabState();
  const availability = useMemo(
    () => ({ ops: opsAvail, stratum: stratumAvail, cadence: cadenceAvail, wiki: wikiTab.availability }),
    [opsAvail, stratumAvail, cadenceAvail, wikiTab.availability],
  );

  // Context panel visibility (the side panel is the frame's: RoomFrame.jsx useRoomPanel)
  const [contextOpen, setContextOpen] = useState(loadContextOpen);
  const keepPanelClosed = useRef(false); // a way back to a closed panel (leaveFeatureBudget) does not open it

  // COMP-UI-3: Context selection
  const [contextSelection, setContextSelection] = useState(null);

  // COMP-UX-1b: Context panel width in pixels
  const [contextWidthPx, setContextWidthPx] = useState(() => {
    try { return parseInt(localStorage.getItem('compose:contextWidthPx'), 10) || 420; }
    catch { return 420; }
  });

  // ── Vision store (absorbed from VisionTracker) ──────────────────────────
  const {
    items, connections, connected, recentChanges,
    createItem, updateItem, deleteItem, createConnection, deleteConnection,
    agentActivity, agentErrors, spawnedAgents, agentRelays, sessionState, registerSnapshotProvider,
    gates, resolveGate, snapshotWorkspace,
    settings, updateSettings, resetSettings, saveSettingsDraft, applySettingsDraft, discardSettingsDraft,
    activeBuild, refreshBuilds, pipelineDraft,
    sessions, iterationStates,
    buildHistory, buildHistoryDamaged, buildHistoryLoading, buildHistoryError, fetchBuildHistory,
    selectedPhase, setSelectedPhase,
    statusSnapshots, setStatusSnapshot,
  } = useVisionStore(useShallow(s => ({
    items: s.items, connections: s.connections, connected: s.connected,
    recentChanges: s.recentChanges,
    createItem: s.createItem, updateItem: s.updateItem, deleteItem: s.deleteItem,
    createConnection: s.createConnection, deleteConnection: s.deleteConnection,
    agentActivity: s.agentActivity, agentErrors: s.agentErrors, spawnedAgents: s.spawnedAgents, agentRelays: s.agentRelays,
    sessionState: s.sessionState, registerSnapshotProvider: s.registerSnapshotProvider,
    gates: s.gates, resolveGate: s.resolveGate, snapshotWorkspace: s.snapshotWorkspace,
    settings: s.settings, updateSettings: s.updateSettings, resetSettings: s.resetSettings,
    saveSettingsDraft: s.saveSettingsDraft, applySettingsDraft: s.applySettingsDraft, discardSettingsDraft: s.discardSettingsDraft,
    activeBuild: s.activeBuild, refreshBuilds: s.refreshBuilds, pipelineDraft: s.pipelineDraft,
    sessions: s.sessions, iterationStates: s.iterationStates,
    buildHistory: s.buildHistory, buildHistoryLoading: s.buildHistoryLoading,
    buildHistoryError: s.buildHistoryError, buildHistoryDamaged: s.buildHistoryDamaged, fetchBuildHistory: s.fetchBuildHistory,
    selectedPhase: s.selectedPhase, setSelectedPhase: s.setSelectedPhase,
    statusSnapshots: s.statusSnapshots, setStatusSnapshot: s.setStatusSnapshot,
  })));

  // ── The look of the open project ────────────────────────────────────────
  const { display, dark: isDark, change: changeDisplay } = useProjectDisplay({ settings, project: composeWorkspace?.id ?? null, save: updateSettings });

  // COMP-SUBAPP-ATTENTION-1 / FU-2: the gate publishers (useNotifySources.js useGatePublishers). Compose's pending gates are
  // published per workspace, as an answer only after that workspace's first hydrate; Stratum's are polled while it is
  // available, and a built Stratum whose check is still unknown shows as unknown, never "All clear".
  useBudgetLimits({ workspaceId: composeWorkspace?.id ?? null, activeBuild, settings });
  useGatePublishers({ stratumAvail, stratumBuilt: stratumUiBuilt(), store: useVisionStore, createStratumClient: createStratumDataClient, sink: attentionSink });

  // COMP-AUDIT-17 §2.5: focus is explicit state, separate from selection. Only the
  // right panel's Focus button sets it; only the chip's × (or a project switch, or a
  // stale code on load) clears it. Filters read it only when source === 'focus'.
  const [focusedFeature, dispatchFocus] = useReducer(focusReducer, null, () => navAtLoad.focus);
  const featureCtx = useMemo(() => resolveFeatureContext({ focusedFeature, sessionState }), [focusedFeature, sessionState]);
  const activeFeatureCode = featureCtx.code;
  const filterCode = filterFeatureCode(featureCtx);

  // COMP-OBS-STATUS: hydrate status snapshot on feature selection change.
  // Fetches once per featureCode unless invalidated (clearStatusSnapshots on hydrate).
  useEffect(() => {
    if (!activeFeatureCode) return;
    if (statusSnapshots && statusSnapshots[activeFeatureCode]) return;
    wsFetch(`/api/lifecycle/status?featureCode=${encodeURIComponent(activeFeatureCode)}`)
      .then(r => r.json())
      .then(data => {
        if (data?.snapshot && setStatusSnapshot) {
          setStatusSnapshot(activeFeatureCode, data.snapshot);
        }
      })
      .catch(() => {}); // non-fatal — WS push will fill in shortly
  }, [activeFeatureCode, statusSnapshots, setStatusSnapshot]);

  // ── Local vision state (absorbed from VisionTracker) ────────────────────
  const [selectedItemId, setSelectedState] = useState(null);
  // One selection for the shell and the roadmap rooms (A13 E-11). A roadmap record the session does not track is held here
  // ({id, code, title, matches}), and never together with a selected item.
  const [roadmapPick, setRoadmapPick] = useState(null);
  const selectedNow = useRef({ id: null, pick: null });
  const putSelection = useCallback((id, pick = null) => {
    selectedNow.current = { id, pick };
    setSelectedState(id);
    setRoadmapPick(pick);
  }, []);
  // A pick or a clear made in the shell. The roadmap's address may still name an earlier pick, which would win when a roadmap
  // room opens, so it goes in the same step.
  const setSelectedItemId = useCallback((next) => {
    const { id: before, pick } = selectedNow.current;
    const id = (typeof next === 'function' ? next(before) : next) ?? null;
    putSelection(id);
    if (id !== before || pick) forgetRoadmapPick();
  }, [putSelection]);
  // A `?view=` deep link counts as a chosen view: the settings defaultView must not override it (COMP-COCKPIT-13).
  // So does every page opened since: on a first visit the settings can arrive after the first pick.
  const viewChosen = useRef(navAtLoad.hadStored || viewFromQuery(window.location.search) !== null || hasRibbonHash(window.location.hash, parseRibbonHash));
  const [activeView, setActiveView] = useState(() => {
    // COMP-AUDIT-17: on load only what is known on load (every availability is `unknown`).
    // Any valid view key is kept, an optional tool's included: its room says whether it is being checked or unavailable.
    // Fresh storage or an invalid key lands on Home.
    // COMP-COCKPIT-13: a `?view=<key>` deep link wins over the stored view (the popout check ran in App()).
    // COMP-COCKPIT-RIBBON-TOP-1 tiers: `?view=` > a valid `#ribbon.` hash opens Day > the tab's session view > settings
    // default (effect below) > DEFAULT_VIEW (`day`). The hash picks the view on load only; RIBBON-RANGE-1 alone owns it after.
    const linked = viewFromQuery(window.location.search);
    if (navAtLoad.fellBackFrom) console.warn(`[compose] stored view "${navAtLoad.fellBackFrom}" is not a view; showing Day`);
    if (linked) return linked;
    if (hasRibbonHash(window.location.hash, parseRibbonHash)) return 'day';
    return navAtLoad.view;
  });
  const [searchQuery, setSearchQuery] = useKeptFilter(['item panel', 'search']);
  const untriagedIdeas = useIdeaboxStore(s => ideasUnread(s) === 'failed' ? null : s.ideas.filter(needsTriage).length); // null: unknown

  const handleContextResizePx = useCallback((px) => {
    setContextWidthPx(px);
    localStorage.setItem('compose:contextWidthPx', String(Math.round(px)));
  }, []);

  const [selectedTrack, setSelectedTrack] = useState(() =>
    localStorage.getItem('compose:selectedTrack') || null
  );
  // Checkbox-style track filter for graph — null means show all
  const [visibleTracks, setVisibleTracks] = useState(() => {
    try {
      const raw = localStorage.getItem('compose:visibleTracks');
      if (raw) { const arr = JSON.parse(raw); return new Set(arr); }
    } catch { /* ignore */ }
    return null;
  });
  // COMP-UX-1: Group filter (shared between sidebar and graph)
  const [hiddenGroups, setHiddenGroups] = useState(new Set());
  const handleToggleGroup = useCallback((group) => {
    setHiddenGroups(prev => {
      const next = new Set(prev);
      next.has(group) ? next.delete(group) : next.add(group);
      return next;
    });
  }, []);

  const handleToggleVisibleTrack = useCallback((track, allTracks) => setVisibleTracks(prev => {
    const next = new Set(prev ?? allTracks); // null shows every track, so the first press starts from all of them
    if (next.has(track)) next.delete(track);
    else next.add(track);
    return next.size >= allTracks.length ? null : next;
  }), []);
  const clearItemFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedPhase(null);
    setSelectedTrack(null);
    setVisibleTracks(null);
  }, [setSelectedPhase]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [allRoomsOpen, setAllRoomsOpen] = useState(false);
  const openAllRooms = useCallback(() => setAllRoomsOpen(true), []);
  // COMP-COCKPIT-RULE-DEFAULT-1: the view another tab last left open, read when ⌘K opens (localStorage is shared, so it is live).
  const [backTo, setBackTo] = useState(null);
  useEffect(() => {
    if (!paletteOpen) return;
    let last = null;
    try { last = canonicalView(localStorage.getItem('compose:activeView')); } catch { /* ignore */ }
    const label = last && last !== activeView ? viewTrailLabel(last) : null;
    setBackTo(label ? { view: last, label: `Back to ${label}` } : null);
  }, [paletteOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // FOH-6: Maya colleague slide-over. Status probe is workspace-keyed; the
  // summon button renders iff the feature is installed (a `maya` config
  // block), while every degraded state is a funnel INSIDE the panel.
  const [colleagueOpen, setColleagueOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // COMP-COCKPIT-5: preselected type for the create dialog (empty-state CTA → 'feature').
  const [createInitialType, setCreateInitialType] = useState('task');
  const [pairDeviceOpen, setPairDeviceOpen] = useState(false);
  const settingsActions = useMemo(() => ({
    onSaveDraft: saveSettingsDraft, onApplyDraft: applySettingsDraft, onDiscardDraft: discardSettingsDraft,
    onPairDevice: () => setPairDeviceOpen(true),
  }), [saveSettingsDraft, applySettingsDraft, discardSettingsDraft]);
  const [launchOpen, setLaunchOpen] = useState(false);       // PARITY-2: launch popover
  const [newFeatureOpen, setNewFeatureOpen] = useState(false); // PARITY-9: New Feature dialog

  // ── Project info ────────────────────────────────────────────────────────
  const projectChanged = useRef(false);
  const [reportedName, setProjectName] = useState('');
  const [reportedRoot, setProjectRoot] = useState('');
  // The page can stay on a different project from the desktop after a switch.
  const projectRoot = composeWorkspace?.root || reportedRoot;
  const projectName = projectRoot && (projectRoot !== reportedRoot || !reportedName) ? projectNameOf(projectRoot) : reportedName;
  const { status: mayaStatus, refresh: refreshMayaStatus } = useMayaStatus(projectRoot || null);
  useEffect(() => {
    wsFetch('/api/project').then(r => r.json()).then(data => {
      if (projectChanged.current) return;
      setProjectName(data.name || '');
      setProjectRoot(data.targetRoot || '');
    }).catch(() => {});
  }, []);

  // COMP-COCKPIT-FLEET-PROJECTS-2: the project-less lane a project room is showing ("No Compose project for <lane>").
  const [noProjectLane, setNoProjectLane] = useState(null);
  const [switchRefused, setSwitchRefused] = useState(null);
  // COMP-OVERVIEW-1 fix r2: the last refused or failed switch, in words, for the Overview's home ({name, why, at} | null)
  const [switchNotice, setSwitchNotice] = useState(null);
  // COMP-COCKPIT-PROJECT-MODEL-1: a lane or project link opens that project's merged graph (a read, never a switch).
  const projectFocus = useProjectFocus();
  const { model: projectModel } = useProjectModel();
  // COMP-SUBAPP-HOST-1: the one host object the Stratum, Cadence and Wiki rooms receive (contracts/subapp-host.schema.json).
  const selectedItem = useMemo(() => (selectedItemId ? items.find((i) => i.id === selectedItemId) ?? null : null), [items, selectedItemId]);
  const pickedItem = useMemo(() => selectedItem ?? (roadmapPick ? { featureCode: roadmapPick.code, title: roadmapPick.title } : null), [selectedItem, roadmapPick]);
  const picked = useMemo(() => ({ id: roadmapPick?.id ?? null, code: itemFeatureCode(pickedItem) }), [roadmapPick, pickedItem]);
  const subappHost = useMemo(() => buildSubappHost({
    selectedItem: pickedItem, focusedFeature, lane: opsLaneOf(projectModel, projectFocus?.lane, projectFocus?.project), authMode: getAuthMode(), attention: attentionSink.publish,
    workspace: { id: composeWorkspace?.id, root: composeWorkspace?.root },
  }), [pickedItem, focusedFeature, projectFocus?.lane, projectFocus?.project, projectModel, composeWorkspace?.id, composeWorkspace?.root]);

  // COMP-OVERVIEW-2: between the press and the new project's first records nothing of the old project is shown under the new
  // name ({name, path, phase: asking | loading, failed} | null). A refusal brings the old project back as it was; a success
  // remounts the rooms (switchEpoch). Only the newest switch may finish (switchToken).
  const [switching, setSwitching] = useState(null);
  const [switchEpoch, setSwitchEpoch] = useState(0);
  const switchToken = useRef(0);
  const clearProjectPlace = useCallback((rememberMonitor = false) => {
    putSelection(null); // the address may already name a place in the next project
    setContextSelection((c) => (c?.type === 'design-doc' ? c : null)); // the Design room's own document panel stays
    setSelectedPhase(null);
    setSelectedTrack(null);
    setVisibleTracks(null);
    setHiddenGroups(new Set());
    setSearchQuery('');
    setFocusedSessionId(null);
    setWikiDoc(null);
    setUnitPanel(null);
    const params = new URLSearchParams(window.location.search);
    for (const name of ['unit', 'node', 'open', 'block']) params.delete(name);
    // Drop this project's activity on a deliberate switch. A pasted link
    // can already name the destination, in which case keep its selection.
    const leavingMonitor = composeWorkspace?.id && params.get('monitorWorkspace') === composeWorkspace.id;
    if (leavingMonitor) clearMonitor(params);
    // Do not carry a record or its filters into a newly chosen workspace.
    for (const key of [...params.keys()]) if (/^rm(_|Tools$|$)/.test(key)) params.delete(key);
    const q = params.toString().replace(/%3A/gi, ':');
    const next = window.location.pathname + (q ? '?' + q : '') + window.location.hash;
    if (rememberMonitor && leavingMonitor) window.history.pushState(null, '', next);
    else window.history.replaceState(window.history.state, '', next);
  }, [setSelectedPhase, putSelection, composeWorkspace?.id]);

  const handleProjectSwitch = useCallback(async (newPath, roadmapPlace, monitorReturn = false) => {
    const token = ++switchToken.current;
    setPaletteOpen(false);
    const refuse = (why) => {
      if (token !== switchToken.current) return false; // a newer switch is under way and speaks for itself
      setSwitching(null);
      setSwitchNotice({ name: newPath, why, at: Date.now() });
      return false;
    };
    setSwitching({ name: projectNameOf(newPath), path: newPath, roadmapPlace, monitorReturn, phase: 'asking', failed: null });
    try {
      const r = await wsFetch('/api/project/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(roadmapPlace || monitorReturn ? { workspaceId: newPath } : { path: newPath }),
      });
      const data = await r.json();
      if (!data.ok) {
        console.warn('[compose] project switch refused by the server');
        return refuse('refused by the server' + (data.error ? ': ' + String(data.error).slice(0, 200) : ''));
      }
      if (token !== switchToken.current) return true;
      projectChanged.current = true;
      setSwitchNotice(null);
      clearProjectPlace(!roadmapPlace && !monitorReturn && data.targetRoot !== composeWorkspace?.root);
      if (monitorReturn) {
        const record = new URLSearchParams(window.location.search).get('monitorRecord');
        if (record) window.history.replaceState({ ...window.history.state, monitorResume: { workspace: newPath, record } }, '');
      }
      if (roadmapPlace) {
        // The switch is explicit. Leave all other workspace-specific filters behind.
        const url = new URL(window.location.href);
        if (url.searchParams.get('view') === 'tree') url.searchParams.set('rmTools', 'records');
        url.searchParams.set('rm', newPath);
        for (const [key, value] of Object.entries(roadmapPlace))
          if (value) url.searchParams.set('rm_' + key, value);
        window.history.replaceState(window.history.state, '', url);
      }
      // Refresh cached workspace id BEFORE setting projectRoot — the latter
      // triggers a remount of views keyed by projectRoot (e.g., DesignView),
      // and their mount effects fire wsFetch immediately. Updating the cache
      // first guarantees those fetches carry the new X-Compose-Workspace-Id.
      await refreshWorkspace();
      if (token !== switchToken.current) return true;
      // Clear the global Ideabox state and fetch for the new workspace before
      // the root flips. The reset discards in-flight responses from the old one.
      useIdeaboxStore.getState().resetForProject();
      useVisionStore.getState().setPipelineDraft(null);
      useVisionStore.getState().refreshPipelineDraft();
      dispatchFocus({ type: 'projectSwitch' });
      setNoProjectLane(null);
      closeProjectGraph(); // COMP-COCKPIT-PROJECT-MODEL-1: a bound module shows its own workspace graph
      setProjectName(data.name);
      setProjectRoot(data.targetRoot);
      // Vision store will get new state via WebSocket broadcast
      setSwitching((at) => at && { ...at, name: data.name || at.name, phase: 'loading' });
      return true;
    } catch (error) {
      console.warn(`[compose] project switch failed: ${error?.name ?? 'error'}`);
      return refuse('the request failed (' + (error?.name ?? 'error') + ')');
    }
  }, [refreshWorkspace, clearProjectPlace, composeWorkspace?.root]);

  // The switch is over when the workspace answers and the loaded records are its own (the store names whose they are).
  const recordsOf = useRef(null);
  if (snapshotWorkspace) recordsOf.current = snapshotWorkspace;
  const switchPhase = switching && !switching.failed ? switching.phase : null;
  useEffect(() => {
    if (switchPhase !== 'loading') return undefined;
    const fail = (why) => setSwitching((at) => at && { ...at, failed: why });
    if (workspaceError) {
      fail('Its workspace could not be read: ' + (workspaceError.message || workspaceError) + '.');
      return undefined;
    }
    if (!recordsOf.current || recordsOf.current === composeWorkspace?.id) {
      setSwitching(null);
      setSwitchEpoch((n) => n + 1);
      return undefined;
    }
    const timer = setTimeout(() => fail('Its records did not arrive within ' + SWITCH_WAIT_MS / 1000 + ' seconds.'), SWITCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [switchPhase, workspaceError, composeWorkspace?.id, snapshotWorkspace]);

  // COMP-COCKPIT-FLEET-PROJECTS-2: a PROJECTS row in a project room. A lane with a Compose project switches the
  // cockpit to it through the one switch above (a no-op when it is already the project); one without shows the
  // plain line instead of any project's data.
  const handleSelectProject = useCallback(async (lane, root) => {
    const r = await selectProjectRow({ lane, root, projectRoot, switchProject: handleProjectSwitch });
    if (r.noProjectLane !== undefined) setNoProjectLane(r.noProjectLane);
    setSwitchRefused(r.refused);
  }, [projectRoot, handleProjectSwitch]);

  // ── Derived flags ───────────────────────────────────────────────────────
  // COMP-COCKPIT-FLEET-PROJECTS-2: the left bar's PROJECTS rows switch the project here, pick a Process lane elsewhere.
  const projectsMode = projectsModeFor(locateView(activeView)?.room);

  // ── Navigation ──────────────────────────────────────────────────────────
  // activeView is the flat leaf view key; the rooms and sub-tabs are derived from it
  // (`locateView`). An unknown key is ignored with one WARNING (stored navigation, deep links,
  // EntityLink), never a "View not found" page.
  const handleViewChange = useCallback((requested) => {
    const view = canonicalView(requested); // a retired key (`docs`) goes to its replacement
    if (!isViewKey(view)) {
      console.warn(`[compose] ignoring navigation to unknown view "${requested}"`);
      return;
    }
    viewChosen.current = true;
    setActiveView(view);
  }, []);
  const pickedPage = useCallback(() => { viewChosen.current = true; }, []); // a page within the first screen

  // COMP-COCKPIT-PROJECT-MODEL-1: opening a project graph (Projects home, the left bar, a Day/Process lane chip) lands on
  // the Roadmap graph. `at` changes on every open, so the same link twice still navigates.
  useEffect(() => {
    if (projectFocus?.project) { setNoProjectLane(null); handleViewChange('graph'); }
  }, [projectFocus?.project, projectFocus?.lane, projectFocus?.at, handleViewChange]);

  // A room re-opens on the view last used in it.
  const lastByRoom = useRef({});
  useEffect(() => {
    const loc = locateView(activeView);
    if (loc) { lastByRoom.current[loc.top] = activeView; if (loc.room) lastByRoom.current[loc.room] = activeView; }
  }, [activeView]);

  // Where the approvals page was opened from, for its way back; opened by its address it goes back to the Overview.
  const gatesFrom = useRef('first');
  useEffect(() => { if (activeView !== 'gates') gatesFrom.current = activeView; }, [activeView]);
  const [focusedGateId, setFocusedGateId] = useState(null);
  const clearFocusedGate = useCallback(() => setFocusedGateId(null), []);

  // COMP-COCKPIT-RIBBON-TOP-1: Esc from a project room's top level goes back to Day. Esc keeps every other meaning: it is
  // ignored while typing, over a dialog or the palette, and when another handler already took it.
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || menuOpen()) return; // an open menu takes its own Escape first
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [aria-expanded="true"]')) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = escapeTarget(activeView);
      if (target) handleViewChange(target);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [activeView, handleViewChange]);
  useMenuManners();

  // ── Layout persistence ───────────────────────────────────────────────────
  const viewAtMount = useRef(activeView);
  const viewNavigated = useRef(false);
  useEffect(() => {
    // The shared localStorage view is written only after this tab first navigates: a fresh tab's mount must not
    // overwrite the room another tab left open, which the palette offers as "Back to ...".
    if (activeView !== viewAtMount.current) viewNavigated.current = true;
    if (viewNavigated.current) localStorage.setItem('compose:activeView', activeView);
    try { sessionStorage.setItem('compose:activeView', activeView); } catch { /* ignore */ }
  }, [activeView]);

  // COMP-AUDIT-17: persist the focused feature; a code that no longer resolves to any item is cleared once items load.
  useEffect(() => {
    try {
      if (focusedFeature) localStorage.setItem(FOCUS_STORAGE_KEY, focusedFeature);
      else localStorage.removeItem(FOCUS_STORAGE_KEY);
    } catch { /* ignore */ }
  }, [focusedFeature]);
  useEffect(() => {
    if (focusedFeature && items.length > 0 && !featureCodeResolves(items, focusedFeature)) {
      console.warn(`[compose] focused feature "${focusedFeature}" no longer resolves to any item; clearing focus`);
      dispatchFocus({ type: 'reconcile', items });
    }
  }, [focusedFeature, items]);

  useEffect(() => {
    if (selectedTrack) localStorage.setItem('compose:selectedTrack', selectedTrack);
    else localStorage.removeItem('compose:selectedTrack');
  }, [selectedTrack]);

  useEffect(() => {
    if (selectedItemId) sessionStorage.setItem('vision-selectedItemId', selectedItemId);
    else sessionStorage.removeItem('vision-selectedItemId');
  }, [selectedItemId]);

  useEffect(() => {
    try {
      if (visibleTracks) localStorage.setItem('compose:visibleTracks', JSON.stringify([...visibleTracks]));
      else localStorage.removeItem('compose:visibleTracks');
    } catch { /* ignore */ }
  }, [visibleTracks]);

  // ── Apply settings defaultView on first WS connect ──────────────────────
  const defaultViewApplied = useRef(false);
  useEffect(() => {
    if (defaultViewApplied.current || viewChosen.current) return;
    if (settings?.ui?.defaultView) {
      // COMP-AUDIT-17: applied only if reachable by clicks in the visible tabs and not known-absent; else Home.
      const { view, fellBackFrom } = resolveDefaultView(settings.ui.defaultView, VIEW_KEYS);
      if (fellBackFrom) console.warn(`[compose] default view "${fellBackFrom}" is not reachable; showing Day`);
      handleViewChange(view);
      defaultViewApplied.current = true;
    }
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── A key that is not a view falls back to Home with one WARNING naming it. An optional tool keeps its own room and says
  // there whether it is being checked or unavailable (COMP-OVERVIEW-2, ToolGate): never another room in its place. ──
  useEffect(() => {
    const { view, fellBackFrom } = resolveStoredView(activeView);
    if (fellBackFrom && view !== activeView) {
      console.warn('[compose] "' + fellBackFrom + '" is not a view; showing Home');
      handleViewChange(view);
    }
  }, [activeView, handleViewChange]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // Find work never opens over another open window (a half-filled form): only over the page, or to close itself.
        const covered = document.querySelector('[role="dialog"][data-state="open"]:not([data-side]), [aria-modal="true"]');
        setPaletteOpen(open => !open && !covered);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); setCreateOpen(true); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ── Memoized filtering ──────────────────────────────────────────────────
  const filteredItems = useMemo(() => {
    let result = items;
    if (selectedPhase) result = result.filter(i => i.phase === selectedPhase);
    if (selectedTrack) {
      result = result.filter(i => trackName(i) === selectedTrack);
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(i =>
        i.title.toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q)
      );
    }
    return result;
  }, [items, selectedPhase, selectedTrack, searchQuery]);

  const phaseFilteredItems = useMemo(() => {
    if (!selectedPhase) return items;
    return items.filter(i => i.phase === selectedPhase);
  }, [items, selectedPhase]);

  const phaseFilteredGates = useMemo(
    () => gatesForPhase(items, gates, selectedPhase),
    [items, gates, selectedPhase],
  );

  const filteredConnections = useMemo(() => {
    if (!selectedPhase && !selectedTrack && !searchQuery) return connections;
    const ids = new Set(filteredItems.map(i => i.id));
    return connections.filter(c => ids.has(c.fromId) && ids.has(c.toId));
  }, [connections, filteredItems, selectedPhase, selectedTrack, searchQuery]);

  // COMP-UX-1c: Derived build state map for graph overlays
  const buildStateMap = useMemo(
    () => computeBuildStateMap(activeBuild, items, connections, gates),
    [activeBuild, items, connections, gates],
  );

  // COMP-VIS-1: Derived agent topology overlay for graph
  const agentOverlay = useMemo(
    () => computeAgentOverlay(spawnedAgents, agentRelays),
    [spawnedAgents, agentRelays],
  );

  // Context selection handler (must be before handleSelect which depends on it)
  const onContextSelect = useCallback((selection) => {
    setContextSelection(selection);
  }, []);

  // Vision callbacks (must be before COMP-UX-1f hooks that depend on handleSelect)
  const handleSelect = useCallback((id) => {
    const off = contextOpen && selectedNow.current.id === id; // the picked item again: deselect, or show it when its panel is closed
    setSelectedItemId(off ? null : id);
    onContextSelect(off ? null : { type: 'item', id });
  }, [contextOpen, onContextSelect, setSelectedItemId]);

  // A pick made in the roadmap's Graph or Map (`row` null: it was closed there). The room shows the record itself, so a closed
  // side panel stays closed; an open one follows.
  const handleRoadmapPick = useCallback((row, matches) => {
    const item = row ? items.find((i) => { const code = itemFeatureCode(i); return !!code && matches(code); }) : null;
    // The shell and sub-apps get one code. A short name shared by multiple
    // projects cannot identify this record, even if its full ID is selected.
    const code = row?.code && matches(row.code) ? row.code : row?.id;
    putSelection(item?.id ?? null, row && !item ? { id: row.id, code, title: row.title || '', matches } : null);
    if (item && !contextOpen) keepPanelClosed.current = true;
    onContextSelect(item ? { type: 'item', id: item.id } : null);
  }, [items, contextOpen, putSelection, onContextSelect]);
  useEffect(() => { // the records arrived after the pick: the tracked item takes its place
    if (roadmapPick && items.some((i) => itemFeatureCode(i) && roadmapPick.matches(itemFeatureCode(i)))) handleRoadmapPick(roadmapPick, roadmapPick.matches);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps -- only new records can change the answer

  // COMP-AGT: Stop a spawned agent via the vision-server API
  const handleStopAgent = useCallback(async (agentId, attemptId) => {
    try {
      const res = await wsFetch(`/api/agent/${encodeURIComponent(agentId)}/stop`, {
        body: JSON.stringify({ attemptId }),
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
      });
      if (!res.ok) notify((await res.json().catch(() => null))?.error || `Could not stop agent (${res.status})`, 'error');
    } catch (err) {
      console.error(`[App] Failed to stop agent ${agentId}:`, err.message);
      notify(`Could not stop agent: ${err.message}`, 'error');
    }
  }, []);

  // COMP-UX-1f: Build lifecycle — detect transitions and update ops strip / graph
  const prevBuildRef = useRef(activeBuild);
  useEffect(() => {
    const prev = prevBuildRef.current;
    if (!prev && activeBuild) {
      // Build started — context panel auto-selects the feature item if available
      if (activeBuild.featureItemId) {
        handleSelect(activeBuild.featureItemId);
      }
    } else if (prev && !activeBuild) {
      // Build ended — if failed, the error is already surfaced via recentErrors → OpsStrip
      // On success, OpsStrip's flash animation is driven by the 'done' entry type
      // Graph overlays clear automatically since buildStateMap derives from activeBuild
    }
    prevBuildRef.current = activeBuild;
  }, [activeBuild]); // eslint-disable-line react-hooks/exhaustive-deps

  // COMP-COCKPIT-12: a Fleet pill opens the Sessions tab on its Fleet pane.
  // COMP-COCKPIT-URL-SYNC-1: a `?pane=` on a sessions link opens that pane.
  const [sessionsPane, setSessionsPane] = useState(() => { const u = parseUrl(window.location.search, '', null); return u.view === 'sessions' ? (u.pane ?? 'sessions') : 'fleet'; }); // COMP-COCKPIT-RULE-DEFAULT-1: open on the populated pane
  const [focusedSessionId, setFocusedSessionId] = useState(null);
  useEffect(() => {
    if (activeView !== 'sessions' || sessionsPane !== 'sessions') setFocusedSessionId(null);
  }, [activeView, sessionsPane]);
  const handleOpenFleet = useCallback(() => {
    setSessionsPane('fleet');
    handleViewChange('sessions');
  }, [handleViewChange]);

  // COMP-COCKPIT-URL-SYNC-1: the URL follows the tab and pane. A change pushes `?view=[&pane=]` (the ribbon hash is dropped
  // off Day); the first run only normalises the load URL (replace, no entry); `popstate` reads view and pane back, and the
  // Day view re-reads its own hash when it remounts. State that already matches the URL never pushes.
  // COMP-UI-LINKS-3: the Wiki's pane rides the URL too (`wikiPane` is what WikiView reports; null until it first mounts). A pane
  // that only fills in a URL already on this view without one (the Wiki's first report) replaces the entry: one tab switch, one Back step.
  const [wikiPane, setWikiPane] = useState(() => (parseUrl(window.location.search, '', null).view === 'wiki' ? parseUrl(window.location.search, '', null).pane : null));
  const urlSynced = useRef(false);
  useEffect(() => {
    const state = { view: activeView, pane: activeView === 'wiki' ? wikiPane : sessionsPane };
    if (urlSynced.current && sameUrlState(window.location.search, state)) return;
    const { ribbonHash } = parseUrl(window.location.search, window.location.hash, isRibbonHash);
    const cur = parseUrl(window.location.search, '', null);
    const fillsPane = cur.view === state.view && cur.pane === null;
    const url = `${window.location.pathname}${buildUrl({ ...state, ribbonHash }, window.location.search)}`;
    if (urlSynced.current && !fillsPane) window.history.pushState(withoutRoomReturn(window.history.state), '', url);
    else window.history.replaceState(window.history.state, '', url);
    urlSynced.current = true;
  }, [activeView, sessionsPane, wikiPane]);
  // COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: the unit record panel over any view; its address is `unit=<id>` (lib/url-state.js),
  // the only copy. A view change drops it from the URL (buildUrl), and this effect, declared after the writer, follows the URL,
  // so the panel closes on a tab change and an `openView` that pushed its own URL (Day's Roadmap entry) alike.
  const [unitPanel, setUnitPanel] = useState(() => parseUrl(window.location.search, '', null).unit ?? null);
  useEffect(() => { setUnitPanel(parseUrl(window.location.search, '', null).unit ?? null); }, [activeView]);
  // Day's own block panel shows the unit beside its block when it has one; it says so here and the host stays out of the way.
  const [dayHeldUnit, setDayHeldUnit] = useState(null);
  const writeUnit = useCallback((id, { replace = false } = {}) => {
    const next = typeof id === 'string' && id ? id : null;
    setUnitPanel(next);
    if ((parseUrl(window.location.search, '', null).unit ?? null) === next) return;
    const { ribbonHash } = parseUrl(window.location.search, window.location.hash, isRibbonHash);
    const state = { view: activeView, pane: activeView === 'wiki' ? wikiPane : sessionsPane, ribbonHash, unit: next };
    // `replace`: the unit is what this view was opened for (Overview to Day), so one Back leaves the view again.
    window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', `${window.location.pathname}${buildUrl(state, window.location.search)}`);
  }, [activeView, wikiPane, sessionsPane]);
  const openUnit = useCallback((id, options) => writeUnit(id, { replace: options?.replace === true }), [writeUnit]);
  const closeUnit = useCallback(() => writeUnit(null), [writeUnit]);
  const unitLinkOpens = settings?.ui?.unit_link_opens === 'board' ? 'board' : 'panel';
  useEffect(() => {
    const onPop = (event) => {
      const { view, pane, unit } = parseUrl(window.location.search, '', null);
      setUnitPanel(unit ?? null); // COMP-USABILITY-S4: Back to a URL with `unit=` re-opens that panel; to one without, closes it
      if (!view) return;
      const saved = returningTo(event.state, composeWorkspace?.id, view, pane);
      if (saved) requestRoomFocus(saved.room, saved.focus);
      viewChosen.current = true;
      setActiveView(view);
      if (view === 'sessions') setSessionsPane(pane ?? 'sessions');
      else if (view === 'wiki' && pane) setWikiPane(pane);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [composeWorkspace?.id]);

  // COMP-UX-1f: OpsStrip feature click → select item in context panel
  const handleOpsSelectFeature = useCallback((featureCode) => {
    if (!featureCode) return;
    const item = items.find(i =>
      // COMP-UI-AUDIT-FIXES-1 (row 24): stored code only, no title substring match.
      itemFeatureCode(i) === featureCode
    );
    if (item) handleSelect(item.id);
  }, [items, handleSelect]);

  // COMP-UX-1f: Listen for feature code pre-selection from agent bar
  useEffect(() => {
    const handler = (e) => {
      const { featureCode } = e.detail || {};
      if (!featureCode) return;
      // COMP-PLAN-LOOK-1 fix r1: an event asks to OPEN the entry, so it selects idempotently (handleSelect toggles off).
      const item = items.find((i) => itemFeatureCode(i) === featureCode);
      if (item) { setSelectedItemId(item.id); onContextSelect({ type: 'item', id: item.id }); }
    };
    window.addEventListener('compose:select-feature', handler);
    return () => window.removeEventListener('compose:select-feature', handler);
  }, [items, onContextSelect]);

  // COMP-OBS-LOOPS — REST callbacks for the right panel.
  // The panel calls these; server broadcasts `openLoopsUpdate` which the WS
  // handler patches into the items slice, so no local optimistic update needed.
  const findItemByFeature = useCallback((featureCode) => {
    return items.find(i => i.lifecycle?.featureCode === featureCode) || null;
  }, [items]);
  const handleAddLoop = useCallback(async (featureCode, fields) => {
    const item = findItemByFeature(featureCode);
    if (!item) throw new Error(`No item found for feature ${featureCode}`);
    const workspace = composeWorkspace?.id;
    if (!workspace || workspace !== getWorkspaceId() || workspace !== useVisionStore.getState().snapshotWorkspace)
      throw new Error('Check the active project and try again.');
    const r = await wsFetch(`/api/vision/items/${encodeURIComponent(item.id)}/loops`, {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(fields),
    });
    if (!r.ok) throw await loopRefusal(r);
  }, [findItemByFeature, composeWorkspace?.id]);
  const handleResolveLoop = useCallback(async (featureCode, loopId, { note, discussion }) => {
    const item = findItemByFeature(featureCode);
    if (!item) throw new Error(`No item found for feature ${featureCode}`);
    const workspace = composeWorkspace?.id;
    if (!workspace || workspace !== getWorkspaceId() || workspace !== useVisionStore.getState().snapshotWorkspace)
      throw new Error('Check the active project and try again.');
    const r = await wsFetch(`/api/vision/items/${encodeURIComponent(item.id)}/loops/${encodeURIComponent(loopId)}/resolve`, {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ note, discussion }),
    });
    if (!r.ok) throw await loopRefusal(r);
  }, [findItemByFeature, composeWorkspace?.id]);

  // ── Snapshot provider ───────────────────────────────────────────────────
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

  // ── Auto-open context panel on selection ────────────────────────────────
  useEffect(() => {
    // On a phone the panel covers the page, so the design document waits there until it is asked for.
    if (keepPanelClosed.current) { keepPanelClosed.current = false; return; }
    if (contextSelection && !contextOpen && !(contextSelection.type === 'design-doc' && window.innerWidth < 640)) {
      setContextOpen(true);
      saveContextOpen(true);
    }
  }, [contextSelection]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── COMP-DESIGN-1c: Auto-show DesignDocPanel when entering design view ──
  useEffect(() => {
    if (activeView === 'design') {
      setContextSelection({ type: 'design-doc' });
      if (window.innerWidth < 640) setContextOpen(false);
    } else if (contextSelection?.type === 'design-doc') {
      setContextSelection(null);
    }
  }, [activeView]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── COMP-COCKPIT-3: refresh past-builds history when the view opens (and on Home) ──────
  // COMP-UI-GATES-IN-DRAWER-1 (#13): the alert drawer leaves out gates older than the last build, so the history is read once
  // at load too (the Compose gate publisher reads it from the store).
  // Fix r1 (H2): re-read per project, so the gate cutoff never uses the previous project's history.
  useEffect(() => { fetchBuildHistory(); }, [fetchBuildHistory, composeWorkspace?.id]);
  useEffect(() => {
    // COMP-AUDIT-18: Home shows "Recent builds" too.
    if (activeView === 'build-history' || activeView === 'dashboard') {
      fetchBuildHistory();
    }
  }, [activeView, projectRoot, fetchBuildHistory]);
  useHistoryAfterBuild(activeBuild, buildHistory, fetchBuildHistory);

  // ── Callbacks ───────────────────────────────────────────────────────────
  const clearSelection = useCallback(() => {
    setSelectedItemId(null);
    onContextSelect(null);
  }, [onContextSelect, setSelectedItemId]);

  // COMP-ROOM-PROJECT R01: named views of this project, kept in this tab. Opening one moves the whole shell.
  const savedViews = useSavedViews({
    workspace: composeWorkspace?.id ?? null, root: projectRoot, view: activeView, items,
    ready: !!composeWorkspace?.id && snapshotWorkspace === composeWorkspace.id,
    item: selectedItem, focus: focusedFeature, phase: selectedPhase, track: selectedTrack, tracks: visibleTracks, groups: hiddenGroups,
    panel: contextOpen,
  }, {
    phase: setSelectedPhase, track: setSelectedTrack, tracks: setVisibleTracks, groups: setHiddenGroups,
    focus: (code) => dispatchFocus(code ? { type: 'focus', item: { featureCode: code } } : { type: 'clear' }),
    select: (id, panel) => {
      if (!id) { putSelection(null); onContextSelect(null); return; } // the view's own address says what is picked
      keepPanelClosed.current = !panel;
      if (!panel) setContextOpen(false);
      putSelection(id);
      onContextSelect({ type: 'item', id });
    },
    remount: () => setSwitchEpoch((n) => n + 1),
  });

  const toggleContext = useCallback(() => {
    setContextOpen(v => {
      saveContextOpen(!v);
      return !v;
    });
  }, []);



  const handleUpdate = useCallback((id, data, was) => updateItem(id, data, was), [updateItem]);

  const handleCreate = useCallback(async () => {
    const phase = selectedPhase || 'vision';
    const result = await runVisionMutation('Create item', () => createItem({
      type: 'task',
      title: 'New item',
      description: '',
      status: 'planned',
      confidence: 0,
      phase,
    }));
    if (result?.id) {
      handleSelect(result.id);
    }
  }, [createItem, selectedPhase]);

  // COMP-AUDIT-8: the empty-state CTA opens the New Feature scaffold dialog
  // (feature.json + ROADMAP row), not the generic item dialog.
  const handleCreateFeature = useCallback(() => setNewFeatureOpen(true), []);

  // COMP-COCKPIT-5: the ONLY correct emptiness signal — every view receives
  // pre-filtered data, so they cannot distinguish "empty project" from
  // "filters exclude everything" locally. Computed from raw store items.
  const isEmptyProject = items.length === 0;

  const handleDelete = useCallback(async (id) => {
    const result = await deleteItem(id);
    if (result?.error) return;
    if (selectedItemId === id) {
      setSelectedItemId(null);
      onContextSelect(null);
    }
  }, [deleteItem, selectedItemId, onContextSelect]);

  // Fix r1 (M5): a gate with no owning item (the create route accepts `itemId: null`) has no item to select; a pending one
  // focuses its own alert drawer row instead (`focusGateRow`), and a decided one its row in Review > Approvals. Returns
  // whether the jump was handled.
  // Fix r2 (H1): a jump that names its project (the drawer row's Open) opens nothing unless the store's records are that
  // project's (`snapshotWorkspace`, named by the server's snapshot): mid-switch the store can still hold the previous
  // project's item and gate under the same id. The item panel's own decision then goes through the store's resolve,
  // which refuses records that are not the open project's (useVisionStore.js `resolveGate`).
  const handleOpenGate = useCallback((gateId, { workspaceId } = {}) => {
    if (workspaceId !== undefined && (!workspaceId || workspaceId !== snapshotWorkspace)) {
      console.warn(`[gates] Open of ${gateId} for project ${workspaceId ?? '(none)'} ignored: the loaded records are ${snapshotWorkspace ?? 'not placed yet'}`);
      return false;
    }
    const gate = gates.find(g => g.id === gateId);
    if (!gate) return false;
    if (gate.itemId && items.some(item => item.id === gate.itemId)) {
      setSelectedItemId(gate.itemId);
      onContextSelect({ type: 'item', id: gate.itemId });
      return true;
    }
    if (isPendingGate(gate)) { focusGateRow(gate.id); return true; }
    if (!isPastGate(gate)) return false;
    setFocusedGateId(gate.id);
    handleViewChange('gates');
    return true;
  }, [gates, items, onContextSelect, snapshotWorkspace, handleViewChange]);

  // COMP-UI-GATES-IN-DRAWER-1 (#62): a gate is resolved in the alert drawer. Jumping to a gate
  // (EntityLink, a timeline event, a Stratum flow gate, the drawer row's Open) selects its item, whose detail panel shows the
  // gate banner with the same Approve / Revise / Kill. A gate that is gone does nothing (no item is derivable from it).
  const openGate = handleOpenGate;

  // The way from a budget warning to its feature and back. The view stays, only the panel beside it changes; what the panel
  // showed before rides along and is put back.
  const openFeatureBudget = useCallback((code, { workspaceId } = {}) => {
    if (!workspaceId || workspaceId !== snapshotWorkspace) {
      console.warn('[budget] Open ignored: the warning belongs to another project than the loaded records');
      return false;
    }
    const item = findItemByFeature(code);
    if (!item) { notify('This feature is not on the board any more.', 'warn'); return false; }
    setContextSelection((current) => ({
      type: 'item', id: item.id,
      budget: { requestedAt: Date.now(), back: current?.budget?.back ?? { selection: current, selectedItemId, open: contextOpen } },
    }));
    setSelectedItemId(item.id);
    setContextOpen(true);
    return true;
  }, [findItemByFeature, snapshotWorkspace, selectedItemId, contextOpen]);
  const leaveFeatureBudget = useCallback(() => {
    const back = contextSelection?.budget?.back;
    if (!back) return;
    setContextSelection(back.selection);
    setSelectedItemId(back.selectedItemId);
    setContextOpen(back.open);
    keepPanelClosed.current = !back.open;
    document.querySelector('[data-testid="notify-chip"]')?.focus?.(); // the door the warning was opened from
  }, [contextSelection]);

  // A03-N1: with a shared roadmap store its records are not session items, so a link asks the roadmap too.
  const onRoadmap = useRoadmapNames(composeWorkspace?.id ?? null, activeView);
  // COMP-COCKPIT-8: jump to a feature's vision item by feature code.
  const openFeature = useCallback((code) => {
    if (!code) return;
    const item = items.find(i =>
      i.featureCode === code || i.feature_code === code || i.lifecycle?.featureCode === code
    );
    // A link opens, so it selects outright (handleSelect would close the picked one).
    if (item) { setSelectedItemId(item.id); onContextSelect({ type: 'item', id: item.id }); return; }
    // A record that only the roadmap holds opens there, by the same address as every other link to a record.
    const href = onRoadmap(code) && featureHref({ workspace: composeWorkspace?.id }, code);
    if (!href) return;
    window.history.pushState(null, '', window.location.pathname + href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, [items, onRoadmap, composeWorkspace?.id, onContextSelect, setSelectedItemId]);

  // COMP-COCKPIT-8: resolvability check so EntityLink can degrade to plain
  // text for targets that no longer exist (stale gate ids, unknown codes).
  const canNavigate = useCallback((kind, id) => {
    if (!id) return false;
    switch (kind) {
      case 'gate': return gates.some(g => g.id === id);
      case 'item': return items.some(i => i.id === id);
      case 'feature': return items.some(i =>
        i.featureCode === id || i.feature_code === id || i.lifecycle?.featureCode === id) || onRoadmap(id);
      case 'view': return true;
      // COMP-UI-LINKS-2: a Cadence unit, a Stratum step and a Fleet session are resolved by the room they open (an unknown
      // one lands on an empty selection, not a crash), so an empty id is unresolvable. COMP-UI-LINKS-2-FU-1: a room whose
      // package is unavailable (`no`) would send the click to Day, so its links are text. The Fleet room (the Sessions tab) is
      // not package-gated (PACKAGE_GATED_VIEWS: ops, stratum, cadence, wiki), so a session link needs no availability check.
      case 'unit': return typeof id === 'string' && id.length > 0 && cadenceAvail !== 'no';
      case 'step': return typeof id === 'string' && id.length > 0 && stratumAvail !== 'no';
      case 'session': return typeof id === 'string' && id.length > 0;
      // a repo doc opens in the Wiki tab: with no Wiki tab (no wiki package built in, or its server off) the path stays text
      case 'file': return typeof id === 'string' && id.length > 0 && wikiTab.availability !== 'no';
      // COMP-PLAN-LOOK-1 fix r2: an absolute home-dir path opens on the Mac through `openLocalFile` (no room needed); without this
      // case every localfile link (inbox, roadmap map, Live work records) fell to `default` and rendered as text.
      case 'localfile': return isSafeLocalPath(id);
      default: return false;
    }
  }, [gates, items, onRoadmap, wikiTab.availability, cadenceAvail, stratumAvail]);

  // (navigateToWiki is declared here, ahead of navigationValue, which hands it to rooms as `openFile`; comment above its old spot)
  const [wikiDoc, setWikiDoc] = useState(null);
  // COMP-UI-LINKS-3: every caller (roadmap file buttons, gate artifacts, row and node double-clicks) goes through `canNavigate('file')`:
  // with no Wiki tab the click does nothing here (the controls render as text with the reason) rather than switching to a room that bounces to Day.
  // A14-F2: with no Wiki a document of the project opens in the shell's own reader, over the room the person is in.
  const [localDoc, setLocalDoc] = useState(null);
  const navigateToWiki = useCallback((path, options) => {
    if (!canNavigate('file', typeof path === 'string' && path ? path : 'wiki') || (wikiTab.availability === 'unknown' && readsDocument(path))) { // V2.1 050: before the Wiki answers, read here
      if (readsDocument(path)) { setLocalDoc({ path: path.replace(/#.*$/, ''), hostId: composeWorkspace?.id }); return; }
      notify(wikiUnavailableMessage(typeof path === 'string' ? path : null), 'warn'); // COMP-UI-LINKS-4: a refused doc request always says why
      return;
    }
    setWikiDoc(typeof path === 'string' && path ? { path, hostId: composeWorkspace?.id, ledgerCitation: options?.ledgerCitation === true } : null);
    handleViewChange('wiki');
  }, [handleViewChange, canNavigate, wikiTab.availability, composeWorkspace?.id]);
  // COMP-UI-LINKS-4: a doc asked for while the Wiki was still being checked, when the check comes back `no`, says so once before
  // it is dropped (COMP-OVERVIEW-2: the room stays and says the Wiki is unavailable). Leaving the Wiki drops it silently.
  useEffect(() => {
    if (!wikiDoc) return;
    const refused = activeView === 'wiki' && wikiTab.availability === 'no';
    if (activeView === 'wiki' && !refused && wikiDoc.hostId === composeWorkspace?.id) return;
    if (refused && readsDocument(wikiDoc.path)) setLocalDoc({ path: wikiDoc.path.replace(/#.*$/, ''), hostId: wikiDoc.hostId });
    else if (refused && wikiDoc.path) notify(wikiUnavailableMessage(wikiDoc.path), 'warn');
    setWikiDoc(null);
  }, [activeView, wikiDoc, wikiTab.availability, composeWorkspace?.id]);

  // COMP-UI-LINKS-1: a cross-room jump (Fleet → a Cadence unit, a room → a Fleet session, a Stratum run → its step). The focus is
  // filed in roomFocus.js and read by the room when it mounts; 'fleet' is the Sessions tab's Fleet pane.
  const openRoom = useCallback((room, focus) => {
    requestRoomFocus(room, focus);
    if (room === 'fleet') handleOpenFleet();
    else handleViewChange(room);
  }, [handleOpenFleet, handleViewChange]);

  // Resolve against the current snapshot at click time. A stale or ambiguous
  // link stays in Stratum's run-scoped list. No gate is decided by this jump.
  const openFlowGate = useCallback((runId, stepId) => {
    const gate = pendingFlowGate(useVisionStore.getState(), composeWorkspace?.id, runId, stepId);
    if (!gate || !attentionSink.read().some(row => row.kind === 'compose-gate' &&
        row.gateRef?.workspaceId === composeWorkspace.id && row.gateRef.gateId === gate.id &&
        row.flowId === runId && row.stepId === stepId)) return false;
    focusGateRow(gate.id);
    return true;
  }, [composeWorkspace?.id]);

  // COMP-UI-GATES-IN-DRAWER-1: a gate by id for the drawer's gate controls (its artifact snapshot).
  // Fix r1 (H1): one answer for the drawer: may this row's gate be decided here, now (gatePublishers.js `gateStateFor`).
  // Fix r2 (H1): `recordsWorkspace` is whose records the store holds; a row is decided only when it, the open workspace
  // and the row's own agree.
  const gateOf = useCallback((id, scope) => gateStateFor({ gates, gateId: id, scope, workspaceId: composeWorkspace?.id ?? null, connected, recordsWorkspace: snapshotWorkspace }),
    [gates, composeWorkspace?.id, connected, snapshotWorkspace]);

  // COMP-COCKPIT-8: navigation context value consumed by EntityLink.
  const navigationValue = useMemo(() => ({
    rememberRoom: (room, focus) => rememberRoom(composeWorkspace?.id, room, focus, activeView),
    openItem: handleSelect,
    openGate,
    openFeatureBudget,
    openView: handleViewChange,
    openFeature,
    canNavigate,
    openRoom,
    openFlowGate,
    openFile: navigateToWiki,
    readsDocument, // A14-F2: which documents `openFile` reads here while the Wiki is off (EntityLink.jsx `canOpenFile`)
    openLocalFile, // COMP-INBOX-LOCAL-FILE-LINKS-1: an absolute home-dir path opens on the Mac (POST /api/fleet/open-path)
    resolveGate, // COMP-UI-GATES-IN-DRAWER-1: the alert drawer's Approve / Revise / Kill (the store's one resolve request)
    gateOf,
    // COMP-USABILITY-S4: the one open-unit door (EntityLink kind `unit` uses it while `unitLinkOpens` is 'panel'), the open
    // unit (Day reads it to open its own block panel) and Day's claim on it
    openUnit, closeUnit, unit: unitPanel, unitLinkOpens, holdUnit: setDayHeldUnit,
  }), [activeView, composeWorkspace?.id, handleSelect, openGate, openFeatureBudget, handleViewChange, openFeature, canNavigate, openRoom, openFlowGate, navigateToWiki, resolveGate, gateOf,
    openUnit, closeUnit, unitPanel, unitLinkOpens]);

  const handleCreateConnection = useCallback(async (data) => {
    return createConnection(data);
  }, [createConnection]);

  const handleDeleteConnection = useCallback(async (id) => {
    return deleteConnection(id);
  }, [deleteConnection]);

  const handleRefreshBuild = refreshBuilds;

  const handleSelectStep = useCallback((stepId, target) => {
    onContextSelect(stepId ? { type: 'step', id: stepId, target } : null);
  }, [onContextSelect]);

  // COMP-UX-1e: View in Graph / View in Tree from context panel
  // Ensures the target item is visible by adding its track to visibleTracks
  // and clearing selectedTrack if it would hide the item.
  const ensureItemVisible = useCallback((itemId) => {
    const item = items.find(i => i.id === itemId);
    if (!item) return;
    const trackOfItem = trackName(item);
    // If selectedTrack is filtering out this item, clear it
    if (selectedTrack && trackOfItem && selectedTrack !== trackOfItem) {
      setSelectedTrack(null);
    }
    // If visibleTracks is set and doesn't include this item's track, add it
    if (trackOfItem && visibleTracks && !visibleTracks.has(trackOfItem)) {
      setVisibleTracks(prev => {
        const next = new Set(prev);
        next.add(trackOfItem);
        return next;
      });
    }
  }, [items, selectedTrack, visibleTracks]);

  const handleViewInGraph = useCallback((itemId) => {
    ensureItemVisible(itemId);
    setSelectedItemId(itemId);
    onContextSelect({ type: 'item', id: itemId });
    handleViewChange('graph');
  }, [handleViewChange, onContextSelect, ensureItemVisible]);

  const handleViewInTree = useCallback((itemId) => {
    ensureItemVisible(itemId);
    setSelectedItemId(itemId);
    onContextSelect({ type: 'item', id: itemId });
    handleViewChange('tree');
  }, [handleViewChange, onContextSelect, ensureItemVisible]);

  // COMPOSE-DOCS-RETIRE-1: a file click lands on Library > Wiki. COMP-ROADMAP-DOC-LINKS-1: with a path it opens that doc
  // (WikiView matches the path to a wiki note: the feature hub's list, then COMP-WIKI-DOC-PATH-LINKS-1's path lookup for any
  // other repo path); without one, or when neither finds the file, the feature hub stays open.
  // `wikiDoc` is a new object per request so the same doc can be asked for twice, and it is dropped once the view leaves the wiki.
  // Double-click on a tree row or graph node. handleSelect toggles, and the two clicks before a dblclick select then deselect,
  // so this sets the selection outright (the wiki view reads the selected item's feature).
  const openItemDoc = useCallback((id) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    setSelectedItemId(id);
    onContextSelect({ type: 'item', id });
    navigateToWiki(primaryDocPath(item));
  }, [items, onContextSelect, navigateToWiki]);

  // COMP-PROJECT-GRAPH-DOC-PANEL-1 r2: a project graph click fills this app's right panel. An item in the bound
  // workspace's store takes the List view's path (handleSelect's selection, set outright); any other item shows
  // read-only from the graph's own data. A double-click carries the doc, which the panel shows in its Doc tab.
  const handleProjectItemSelect = useCallback((pick) => {
    const sel = projectItemSelection(pick, items, composeWorkspace?.root ?? null);
    if (sel.storeId) setSelectedItemId(sel.storeId);
    onContextSelect(sel);
  }, [items, composeWorkspace?.root, onContextSelect]);

  // A read-only project item stays in the panel only while its project graph is showing.
  useEffect(() => {
    if (contextSelection?.external && !(activeView === 'graph' && projectFocus?.project)) setContextSelection(null);
  }, [activeView, projectFocus?.project, contextSelection?.external]);

  // COMP-OVERVIEW-2: one shell everywhere. The Overview draws its own rail and header; every other view gets the same ones from
  // RoomFrame, with these slots: the project switch, the one search (the palette), status, alerts and More controls.
  const onFirst = activeView === 'first';
  const showFirst = onFirst && !switching;
  // The Overview stays mounted, hidden, once it has been shown: Back or Esc returns to the page, filter and drawer left there.
  const overviewSeen = useRef(false);
  overviewSeen.current ||= showFirst;
  const ownBrowser = React.useSyncExternalStore(watchDesktop, localDesktop);
  const canCreateFeature = ownBrowser || getAuthMode() === 'mobile-paired' || !!getSensitiveToken();
  const overviewShell = {
    onCreateFeature: canCreateFeature ? handleCreateFeature : null,
    checkingBrowser: ownBrowser === null,
    availability, workspaceId: composeWorkspace?.id,
    wikiWorkspace: wikiTab.available ? wikiTab.workspace : null,
    openMonitorProject: id => handleProjectSwitch(id, null, true),
    lastByRoom: lastByRoom.current,
    readingKey: switching ? null : JSON.stringify([composeWorkspace?.id, composeWorkspace?.root, switchEpoch]),
    onSearch: () => setPaletteOpen((v) => !v),
    project: <ProjectSwitchPopover brand={false} projectName={switching?.name ?? projectName} projectRoot={projectRoot} onSwitch={handleProjectSwitch} />,
    // fix r2 (Astra Q4): agent and fleet detail behind one labelled Status control; the alert chip is drawn on every
    // Overview page but home, where Attention's one count opens the same tray (`alertsTray`, no chip)
    // while a switch is loading, status and alerts still describe the old project, so they are not drawn
    views: switching ? null : (
      <SavedViews workspace={projectRoot ? composeWorkspace?.id ?? null : null} suggest={savedViews.suggest} take={savedViews.take} onOpen={savedViews.open} mode={isDark ? 'dark' : 'light'} />
    ),
    status: switching ? null : <StatusControl workspace={JSON.stringify([composeWorkspace?.id, composeWorkspace?.root])} />,
    alerts: switching || allRoomsOpen ? null : <NotifyChip onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={activeView === 'day'} />,
    alertsQuiet: switching || allRoomsOpen ? null : <NotifyChip name="Alerts" onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={false} />,
    alertsTray: <NotifyChip chipless onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={false} />,
    controls: (
      <HeaderControls
        collapsed
        connected={connected}
        activeBuild={activeBuild}
        launchOpen={launchOpen}
        onLaunchOpenChange={setLaunchOpen}
        onNewFeature={() => setNewFeatureOpen(true)}
        onNewItem={() => setCreateOpen(true)}
        display={{
          display,
          onChange: changeDisplay,
          isDark,
          unreadable: !!settings?.unreadable,
          onPairDevice: () => setPairDeviceOpen(true),
        }}
      />
    ),
    // fix r2: a refused or failed project switch is said on the Overview itself, not only in the hidden sidebar
    switchRefused: switchNotice,
    onDismissSwitch: () => setSwitchNotice(null),
    viewNotice: savedViews.notice,
    onDismissViewNotice: savedViews.dismiss,
  };
  const openOverviewPage = (page) => { requestOverviewPage(page); handleViewChange('first'); };

  // The side panel's sections: what the old left sidebar held, each behind its own named control.
  const itemTracks = [...new Set(items.map(trackName))].sort();
  const itemFilters = [searchQuery, selectedPhase, selectedTrack, visibleTracks].filter(Boolean).length;
  const panelTabs = switching ? [] : [
    {
      key: 'projects', label: 'Projects', node: (
        <FleetProjectsSection
          mode={projectsMode} projectRoot={projectRoot} noProjectLane={noProjectLane} onSelectProject={handleSelectProject}
          onSwitch={handleProjectSwitch} switchRefused={switchRefused} onViewChange={handleViewChange}
        />
      ),
    },
    {
      key: 'items', label: 'Items', first: activeView !== 'design', count: itemFilters, countTitle: 'Filters on', node: (
        <ItemsPanel
          query={searchQuery} onQuery={setSearchQuery} phase={selectedPhase} onPhase={setSelectedPhase}
          track={selectedTrack} onTrack={setSelectedTrack} tracks={itemTracks} visibleTracks={visibleTracks}
          onToggleTrack={handleToggleVisibleTrack} untriaged={untriagedIdeas} onIdeas={() => handleViewChange('ideabox')}
          active={itemFilters} onClear={clearItemFilters}
        />
      ),
    },
    {
      key: 'agents', label: 'Agents', node: (
        <>
          {!connected && <p className="text-[11px] text-destructive">disconnected</p>}
          <AgentPanel
            agentActivity={agentActivity} agentErrors={agentErrors} sessionState={sessionState} onSelectItem={handleSelect}
            onStopAgent={handleStopAgent} spawnedAgents={spawnedAgents} agentRelays={agentRelays}
          />
        </>
      ),
    },
  ];
  if (activeView === 'design' && !switching) {
    panelTabs.unshift({
      key: 'decisions', label: 'Decisions', first: true, node: (
        <DesignSidebar
          decisions={designDecisions} sessionComplete={designStatus === 'complete'} widthPx="100%"
          onReviseDecision={(i) => useDesignStore.getState().reviseDecision(i)}
        />
      ),
    });
  }
  const tool = toolState(activeView, availability);

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <NavigationContext.Provider value={navigationValue}>
    <VisionChangesContext.Provider value={recentChanges}>
      <div
        className="h-screen w-screen flex flex-col bg-background overflow-hidden"
        style={{ fontSize: `${display.textSize}px`, '--compose-font-size': `${display.textSize}px` }}
      >
        {/* ================================================================ */}
        {/* HEADER                                                            */}
        {/* ================================================================ */}
        <PanelErrorBoundary zone="header">
        <SecurityBanner onOpenFleet={handleOpenFleet} />
        <UnknownLinkNotice activeView={activeView} />
        <ConnectionNotice connected={connected} />
        {!switchPhase && <ProjectNotice onLeave={clearProjectPlace} />}
        </PanelErrorBoundary>
        {/* ================================================================ */}
        {/* WORKSPACE                                                         */}
        {/* ================================================================ */}
        <div className="flex-1 min-h-0 flex flex-col">

          {/* Normal horizontal layout — hidden when agent bar maximized */}
            <div className="flex-1 min-h-0 flex overflow-hidden">

              <RoomFrame
                framed={!showFirst} mode={isDark ? 'dark' : 'light'} activeView={activeView} availability={availability}
                shell={overviewShell} onPage={openOverviewPage} onNavigate={handleViewChange} onOpenRooms={openAllRooms} tabs={panelTabs}
                focus={focusedFeature && !switching ? { code: focusedFeature, onClear: () => dispatchFocus({ type: 'clear' }) } : null}
                selected={pickedItem && !switching ? { label: itemFeatureCode(pickedItem) || pickedItem.title, onClear: clearSelection } : null}
                colleague={{ installed: mayaStatus?.enabled === true, open: colleagueOpen, onToggle: () => setColleagueOpen(v => !v) }}
                workspace={composeWorkspace?.id ?? null}
                notice={<>{switchNotice && (
                  <p className="room-notice" role="alert" data-testid="switch-refused">
                    Project not switched: {switchNotice.why}. Still showing {projectName}.
                    <button type="button" onClick={() => setSwitchNotice(null)}>Dismiss</button>
                  </p>
                )}{savedViews.notice && (
                  <p className="room-notice" role="alert" data-testid="saved-view-notice">
                    {savedViews.notice}
                    <button type="button" onClick={savedViews.dismiss}>Dismiss</button>
                  </p>
                )}</>}
              >
              {/* Main content area */}
              <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                {/* Wave 6 region ① — Status Band (32px sticky) */}
                {!switching && <StatusBand
                  featureCode={activeFeatureCode}
                  source={featureCtx.source}
                  snapshot={activeFeatureCode ? (statusSnapshots?.[activeFeatureCode] ?? null) : null}
                />}
                {/* COMP-UI-DROP-FIRST-1 item 3 (audit #27): the decision timeline strip is gone; it was never given events, so it never drew. */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                  {switching && <SwitchScreen name={switching.name} failed={switching.failed} onRetry={() => handleProjectSwitch(switching.path, switching.roadmapPlace, switching.monitorReturn)} />}
                  {/* Keep sibling positions stable when the first visit to Monitor adds its retained page. */}
                  <div className="contents">
                    {overviewSeen.current && (
                      <Activity mode={showFirst ? 'visible' : 'hidden'}>
                        <PanelErrorBoundary zone="overview">
                          {/* COMP-OVERVIEW-1: the one home. `onOpenRoom` is the day-chart jump of the unfold's fourth layer. */}
                          <FirstScreen onOpenRoom={openRoom} onNavigate={handleViewChange} onOpenRooms={openAllRooms} onPick={pickedPage} shell={showFirst ? overviewShell : null} hidden={!showFirst} />
                        </PanelErrorBoundary>
                      </Activity>
                    )}
                  </div>
                  {!onFirst && (
                  <Activity key={switchEpoch} mode={switching ? 'hidden' : 'visible'}>
                  <PanelErrorBoundary view={activeView}>
                    {projectsMode === 'project' && noProjectLane ? <NoComposeProject lane={noProjectLane} /> : tool !== 'yes' ? (
                      <ToolGate view={activeView} state={tool} wikiDisabled={wikiTab.disabled} onRetry={() => window.location.reload()} onBack={() => handleViewChange('first')} />
                    ) : (
                    <CockpitView
                      onRoadmapSwitch={handleProjectSwitch}
                      activeView={activeView}
                      items={items}
                      filteredItems={filteredItems}
                      phaseFilteredItems={phaseFilteredItems}
                      phaseFilteredGates={phaseFilteredGates}
                      connections={connections}
                      filteredConnections={filteredConnections}
                      sessions={sessions}
                      sessionsConfirmed={!!(connected && snapshotWorkspace && snapshotWorkspace === composeWorkspace?.id)}
                      buildHistory={buildHistory}
                      buildHistoryLoading={buildHistoryLoading}
                      fetchBuildHistory={fetchBuildHistory}
                      buildHistoryError={buildHistoryError}
                      buildHistoryDamaged={buildHistoryDamaged}
                      activeBuild={activeBuild}
                      pipelineDraft={pipelineDraft}
                      gates={gates}
                      settings={settings}
                      selectedPhase={selectedPhase}
                      selectedItemId={selectedItemId}
                      selectedCode={picked.code}
                      picked={picked}
                      onPick={handleRoadmapPick}
                      onSelect={handleSelect}
                      onUpdate={handleUpdate}
                      onCreate={handleCreate}
                      onCreateFeature={handleCreateFeature}
                      isEmptyProject={isEmptyProject}
                      onDelete={handleDelete}
                      onOpenGate={handleOpenGate}
                      onCreateConnection={handleCreateConnection}
                      onDeleteConnection={handleDeleteConnection}
                      onRefreshBuild={handleRefreshBuild}
                      onSelectStep={handleSelectStep}
                      onResolveGate={resolveGate}
                      onUpdateSettings={updateSettings}
                      onResetSettings={resetSettings}
                      settingsActions={settingsActions}
                      visibleTracks={visibleTracks}
                      hiddenGroups={hiddenGroups}
                      onToggleGroup={handleToggleGroup}
                      buildStateMap={buildStateMap}
                      agentOverlay={agentOverlay}
                      spawnedAgents={spawnedAgents}
                      agentRelays={agentRelays}
                      projectRoot={projectRoot}
                      featureCode={activeFeatureCode}
                      filterCode={filterCode}
                      sessionsPane={sessionsPane}
                      onSessionsPaneChange={setSessionsPane}
                      focusedSessionId={focusedSessionId}
                      onClearSessionFocus={() => setFocusedSessionId(null)}
                      sessionState={sessionState}
                      agentActivity={agentActivity}
                      iterationStates={iterationStates}
                      wikiTab={wikiTab}
                      wikiDoc={wikiDoc?.hostId === composeWorkspace?.id ? wikiDoc : null}
                      wikiPane={wikiPane}
                      onWikiPaneChange={setWikiPane}
                      onOpenDoc={openItemDoc}
                      onOpenFile={navigateToWiki}
                      agentErrors={agentErrors}
                      onStopAgent={handleStopAgent}
                      untriagedIdeas={untriagedIdeas}
                      cadenceAvailable={cadenceAvail === 'yes'}
                      onJumpToGate={openGate}
                      onNavigate={handleViewChange}
                      onOpenFleet={handleOpenFleet}
                      onOpenRoom={openRoom}
                      reachableViewKeys={reachableViews(VIEW_KEYS, availability)}
                      projectFocus={projectFocus}
                      projectModel={projectModel}
                      onProjectItemSelect={handleProjectItemSelect}
                      subappHost={subappHost}
                      gatesFrom={gatesFrom.current}
                      focusedGateId={focusedGateId}
                      onGateFocused={clearFocusedGate}
                    />
                    )}
                  </PanelErrorBoundary>
                  </Activity>
                  )}
                  {unitPanel && !switching && !(activeView === 'day' && dayHeldUnit === unitPanel) && (
                    <PanelErrorBoundary key={unitPanel}>
                      <UnitRecordPanel id={unitPanel} onClose={closeUnit} boardNeedsLane
                        onOpenBoard={canNavigate('unit', unitPanel) ? ({ id, lane }) => openRoom('cadence', { kind: 'unit', id, lane }) : null}
                        className="absolute top-0 right-0 bottom-0 z-30 w-[420px] max-w-full border-l border-sky-500 shadow-xl" />
                    </PanelErrorBoundary>
                  )}
                </div>
              </main>

              {/* Context panel. COMP-UI-DROP-FIRST-1 (audit #25, note N4): open only with a selection, so an empty "Select an
                  item" column never shows (at 390 px it covered the whole Day page). */}
              <PanelErrorBoundary>
                <ContextPanel
                  isOpen={contextOpen && Boolean(contextSelection) && !switching}
                  onToggle={toggleContext} subject={contextSelection} onDismiss={contextSelection?.type === 'design-doc' ? null : toggleContext}
                  widthPx={contextWidthPx}
                  onResizePx={handleContextResizePx}
                >
                  {contextSelection?.type === 'item' && (
                    <ContextItemDetail
                      itemId={contextSelection.id}
                      external={contextSelection.external ?? null}
                      doc={contextSelection.doc ?? null}
                      budgetRequest={contextSelection.budget ?? null}
                      onBudgetBack={leaveFeatureBudget}
                      onSelect={(id) => {
                        // A related item of a read-only project item is another project graph item.
                        const ext = contextSelection.external;
                        const related = ext?.items?.find((i) => i.id === id);
                        if (related) { handleProjectItemSelect({ item: related, items: ext.items, connections: ext.connections }); return; }
                        setContextSelection({ type: 'item', id }); setSelectedItemId(id);
                      }}
                      onClose={(deletedId) => {
                        setContextSelection(current => !deletedId || (current?.type === 'item' && current.id === deletedId) ? null : current);
                        setSelectedItemId(current => !deletedId || current === deletedId ? null : current);
                      }}
                      onOpenFile={navigateToWiki}
                      onViewInGraph={handleViewInGraph}
                      onViewInTree={handleViewInTree}
                      focusedFeature={focusedFeature}
                      onFocusFeature={(item) => dispatchFocus({ type: 'focus', item })}
                      wikiWorkspace={wikiTab.workspace}
                      availability={{ stratum: stratumAvail, cadence: cadenceAvail, wiki: wikiTab.availability }}
                    />
                  )}
                  {contextSelection?.type === 'step' && (
                    <ContextStepDetail
                      stepId={contextSelection.id}
                      target={contextSelection.target}
                      onOpenApproval={openFlowGate}
                    />
                  )}
                  {contextSelection?.type === 'design-doc' && (
                    <DesignDocPanel />
                  )}
                </ContextPanel>
              </PanelErrorBoundary>

              {/* Open Loops Panel — COMP-OBS-LOOPS region ④ */}
              {activeFeatureCode && !switching && (
                <PanelErrorBoundary zone="open loops panel">
                  <OpenLoopsPanel
                    featureCode={activeFeatureCode}
                    items={items}
                    onAddLoop={handleAddLoop}
                    onResolveLoop={handleResolveLoop}
                  />
                </PanelErrorBoundary>
              )}
              </RoomFrame>
            </div>

          {/* ============================================================== */}
          {/* OPS STRIP (COMP-UX-1d)                                           */}
          {/* ============================================================== */}
          <PanelErrorBoundary zone="ops strip">
          {!switching && <OpsStrip activeView={activeView} onSelectFeature={handleOpsSelectFeature} onOpenFleet={warning => openRoom('fleet', warning)} onOpenHome={() => handleViewChange('dashboard')} />}
          </PanelErrorBoundary>

          {/* COMP-UI-DROP-FIRST-1 item 3 (audit #30): the agent bar ("Message Claude...") is gone; it sat idle (no Compose-run sessions). */}
        </div>

        {/* ================================================================ */}
        {/* NOTIFICATION BAR                                                   */}
        {/* ================================================================ */}
        <PanelErrorBoundary zone="notifications">
        <NotificationBar />
        </PanelErrorBoundary>

        {/* COMP-UI-DROP-FIRST-1 item 4 (audit #32, #33): no gate notification bar and no gate toast; gates wait in the alert
            drawer (the header chip), the one alert list. */}

        {/* COMP-UI-DROP-FIRST-1 item 3 (audit #34): the shell's challenge dialog is gone; nothing ever opened it. The item
            panel keeps its own (ContextItemDetail). */}

        {/* A14-F2: a document of the open project, read here while the Wiki is off; another project's never stays open */}
        {localDoc && !switching && localDoc.hostId === composeWorkspace?.id && (
          <PanelErrorBoundary zone="document">
            <DocumentReader path={localDoc.path} close={() => setLocalDoc(null)} />
          </PanelErrorBoundary>
        )}
        <PanelErrorBoundary zone="command palette">
        <CommandPalette
          key={JSON.stringify([switchEpoch, composeWorkspace?.id, composeWorkspace?.root])}
          open={paletteOpen && !switching}
          workspaceId={composeWorkspace?.id}
          recordsReady={!workspaceError && (!composeWorkspace || (!!composeWorkspace.id && snapshotWorkspace === composeWorkspace.id))}
          onClose={() => setPaletteOpen(false)}
          onSelectItem={(id) => { handleSelect(id); setPaletteOpen(false); }}
          onSelectGate={(gateId) => { handleOpenGate(gateId, { workspaceId: composeWorkspace?.id }); setPaletteOpen(false); }}
          onSelectSession={(id) => {
            setFocusedSessionId(id);
            setSessionsPane('sessions');
            handleViewChange('sessions');
            setPaletteOpen(false);
          }}
          // COMP-USABILITY-S3-FIND-FROM-TOP: a roadmap node opens on the Map through its address (S2 `node=`), a unit its record
          // panel where you are (S4 `unit=`); one pair, the same doors every other link uses.
          onSelectRoadmapNode={(m) => { openRoadmapMatch(m); setPaletteOpen(false); }}
          onSelectUnit={(id) => { openUnit(id); setPaletteOpen(false); }}
          backTo={backTo}
          onBackTo={() => { handleViewChange(backTo.view); setPaletteOpen(false); }}
          // COMP-OVERVIEW-1 (plan section 3): an effort or step found in the one search opens in the Overview's drawer.
          onSelectWork={(row) => { setPaletteOpen(false); requestOverviewOpen(row); handleViewChange('first'); }}
          onDestination={(item) => {
            setPaletteOpen(false);
            enterDestination(item, overviewShell, handleViewChange, activeView);
          }}
          onOverview={(tab) => {
            setPaletteOpen(false);
            if (!tab) { setAllRoomsOpen(true); return; }
            // COMP-OVERVIEW-1: an Overview page; taken by the Overview now if it is showing, else when it mounts
            openOverviewPage(tab);
          }}
        />
        <AllRooms
          open={allRoomsOpen}
          onClose={() => setAllRoomsOpen(false)}
          onViewChange={handleViewChange}
          availability={availability}
          lastByRoom={lastByRoom.current}
          alerts={<><AgentStatusPill /><NotifyChip onOpenFleet={(...x) => { setAllRoomsOpen(false); handleOpenFleet(...x); }} onNavigate={(...x) => { setAllRoomsOpen(false); handleViewChange(...x); }} dayActive={false} /></>}
        />
        </PanelErrorBoundary>

        <PanelErrorBoundary zone="item form">
        <ItemFormDialog
          open={createOpen}
          initialType={createInitialType}
          workspaceId={switching ? null : composeWorkspace?.id ?? null}
          onCreated={handleSelect}
          onClose={() => { setCreateOpen(false); setCreateInitialType('task'); }}
        />
        </PanelErrorBoundary>

        {/* COMP-UI-DROP-FIRST-1 item 3 (audit #35): no settings dialog on the "," key; the Settings page is the one place. */}

        <PairDeviceModal
          open={pairDeviceOpen}
          onClose={() => setPairDeviceOpen(false)}
        />

        {/* New feature scaffold dialog (PARITY-9) */}
        <NewFeatureDialog
          open={newFeatureOpen}
          needsPairing={!canCreateFeature}
          onCreated={() => window.dispatchEvent(new Event('compose:feature-created'))}
          onClose={() => setNewFeatureOpen(false)}
        />

        {/* Maya colleague slide-over (FOH-6). Keyed on projectRoot: a project
            switch remounts the panel with fresh state, so a stale message,
            focus, or write-back retry from the previous project can never act
            against the new one. */}
        {colleagueOpen && (
          <PanelErrorBoundary zone="colleague panel">
            <ColleaguePanel
              key={projectRoot || '__no-project__'}
              onClose={() => setColleagueOpen(false)}
              status={mayaStatus}
              refreshStatus={refreshMayaStatus}
            />
          </PanelErrorBoundary>
        )}
      </div>
    </VisionChangesContext.Provider>
    </NavigationContext.Provider>
  );
}
