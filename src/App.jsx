import React, { useState, useCallback, useEffect, useMemo, useRef, useReducer } from 'react';
import AgentStream from './components/AgentStream';
import PopoutView from './components/PopoutView';
import ProjectSwitchPopover from './components/ProjectSwitchPopover.jsx';

// Cockpit shell components
import ViewTabs, { ViewSubTabs, ProjectSubTabs, RoomBreadcrumb, RoomPaneSwitcher } from './components/cockpit/ViewTabs.jsx';
import DayView from './components/ribbon/DayView.jsx';
import FirstScreen, { requestOverviewPage } from './components/first/FirstScreen.jsx';
import { requestOverviewOpen } from './overview/searchBridge.js';
import AllRooms from './components/first/AllRooms.jsx';
import { parseHash as parseRibbonHash, isRibbonHash } from './components/ribbon/rangeLogic.js';
import { parseUrl, buildUrl, sameUrlState } from '../lib/url-state.js';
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
import ContextPanel from './components/cockpit/ContextPanel.jsx';
import ContextItemDetail from './components/cockpit/ContextItemDetail.jsx';
import { projectItemSelection } from './lib/projectItemSelection.js';
import ContextStepDetail from './components/cockpit/ContextStepDetail.jsx';
import DesignDocPanel from './components/cockpit/DesignDocPanel.jsx';
import NotificationBar, { notify } from './components/cockpit/NotificationBar.jsx';
import PairDeviceModal from './components/cockpit/PairDeviceModal.jsx';
import OpsStrip from './components/cockpit/OpsStrip.jsx';
import { HeaderControls } from './components/cockpit/HeaderOverflowMenu.jsx';
import { AgentStatusPill, StatusControl } from './components/cockpit/HeaderStatus.jsx';
import NotifyChip, { focusGateRow } from './components/cockpit/notify/NotifyChip.jsx';
import { gateStateFor, isPendingGate } from './components/cockpit/notify/gatePublishers.js';
import SecurityBanner from './components/cockpit/notify/SecurityBanner.jsx';

// Pure state-logic modules
import {
  loadSidebarOpen,
  saveSidebarOpen,
  loadContextOpen,
  saveContextOpen,
} from './components/cockpit/panelState.js';
import { PHONE_BELOW_PX, usePhoneLayout } from './components/ribbon/now/usePhoneLayout.js';
import {
  CONTEXT_HIDDEN_VIEWS,
} from './components/cockpit/contextPanelState.js';

// Vision surface — views, sidebar, modals, store
import { FIRST_TAB_STORAGE, VIEW_KEYS, viewTrailLabel, isViewKey, canonicalView, locateView, reachableViews, resolveStoredView, resolveDefaultView, viewFromQuery, migrateNavState, LEGACY_NAV_STORAGE_KEYS, hasRibbonHash, escapeTarget } from '../lib/view-keys.js';
import { NavigationContext } from './lib/navigation.jsx';
import { VisionChangesContext } from './components/vision/VisionChangesContext.js';
import { useVisionStore } from './components/vision/useVisionStore.js';
import { useShallow } from 'zustand/react/shallow';
import AttentionQueueSidebar from './components/vision/AttentionQueueSidebar.jsx';
import StatusBand from './components/vision/StatusBand.jsx';
import TreeView from './components/vision/TreeView.jsx';
import RoadmapMapView from './components/roadmap/RoadmapMapView.jsx';
import { primaryDocPath } from './components/vision/ContextFilesTab.jsx';
import GraphView from './components/vision/GraphView.jsx';
import SettingsPanel from './components/vision/SettingsPanel.jsx';
import PipelineView from './components/vision/PipelineView.jsx';
import PipelineEditor from './components/vision/PipelineEditor.jsx';
import SessionsView from './components/vision/SessionsView.jsx';
import PastBuildsView from './components/vision/PastBuildsView.jsx';
import DashboardView from './components/vision/DashboardView.jsx';
import IdeaboxView from './components/vision/IdeaboxView.jsx';
import ValidateView from './components/vision/ValidateView.jsx';
import QaScopeView from './components/vision/QaScopeView.jsx';
import DecisionsPane from './components/cockpit/DecisionsPane.jsx';
import NewFeatureDialog from './components/vision/NewFeatureDialog.jsx';
import JournalView from './components/vision/JournalView.jsx';
import DesignView from './components/vision/DesignView.jsx';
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
import { withComposeToken } from './lib/compose-api.js';
import { wsFetch, getAuthMode } from './lib/wsFetch.js';
import { openLocalFile } from './lib/openLocalFile.js';
import { isSafeLocalPath } from './lib/entityParts.js';
import { buildSubappHost, attentionSink, opsLaneOf } from './components/cockpit/subappHost.js';
import { useGatePublishers } from './components/cockpit/notify/useNotifySources.js';
import { createStratumDataClient } from './lib/clients/stratum.js';
import { requestRoomFocus } from './components/cockpit/roomFocus.js';
import UnitRecordPanel from './components/shared/UnitRecordPanel.jsx';
import { useWorkspace } from './contexts/WorkspaceContext.jsx';

/*
 * COMP-UI-1 — Cockpit shell (flat layout)
 *
 * Layout (top -> bottom, left -> right):
 *
 *   +-----------------------------------------------------+
 *   | HEADER: [Compose] [ViewTabs with icons]  [Controls]  |
 *   +---------+----------------------------+---------------+
 *   |         |                            |               |
 *   | SIDEBAR |      MAIN AREA             |   CONTEXT     |
 *   |         |   (direct view rendering)  |    PANEL      |
 *   |         |                            |               |
 *   +---------+----------------------------+---------------+
 *   |  AGENT BAR  (collapsed | expanded | maximized)       |
 *   +-----------------------------------------------------+
 *   |  NOTIFICATION BAR                                    |
 *   +-----------------------------------------------------+
 *
 * Views are direct children of the content area — no Canvas/VisionTracker
 * nesting. The vision surface is the primary interface; agent chat is a
 * collapsible bottom panel.
 */

// ---------------------------------------------------------------------------
// Error boundaries
// ---------------------------------------------------------------------------

class PanelErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          className="w-full h-full flex flex-col items-center justify-center gap-3 p-4"
          style={{ background: 'hsl(var(--background))', color: 'hsl(var(--muted-foreground))' }}
        >
          <div
            className="text-xs uppercase tracking-wider font-semibold"
            style={{ color: 'hsl(var(--destructive))' }}
          >
            {this.props.zone ? `${this.props.zone} crashed` : 'panel crashed'}
          </div>
          <div className="text-[11px] max-w-[300px] text-center opacity-70 font-mono">
            {this.state.error?.message?.substring(0, 120)}
          </div>
          <button
            className="mt-2 px-3 py-1 text-xs rounded border"
            style={{ borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
            onClick={() => this.setState({ error: null })}
          >
            retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

class SafeModeBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen flex flex-col bg-background">
          <div
            className="h-8 flex items-center justify-between px-3 shrink-0"
            style={{
              borderBottom: '1px solid hsl(var(--border))',
              background: 'hsl(var(--destructive) / 0.1)',
            }}
          >
            <span
              className="text-[10px] uppercase tracking-wider font-semibold"
              style={{ color: 'hsl(var(--destructive))' }}
            >
              safe mode — UI crashed: {this.state.error?.message?.substring(0, 80)}
            </span>
            <button
              className="px-2 py-0.5 text-[10px] rounded border"
              style={{ borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
              onClick={() => this.setState({ error: null })}
            >
              retry
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <AgentStream />
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const FONT_SIZE_KEY    = 'compose:fontSize';
const THEME_KEY        = 'compose:theme';
const DEFAULT_FONT_SIZE = 13;
const MIN_FONT_SIZE     = 10;
const MAX_FONT_SIZE     = 20;

function loadFontSize() {
  try {
    const v = parseInt(localStorage.getItem(FONT_SIZE_KEY), 10);
    return v >= MIN_FONT_SIZE && v <= MAX_FONT_SIZE ? v : DEFAULT_FONT_SIZE;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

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

function CockpitView({
  activeView,
  // data
  items, filteredItems, phaseFilteredItems, phaseFilteredGates,
  connections, filteredConnections, sessions, activeBuild, pipelineDraft,
  buildHistory, buildHistoryLoading, buildHistoryError,
  gates, settings, selectedPhase, selectedItemId,
  buildStateMap, agentOverlay, spawnedAgents, agentRelays,
  // graph filtering
  visibleTracks, hiddenGroups, onToggleGroup,
  // callbacks
  onSelect, onUpdate, onCreate, onCreateFeature, isEmptyProject, onDelete, onOpenGate,
  onCreateConnection, onDeleteConnection, onRefreshBuild, onSelectStep,
  onResolveGate, onUpdateSettings, onResetSettings,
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
  // COMP-OVERVIEW-1: the Overview's "All rooms" opens the shell's sheet
  onOpenAllRooms,
  // COMP-OVERVIEW-1 (plan section 3): the shell slots the Overview's header carries (search, project, alerts, controls)
  overviewShell,
  // COMP-AUDIT-17: view keys reachable by clicks (Settings default-view picker)
  reachableViewKeys,
  // COMP-COCKPIT-PROJECT-MODEL-1: the open project graph ({project, lane} | null) and the project model
  projectFocus, projectModel, onProjectItemSelect,
  // COMP-SUBAPP-HOST-1: the host object for the mounted sub-apps (subappHost.js)
  subappHost,
}) {
  switch (activeView) {
    case 'day':
      // COMP-COCKPIT-RIBBON-TOP-1: the front page. Home moved one layer down (`dashboard`, "Project home").
      return <DayView onOpenFleet={onOpenFleet} onNavigate={onNavigate} active />;
    case 'first':
      // COMP-OVERVIEW-1: the Overview, the one home. `onOpenRoom` is the day-chart jump of the unfold's fourth layer.
      return <FirstScreen onOpenRoom={onOpenRoom} onNavigate={onNavigate} onOpenRooms={onOpenAllRooms} shell={overviewShell} />;
    case 'dashboard':
      return (
        <div className="flex h-full min-h-0 flex-col overflow-auto">
        <ProjectsHome focus={projectFocus} />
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
    case 'tree':
      return (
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
    // COMP-ROADMAP-SCREEN-MAP-FINISH-1: the roadmap records map; the tracker List above is unchanged.
    case 'roadmap-map':
      return <RoadmapMapView />;
    case 'graph':
      if (projectFocus?.project) return <ProjectGraphView project={projectFocus.project} lane={projectFocus.lane} model={projectModel} onSelectItem={onProjectItemSelect} />;
      return (
        <GraphView
          items={items}
          connections={connections}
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
    case 'pipeline':
      return (
        <PipelineView
          activeBuild={activeBuild}
          pipelineDraft={pipelineDraft}
          onSelectStep={onSelectStep}
          onRefresh={onRefreshBuild}
        />
      );
    case 'pipeline-editor':
      return <PipelineEditor />;
    case 'sessions':
      return (
        <SessionsView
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
          builds={buildHistory}
          loading={buildHistoryLoading}
          error={buildHistoryError}
          items={items}
          onSelectItem={onSelect}
          featureFilter={filterCode}
        />
      );
    case 'validate':
      return <ValidateView featureCode={featureCode} />;
    case 'design':
      return <DesignView key={projectRoot} />;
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
      const item = selectedItemId ? items.find(i => i.id === selectedItemId) : null;
      const code = item?.featureCode || item?.feature_code || item?.lifecycle?.featureCode || featureCode || '';
      return <WikiView featureCode={code} host={subappHost} workspace={wikiTab?.workspace} frameBase={wikiTab?.frameBase} docOpen={wikiDoc} availability={wikiTab?.availability} recheckFailed={wikiTab?.recheckFailed} urlPane={wikiPane} onPaneChange={onWikiPaneChange} />;
    }
    case 'qa-scope':
      return <QaScopeView featureCode={featureCode} />;
    case 'decisions':
      return <DecisionsPane projectRoot={projectRoot} onOpenFile={onOpenFile} />;
    case 'journal':
      return <JournalView />;
    case 'settings':
      return (
        <SettingsPanel
          settings={settings}
          onSettingsChange={onUpdateSettings}
          onReset={onResetSettings}
          views={reachableViewKeys}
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
  const [fontSize, setFontSize] = useState(loadFontSize);
  const [isDark, setIsDark] = useState(() =>
    document.documentElement.classList.contains('dark')
  );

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

  // Sidebar / context panel visibility
  const [sidebarOpen, setSidebarOpen] = useState(() => loadSidebarOpen(window.innerWidth < PHONE_BELOW_PX));
  const [contextOpen, setContextOpen] = useState(loadContextOpen);

  // COMP-UI-3: Context selection
  const [contextSelection, setContextSelection] = useState(null);

  // COMP-UX-1b: Context panel width in pixels
  const [contextWidthPx, setContextWidthPx] = useState(() => {
    try { return parseInt(localStorage.getItem('compose:contextWidthPx'), 10) || 420; }
    catch { return 420; }
  });

  // Sidebar width in pixels (resizable)
  const [sidebarWidthPx, setSidebarWidthPx] = useState(() => {
    try { return parseInt(localStorage.getItem('compose:sidebarWidthPx'), 10) || 220; }
    catch { return 220; }
  });

  // ── Vision store (absorbed from VisionTracker) ──────────────────────────
  const {
    items, connections, connected, recentChanges,
    createItem, updateItem, deleteItem, createConnection, deleteConnection,
    agentActivity, agentErrors, spawnedAgents, agentRelays, sessionState, registerSnapshotProvider,
    gates, resolveGate, snapshotWorkspace,
    settings, updateSettings, resetSettings,
    activeBuild, setActiveBuild, pipelineDraft,
    sessions, iterationStates,
    buildHistory, buildHistoryLoading, buildHistoryError, fetchBuildHistory,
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
    activeBuild: s.activeBuild, setActiveBuild: s.setActiveBuild, pipelineDraft: s.pipelineDraft,
    sessions: s.sessions, iterationStates: s.iterationStates,
    buildHistory: s.buildHistory, buildHistoryLoading: s.buildHistoryLoading,
    buildHistoryError: s.buildHistoryError, fetchBuildHistory: s.fetchBuildHistory,
    selectedPhase: s.selectedPhase, setSelectedPhase: s.setSelectedPhase,
    statusSnapshots: s.statusSnapshots, setStatusSnapshot: s.setStatusSnapshot,
  })));

  // COMP-SUBAPP-ATTENTION-1 / FU-2: the gate publishers (useNotifySources.js useGatePublishers). Compose's pending gates are
  // published per workspace, as an answer only after that workspace's first hydrate; Stratum's are polled while it is
  // available, and a built Stratum whose check is still unknown shows as unknown, never "All clear".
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
  const [selectedItemId, setSelectedItemId] = useState(null);
  // A `?view=` deep link counts as a chosen view: the settings defaultView must not override it (COMP-COCKPIT-13).
  const hadSessionView = useRef(navAtLoad.hadStored || viewFromQuery(window.location.search) !== null || hasRibbonHash(window.location.hash, parseRibbonHash));
  const [activeView, setActiveView] = useState(() => {
    // COMP-AUDIT-17: on load only what is known on load (every availability is `unknown`).
    // Any valid view key is kept; a package-gated key is re-checked once its availability
    // settles (the effect below). Fresh storage or an invalid key lands on Home.
    // COMP-COCKPIT-13: a `?view=<key>` deep link wins over the stored view (the popout check ran in App()).
    // COMP-COCKPIT-RIBBON-TOP-1 tiers: `?view=` > a valid `#ribbon.` hash opens Day > the tab's session view > settings
    // default (effect below) > DEFAULT_VIEW (`day`). The hash picks the view on load only; RIBBON-RANGE-1 alone owns it after.
    const linked = viewFromQuery(window.location.search);
    if (navAtLoad.fellBackFrom) console.warn(`[compose] stored view "${navAtLoad.fellBackFrom}" is not a view; showing Day`);
    if (linked) return linked;
    if (hasRibbonHash(window.location.hash, parseRibbonHash)) return 'day';
    return navAtLoad.view;
  });
  const [searchQuery, setSearchQuery] = useState('');
  const untriagedIdeas = useIdeaboxStore(s => s.ideas.filter(i => !i.priority || i.priority === '—').length);

  const handleContextResizePx = useCallback((px) => {
    setContextWidthPx(px);
    localStorage.setItem('compose:contextWidthPx', String(Math.round(px)));
  }, []);

  const sidebarDragging = useRef(false);
  const handleSidebarDragStart = useCallback((e) => {
    e.preventDefault();
    sidebarDragging.current = true;
    const onMove = (ev) => {
      if (!sidebarDragging.current) return;
      // Sidebar is on the left; subtract the 16px toggle button width
      const newWidth = ev.clientX - 16;
      const clamped = Math.max(160, Math.min(window.innerWidth * 0.4, newWidth));
      setSidebarWidthPx(clamped);
      localStorage.setItem('compose:sidebarWidthPx', String(Math.round(clamped)));
    };
    const onUp = () => {
      sidebarDragging.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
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
  const phoneHeader = usePhoneLayout();
  const [launchOpen, setLaunchOpen] = useState(false);       // PARITY-2: launch popover
  const [newFeatureOpen, setNewFeatureOpen] = useState(false); // PARITY-9: New Feature dialog

  // ── Project info ────────────────────────────────────────────────────────
  const [projectName, setProjectName] = useState('');
  const [projectRoot, setProjectRoot] = useState('');
  const { status: mayaStatus, refresh: refreshMayaStatus } = useMayaStatus(projectRoot || null);
  useEffect(() => {
    wsFetch('/api/project').then(r => r.json()).then(data => {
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
  const subappHost = useMemo(() => buildSubappHost({
    selectedItem, focusedFeature, lane: opsLaneOf(projectModel, projectFocus?.lane, projectFocus?.project), authMode: getAuthMode(), attention: attentionSink.publish,
    workspace: { id: composeWorkspace?.id, root: composeWorkspace?.root },
  }), [selectedItem, focusedFeature, projectFocus?.lane, projectFocus?.project, projectModel, composeWorkspace?.id, composeWorkspace?.root]);

  const handleProjectSwitch = useCallback(async (newPath) => {
    try {
      const r = await wsFetch('/api/project/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: newPath }),
      });
      const data = await r.json();
      if (!data.ok) {
        console.warn('[compose] project switch refused by the server');
        setSwitchNotice({ name: newPath, why: 'refused by the server' + (data.error ? ': ' + String(data.error).slice(0, 200) : ''), at: Date.now() });
        return false;
      }
      setSwitchNotice(null);
      // Refresh cached workspace id BEFORE setting projectRoot — the latter
      // triggers a remount of views keyed by projectRoot (e.g., DesignView),
      // and their mount effects fire wsFetch immediately. Updating the cache
      // first guarantees those fetches carry the new X-Compose-Workspace-Id.
      await refreshWorkspace();
      // Clear the global Ideabox state and fetch for the new workspace before
      // the root flips. The reset discards in-flight responses from the old one.
      useIdeaboxStore.getState().resetForProject();
      dispatchFocus({ type: 'projectSwitch' });
      setNoProjectLane(null);
      closeProjectGraph(); // COMP-COCKPIT-PROJECT-MODEL-1: a bound module shows its own workspace graph
      setProjectName(data.name);
      setProjectRoot(data.targetRoot);
      // Vision store will get new state via WebSocket broadcast
      return true;
    } catch (error) {
      console.warn(`[compose] project switch failed: ${error?.name ?? 'error'}`);
      setSwitchNotice({ name: newPath, why: 'the request failed (' + (error?.name ?? 'error') + ')', at: Date.now() });
      return false;
    }
  }, [refreshWorkspace]);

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
    setActiveView(view);
  }, []);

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

  // COMP-COCKPIT-RIBBON-TOP-1: Esc from a project room's top level goes back to Day. Esc keeps every other meaning: it is
  // ignored while typing, over a dialog or the palette, and when another handler already took it.
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [aria-expanded="true"]')) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = escapeTarget(activeView);
      if (target) handleViewChange(target);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [activeView, handleViewChange]);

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
    if (defaultViewApplied.current || hadSessionView.current) return;
    if (settings?.ui?.defaultView) {
      // COMP-AUDIT-17: applied only if reachable by clicks in the visible tabs and not known-absent; else Home.
      const { view, fellBackFrom } = resolveDefaultView(settings.ui.defaultView, VIEW_KEYS, availability);
      if (fellBackFrom) console.warn(`[compose] default view "${fellBackFrom}" is not reachable; showing Day`);
      handleViewChange(view);
      defaultViewApplied.current = true;
    }
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── COMP-AUDIT-17: re-check a package-gated view once its availability settles ──
  // Never "View not found": a key whose check came back `no` (or that is not a
  // view key at all) falls back to Home with one WARNING naming it.
  useEffect(() => {
    const { view, fellBackFrom } = resolveStoredView(activeView, availability);
    if (fellBackFrom && view !== activeView) {
      console.warn(`[compose] view "${fellBackFrom}" is not available; showing Day`);
      handleViewChange(view);
    }
  }, [activeView, availability, handleViewChange]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setPaletteOpen(v => !v); }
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
      result = result.filter(i => itemTrack(i) === selectedTrack);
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

  const phaseFilteredItemIds = useMemo(
    () => new Set(phaseFilteredItems.map(i => i.id)),
    [phaseFilteredItems],
  );

  const phaseFilteredGates = useMemo(() => {
    if (!selectedPhase) return gates;
    return gates.filter(g => phaseFilteredItemIds.has(g.itemId));
  }, [gates, phaseFilteredItemIds, selectedPhase]);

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
    setSelectedItemId(prev => {
      if (prev === id) {
        // Toggle off — deselect
        onContextSelect(null);
        return null;
      }
      onContextSelect({ type: 'item', id });
      return id;
    });
  }, [onContextSelect]);

  // COMP-AGT: Stop a spawned agent via the vision-server API
  const handleStopAgent = useCallback(async (agentId) => {
    try {
      const res = await wsFetch(`/api/agent/${agentId}/stop`, {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
      });
      if (!res.ok) notify(`Could not stop agent (${res.status})`, 'error');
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
  const [sessionsPane, setSessionsPane] = useState(() => { const u = parseUrl(window.location.search, '', null); return u.view === 'sessions' ? (u.pane ?? 'fleet') : 'fleet'; }); // COMP-COCKPIT-RULE-DEFAULT-1: open on the populated pane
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
    window.history[urlSynced.current && !fillsPane ? 'pushState' : 'replaceState'](window.history.state, '', url);
    urlSynced.current = true;
  }, [activeView, sessionsPane, wikiPane]);
  // COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: the unit record panel over any view; its address is `unit=<id>` (lib/url-state.js),
  // the only copy. A view change drops it from the URL (buildUrl), and this effect, declared after the writer, follows the URL,
  // so the panel closes on a tab change and an `openView` that pushed its own URL (Day's Roadmap entry) alike.
  const [unitPanel, setUnitPanel] = useState(() => parseUrl(window.location.search, '', null).unit ?? null);
  useEffect(() => { setUnitPanel(parseUrl(window.location.search, '', null).unit ?? null); }, [activeView]);
  // Day's own block panel shows the unit beside its block when it has one; it says so here and the host stays out of the way.
  const [dayHeldUnit, setDayHeldUnit] = useState(null);
  const writeUnit = useCallback((id) => {
    const next = typeof id === 'string' && id ? id : null;
    setUnitPanel(next);
    if ((parseUrl(window.location.search, '', null).unit ?? null) === next) return;
    const { ribbonHash } = parseUrl(window.location.search, window.location.hash, isRibbonHash);
    const state = { view: activeView, pane: activeView === 'wiki' ? wikiPane : sessionsPane, ribbonHash, unit: next };
    window.history.pushState(window.history.state, '', `${window.location.pathname}${buildUrl(state, window.location.search)}`);
  }, [activeView, wikiPane, sessionsPane]);
  const openUnit = useCallback((id) => writeUnit(id), [writeUnit]);
  const closeUnit = useCallback(() => writeUnit(null), [writeUnit]);
  const unitLinkOpens = settings?.ui?.unit_link_opens === 'board' ? 'board' : 'panel';
  useEffect(() => {
    const onPop = () => {
      const { view, pane, unit } = parseUrl(window.location.search, '', null);
      setUnitPanel(unit ?? null); // COMP-USABILITY-S4: Back to a URL with `unit=` re-opens that panel; to one without, closes it
      if (!view) return;
      setActiveView(view);
      if (pane) (view === 'wiki' ? setWikiPane : setSessionsPane)(pane);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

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
    const r = await wsFetch(`/api/vision/items/${item.id}/loops`, {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(fields),
    });
    if (!r.ok) throw new Error(`Add loop failed: ${r.status}`);
  }, [findItemByFeature]);
  const handleResolveLoop = useCallback(async (featureCode, loopId, { note }) => {
    const item = findItemByFeature(featureCode);
    if (!item) throw new Error(`No item found for feature ${featureCode}`);
    const r = await wsFetch(`/api/vision/items/${item.id}/loops/${loopId}/resolve`, {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ note }),
    });
    if (!r.ok) throw new Error(`Resolve loop failed: ${r.status}`);
  }, [findItemByFeature]);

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

  // ── Theme tracking ──────────────────────────────────────────────────────
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // ── Auto-open context panel on selection ────────────────────────────────
  useEffect(() => {
    if (contextSelection && !contextOpen) {
      setContextOpen(true);
      saveContextOpen(true);
    }
  }, [contextSelection]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── COMP-DESIGN-1c: Auto-show DesignDocPanel when entering design view ──
  useEffect(() => {
    if (activeView === 'design') {
      setContextSelection({ type: 'design-doc' });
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

  // ── Callbacks ───────────────────────────────────────────────────────────
  const toggleTheme = useCallback(() => {
    const next = isDark ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem(THEME_KEY, next);
    wsFetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ui: { theme: next } }),
    }).catch(() => {});
  }, [isDark]);

  const changeFontSize = useCallback((delta) => {
    setFontSize(prev => {
      const next = Math.min(Math.max(prev + delta, MIN_FONT_SIZE), MAX_FONT_SIZE);
      localStorage.setItem(FONT_SIZE_KEY, next);
      return next;
    });
  }, []);

  const resetFontSize = useCallback(() => {
    setFontSize(DEFAULT_FONT_SIZE);
    localStorage.setItem(FONT_SIZE_KEY, DEFAULT_FONT_SIZE);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen(v => {
      saveSidebarOpen(!v);
      return !v;
    });
  }, []);

  const toggleContext = useCallback(() => {
    setContextOpen(v => {
      saveContextOpen(!v);
      return !v;
    });
  }, []);



  const handleUpdate = useCallback((id, data) => {
    updateItem(id, data);
  }, [updateItem]);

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
  // focuses its own alert drawer row instead (`focusGateRow`), and a decided one answers false so callers keep their own
  // fallback (Stratum's Gates pane). Returns whether the jump was handled.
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
    if (gate.itemId) {
      setSelectedItemId(gate.itemId);
      onContextSelect({ type: 'item', id: gate.itemId });
      return true;
    }
    if (isPendingGate(gate)) { focusGateRow(gate.id); return true; }
    return false;
  }, [gates, onContextSelect, snapshotWorkspace]);

  // COMP-UI-GATES-IN-DRAWER-1 (#62): Review > Gates is gone; a gate is resolved in the alert drawer. Jumping to a gate
  // (EntityLink, a timeline event, a Stratum flow gate, the drawer row's Open) selects its item, whose detail panel shows the
  // gate banner with the same Approve / Revise / Kill. A gate that is gone does nothing (no item is derivable from it).
  const openGate = handleOpenGate;

  // COMP-COCKPIT-8: jump to a feature's vision item by feature code.
  const openFeature = useCallback((code) => {
    if (!code) return;
    const item = items.find(i =>
      i.featureCode === code || i.feature_code === code || i.lifecycle?.featureCode === code
    );
    if (item) handleSelect(item.id);
  }, [items, handleSelect]);

  // COMP-COCKPIT-8: resolvability check so EntityLink can degrade to plain
  // text for targets that no longer exist (stale gate ids, unknown codes).
  const canNavigate = useCallback((kind, id) => {
    if (!id) return false;
    switch (kind) {
      case 'gate': return gates.some(g => g.id === id);
      case 'item': return items.some(i => i.id === id);
      case 'feature': return items.some(i =>
        i.featureCode === id || i.feature_code === id || i.lifecycle?.featureCode === id);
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
  }, [gates, items, wikiTab.availability, cadenceAvail, stratumAvail]);

  // (navigateToWiki is declared here, ahead of navigationValue, which hands it to rooms as `openFile`; comment above its old spot)
  const [wikiDoc, setWikiDoc] = useState(null);
  // COMP-UI-LINKS-3: every caller (roadmap file buttons, gate artifacts, row and node double-clicks) goes through `canNavigate('file')`:
  // with no Wiki tab the click does nothing here (the controls render as text with the reason) rather than switching to a room that bounces to Day.
  const navigateToWiki = useCallback((path, options) => {
    if (!canNavigate('file', typeof path === 'string' && path ? path : 'wiki')) {
      notify(wikiUnavailableMessage(typeof path === 'string' ? path : null), 'warn'); // COMP-UI-LINKS-4: a refused doc request always says why
      return;
    }
    setWikiDoc(typeof path === 'string' && path ? { path, ledgerCitation: options?.ledgerCitation === true } : null);
    handleViewChange('wiki');
  }, [handleViewChange, canNavigate]);
  // COMP-UI-LINKS-4: a doc asked for while the Wiki was still being checked, abandoned because the check came back `no` (the view
  // fell back to Day), says so once before it is dropped. Leaving the Wiki any other way drops it silently.
  useEffect(() => {
    if (activeView === 'wiki') return;
    if (wikiDoc?.path && wikiTab.availability === 'no') notify(wikiUnavailableMessage(wikiDoc.path), 'warn');
    if (wikiDoc) setWikiDoc(null);
  }, [activeView, wikiDoc, wikiTab.availability]);

  // COMP-UI-LINKS-1: a cross-room jump (Fleet → a Cadence unit, a room → a Fleet session, a Stratum run → its step). The focus is
  // filed in roomFocus.js and read by the room when it mounts; 'fleet' is the Sessions tab's Fleet pane.
  const openRoom = useCallback((room, focus) => {
    requestRoomFocus(room, focus);
    if (room === 'fleet') handleOpenFleet();
    else handleViewChange(room);
  }, [handleOpenFleet, handleViewChange]);

  // COMP-UI-LINKS-1: a Stratum gate (run id = flow id, step) → the Compose gate for that flow step, pending first. False when
  // Compose holds no gate for it, so the caller can fall back to Stratum's own Gates pane.
  const openFlowGate = useCallback((runId, stepId) => {
    const match = gates.filter((g) => g.flowId === runId && (!stepId || g.stepId === stepId));
    const gate = match.find((g) => g.status === 'pending') ?? match[match.length - 1];
    if (!gate) return false;
    return openGate(gate.id);
  }, [gates, openGate]);

  // COMP-UI-GATES-IN-DRAWER-1: a gate by id for the drawer's gate controls (its artifact snapshot).
  // Fix r1 (H1): one answer for the drawer: may this row's gate be decided here, now (gatePublishers.js `gateStateFor`).
  // Fix r2 (H1): `recordsWorkspace` is whose records the store holds; a row is decided only when it, the open workspace
  // and the row's own agree.
  const gateOf = useCallback((id, scope) => gateStateFor({ gates, gateId: id, scope, workspaceId: composeWorkspace?.id ?? null, connected, recordsWorkspace: snapshotWorkspace }),
    [gates, composeWorkspace?.id, connected, snapshotWorkspace]);

  // COMP-COCKPIT-8: navigation context value consumed by EntityLink.
  const navigationValue = useMemo(() => ({
    openItem: handleSelect,
    openGate,
    openView: handleViewChange,
    openFeature,
    canNavigate,
    openRoom,
    openFlowGate,
    openFile: navigateToWiki,
    openLocalFile, // COMP-INBOX-LOCAL-FILE-LINKS-1: an absolute home-dir path opens on the Mac (POST /api/fleet/open-path)
    resolveGate, // COMP-UI-GATES-IN-DRAWER-1: the alert drawer's Approve / Revise / Kill (the store's one resolve request)
    gateOf,
    // COMP-USABILITY-S4: the one open-unit door (EntityLink kind `unit` uses it while `unitLinkOpens` is 'panel'), the open
    // unit (Day reads it to open its own block panel) and Day's claim on it
    openUnit, closeUnit, unit: unitPanel, unitLinkOpens, holdUnit: setDayHeldUnit,
  }), [handleSelect, openGate, handleViewChange, openFeature, canNavigate, openRoom, openFlowGate, navigateToWiki, resolveGate, gateOf,
    openUnit, closeUnit, unitPanel, unitLinkOpens]);

  const handleCreateConnection = useCallback(async (data) => {
    return createConnection(data);
  }, [createConnection]);

  const handleDeleteConnection = useCallback(async (id) => {
    return deleteConnection(id);
  }, [deleteConnection]);

  const handleRefreshBuild = useCallback(() => {
    wsFetch('/api/build/state')
      .then(r => r.json())
      .then(data => setActiveBuild(data.state ?? null))
      .catch(() => {});
  }, [setActiveBuild]);

  const handleSelectStep = useCallback((stepId) => {
    onContextSelect({ type: 'step', id: stepId });
  }, [onContextSelect]);

  // COMP-UX-1e: View in Graph / View in Tree from context panel
  // Ensures the target item is visible by adding its track to visibleTracks
  // and clearing selectedTrack if it would hide the item.
  const ensureItemVisible = useCallback((itemId) => {
    const item = items.find(i => i.id === itemId);
    if (!item) return;
    const trackOfItem = itemTrack(item);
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

  // COMP-OVERVIEW-1 (plan section 3): on the Overview there is one shell. The cockpit header, its sub-rows and the
  // left sidebar step aside; the Overview's own header carries the project switch, the one search (this palette), the
  // alerts and the Launch / New / Display controls, and its rail carries All rooms and Day.
  const onFirst = activeView === 'first';
  // fix r2 (Astra Q4): the Overview header folds the expert actions into More controls (`collapsed`); a room keeps its
  // inline cluster, which already folds into one menu on a phone.
  const headerControlsFor = (collapsed) => (
    <HeaderControls
      collapsed={collapsed}
      connected={connected}
      activeBuild={activeBuild}
      launchOpen={launchOpen}
      onLaunchOpenChange={setLaunchOpen}
      onNewFeature={() => setNewFeatureOpen(true)}
      onNewItem={() => setCreateOpen(true)}
      display={{
        isDark,
        onToggleTheme: toggleTheme,
        fontSize,
        minFontSize: MIN_FONT_SIZE,
        maxFontSize: MAX_FONT_SIZE,
        defaultFontSize: DEFAULT_FONT_SIZE,
        onChangeFont: changeFontSize,
        onResetFont: resetFontSize,
        onPairDevice: () => setPairDeviceOpen(true),
      }}
    />
  );
  const overviewShell = {
    onSearch: () => setPaletteOpen((v) => !v),
    project: <ProjectSwitchPopover brand={false} projectName={projectName} projectRoot={projectRoot} onSwitch={handleProjectSwitch} />,
    // fix r2 (Astra Q4): agent and fleet detail behind one labelled Status control; the alert chip is drawn on every
    // Overview page but home, where Attention's one count opens the same tray (`alertsTray`, no chip)
    status: <StatusControl />,
    alerts: <NotifyChip onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={false} />,
    alertsTray: <NotifyChip chipless onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={false} />,
    controls: headerControlsFor(true),
    // fix r2: a refused or failed project switch is said on the Overview itself, not only in the hidden sidebar
    switchRefused: switchNotice,
    onDismissSwitch: () => setSwitchNotice(null),
  };

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <NavigationContext.Provider value={navigationValue}>
    <VisionChangesContext.Provider value={recentChanges}>
      <div
        className="h-screen w-screen flex flex-col bg-background overflow-hidden"
        style={{ fontSize: `${fontSize}px` }}
      >
        {/* ================================================================ */}
        {/* HEADER                                                            */}
        {/* ================================================================ */}
        <PanelErrorBoundary zone="header">
        {!onFirst && (
        <header
          className="h-9 flex items-center px-3 gap-3 shrink-0 justify-between"
          style={{ borderBottom: '1px solid hsl(var(--border))' }}
        >
          {/* Logo (the project selector lives in the Projects sub-row) */}
          <span className="text-xs font-semibold tracking-widest uppercase text-blue-600 dark:text-accent shrink-0">
            Compose
          </span>

          {activeView !== 'first' && (
            <button type="button" data-testid="back-to-overview" title="Back to the first screen (Esc)" className="shrink-0 rounded px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => handleViewChange('first')}>← Overview</button>
          )}
          {/* View tabs — centred in the header */}
          {activeView !== 'first' && (
          <div className={`flex-1 min-w-0 h-full flex items-center${phoneHeader ? ' overflow-x-auto overflow-y-hidden' : ''}`} data-testid="header-tabs">
            <ViewTabs
              activeView={activeView}
              availability={availability}
              onViewChange={handleViewChange}
              lastByRoom={lastByRoom.current}
              focusedFeature={focusedFeature}
              onClearFocus={() => dispatchFocus({ type: 'clear' })}
              onOpenPalette={() => setPaletteOpen(v => !v)}
              colleague={{
                installed: mayaStatus?.enabled === true,
                open: colleagueOpen,
                onToggle: () => setColleagueOpen(v => !v),
              }}
            />
          </div>
          )}

          {/* Controls: the inline cluster, or one ⋯ menu on a phone (COMP-COCKPIT-PHONE-HEADER-1) */}
          {headerControlsFor(false)}
        </header>
        )}
        {/* COMP-COCKPIT-WHAT-LINE-1: the counters chip and the agent pill sit in their own thin row under the tabs. With every
            word showing (no `2xl:inline` drop) they need ~500 px, and the tab row has ~220 px left beside its controls at 1440
            (measured 2026-10-31: in the same row the pill painted over REVIEW, FLEET, LIBRARY and the ⌘K hint). */}
        {activeView !== 'first' && (
        <div
          data-testid="header-status-strip"
          className="h-6 flex items-center justify-end gap-4 px-3 shrink-0"
          style={{ borderBottom: '1px solid hsl(var(--border))' }}
        >
          {/* COMP-UI-DROP-FIRST-1 item 1: the "Compose: N items" counters are gone (Compose's own roadmap, a count the Roadmap filters show). */}
          <AgentStatusPill />
          <NotifyChip onOpenFleet={handleOpenFleet} onNavigate={handleViewChange} dayActive={activeView === 'day'} />
        </div>
        )}
        <SecurityBanner onOpenFleet={handleOpenFleet} />
        </PanelErrorBoundary>
        {!onFirst && (<>
        <RoomBreadcrumb activeView={activeView} availability={availability} projectName={projectName} lastByRoom={lastByRoom.current} onViewChange={handleViewChange} />
        <ProjectSubTabs
          activeView={activeView}
          availability={availability}
          lastByRoom={lastByRoom.current}
          onViewChange={handleViewChange}
          selector={<ProjectSwitchPopover brand={false} projectName={projectName} projectRoot={projectRoot} onSwitch={handleProjectSwitch} />}
        />
        <ViewSubTabs activeView={activeView} availability={availability} onViewChange={handleViewChange} />
        </>)}

        {/* ================================================================ */}
        {/* WORKSPACE                                                         */}
        {/* ================================================================ */}
        <div className="flex-1 min-h-0 flex flex-col">

          {/* Normal horizontal layout — hidden when agent bar maximized */}
            <div className="flex-1 min-h-0 flex overflow-hidden">

              {/* Sidebar toggle + AttentionQueueSidebar (not on the Overview, whose rail is the one navigation) */}
              {!onFirst && (
              <PanelErrorBoundary zone="sidebar">
              <div className="flex h-full shrink-0" style={{ borderRight: '1px solid hsl(var(--border))' }}>
                <button
                  className="w-4 h-full flex items-center justify-center text-[10px] text-muted-foreground hover:text-foreground transition-colors select-none"
                  onClick={toggleSidebar}
                  title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                  aria-expanded={sidebarOpen}
                  aria-label="Toggle sidebar"
                  style={{ background: 'hsl(var(--muted) / 0.3)' }}
                >
                  {sidebarOpen ? '\u2039' : '\u203A'}
                </button>
                {sidebarOpen && (
                  <div
                    className="w-1 cursor-col-resize hover:bg-accent/30 active:bg-accent/50 transition-colors flex-shrink-0 order-last"
                    onMouseDown={handleSidebarDragStart}
                  />
                )}
                {sidebarOpen && (
                  activeView === 'design'
                    ? <DesignSidebar
                        decisions={designDecisions}
                        sessionComplete={designStatus === 'complete'}
                        onReviseDecision={(i) => useDesignStore.getState().reviseDecision(i)}
                        widthPx={sidebarWidthPx}
                        projects={(
                          <FleetProjectsSection
                            mode={projectsMode}
                            projectRoot={projectRoot}
                            noProjectLane={noProjectLane}
                            onSelectProject={handleSelectProject}
                            switchRefused={switchRefused}
                            onViewChange={handleViewChange}
                          />
                        )}
                      />
                    : <AttentionQueueSidebar
                        storageScope={projectRoot}
                        items={items}
                        gates={gates}
                        onViewChange={handleViewChange}
                        selectedPhase={selectedPhase}
                        onPhaseSelect={setSelectedPhase}
                        selectedTrack={selectedTrack}
                        onTrackSelect={setSelectedTrack}
                        visibleTracks={visibleTracks}
                        onToggleVisibleTrack={(track, allTracks) => setVisibleTracks(prev => {
                          // First toggle: init from all tracks, then remove the unchecked one
                          if (!prev) {
                            const next = new Set(allTracks);
                            next.delete(track);
                            return next;
                          }
                          const next = new Set(prev);
                          if (next.has(track)) next.delete(track);
                          else next.add(track);
                          // If all are checked again, go back to null (show all)
                          if (allTracks && next.size >= allTracks.length) return null;
                          return next;
                        })}
                        onShowAllTracks={() => setVisibleTracks(null)}
                        searchQuery={searchQuery}
                        onSearchChange={setSearchQuery}
                        connected={connected}
                        agentActivity={agentActivity}
                        agentErrors={agentErrors}
                        spawnedAgents={spawnedAgents}
                        agentRelays={agentRelays}
                        sessionState={sessionState}
                        onSelectItem={handleSelect}
                        onStopAgent={handleStopAgent}
                        widthPx={sidebarWidthPx}
                        projectsMode={projectsMode}
                        projectRoot={projectRoot}
                        noProjectLane={noProjectLane}
                        onSelectProject={handleSelectProject}
                        switchRefused={switchRefused}
                      />
                )}
              </div>
              </PanelErrorBoundary>
              )}

              {/* Main content area */}
              <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                {/* Wave 6 region ① — Status Band (32px sticky) */}
                <StatusBand
                  featureCode={activeFeatureCode}
                  source={featureCtx.source}
                  snapshot={activeFeatureCode ? (statusSnapshots?.[activeFeatureCode] ?? null) : null}
                />
                {/* COMP-UI-DROP-FIRST-1 item 3 (audit #27): the decision timeline strip is gone; it was never given events, so it never drew. */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                  {!onFirst && <RoomPaneSwitcher activeView={activeView} availability={availability} onViewChange={handleViewChange} />}
                  <PanelErrorBoundary>
                    {projectsMode === 'project' && noProjectLane ? <NoComposeProject lane={noProjectLane} /> : (
                    <CockpitView
                      activeView={activeView}
                      items={items}
                      filteredItems={filteredItems}
                      phaseFilteredItems={phaseFilteredItems}
                      phaseFilteredGates={phaseFilteredGates}
                      connections={connections}
                      filteredConnections={filteredConnections}
                      sessions={sessions}
                      buildHistory={buildHistory}
                      buildHistoryLoading={buildHistoryLoading}
                      buildHistoryError={buildHistoryError}
                      activeBuild={activeBuild}
                      pipelineDraft={pipelineDraft}
                      gates={gates}
                      settings={settings}
                      selectedPhase={selectedPhase}
                      selectedItemId={selectedItemId}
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
                      wikiDoc={wikiDoc}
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
                      onOpenAllRooms={openAllRooms}
                      overviewShell={overviewShell}
                      reachableViewKeys={reachableViews(VIEW_KEYS, availability)}
                      projectFocus={projectFocus}
                      projectModel={projectModel}
                      onProjectItemSelect={handleProjectItemSelect}
                      subappHost={subappHost}
                    />
                    )}
                  </PanelErrorBoundary>
                  {unitPanel && !(activeView === 'day' && dayHeldUnit === unitPanel) && (
                    <PanelErrorBoundary key={unitPanel}>
                      <UnitRecordPanel id={unitPanel} onClose={closeUnit} boardNeedsLane
                        onOpenBoard={canNavigate('unit', unitPanel) ? ({ id, lane }) => openRoom('cadence', { kind: 'unit', id, lane }) : null}
                        className="absolute top-0 right-0 bottom-0 z-30 w-[420px] border-l border-sky-500 shadow-xl" />
                    </PanelErrorBoundary>
                  )}
                </div>
              </main>

              {/* Context panel. COMP-UI-DROP-FIRST-1 (audit #25, note N4): open only with a selection, so an empty "Select an
                  item" column never shows (at 390 px it covered the whole Day page). */}
              <PanelErrorBoundary>
                <ContextPanel
                  isOpen={contextOpen && Boolean(contextSelection)}
                  onToggle={toggleContext}
                  widthPx={contextWidthPx}
                  onResizePx={handleContextResizePx}
                >
                  {contextSelection?.type === 'item' && (
                    <ContextItemDetail
                      itemId={contextSelection.id}
                      external={contextSelection.external ?? null}
                      doc={contextSelection.doc ?? null}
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
                      tierEvents={activeBuild?.tierEvents}
                      healthEvents={activeBuild?.health_score != null ? [{ score: activeBuild.health_score, breakdown: activeBuild.health_breakdown, missing: activeBuild.health_missing }] : undefined}
                      capabilityEvents={activeBuild?.capabilityEvents}
                    />
                  )}
                  {contextSelection?.type === 'design-doc' && (
                    <DesignDocPanel />
                  )}
                </ContextPanel>
              </PanelErrorBoundary>

              {/* Open Loops Panel — COMP-OBS-LOOPS region ④ */}
              {activeFeatureCode && (
                <PanelErrorBoundary zone="open loops panel">
                  <OpenLoopsPanel
                    featureCode={activeFeatureCode}
                    items={items}
                    onAddLoop={handleAddLoop}
                    onResolveLoop={handleResolveLoop}
                  />
                </PanelErrorBoundary>
              )}
            </div>

          {/* ============================================================== */}
          {/* OPS STRIP (COMP-UX-1d)                                           */}
          {/* ============================================================== */}
          <PanelErrorBoundary zone="ops strip">
          <OpsStrip activeView={activeView} onSelectFeature={handleOpsSelectFeature} onOpenFleet={handleOpenFleet} onOpenHome={() => handleViewChange('dashboard')} />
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

        <PanelErrorBoundary zone="command palette">
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onSelectItem={(id) => { handleSelect(id); setPaletteOpen(false); }}
          onSelectGate={(gateId) => { handleOpenGate(gateId); setPaletteOpen(false); }}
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
          onOverview={(tab) => {
            setPaletteOpen(false);
            if (!tab) { setAllRoomsOpen(true); return; }
            // COMP-OVERVIEW-1: an Overview page; taken by the Overview now if it is showing, else when it mounts
            requestOverviewPage(tab);
            handleViewChange('first');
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
