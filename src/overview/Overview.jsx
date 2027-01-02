// COMP-OVERVIEW-1: the Overview, Compose's one home (`?view=first`). Mounted by FirstScreen.jsx inside the cockpit shell:
// the shell owns the theme, Cmd-K, the All rooms sheet and the URL; the host owns the readers and the page. Read-only, except
// the decision flow the host renders on the Decisions page (the existing owner-answer route). A draft plan stays in this tab.
import React, { useState, useEffect, useRef } from 'react';
import { usePanelDismiss } from '../components/cockpit/useDismissable.js';
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  Menu,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { ActivityProfile } from './monitor/ActivityProfile.jsx';
import { isRemoteMode } from '../lib/wsUrl.js';
import { FlowViews } from './FlowViews.jsx';
import ProjectWork from './ProjectWork.jsx';
import RoadmapDiffers from './RoadmapDiffers.jsx';
import { requestKey, taskAt, taskDecision } from '../../lib/decision-place.js';
import { BlockedTasks } from './TaskDecision.jsx';
import { DecisionsUnread } from './DecisionsUnread.jsx';
import { useSeenDecisions } from './useSeenDecisions.js';
import { hasSeparateWork } from '../components/cockpit/notify/notifyLogic.js';
import { Approvals } from './Approvals.jsx';
import { BuildDocument, BUILD_DOCUMENT } from './BuildDocument.jsx';
import { ReleaseLookup, ReleaseShortcut, RELEASES } from './ReleaseLookup.jsx';
import { AGENT_JOBS, AgentJobs } from './AgentJobs.jsx';
import { FindBuild, WorkspaceBuilds, WORKSPACE_BUILDS } from './WorkspaceBuilds.jsx';
import { ProjectApprovals } from './ProjectApprovals.jsx';
import { HELD_STEPS, HeldSteps, taskSelection, currentSelection, heldOrigin, restoreHeld } from './HeldSteps.jsx';
import { DecisionDesk } from './DecisionDesk.jsx';
import { Relationships } from './Relationships.jsx';
import { useHandoffs } from './useHandoffs.js';
import { Handoffs, HandoffDetail, HANDOFF } from './Handoffs.jsx';
import { HandoffLookup, HandoffShortcut, HANDOFFS } from './HandoffLookup.jsx';
import { LatestChange, useLatestChange } from './LatestChange.jsx';
import { pageTitles } from './destinations.js';
import { Attention, Efforts, EffortDetail, Detail } from './Work.jsx';
import { Capacity, Queue } from './Capacity.jsx';
import { HomeInitiative } from './Initiatives.jsx';
import { INITIATIVE_STEP, InitiativeStep } from './InitiativeStep.jsx';
import { Dependencies, PathView } from './Paths.jsx';
import { planScope } from './readiness.js';
import { Navigation } from './Navigation.jsx';
import { shortStamp, stamp } from './model.js';
import { OVERVIEW_OPEN_EVENT, takeOverviewOpen } from './searchBridge.js';
import useKeptFilter from '../lib/useKeptFilter.js';

/**
 * @param data      the model (model.js)
 * @param page      the page shown (host state, rides `?view=first&tab=`)
 * @param go        (page) => void, the host's page change (pushes the URL)
 * @param mode      'dark' | 'light', the shell's theme
 * @param renderPage (page) => node, the host's content for the Decisions list
 * @param onNavigate (viewKey) => void, the shell's view change (Day)
 * @param onOpenRooms () => void, the shell's All rooms sheet
 * @param initiatives the initiative reading (useInitiativePaths, withCurrent); absent = no Initiatives mode
 * @param initiative {initiative, target, step} shown on Dependencies, null = the effort view (host state, rides the URL)
 * @param setInitiative (pick | null) => void, the host's change (pushes the URL)
 * @param hidden    true while a room is shown: the page is kept, its rail and header are not drawn twice
 * @param asked     counts the pages asked for from a room: such a page opens as a fresh one (no drawer, Work unfiltered, at its top)
 * @param pending   with `data` null: why there is no reading yet, said inside the same rail and header; the first reading does not redraw them
 */
