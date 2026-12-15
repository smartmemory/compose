/**
 * FirstScreen.jsx — COMP-OVERVIEW-1: the host of the Overview, Compose's one home (`?view=first`, DEFAULT_VIEW).
 *
 * It replaces COMP-TABS-ROOMS-1's three-tab landing. The Overview (src/overview/) draws; this file feeds it from the
 * cockpit's existing readers and keeps its page in the URL:
 * - efforts: useEfforts (GET /api/efforts, polled, the previous payload kept when a refresh fails);
 * - fleet: the shared fleet poller (GET /api/fleet, one loop for every consumer, the last good body kept and marked stale);
 * - workspace: the WorkspaceContext id; a workspace switch remounts the host, so no reading crosses workspaces;
 * - theme: the shell's `dark` class on <html>;
 * - page: `?view=first&tab=<page>` (lib/view-keys.js OVERVIEW_PAGES), pushed on a page change and read back on Back. A
 *   retired page's saved link (`?tab=briefing|map|storylines`, OVERVIEW_PAGE_ALIASES) opens its replacement and the URL
 *   is rewritten in place, on entry and on Back or Forward, so no extra history step is made. Cmd-K asks through
 *   requestOverviewPage.
 * The Decisions page is the existing answer flow (WaitingOnYou).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FIRST_TAB_EVENT, OVERVIEW_PAGES, OVERVIEW_PAGE_PARAM, overviewPageFromSearch } from '../../../lib/view-keys.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { refreshFleet, useFleet } from '../../lib/fleetPoller.js';
import { useWorkspaceFleet } from '../../overview/fleetReading.js';
import { Overview } from '../../overview/Overview.jsx';
import { model } from '../../overview/model.js';
import { publishOverviewWork } from '../../overview/searchBridge.js';
import { useNotifySources } from '../cockpit/notify/useNotifySources.js';
import '../../overview/overview.css';
import '../../overview/details.css';
import { readLastVisit } from '../cockpit/what/whatRules.js';
import { EffortsContext } from './shared/EffortsContext.js';
import { FIRST_CSS } from './shared/firstCss.js';
import WaitingOnYou from './shared/WaitingOnYou.jsx';
import { useEfforts } from './useEfforts.js';

// ---------------------------------------------------------------------------
// 1. Page requests and the URL
// ---------------------------------------------------------------------------

let pendingPage = null;

/** Cmd-K: open an Overview page, mounted or not (a later mount takes the request once). */
export function requestOverviewPage(page) {
  if (!OVERVIEW_PAGES.includes(page)) return;
  pendingPage = page;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FIRST_TAB_EVENT, { detail: { tab: page } }));
}

function takePendingPage() {
  const p = pendingPage;
  pendingPage = null;
  return p;
}

/** `search` with the Overview page named (home drops the param); every other param is kept. */
export function searchWithPage(search, page) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  if (page === 'home' || !OVERVIEW_PAGES.includes(page)) params.delete(OVERVIEW_PAGE_PARAM);
  else params.set(OVERVIEW_PAGE_PARAM, page);
  const q = params.toString().replace(/%3A/gi, ':');
  return q ? '?' + q : '';
}

/** Write the page into the URL. False while the URL still names another view (the shell has not moved it yet). */
function writePage(page, how) {
  if (typeof window === 'undefined') return true;
  const view = new URLSearchParams(window.location.search).get('view');
  if (view && view !== 'first') return false;
  const next = searchWithPage(window.location.search, page);
  if (next !== window.location.search) {
    window.history[how](window.history.state, '', window.location.pathname + next + window.location.hash);
  }
  return true;
}

/** The shell's theme: the `dark` class on <html>, followed live. */
function useShellTheme() {
  const read = () =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  const [mode, setMode] = useState(read);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const o = new MutationObserver(() => setMode(read()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => o.disconnect();
  }, []);
  return mode;
}

