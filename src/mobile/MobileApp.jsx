import React, { useCallback, useEffect, useState } from 'react';
import { REFRESH_KEY, setSensitiveToken } from '../lib/compose-api';
import { setAuthMode } from '../lib/wsFetch.js';
import { setRemoteMode } from '../lib/wsUrl.js';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import { projectOf } from '../components/popoutName.js';
import ProjectNotice from '../components/shared/ProjectNotice.jsx';
import PairPage from './pages/PairPage.jsx';
import { isGatePending } from '../lib/pipeline-steps.js';
import { gateItemFinder } from '../components/roadmap/reader/decisionPaths.js';
import BottomNav from './components/BottomNav';
import AgentsTab from './tabs/AgentsTab';
import RoadmapTab from './tabs/RoadmapTab';
import IdeasTab from './tabs/IdeasTab';
import BuildsTab from './tabs/BuildsTab';
import StatusTab from './tabs/StatusTab';
import MobileAlertBar from './components/MobileAlertBar';
import MobileEnvHealth from './components/MobileEnvHealth';
import { usePendingGates } from './hooks/usePendingGates.js';
import { useActiveBuild } from './hooks/useActiveBuild.js';
import { useRoadmapItems } from './hooks/useRoadmapItems.js';
import useMonitorEvents from './hooks/useMonitorEvents.js';
import './mobile.css';

// COMP-UI-DROP-FIRST-1 item 3 (audit #76): the phone opens on Status; Agents (empty: no agents, no session) is the last tab.
const TABS = ['status', 'roadmap', 'builds', 'ideas', 'agents'];
const DEFAULT_TAB = 'status';
const TOKEN_STORAGE_KEY = 'compose:mobile:sensitiveToken';