export function Overview(props) {
  const monitoring = !props.hidden && !props.pending && ['home', 'work'].includes(props.page ?? 'home');
  const handoffs = useHandoffs(monitoring ? props.workspaceId : null);
  const roadmap = useLatestChange(props.workspaceId, monitoring && (props.page ?? 'home') === 'home');
  const refresh = props.refresh && (() => {
    roadmap?.refresh();
    return Promise.allSettled([props.refresh(), handoffs.refresh()]);
  });
  return <OverviewView {...props} refresh={refresh} handoffs={handoffs} roadmap={roadmap} />;
}

export function OverviewView({ data: reading, handoffs, roadmap = null, refresh, busy, error, page = 'home', go: goPage, decision = null, review, browse, place, projectRoot, mode = 'dark', renderPage, onNavigate, onOpenRooms, shell = null, alerts = null, approvals = undefined, initiatives = null, initiative = null, setInitiative: pickInitiative, hidden = false, asked = 0, workspace, workspaceId, pending = null }) {
  const data = useSeenDecisions(reading, approvals, workspaceId);
  const [stack, setStack] = useState([]);
  const [initiativeView, setInitiativeView] = useState(null);
  const [releaseVersion, keepRelease] = useState(null); // {workspaceId, version}: the Releases panel opens on it again
  const [state, setState] = useKeptFilter(['overview', 'status'], 'all');
  const [focus, choose] = useState('');
  // COMP-OVERVIEW-1 (plan section 4): one draft per scope (readiness.js planScope), so changing scope never mixes them.
  const [drafts, setDrafts] = useState({});
  const [area, pick] = useKeptFilter(['overview', 'area']);
  const root = useRef(null);
  // A shared unit can lead straight to the question, never to an arbitrary attempt.
  const pendingQuestion = useRef(null);
  const [approvalTarget, selectApproval] = useState(null);
  useEffect(() => {
    if (page !== 'review') selectApproval(null);
  }, [page]);
  useEffect(() => {
    const key = pendingQuestion.current;
    if (!key || page !== 'review') return;
    pendingQuestion.current = null;
    const target = [...root.current.querySelectorAll('[data-request]')].find(el => el.dataset.request === key);
    target?.focus();
  }, [page]);
  // An area that a refresh no longer reports is dropped, never kept as a silent empty scope.
  useEffect(() => {
    if (data && area && !data.areas?.some((a) => a.id === area)) pick('');
  }, [data, area]);
  // Each layer remembers where its opener was, so Back (and Close) return scroll and focus to it.
  const show = (layer) =>
    setStack((old) => [
      ...old,
      { ...layer, back: { opener: document.activeElement, scroll: root.current?.querySelector('dialog')?.scrollTop ?? 0 } },
    ]);
  const open = (item, parent) =>
    show(parent ? taskSelection({ p: item, e: parent }, workspaceId) : { kind: 'Effort', e: item });
  const toTop = () => {
    root.current?.querySelector('.workspace')?.scrollTo?.(0, 0);
    root.current?.scrollTo?.(0, 0);
  };
  const go = (next) => {
    setStack([]);
    goPage?.(next);
    toTop();
  };
  const setInitiative = (next) => {
    setStack([]);
    pickInitiative?.(next);
    if (page !== 'plan') toTop();
  };
  // Back or Forward to another page or initiative closes a step drawer that belongs to the one left.
  useEffect(() => {
    setStack((old) => (old.some((l) => l.kind === INITIATIVE_STEP || l.kind === HANDOFF) ? [] : old));
  }, [page, initiative]);
  // A02-F6: Back or Forward to another page closes any open panel: it was opened on the page left. Compared with the last
  // page, since this effect also runs when the kept screen is shown again on the same page (its panel stays).
  const pageShown = useRef(page);
  useEffect(() => {
    if (pageShown.current === page) return;
    pageShown.current = page;
    setStack((old) => (old.length ? [] : old));
  }, [page]);
  // On a return, resolve the exact task from this reading, never the first matching short code.
  const restored = useRef(null);
  const heldReturn = useRef(null);
  useEffect(() => {
    if (!decision || page === 'review') { restored.current = null; return; }
    if (!data || restored.current === decision) return;
    const task = taskAt(data, decision, workspaceId);
    if (!task) return;
    restored.current = decision;
    const opener = [...(root.current?.querySelectorAll('[data-focus]') ?? [])].find(el => el.dataset.focus === 'blocked-' + task.p.id);
    setStack(restoreHeld(heldReturn.current, decision, task, workspaceId, root.current) ??
      [{ ...taskSelection(task, workspaceId), back: { opener, scroll: 0 } }]);
  }, [data, decision, page, workspaceId]);
  const answered = useRef(asked);
  useEffect(() => {
    if (answered.current === asked) return;
    answered.current = asked;
    setStack([]);
    if (page === 'work') setState('all');
    toTop();
  }, [asked, page]);
  const filter = (value) => {
    setState(value);
    go('work');
  };
  // COMP-OVERVIEW-1 (plan section 3): a pick in the shell's search opens that effort or step here (asked before the
  // mount, it is taken once on mount). Closing returns focus to the search button.
  const efforts = data?.efforts;
  useEffect(() => {
    if (!efforts) return undefined;
    const reveal = (t) => {
      if (!t) return;
      const e = efforts.find((x) => x.id === t.effort);
      const p = e && t.step ? e.pieces.find((x) => x.id === t.step) : null;
      if (!e || (t.step && !p)) {
        console.warn('[overview] search pick not in this reading, nothing opened:', t.step || t.effort);
        return;
      }
      const opener = root.current?.querySelector('[data-testid="overview-find"]') ?? null;
      setStack([{ ...(p ? taskSelection({ p, e }, workspaceId) : { kind: 'Effort', e }), back: { opener, scroll: 0 } }]);
    };
    reveal(takeOverviewOpen());
    const on = (ev) => {
      takeOverviewOpen();
      reveal(ev.detail);
    };
    window.addEventListener(OVERVIEW_OPEN_EVENT, on);
    return () => window.removeEventListener(OVERVIEW_OPEN_EVENT, on);
  }, [efforts]);
  const scope = data ? planScope(data, focus, area) : null;
  const plan = (scope && drafts[scope.key]) || [];
  const toggle = (id) => {
    if (!scope) return;
    setDrafts((d) => {
      const ids = d[scope.key] ?? [];
      return { ...d, [scope.key]: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] };
    });
  };
  const props = {
    handoffs,
    page,
    data,
    workspace: data?.workspace ?? workspace,
    workspaceId,
    checkingDecisions: !data && !error,
    decision, review, browse, place, projectRoot,
    approvalTarget,
    openApproval: id => {
      selectApproval(id);
      go('review');
    },
    openQuestion: row => {
      pendingQuestion.current = requestKey(row);
      go('review');
    },
    decide: (row, p) => {
      const next = taskDecision(workspaceId, row, p);
      heldReturn.current = heldOrigin(stack, next);
      setStack([]);
      goPage?.('review', next);
      toTop();
    },
    back: () => {
      if (history.state?.decisionReading === location.search) history.go(-2);
      else if (history.state?.decisionBack === location.search) history.back();
      else goPage?.('home', decision);
    },
    refresh: data ? refresh : null,
    busy,
    error,
    open,
    show,
    go,
    state,
    filter,
    focus,
    choose,
    area,
    pick,
    plan,
    toggle,
    scope,
    renderPage,
    onNavigate,
    onOpenRooms,
    shell,
    alerts,
    approvals,
    initiatives,
    initiative,
    setInitiative,
    initiativeView,
    setInitiativeView,
    releaseVersion,
    keepRelease,
    closeDrawer: () => {
      setStack([]);
      if (decision && page !== 'review') goPage?.(page, null, true);
    },
  };
  return (
    <div ref={root} className={'ov ' + mode} data-testid={hidden ? 'first-screen-kept' : 'first-screen'} data-page={page}>
      <aside>{!hidden && <Navigation {...props} />}</aside>
      <div className="workspace">
        {/* with no counts on the home page yet, the alerts keep their own chip */}
        {!hidden && <Header {...props} page={data ? page : null} />}
        {!data && <main className="loading" role="status">{pending}</main>}
        {data && <main>
          <div className="title">
            {page === 'home' ?
              <div className="monitor-heading">
                <h1>{pageTitles.home}</h1>
                <FindBuild show={show} workspaceId={workspaceId} shortcut />
                <ReleaseShortcut show={show} workspaceId={workspaceId} />
                <HandoffShortcut handoffs={handoffs} show={show} />
              </div> : <h1>{pageTitles[page] ?? pageTitles.home}</h1>}
            {page === 'home' && !data.projectWork && <Attention {...props} />}
          </div>
          {error && (
            <p className="caution" role="alert" data-testid="overview-refresh-failed">
              {error} Showing the reading from {stamp(data.asOf)}.{' '}
              {refresh && (
                <button className="ghost" disabled={busy} onClick={refresh}>
                  Retry
                </button>
              )}
            </p>
          )}
          {shell?.switchRefused && (
            <p className="caution" role="alert" data-testid="overview-switch-refused">
              Project not switched: {shell.switchRefused.why}. Still showing {data.workspace}.{' '}
              {shell.onDismissSwitch && (
                <button className="ghost" onClick={shell.onDismissSwitch}>
                  Dismiss
                </button>
              )}
            </p>
          )}
          {shell?.viewNotice && (
            <p className="caution" role="alert" data-testid="saved-view-notice">
              {shell.viewNotice}{' '}
              <button className="ghost" onClick={shell.onDismissViewNotice}>Dismiss</button>
            </p>
          )}
          {!(data.projectWork && ['home', 'work'].includes(page)) && !!data.missing.length && <p className="caution">Incomplete sources · {data.missing.join(', ')}</p>}
          {page === 'home' && <RoadmapDiffers differs={data.roadmapDiffers} onNavigate={onNavigate} />}
          {decision && page !== 'review' && !taskAt(data, decision, workspaceId) && (
            <p className="caution" role="alert">The original task or attempt is unavailable. No other task was opened.
              <button onClick={() => goPage?.(page, null, true)}>Dismiss</button>
            </p>
          )}
          {page === 'work' ? <FlowViews {...props} hidden={hidden}>
            <Handoffs {...props} />
            {handoffs?.editor && <Relationships key={handoffs.workspace} handoffs={handoffs} />}
            <Content {...props} />
          </FlowViews> : <>
            {page === 'home' && <MonitorStart {...props} roadmap={roadmap}
              local={workspaceId && !hidden && !isRemoteMode()} openProject={shell?.openMonitorProject} />}
            {page === 'home' && <Handoffs {...props} />}
            {page === 'home' && <LatestChange roadmap={roadmap} workspaceId={workspaceId} onNavigate={onNavigate} />}
            <Content {...props} />
          </>}
        </main>}
      </div>
      {!!stack.length && <Drawer {...props} roadmap={roadmap} stack={stack} setStack={setStack} />}
    </div>
  );
}

