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
 * - initiatives: useInitiativePaths (GET /api/initiative-paths, COMP-INITIATIVE-PATHS); the initiative, target and step shown
 *   ride the URL beside the Dependencies page, and Back returns scroll and focus (src/overview/place.js).
 * The Decisions page is the existing answer flow (WaitingOnYou).
 * - COMP-OVERVIEW-2: the shell keeps this screen mounted but hidden behind a room (React Activity: its effects stop, its state
 *   stays), so Back or Esc returns to the same page, filter, drawer, scroll and focus. `hidden` draws no rail or header.
 */
import { decisionSearch, readDecision, readReview, taskAt, taskDecision } from '../../../lib/decision-place.js';
import { clearMonitor } from '../../../lib/monitor-location.js';
import { clearFlow } from '../../../lib/flow-location.js';
import { isRemoteMode } from '../../lib/wsUrl.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FIRST_TAB_EVENT, initiativeFromSearch, OVERVIEW_PAGES, OVERVIEW_PAGE_PARAM, overviewPageFromSearch, searchWithInitiative,
} from '../../../lib/view-keys.js';
import { refreshUnitIndex } from '../../lib/useUnitIndex.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { refreshFleet, useFleet } from '../../lib/fleetPoller.js';
import { useWorkspaceFleet } from '../../overview/fleetReading.js';
import { Overview } from '../../overview/Overview.jsx';
import { withCurrent } from '../../overview/Initiatives.jsx';
import { model } from '../../overview/model.js';
import { pushUrl, restorePlace, takePlace } from '../../overview/place.js';
import { publishOverviewWork } from '../../overview/searchBridge.js';
import { useInitiativePaths } from '../../overview/useInitiativePaths.js';
import { useNotifySources } from '../cockpit/notify/useNotifySources.js';
import { hasSeparateWork, waitingApprovals } from '../cockpit/notify/notifyLogic.js';
import '../../overview/overview.css';
import '../../overview/details.css';
import '../../overview/initiatives.css';
import { monitorVisit, newsAfter, readLastVisit } from '../cockpit/what/whatRules.js';
import { EffortsContext } from './shared/EffortsContext.js';
import { FIRST_CSS } from './shared/firstCss.js';
import WaitingOnYou from './shared/WaitingOnYou.jsx';
import { useEfforts } from './useEfforts.js';
import { notLoadedWords } from '../../lib/sourceWords.js';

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
  if (page !== 'work') clearFlow(params);
  if (page !== 'home') clearMonitor(params);
  if (page === 'home' || !OVERVIEW_PAGES.includes(page)) params.delete(OVERVIEW_PAGE_PARAM);
  else params.set(OVERVIEW_PAGE_PARAM, page);
  const q = params.toString().replace(/%3A/gi, ':');
  return q ? '?' + q : '';
}