function useOverviewPage(search) {
  const [page, setPage] = useState(() => takePendingPage() ?? overviewPageFromSearch(search));
  // A page asked for before the mount (Cmd-K from a room) reaches the URL once the shell has moved it to the Overview.
  useEffect(() => {
    let tries = 0;
    let t = null;
    const sync = () => {
      if (writePage(page, 'replaceState') || ++tries > 20) return;
      t = setTimeout(sync, 25);
    };
    sync();
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onAsk = (e) => {
      const p = takePendingPage() ?? e.detail?.tab;
      if (!OVERVIEW_PAGES.includes(p)) return;
      setPage(p);
      writePage(p, 'pushState');
    };
    const onPop = () => {
      const view = new URLSearchParams(window.location.search).get('view');
      if (view && view !== 'first') return;
      // A history entry that still names a retired page (an alias) is rewritten in place to its replacement.
      const p = overviewPageFromSearch(window.location.search);
      setPage(p);
      writePage(p, 'replaceState');
    };
    window.addEventListener(FIRST_TAB_EVENT, onAsk);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener(FIRST_TAB_EVENT, onAsk);
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  const go = useCallback((p) => {
    if (!OVERVIEW_PAGES.includes(p)) return;
    setPage(p);
    writePage(p, 'pushState');
  }, []);
  return [page, go];
}

// ---------------------------------------------------------------------------
// 2. The host
// ---------------------------------------------------------------------------

function basename(root) {
  const parts = String(root ?? '').split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || null;
}

function OverviewHost({ workspaceKey, workspaceName, onOpenRoom, onNavigate, onOpenRooms, search, pollMs, since: sinceProp, shell }) {
  const [page, go] = useOverviewPage(search);
  const mode = useShellTheme();
  const since = useMemo(() => {
    if (sinceProp !== undefined) return sinceProp;
    const t = readLastVisit();
    return t ? new Date(t).toISOString() : null;
  }, [sinceProp]);
  const efforts = useEfforts({ since, pollMs });
  // fix r1 (Capacity recovery): a kept fleet reading shows only in the workspace that read it (src/overview/fleetReading.js).
  const fleet = useWorkspaceFleet(useFleet(), workspaceKey);
  // COMP-OVERVIEW-1 (plan section 4): the alert chip's own read (one shared loop), so the count matches its tray row for row.
  const notify = useNotifySources();
  const alerts = notify.loading ? null : notify.chip;
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      await Promise.allSettled([efforts.refresh(), refreshFleet()]);
    } finally {
      setBusy(false);
    }
  }, [efforts.refresh]);
  const { data, error, loading, changed, version } = efforts;
  const ctx = useMemo(() => ({ changed, version, openRoom: onOpenRoom }), [changed, version, onOpenRoom]);
  const view = useMemo(
    () => (data ? model(workspaceName || 'Compose', data, fleet.data, fleet) : null),
    [data, fleet, workspaceName],
  );
  // COMP-OVERVIEW-1 (plan section 3): the shell's one search (Cmd-K) finds this workspace's efforts and steps; the
  // entry is taken back on unmount, so a workspace switch never leaves the old workspace's work in the search.
  const work = view?.efforts;
  useEffect(() => (work ? publishOverviewWork(workspaceKey, work) : undefined), [workspaceKey, work]);
  const renderPage = (p) => (p === 'review' ? <WaitingOnYou waiting={data?.waiting ?? []} /> : null);
  if (!view) {
    return (
      <div className={'ov ' + mode} data-testid="first-screen" data-page={page}>
        <ShellBar shell={shell} onNavigate={onNavigate} onOpenRooms={onOpenRooms} />
        <main className="loading" role="status">
          {loading ? (
            'Reading what is being worked on…'
          ) : (
            <p className="caution" role="alert">
              What is being worked on could not be read: {error}.{' '}
              <button className="ghost" disabled={busy} onClick={refresh}>
                Retry
              </button>
            </p>
          )}
        </main>
      </div>
    );
  }
  return (
    <EffortsContext.Provider value={ctx}>
      <style>{FIRST_CSS}</style>
      <Overview
        data={view}
        page={page}
        go={go}
        mode={mode}
        refresh={refresh}
        busy={busy}
        error={error ? 'The last refresh failed (' + error + ').' : ''}
        renderPage={renderPage}
        onNavigate={onNavigate}
        onOpenRooms={onOpenRooms}
        shell={shell}
        alerts={alerts}
      />
    </EffortsContext.Provider>
  );
}

/** COMP-OVERVIEW-1 (plan section 3): with the cockpit header gone on the Overview, a reading that has not arrived (or
 * failed) still keeps the one search, the project switch, the controls, All rooms and Day in reach. */
function ShellBar({ shell, onNavigate, onOpenRooms }) {
  if (!shell && !onNavigate && !onOpenRooms) return null;
  return (
    <header className="ov-shellbar" data-testid="overview-shellbar">
      {shell?.project}
      {shell?.onSearch && (
        <button className="search" onClick={shell.onSearch} aria-label="Search work (Cmd-K)" data-testid="overview-find">
          Find work <kbd>⌘K</kbd>
        </button>
      )}
      {onNavigate && <button data-testid="overview-nav-day" onClick={() => onNavigate('day')}>Day</button>}
      {onOpenRooms && <button data-testid="overview-nav-rooms" onClick={onOpenRooms}>All rooms</button>}
      {shell?.status}
      {shell?.controls}
    </header>
  );
}

/** Keyed on the workspace id: a switch starts a fresh host, so one workspace's reading never shows under another's name. */
export default function FirstScreen({
  onOpenRoom = null,
  onNavigate = null,
  onOpenRooms = null,
  search = typeof window !== 'undefined' ? window.location.search : '',
  pollMs,
  since,
  shell = null,
}) {
  const { workspace } = useWorkspace();
  return (
    <OverviewHost
      key={workspace?.id ?? 'none'}
      workspaceKey={workspace?.id ?? 'none'}
      workspaceName={basename(workspace?.root)}
      onOpenRoom={onOpenRoom}
      onNavigate={onNavigate}
      onOpenRooms={onOpenRooms}
      search={search}
      pollMs={pollMs}
      since={since}
      shell={shell}
    />
  );
}