function MonitorStart({ local, ...props }) {
  const renderAttention = read => <>
    <BlockedTasks {...props} read={read} />
    <ProjectApprovals {...props} />
  </>;
  return local ? <ActivityProfile key={props.workspaceId} {...props} renderAttention={renderAttention} /> : renderAttention();
}

/** COMP-OVERVIEW-2: the one header, drawn by the Overview and by every room. A room has no reading, so no time and no refresh. */
export function Header({ page, alerts, data = null, workspace = data?.workspace, refresh, busy, show, shell }) {
  return (
    <header>
      <button className="menu" aria-label="Navigation" title="Compose suite" onClick={() => show({ kind: 'Navigation' })}>
        <Menu />
      </button>
      {shell?.project ?? <strong>{workspace}</strong>}
      <ChevronRight className="sep" />
      {shell?.onSearch && (
        <button className="search" onClick={shell.onSearch} aria-label="Search work (Cmd-K)" data-testid="overview-find">
          <Search />
          <span>Find work</span>
          <kbd>⌘K</kbd>
        </button>
      )}
      {data && (
        <span className="stamp" title={'Read ' + stamp(data.asOf)} data-testid="overview-stamp">
          <Clock />
          <span>Read {shortStamp(data.asOf)}</span>
        </span>
      )}
      {refresh && (
        <button title="Refresh data" aria-label="Refresh data" disabled={busy} onClick={refresh}>
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
      )}
      {/* fix r2 (Astra Q4): one labelled Status control; alerts once (home: Attention's count opens this tray) */}
      {shell?.views}
      {/* One alert chip in one place whatever it says: a second element beside it would mount it anew and lose its open tray. */}
      <div className="suite-signals">
        {shell?.status}
        {data?.projectWork && (page === 'home' || page === 'work') && alerts?.state === 'unknown'
          ? shell?.alertsQuiet
          : page === 'home' && !data?.projectWork ? shell?.alertsTray : shell?.alerts}
        {shell?.controls}
      </div>
    </header>
  );
}