/** Write the page, and the initiative shown on Dependencies, into the URL. False while the URL still names another view (the shell has not moved it yet). */
function writePage({ page, pick, decision, review }, how) {
  if (typeof window === 'undefined') return true;
  const view = new URLSearchParams(window.location.search).get('view');
  if (view && view !== 'first') return false;
  const next = decisionSearch(searchWithInitiative(searchWithPage(window.location.search, page), pick), decision, page === 'review' ? review : null);
  if (next !== window.location.search) {
    const url = window.location.pathname + next + window.location.hash;
    if (how === 'pushState') pushUrl(url);
    else window.history.replaceState(window.history.state, '', url);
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

/** What a URL shows: its page and, on Dependencies only, its initiative pick. */
function shownBy(search) {
  const page = overviewPageFromSearch(search);
  return { page, decision: readDecision(search), review: page === 'review' ? readReview(search) : null, pick: page === 'plan' ? initiativeFromSearch(search) : null };
}

/** -> {page, pick, go(page), choose(pick | null)}. `pick` null is the effort view. `onPick` hears that the reader chose a page here. */
function useOverviewPage(search, onPick) {
  const [at, setAt] = useState(() => {
    const asked = takePendingPage();
    return asked ? { page: asked, pick: null } : shownBy(search);
  });
  const [place, setPlace] = useState(null);
  const [asked, setAsked] = useState(0);
  const shown = useRef(null);
  shown.current = at;
  const visited = useRef(false);
  // The page is drawn before this runs, so the control that had focus is there again.
  useEffect(() => { if (place) restorePlace(place); }, [place]);
  // A page asked for before the mount (Cmd-K from a room) reaches the URL once the shell has moved it to the Overview.
  // COMP-OVERVIEW-2: this runs again each time the kept screen is shown: a page asked for from a room wins, then the page a
  // Back step names, else the page the reader left.
  useEffect(() => {
    let tries = 0;
    let t = null;
    let next = shown.current;
    if (visited.current) {
      const page = takePendingPage();
      if (page) {
        next = { page, pick: null };
        setAsked((n) => n + 1);
      } else if (namesOverview()) {
        next = shownBy(window.location.search);
        setPlace(takePlace());
      }
      setAt(next);
    }
    visited.current = true;
    const sync = () => {
      if (writePage(next, 'replaceState') || ++tries > 20) return;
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
      setAt({ page: p, pick: null });
      writePage({ page: p, pick: null }, 'pushState');
    };
    const onPop = () => {
      const view = new URLSearchParams(window.location.search).get('view');
      if (view && view !== 'first') return;
      // A history entry that still names a retired page (an alias) is rewritten in place to its replacement.
      const next = shownBy(window.location.search);
      // A URL round trip converts attempt numbers to strings. Keep the exact
      // in-memory question only if every identifier and the attempt still match.
      const previous = shown.current.decision;
      if (next.decision && previous && decisionSearch('', previous) === decisionSearch('', next.decision)) {
        next.decision = previous;
      }
      setAt(next);
      writePage(next, 'replaceState');
      setPlace(takePlace());
    };
    window.addEventListener(FIRST_TAB_EVENT, onAsk);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener(FIRST_TAB_EVENT, onAsk);
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  const go = useCallback((page, decision = null, replace = false) => {
    if (!OVERVIEW_PAGES.includes(page)) return;
    if (!replace) onPick?.();
    const next = { page, pick: null, decision };
    const fromTask = decision && page === 'review' && ['home', 'work', 'plan'].includes(shown.current.page);
    if (fromTask) writePage({ ...shown.current, decision }, 'replaceState');
    setAt(next);
    writePage(next, replace ? 'replaceState' : 'pushState');
    const { decisionBack, decisionReading, ...other } = history.state ?? {};
    if (fromTask || decisionBack || decisionReading) history.replaceState(fromTask ? { ...other, decisionBack: location.search } : other, '');
  }, [onPick]);
  const choose = useCallback((pick) => {
    onPick?.();
    setAt({ page: 'plan', pick });
    writePage({ page: 'plan', pick }, 'pushState');
  }, [onPick]);
  const browse = useCallback((review, replace = false) => {
    const current = shown.current;
    if (current.page !== 'review') return;
    const next = { ...current, review };
    // Keep one evidence entry over the open question. Filters and switching
    // evidence tabs stay in it, so a single Back restores the reply draft.
    const question = history.state?.decisionBack === location.search;
    const reading = history.state?.decisionReading === location.search;
    if (reading && !review) return history.back();
    if (!writePage(next, reading || (!question && replace) ? 'replaceState' : 'pushState')) return;
    if (question || reading) history.replaceState({ ...history.state, decisionReading: location.search }, '');
    setAt(next);
  }, []);
  return { ...at, asked, go, choose, browse, place };
}

/** On a Back step the address already names the Overview; on a press the shell writes it after this screen is shown. */
const namesOverview = () => new URLSearchParams(window.location.search).get('view') === 'first';
const nameOf = (el) => el.dataset?.testid ?? null;

/** COMP-OVERVIEW-2: the scroll and the last control used, kept while a room covers the screen and put back on a Back step. */
function useKeptPlace(root) {
  const kept = useRef({ used: null, name: null, scroll: new Map() });
  useEffect(() => {
    const el = root.current;
    const { used, name, scroll } = kept.current;
    for (const [box, top] of scroll) if (box.isConnected) box.scrollTop = top;
    const again = used?.isConnected ? used : name && [...el.querySelectorAll('[data-testid]')].find((e) => nameOf(e) === name);
    if (again && namesOverview()) again.focus({ preventScroll: true });
    const onUse = (e) => { kept.current.used = e.target; kept.current.name = nameOf(e.target); };
    const onScroll = (e) => { if (e.target instanceof Element) kept.current.scroll.set(e.target, e.target.scrollTop); };
    el.addEventListener('focusin', onUse);
    el.addEventListener('scroll', onScroll, true);
    return () => {
      el.removeEventListener('focusin', onUse);
      el.removeEventListener('scroll', onScroll, true);
    };
  }, [root]);
}

// ---------------------------------------------------------------------------
// 2. The host
// ---------------------------------------------------------------------------

function basename(root) {
  const parts = String(root ?? '').split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || null;
}

function OverviewHost({ workspaceKey, workspaceName, project, onOpenRoom, onNavigate, onOpenRooms, onPick, search, pollMs, since: sinceProp, shell, hidden }) {
  const { page, pick, decision, asked, go, choose, review, browse, place } = useOverviewPage(search, onPick);
  const root = useRef(null);
  useKeptPlace(root);
  const mode = useShellTheme();
  const since = useMemo(() => {
    if (sinceProp !== undefined) return sinceProp;
    const t = readLastVisit(monitorVisit(project));
    return t ? new Date(newsAfter(t)).toISOString() : null;
  }, [sinceProp, project]);
  const efforts = useEfforts({ since, pollMs });
  const initiatives = useInitiativePaths(workspaceKey, { revision: pick?.revision });
  // fix r1 (Capacity recovery): a kept fleet reading shows only in the workspace that read it (src/overview/fleetReading.js).
  const fleet = useWorkspaceFleet(useFleet(), workspaceKey);
  // COMP-OVERVIEW-1 (plan section 4): the alert chip's own read (one shared loop), so the count matches its tray row for row.
  const notify = useNotifySources();
  const alerts = notify.loading ? null : notify.chip;
  const approvals = notify.loading ? null : waitingApprovals(notify.collected); // A08-F4: the same read, for the lines that say what waits
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const reads = [efforts.refresh(), refreshFleet(), initiatives.refresh()];
      if (page === 'home' && !hidden && !isRemoteMode()) reads.push(refreshUnitIndex(Date.now()));
      await Promise.allSettled(reads);
    } finally {
      setBusy(false);
    }
  }, [efforts.refresh, initiatives.refresh, page, hidden]);
  const { data, error, loading, changed, version } = efforts;
  const lastRead = useRef(null);
  useEffect(() => {
    if (data?.sources?.asks?.ok) lastRead.current = data.asOf;
  }, [data]);
  useEffect(() => {
    if (!data?.projectWork) return;
    window.addEventListener('compose:feature-created', efforts.refresh);
    return () => window.removeEventListener('compose:feature-created', efforts.refresh);
  }, [data?.projectWork, efforts.refresh]);
  const ctx = useMemo(() => ({ changed, version, openRoom: onOpenRoom }), [changed, version, onOpenRoom]);
  const view = useMemo(
    () => (data ? { ...model(workspaceName || 'Compose', data, fleet.data, fleet), lastDecisions: lastRead.current } : null),
    [data, fleet, workspaceName],
  );
  // COMP-OVERVIEW-1 (plan section 3): the shell's one search (Cmd-K) finds this workspace's efforts and steps; the
  // entry is taken back on unmount, so a workspace switch never leaves the old workspace's work in the search.
  const work = data?.workElsewhere ? null : view?.efforts; // another project's waves stay out of this project's search (A13-F10)
  useEffect(() => (work ? publishOverviewWork(workspaceKey, work) : undefined), [workspaceKey, work]);
  const renderPage = (p) => (p === 'review' ?
    <WaitingOnYou key={JSON.stringify([workspaceKey, decision])} waiting={data?.waiting ?? []} workspace={workspaceKey} decision={decision}
      workElsewhere={view?.workElsewhere}
      blocked={!!error || !!view?.asksUnread || !!view?.workElsewhere || !!(decision && !taskAt(view, decision, workspaceKey))}
      bindTask={row => {
        if (!row.step) return null;
        const piece = view.efforts.find(e => e.id === row.effort)?.pieces.find(p => p.id === row.step && p.unit === row.unit);
        return taskDecision(workspaceKey, row, piece);
      }}
      onRecorded={efforts.refresh} empty={approvals && !approvals.rows.length && !approvals.unread.length && !hasSeparateWork(approvals) && !view?.asksUnread ? undefined : 'No questions wait on you.'} /> : null);
  const pending = view ? null : loading ? (
    'Reading what is being worked on…'
  ) : error === 'HTTP 404' && isRemoteMode() ? (
    <p className="caution" role="status">
      The full work overview is available on the local server.{' '}
      <a href="/m/status">Open remote status</a>
    </p>
  ) : (
    <p className="caution" role="alert">
      {notLoadedWords('What is being worked on could not be read.', error)}{' '}
      <button className="ghost" disabled={busy} onClick={refresh}>
        Retry
      </button>
    </p>
  );
  return (
    <EffortsContext.Provider value={ctx}>
      <style>{FIRST_CSS}</style>
      <div ref={root} className="contents">
      <Overview
        data={view}
        pending={pending}
        workspace={workspaceName}
        workspaceId={workspaceKey === 'none' ? null : workspaceKey}
        page={page}
        decision={decision}
        review={review}
        browse={browse}
        place={place}
        projectRoot={project}
        go={go}
        mode={mode}
        refresh={refresh}
        busy={busy}
        error={error ? notLoadedWords('The last refresh failed.', error) : ''}
        renderPage={renderPage}
        onNavigate={onNavigate}
        onOpenRooms={onOpenRooms}
        shell={shell}
        alerts={alerts}
        approvals={approvals}
        initiatives={withCurrent(initiatives)}
        initiative={pick}
        setInitiative={choose}
        hidden={hidden}
        asked={asked}
      />
      </div>
    </EffortsContext.Provider>
  );
}

/** Keyed on the workspace id and its folder (two folders can share an id): a switch starts a fresh host, so one workspace's reading never shows under another's name. */
export default function FirstScreen({
  onOpenRoom = null,
  onNavigate = null,
  onOpenRooms = null,
  onPick = null,
  search = typeof window !== 'undefined' ? window.location.search : '',
  pollMs,
  since,
  shell = null,
  hidden = false,
}) {
  const { workspace } = useWorkspace();
  return (
    <OverviewHost
      key={workspace?.id ? workspace.id + ' ' + (workspace.root ?? '') : 'none'}
      workspaceKey={workspace?.id ?? 'none'}
      workspaceName={basename(workspace?.root)}
      project={workspace?.root ?? null}
      onOpenRoom={onOpenRoom}
      onNavigate={onNavigate}
      onOpenRooms={onOpenRooms}
      onPick={onPick}
      search={search}
      pollMs={pollMs}
      since={since}
      shell={shell}
      hidden={hidden}
    />
  );
}