function readTabFromPathname(pathname) {
  // /m, /m/, /m/agents, /m/roadmap, ...
  const m = pathname.match(/^\/m(?:\/([^/?#]+))?\/?$/);
  if (!m) return DEFAULT_TAB;
  const seg = m[1];
  if (seg && TABS.includes(seg)) return seg;
  return DEFAULT_TAB;
}

export default function MobileApp() {
  // COMP-MOBILE-REMOTE S05: /m/pair renders the pairing page (no BottomNav),
  // checked BEFORE tab parsing (the tab regex maps unknown segments to the
  // default tab, which would swallow the pair route).
  return /^\/m\/pair\/?$/.test(window.location.pathname) ? <PairPage /> : <MobileBoot />;
}

function MobileBoot() {

  const [ready, setReady] = useState(false);

  // COMP-MOBILE-REMOTE S05 dual-mode boot contract: a stored refresh token
  // means this device completed pairing → enter paired mode. Otherwise stay
  // in legacy ('cockpit') mode — today's behavior verbatim.
  useEffect(() => {
    try {
      if (localStorage.getItem(REFRESH_KEY)) {
        setAuthMode('mobile-paired');
        setRemoteMode(true);
      }
    } catch {
      // absence of localStorage must not crash the shell
    }
  }, []);

  // Token pairing: ?token=... → localStorage → setSensitiveToken; strip from URL.
  useEffect(() => {
    try {
      const u = new URL(window.location.href);
      const fromQs = u.searchParams.get('token');
      if (fromQs) {
        try { localStorage.setItem(TOKEN_STORAGE_KEY, fromQs); } catch {}
        setSensitiveToken(fromQs);
        u.searchParams.delete('token');
        window.history.replaceState(
          {},
          '',
          u.pathname + (u.search ? u.search : '') + u.hash
        );
      } else {
        let stored = null;
        try { stored = localStorage.getItem(TOKEN_STORAGE_KEY); } catch {}
        if (stored) setSensitiveToken(stored);
      }
    } catch {
      // best-effort; absence of localStorage / URL parse failures must not crash the shell
    }
    setReady(true);
  }, []);

  return ready ? <MobileShell /> : null;
}

function MobileShell() {
  const project = projectOf(useWorkspace().workspace);
  const [tab, setTab] = useState(() => readTabFromPathname(window.location.pathname));
  // Service worker registration (deferred / best-effort).
  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;
    try {
      navigator.serviceWorker.register('/m-sw.js').catch(err => {
        console.warn('[compose-mobile] SW registration failed:', err);
      });
    } catch (err) {
      console.warn('[compose-mobile] SW registration threw:', err);
    }
  }, []);

  // URL sync: /m/<tab> via replaceState whenever the tab changes.
  const setTabAndUrl = useCallback((next) => {
    if (!TABS.includes(next)) return;
    setTab(next);
    try {
      const u = new URL(window.location.href);
      u.pathname = `/m/${next}`;
      window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    } catch {}
  }, []);

  // ── Lifted monitoring hooks ───────────────────────────────────────────────
  // Single source of truth for shell-level badge/alert state.
  // Each tab receives hook values as props so it doesn't open duplicate WS connections.
  const { gates, loading: gatesLoading, error: gatesError, resolve: resolveGate } = usePendingGates();
  const { active, others, loading: buildLoading, error: buildError, offline: buildOffline, asOf: buildAsOf, startBuild, abortBuild } = useActiveBuild();
  const {
    items,
    records,
    recordsError,
    recordsAbsent,
    refetchRecords,
    loading: itemsLoading,
    error: itemsError,
    offline: itemsOffline,
    asOf: itemsAsOf,
    applyOptimisticEdit,
    createItem,
    deleteItem,
    addConnection,
    removeConnection,
    fetchItemDetail,
  } = useRoadmapItems();
  useEffect(() => { if (tab === 'roadmap') refetchRecords(); }, [tab, refetchRecords]);

  // Monitor build + gate transitions → compose:notify alerts (uses lifted data, no extra WS)
  useMonitorEvents({ active, gates, items, itemsLoading });

  // ── Badge computation ─────────────────────────────────────────────────────
  // A review opened before its feature had an item carries none: each approval is placed against all items first, as on Home.
  const itemOf = gateItemFinder(items);
  const placedGates = gates.map((gate) => ({ ...gate, itemId: itemOf(gate)?.id ?? null }));
  const badges = {};
  if (gates.length > 0) {
    badges.agents = { count: gates.length, level: 'warn' };
  }
  if (active?.status === 'failed') {
    badges.builds = { level: 'error' };
  } else if ([active, ...others].some((build) => isGatePending(build, placedGates, items))) {
    badges.builds = { level: 'warn' };
  }


  // ── Tab content ───────────────────────────────────────────────────────────
  let content = null;
  if (tab === 'agents') {
    content = (
      <AgentsTab
        gates={gates}
        items={items}
        gatesLoading={gatesLoading}
        gatesError={gatesError}
        resolveGate={resolveGate}
      />
    );
  } else if (tab === 'roadmap') {
    content = (
      <RoadmapTab
        items={items}
        records={records}
        recordsError={recordsError}
        recordsAbsent={recordsAbsent}
        loading={itemsLoading}
        error={itemsError}
        offline={itemsOffline}
        asOf={itemsAsOf}
        applyOptimisticEdit={applyOptimisticEdit}
        createItem={createItem}
        deleteItem={deleteItem}
        addConnection={addConnection}
        removeConnection={removeConnection}
        fetchItemDetail={fetchItemDetail}
      />
    );
  } else if (tab === 'ideas') {
    content = <IdeasTab />;
  } else if (tab === 'status') {
    // COMP-COCKPIT-12: read-only fleet status
    content = <StatusTab />;
  } else if (tab === 'builds') {
    content = (
      <BuildsTab
        active={active}
        others={others}
        loading={buildLoading}
        error={buildError}
        offline={buildOffline}
        asOf={buildAsOf}
        startBuild={startBuild}
        abortBuild={abortBuild}
      />
    );
  }

  return (
    <div className="m-root" data-testid="mobile-root">
      <header className="m-header">
        <div className="m-header-bar">
          <div className="m-header-title">Compose</div>
          {project && <div className="m-header-project" data-testid="mobile-project">{project}</div>}
          <MobileEnvHealth />
        </div>
      </header>
      <ProjectNotice className="m-project-notice" />
      <MobileAlertBar onNavigate={setTabAndUrl} />
      <main className="m-main" data-testid="mobile-main" data-tab={tab}>
        {content}
      </main>
      <BottomNav active={tab} onSelect={setTabAndUrl} badges={badges} />
    </div>
  );
}