function Content(props) {
  const { page, data, renderPage } = props;
  if (data.projectWork && (page === 'home' || page === 'work')) return <ProjectWork {...props} />;
  if (page === 'home')
    return (
      <>
        <div className="split">
          <Efforts {...props} compact />
          <Capacity {...props} compact />
        </div>
        <PathView {...props} compact />
        <HomeInitiative {...props} />
      </>
    );
  if (page === 'work') return <Efforts {...props} />;
  if (page === 'capacity')
    return (
      <div className="narrow">
        <Capacity {...props} />
      </div>
    );
  if (page === 'queue') return <Queue data={data} />;
  if (page === 'plan') return <Dependencies {...props} />;
  if (page === 'review') {
    const approvals = <Approvals key={props.workspaceId} target={props.approvalTarget} approvals={props.approvals}
      onNavigate={props.onNavigate} workspaceId={props.workspaceId} browse={props.browse} />;
    return (
      <DecisionDesk {...props}>
        {data.workElsewhere && <p className="caution" role="alert">The workflow feed belongs to another project. Open that project to answer its questions.</p>}
        {data.asksUnread && <DecisionsUnread data={data} refresh={props.refresh} busy={props.busy} />}
        {props.approvalTarget && approvals}
        {data.asks != null && (data.asksAbsent && !data.asks.length && !props.decision && !props.approvals?.rows.length && !hasSeparateWork(props.approvals) ? (
          <p className="muted">No decisions are recorded for this project yet.</p>
        ) : (
          <div className="ov-plain">{renderPage?.('review')}</div>
        ))}
        {!props.approvalTarget && approvals}
      </DecisionDesk>
    );
  }
  return null;
}

function Drawer(props) {
  const { stack, setStack } = props;
  const layer = stack.at(-1);
  const inspectingDoc = layer.kind === BUILD_DOCUMENT;
  const insideBuilds = inspectingDoc || layer.kind === AGENT_JOBS;
  const pop = () => setStack(stack.slice(0, -1));
  const dismiss = insideBuilds ? pop : props.closeDrawer;
  const ref = usePanelDismiss(true, dismiss);
  const prev = useRef(stack);
  const first = useRef(stack[0]?.back?.opener);
  useEffect(() => {
    const dialog = ref.current;
    // jsdom has no showModal; the open attribute keeps the drawer readable there.
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (first.current?.isConnected) first.current.focus();
    };
  }, []);
  useEffect(() => {
    const popped = prev.current.length > stack.length ? prev.current[stack.length] : null;
    prev.current = stack;
    ref.current.scrollTop = popped?.back?.scroll ?? 0;
    if (popped?.back?.opener?.isConnected) return popped.back.opener.focus();
    if (popped?.back?.heldKey) {
      const row = [...ref.current.querySelectorAll('[data-held-key]')].find(el => el.dataset.heldKey === popped.back.heldKey);
      if (row) return row.focus();
    }
    (
      ref.current.querySelector('.build-doc-back') ||
      ref.current.querySelector('.drawer>div:not([hidden]) .decision-result') ||
      ref.current.querySelector('.drawer>div:not([hidden]) input') || ref.current.querySelector('.close')
    )?.focus();
  }, [stack]);
  return (
    <dialog
      ref={ref}
      aria-label={layer.kind}
      data-testid="overview-drawer"
      onKeyDown={event => {
        // A search input otherwise consumes the first Escape to erase its query.
        if (insideBuilds && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          pop();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div className="drawer">
        <div className="pair">
          {stack.length > 1 ? (
            <button className={inspectingDoc ? 'ghost build-doc-back' : 'ghost'} onClick={pop}>
              <ArrowLeft />
              {inspectingDoc ? 'Back to build' : layer.kind === AGENT_JOBS ? 'Back to builds' : 'Back'}
            </button>
          ) : (
            [WORKSPACE_BUILDS, 'Effort'].includes(layer.kind) ? <span /> : <h3>{layer.kind}</h3>
          )}
          <button className="close" aria-label="Close" onClick={dismiss}>
            <X />
          </button>
        </div>
        {stack.map(live(props.data, props.workspaceId)).map((l, i) => (
          <div key={i} hidden={i !== stack.length - 1}>
            {l.kind === BUILD_DOCUMENT && <BuildDocument selection={l} workspaceId={props.workspaceId} shell={props.shell} />}
            {l.kind === AGENT_JOBS && <AgentJobs workspaceId={props.workspaceId} origin={l.workspaceId} initial={l.search} />}
            {l.kind === WORKSPACE_BUILDS && <WorkspaceBuilds {...props} origin={l.workspaceId} />}
            {l.kind === RELEASES && <ReleaseLookup {...props} origin={l.workspaceId} />}
            {l.kind === HANDOFFS && <HandoffLookup {...props} />}
            {l.kind === HANDOFF && <HandoffDetail id={l.id} handoffs={props.handoffs} />}
            {l.kind === 'Navigation' && <Navigation {...props} drawer />}
            {l.kind === HELD_STEPS && <HeldSteps {...props} initialQuery={l.query} />}
            {l.kind === 'Missing held step' && <p className="caution" role="status">This step or attempt is no longer in the current reading. Close this view and select the current step to inspect it.</p>}
            {l.kind === 'Step' && <Detail {...props} {...l} />}
            {l.kind === 'Effort' && (
              <EffortDetail
                {...props}
                e={l.e}
                choose={(id) => {
                  props.choose(id);
                  props.go('plan');
                }}
              />
            )}
            {l.kind === INITIATIVE_STEP && <InitiativeStep code={l.code} initiatives={props.initiatives} show={props.show} />}
            {l.kind === 'About this view' && <About data={props.data} />}
          </div>
        ))}
      </div>
    </dialog>
  );
}

/** COMP-OVERVIEW-1 (plan section 2, effort refresh): a drawer layer shows the effort and step of the current reading,
 * looked up by id, so a poll rewrites an open drawer in place. One that left the reading keeps its last snapshot. */
function live(data, workspaceId) {
  return (l) => {
    if (l.heldKey || l.taskKey) return currentSelection(l, data, workspaceId);
    if (!l.e) return l;
    const e = data.efforts.find((x) => x.id === l.e.id) ?? l.e;
    const p = l.p ? (e.pieces.find((x) => x.id === l.p.id) ?? l.p) : l.p;
    return e === l.e && p === l.p ? l : { ...l, e, p };
  };
}

function About({ data }) {
  return (
    <>
      <h2>Reading this view</h2>
      {data ? <section data-testid="overview-coverage">
        <h3>What this reading covers</h3>
        <p>Work and decisions · {stamp(data.asOf)}. Fleet · {data.fleetAt ? stamp(data.fleetAt) : 'time unavailable'}.</p>
        <p>{data.since ? 'Changes since ' + stamp(data.since) + '.' : 'No earlier visit for comparison.'}
          {' '}{data.historyAbsent ? 'No work history is recorded here yet.' : data.historyAvailable ? 'History shows a limited set of matching ledger entries. Gaps can include unrecorded work.' : 'Ledger history unavailable.'}</p>
        {!!data.missing.length && <p className="caution">Missing · {data.missing.join(', ')}</p>}
        {!!data.stale.length && <p className="caution">Last known · {data.stale.map(source => source.name).join(', ')}</p>}
      </section> : <p>Waiting for workspace data.</p>}
      <p>
        Work in focus shows up to five efforts from the area you pick (or the whole workspace): needs you first, then
        held, in progress, ready, waiting and done, newest update first within a state, then by ID. A held effort may
        include steps still in progress. Decisions are requests addressed to you.
      </p>
      <p>
        Arrows connect recorded prerequisites to the steps they unlock. Links between efforts come only from recorded
        dependencies and lane stamps, each with its citation; work with none says so, and a cycle is named, not ordered. Ready means next in an effort. Cadence checks
        whether a job can actually launch.
      </p>
      <p>
        Use Refresh for a new reading. The Overview only reads your workspace; answering a decision is the one thing it
        sends. A draft plan lasts until this tab reloads and never schedules a job.
      </p>
    </>
  );
}

